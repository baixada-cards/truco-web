import { checkRelease, lockRows, readPlans, type Hand, type Lock, type Result } from '../lib/opening-locks'

const path = '/api/study/opening/'
type Hooks = {
  catalog: (hands: Hand[]) => void
  progress: (fraction: number) => void
  ready: () => void
  failure: () => void
  solved: (result: Result) => void
}

export function startSolver(hooks: Hooks) {
  const controller = new AbortController()
  const workers: Worker[] = []
  const { signal } = controller
  let memory: WebAssembly.Memory | undefined
  let hands: Hand[] = []
  let started = 0
  let state: 'loading' | 'indexing' | 'ready' | 'solving' = 'loading'
  let timeout = window.setTimeout(fail, 180_000)

  function dispose() {
    controller.abort()
    clearTimeout(timeout)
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

  async function load() {
    const release = checkRelease(await (await get('release.json')).json())
    hands = await (await get(release.catalog)).json()
    if (signal.aborted) return
    if (hands.length !== 403) throw Error('Wrong opening catalog')
    hooks.catalog(hands)
    const module = await WebAssembly.compileStreaming(get(release.module))
    if (signal.aborted) return
    memory = new WebAssembly.Memory({ shared: true, initial: 7168, maximum: 64512 })
    let loaded = 0
    const booted = new Set<number>()
    for (let index = 0; index < 7; index++) {
      const worker = new Worker(path + release.worker)
      workers.push(worker)
      worker.onerror = worker.onmessageerror = fail
      worker.onmessage = ({ data }) => {
        if (signal.aborted || !memory) return
        try {
          if (data.error) return fail()
          if (state === 'loading' && data.loaded > 0) {
            loaded += data.loaded
            hooks.progress(loaded / release.total)
          } else if (state === 'loading' && data.booted === index) {
            booted.add(index)
            if (booted.size === 7) {
              state = 'indexing'
              workers[0].postMessage({ action: 'load', bytes: release.bytes })
            }
          } else if (index === 0 && state === 'indexing' && data.bytes === release.bytes &&
              Math.abs(data.initialGap - 0.004939960376) < 1e-8) {
            clearTimeout(timeout)
            state = 'ready'
            hooks.ready()
          } else if (index === 0 && state === 'solving' && Number.isFinite(data.result?.gap)) {
            const plans = readPlans(hands, memory.buffer, data.offsets)
            clearTimeout(timeout)
            state = 'ready'
            hooks.solved({ gap: data.result.gap, ms: performance.now() - started, plans })
          } else fail()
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
    solve(locks: Lock[]) {
      if (signal.aborted || state !== 'ready') return
      started = performance.now()
      state = 'solving'
      timeout = window.setTimeout(fail, 90_000)
      try {
        workers[0].postMessage({ action: 'solve', rows: lockRows(hands, locks) })
      } catch {
        fail()
      }
    },
  }
}
