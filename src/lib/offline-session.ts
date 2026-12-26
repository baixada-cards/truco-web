import { checkVersion, startDeal, playLocal, observe } from './vega/table.ts'
import { opening } from './vega/opening.ts'
import { validScore } from './practice-openings.ts'
import { isLocalOpponent } from './live-bot-selection.ts'
import { areLiveDevControlsEnabled } from './live-dev-controls.ts'
import type { BotKind, CreateBotSessionOptions, SessionAction } from './session-api.ts'
import { SessionRequestError } from './session-error.ts'
import { changed, commitSave, readSave, type LocalRecord } from './offline-store.ts'

export const isLocalMatch = (id?: string | null) => id?.startsWith('local-') === true
export function canPlayLocally(kind: BotKind = 'heuristic') {
  // The development panel edits hosted state and overrides the next bot move.
  return isLocalOpponent(kind) && !areLiveDevControlsEnabled() &&
    typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && typeof indexedDB !== 'undefined'
}

let worker: Worker | undefined
let nextId = 0
const pending = new Map<number, { resolve: (record: LocalRecord) => void; reject: (error: Error) => void }>()
const revisions = new Map<string, number>()
const unavailable = () => new SessionRequestError('Local engine unavailable', 'LOCAL_ENGINE_UNAVAILABLE')

function startWorker() {
  let target: Worker
  try {
    target = new Worker('/offline/worker.js')
  } catch { throw unavailable() }
  target.onerror = target.onmessageerror = () => {
    target.terminate()
    worker = undefined
    for (const task of pending.values()) task.reject(unavailable())
    pending.clear()
  }
  target.onmessage = ({ data }) => {
    const task = pending.get(data.id)
    pending.delete(data.id)
    if (data.record) task?.resolve(data.record)
    else task?.reject(data.unavailable ? unavailable() :
      new SessionRequestError(data.error, 'ENGINE_REJECTED_REQUEST', 422))
  }
  return target
}

async function run(request: object, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const target = worker ??= startWorker()
  const id = ++nextId
  const abort = () => pending.get(id)?.reject(signal?.reason)
  try {
    return await new Promise<LocalRecord>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      signal?.addEventListener('abort', abort)
      target.postMessage({ id, request })
    })
  } finally {
    pending.delete(id)
    signal?.removeEventListener('abort', abort)
  }
}

export async function createLocal(options: CreateBotSessionOptions = {}) {
  const { humanPlayer, startingDealer, botKind, botProfile, seed, signal } = options
  const matchId = 'local-' + (options.requestId ?? crypto.randomUUID())
  const existing = await readSave(matchId)
  if (existing) return loadLocal(matchId, signal)
  const isVega = botKind === 'solver'
  const scoreText = options.learn ? options.practiceOpening ?? '10x10' : '0x0'
  if (isVega && !validScore(scoreText)) throw Error('Invalid starting score')
  const [you,them] = scoreText.split('x').map(Number)
  const pair: [number,number] = humanPlayer === 1 ? [them,you] : [you,them]
  const drill = isVega && options.learn ? options.drill : undefined
  const setup = drill && opening(drill,pair,humanPlayer)
  let record = await run({
    op: 'create', matchId, seed: crypto.getRandomValues(new Uint32Array(1))[0],
    options: { humanPlayer, startingDealer: drill?.dealer ?? startingDealer, botKind, botProfile, seed,
      openingScore: isVega ? {0:pair[0],1:pair[1]} : undefined, openingDeal: setup?.deal() },
  }, signal)
  if (isVega) record = await playLocal(record,startDeal(record.session,!!options.learn),run,signal,setup?.line)
  await commitSave(matchId, 0, record, signal, undefined, options)
  revisions.set(matchId, 1)
  return record.session
}

export async function loadLocal(matchId: string, signal?: AbortSignal) {
  const save = await readSave(matchId)
  signal?.throwIfAborted()
  if (!save) throw new SessionRequestError('Local match missing', 'MATCH_NOT_FOUND', 404)
  if (save.record.vega && save.record.session.publicView.hand_in_progress) {
    checkVersion(save.record.vega)
    const { loadPolicy } = await import('./vega/assets.ts')
    const { bot, player, practice } = save.record.vega
    await Promise.all([loadPolicy(bot), practice ? loadPolicy(player) : null])
    signal?.throwIfAborted()
  }
  revisions.set(matchId, save.revision)
  return save.record.session
}

export async function updateLocal(matchId: string, op: 'action' | 'deal' | 'advance',
  options?: { signal?: AbortSignal; deferBotEleven?: boolean }, action?: SessionAction) {
  const save = await readSave(matchId)
  if (!save || revisions.get(matchId) !== save.revision) throw changed()
  if (save.record.vega && save.record.session.publicView.hand_in_progress) checkVersion(save.record.vega)
  let record = await run({
    op, matchId, previous: save.record, seed: 0, action,
    options: { deferBotEleven: options?.deferBotEleven },
  }, options?.signal)
  if (save.record.vega) {
    const deal = op === 'deal' ? startDeal(record.session,save.record.vega.practice) : save.record.vega
    if (action) observe(deal,save.record.session,action)
    record = await playLocal(record,deal,run,options?.signal,[],op === 'deal' && options?.deferBotEleven)
  }
  await commitSave(matchId, save.revision, record, options?.signal, action)
  revisions.set(matchId, save.revision + 1)
  return record.session
}
