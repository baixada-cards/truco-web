import {
  checkQuality, checkRelease, lockRows, maxRounds, meetsTarget, snapshot,
  type Hand, type Lock, type Result, type View,
} from '../lib/opening-locks'

const path = '/api/study/opening/'
const refinementLimitMs = 30_000
type Hooks = {
  progress: (fraction: number) => void
  ready: (hands: Hand[], root: View) => void
  failure: () => void
  solved: (result: Result, refining: boolean) => void
  view: (view: View) => void
}

export function startSolver(hooks: Hooks) {
  const controller = new AbortController()
  const workers: Worker[] = []
  const { signal } = controller
  let memory: WebAssembly.Memory | undefined
  let timeout = window.setTimeout(fail, 180_000)
  let timer = 0
  let job = 0
  let desired = 1
  let active: { locks: Lock[]; start: number; round: number; best?: Result } | undefined

  function cancel() {
    job++
    active = undefined
    clearTimeout(timer)
    clearTimeout(timeout)
  }

  function dispose() {
    cancel()
    controller.abort()
    workers.forEach(worker => worker.terminate())
    workers.length = 0
    memory = undefined
  }

  function fail() {
    if (signal.aborted) return
    dispose()
    hooks.failure()
  }

  async function get(file: string) {
    const response = await fetch(path + file, { signal })
    if (!response.ok) throw Error('Missing study asset')
    return response
  }

  function receive(data: { job: number; round: number; result: Result; offsets: number[] }) {
    if (!active || data.job !== job || !memory) return
    if (data.round !== active.round) throw Error('Unexpected pass')
    clearTimeout(timeout)
    const { locks, round, start, best } = active
    const q = data.result
    checkQuality(q, locks)
    const improved = !best || (!q.missing &&
      Math.max(q.global, q.local) < Math.max(best.global, best.local))
    const plans = improved ? snapshot(memory.buffer, data.offsets) : best.plans
    const ms = performance.now() - start
    const value = { ...(improved ? q : best), plans, ms, round }
    const more = !value.missing && !meetsTarget(value) && round < maxRounds && ms < refinementLimitMs
    active.best = value
    hooks.solved(value, more)
    if (!more) {
      active = undefined
      return
    }
    // At most one continuation in flight. Cancellation invalidates its reply
    // immediately. A subsequent solve runs after the current WASM pass yields.
    timer = window.setTimeout(() => {
      if (signal.aborted || !active || data.job !== job) return
      // A background tab may resume long after the scheduled delay.
      if (performance.now() - start >= refinementLimitMs) {
        active = undefined
        hooks.solved(value, false)
        return
      }
      active.round++
      timeout = window.setTimeout(fail, 90_000)
      workers[0].postMessage({ action: 'improve', job, round: active.round })
    }, 180)
  }

  async function load() {
    const release = checkRelease(await (await get('release.json')).json())
    const hands: Hand[] = await (await get(release.catalog)).json()
    if (signal.aborted) return
    if (hands.length !== 403) throw Error('Wrong hand catalog')
    const module = await WebAssembly.compileStreaming(get(release.module))
    if (signal.aborted) return
    memory = new WebAssembly.Memory({ shared: true, initial: 7168, maximum: 64512 })
    let loaded = 0
    let ready = false
    const booted = new Set<number>()
    for (let index = 0; index < 7; index++) {
      const worker = new Worker(path + release.worker)
      workers.push(worker)
      worker.onerror = worker.onmessageerror = fail
      worker.onmessage = ({ data }) => {
        if (signal.aborted) return
        try {
          if (data.error) return fail()
          if (!ready && data.loaded > 0) {
            loaded += data.loaded
            hooks.progress(loaded / release.total)
          } else if (!ready && data.booted === index) {
            booted.add(index)
            if (booted.size === 7) {
              workers[0].postMessage({
                action: 'load', bytes: release.bytes, catalog: hands, index: release.index, warm: release.warm,
              })
            }
          } else if (!index && !ready && data.bytes === release.bytes && data.view?.id === 1 &&
              Math.abs(data.initialGap - 0.004939960376) < 1e-8) {
            clearTimeout(timeout)
            ready = true
            hooks.ready(hands, data.view)
          } else if (!index && ready && data.view) {
            if (data.view.id === desired) hooks.view(data.view)
          } else if (!index && ready && data.result) receive(data)
          else fail()
        } catch {
          fail()
        }
      }
      worker.postMessage({ action: 'boot', module, memory, index, origin: performance.timeOrigin, assets: release.assets })
    }
  }

  void load().catch(fail)
  return {
    dispose,
    cancel,
    browse(id: number) {
      if (signal.aborted) return
      desired = id
      workers[0].postMessage({ action: 'view', id })
    },
    solve(locks: Lock[]) {
      if (signal.aborted) return
      cancel()
      active = { start: performance.now(), locks, round: 0 }
      timeout = window.setTimeout(fail, 90_000)
      try {
        workers[0].postMessage({ action: 'solve', job, round: 0, rows: lockRows(locks) })
      } catch {
        fail()
      }
    },
  }
}
