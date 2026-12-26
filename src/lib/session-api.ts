import { localVega } from './vega/assets.ts'
import type { Drill } from './practice-drill.ts'
import { startInSlot, withSavedPosition } from './live-match-slot.ts'
import { canPlayLocally, createLocal, loadLocal, isLocalMatch, updateLocal } from './offline-session.ts'
import { recordHostedSnapshot } from './offline-store.ts'
import { SessionRequestError } from './session-error.ts'
export { SessionRequestError } from './session-error.ts'

const sessionApiBasePath = '/api/game/session'

export type Persona = 'simple' | 'bento' | 'zeca' | 'lucia' | 'helena'
export type BotKind = Persona | 'random' | 'heuristic' | 'solver' | 'openai' | 'anthropic' | 'openrouter'
export type LlmBotKind = Extract<BotKind, 'openai' | 'anthropic' | 'openrouter'>
export type BotProfile = 'conservative' | 'balanced' | 'aggressive' | 'tricky'
export type WeightedBotChoice = {
  action: SessionAction
  weight: number
}

export type BotDecisionTrace = {
  action: SessionAction
  plan: {
    choices: WeightedBotChoice[]
    reasoning?: string | null
  }
}

type RequestInitWithJson = RequestInit & {
  json?: unknown
}

export async function engineFetch<T>(
  path: string,
  init: RequestInitWithJson = {},
): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.json !== undefined) {
    headers.set('content-type', 'application/json')
  }

  let response: Response

  try {
    response = await fetch(`${sessionApiBasePath}${path}`, {
      ...init,
      headers,
      body: init.json === undefined ? init.body : JSON.stringify(init.json),
      cache: 'no-store',
    })
  } catch (error) {
    const isTimeout = error instanceof Error && error.name === 'AbortError'
    throw new SessionRequestError(
      isTimeout
        ? 'The live game service took too long to respond.'
        : 'The live game service is temporarily unavailable.',
      isTimeout ? 'ENGINE_TIMEOUT' : 'ENGINE_UNAVAILABLE',
      isTimeout ? 504 : 503,
      error instanceof Error ? { cause: error.message } : undefined,
    )
  }

  const data = (await response.json().catch(() => null)) as
    | { code?: string; message?: string }
    | T
    | null

  if (!response.ok) {
    const code =
      data && typeof data === 'object' && 'code' in data && typeof data.code === 'string'
        ? data.code
        : undefined
    const message =
      data && typeof data === 'object' && 'message' in data && typeof data.message === 'string'
        ? data.message
        : `Engine service request failed (${response.status})`
    const details =
      data && typeof data === 'object' ? (data as Record<string, unknown>) : undefined
    throw new SessionRequestError(message, code, response.status, details)
  }

  return data as T
}

export type SessionAction =
  | { type: 'play_face_up'; card_id: string }
  | { type: 'play_face_down'; card_id: string }
  | { type: 'raise'; to: number }
  | { type: 'accept_raise' }
  | { type: 'fold' }
  | { type: 'accept_eleven' }
  | { type: 'concede_hand' }
  | { type: 'fold_eleven' }

export type SessionBotOverride =
  | SessionAction
  | { type: 'next_legal_raise' }

export type SessionCard = {
  id: string
  rank: string
  suit: string
}

export type TurnupCard = {
  rank: string
  suit: string
}

export type PublicPlay = {
  player: 0 | 1
  visibility: 'up' | 'down'
  card?: {
    rank: string
    suit: string
  } | null
}

export type StatePlay = {
  player: 0 | 1
  visibility: 'up' | 'down'
  card: SessionCard
}

export type StateCompletedRound = {
  leader: 0 | 1
  winner: 0 | 1 | null
  plays: StatePlay[]
}

export type PlayerSessionView = {
  player: 0 | 1
  score: { '0': number; '1': number }
  winner: 0 | 1 | null
  next_dealer: 0 | 1
  current_player: 0 | 1 | null
  hand_in_progress: boolean
  hand: {
    public_state: PublicHandView
    hand: SessionCard[]
  } | null
}

export type PublicHandView = {
  // Records stored by older offline workers may omit this field.
  last_raised_by?: 0 | 1 | null
  next_player: 0 | 1 | null
  hand_value: number
  hand_winner: 0 | 1 | null
  match_winner: 0 | 1 | null
  score: { '0': number; '1': number }
  completed_rounds: Array<{
    leader: 0 | 1
    winner: 0 | 1 | null
  }>
  current_round: {
    leader: 0 | 1
    plays: PublicPlay[]
  }
  pending_raise: null | {
    raised_by: 0 | 1
    to: number
    previous_value: number
  }
  pending_decision: null | {
    type: 'mao_de_onze'
    player: 0 | 1
  }
}

export type SessionPayload = {
  observation?: import('./vega/table.ts').Observation
  checkpoint?: string
  matchId: string
  humanPlayer: 0 | 1
  botPlayer: 0 | 1
  botKind: BotKind | null
  botProfile: BotProfile | null
  botModel: string | null
  lastBotDecision?: BotDecisionTrace | null
  pendingBotOverride?: SessionBotOverride | null
  notice?: string | null
  state: {
    next_dealer: 0 | 1
    score: { '0': number; '1': number }
    winner: 0 | 1 | null
    current_hand: {
      state: {
        dealer: 0 | 1
        next_player: 0 | 1 | null
        score: { '0': number; '1': number }
        hand_value: number
        turnup: TurnupCard
        completed_rounds: StateCompletedRound[]
        current_round: {
          leader: 0 | 1
          plays: StatePlay[]
        }
        last_raised_by?: 0 | 1 | null
        pending_raise: PublicHandView['pending_raise']
        pending_decision: PublicHandView['pending_decision']
      }
      hand_winner: 0 | 1 | null
      match_winner: 0 | 1 | null
    } | null
  }
  publicView: {
    score: { '0': number; '1': number }
    winner: 0 | 1 | null
    next_dealer: 0 | 1
    current_player: 0 | 1 | null
    hand_in_progress: boolean
    hand: PublicHandView | null
  }
  playerView: PlayerSessionView
  legalActions: SessionAction[]
}

export type LlmProviderCatalog = {
  provider: LlmBotKind
  enabled: boolean
  default_model?: string | null
  models: Array<{ id: string }>
  note?: string | null
}

export type CreateBotSessionOptions = {
  learn?: boolean
  practiceOpening?: string
  drill?: Drill
  previousDeal?: string
  humanPlayer?: 0 | 1
  startingDealer?: 0 | 1
  botKind?: BotKind
  botProfile?: BotProfile
  botModel?: string
  // Bring-your-own-key for LLM bots. Sent only on match creation; not persisted
  // client-side. Transits the BFF in plaintext (see the create-session route).
  apiKey?: string
  seed?: number
  requestId?: string
  replaceMatchId?: string
  signal?: AbortSignal
}

export function createStartRequestId() {
  return crypto.randomUUID()
}

async function hostedSession(path: string, init: RequestInitWithJson, action?: SessionAction, learn?: boolean, drill?: Drill, previousDeal?: string) {
  const session = await engineFetch<SessionPayload>(path, init)
  if (session.botKind === 'solver' && typeof indexedDB !== 'undefined') {
    await recordHostedSnapshot(session, action, { started: path === '', practice: learn, drill, previousDeal }).catch(() => undefined)
  }
  return session
}

export function createBotSession(input: CreateBotSessionOptions = {}) {
  return startInSlot(input, startBot)
}

async function startBot(options: CreateBotSessionOptions) {
  if (canPlayLocally(options?.botKind)) return createLocal(options)
  if (localVega && options.botKind === 'solver') {
    throw new SessionRequestError('Local engine unavailable', 'LOCAL_ENGINE_UNAVAILABLE')
  }
  return hostedSession('', {
    method: 'POST',
    signal: options?.signal,
    json: {
      humanPlayer: options?.humanPlayer ?? 0,
      startingDealer: options?.startingDealer,
      drill: options.learn ? options.drill : undefined,
      practiceOpening: options.learn ? options.practiceOpening : undefined,
      botKind: options?.botKind,
      botProfile: options?.botProfile,
      botModel: options?.botModel,
      apiKey: options?.apiKey,
      seed: options?.seed,
      requestId: options?.requestId,
      replaceMatchId: isLocalMatch(options?.replaceMatchId) ? undefined : options?.replaceMatchId,
    },
  }, undefined, options.learn, options.drill, options.previousDeal)
}

export type VillainSampling = 'pinned' | 'posterior' | 'prior'

export type SeededHistoryEntry = {
  seat: 0 | 1
  kind:
    | 'play_face_up'
    | 'play_face_down'
    | 'raise'
    | 'accept_raise'
    | 'fold'
    | 'accept_eleven'
    | 'fold_eleven'
  class?: number
  to?: number
}

export type CreateSeededBotSessionOptions = {
  humanPlayer?: 0 | 1
  score: { '0': number; '1': number }
  dealer: 0 | 1
  viraRank: string
  heroHand?: number[] | null
  villainHand?: number[] | null
  history?: SeededHistoryEntry[]
  botKind?: BotKind
  botProfile?: BotProfile
  botModel?: string
  // Bring-your-own-key for LLM bots. Sent only on match creation; not persisted
  // client-side. Transits the BFF in plaintext (see the create-session route).
  apiKey?: string
  seed?: number
  requestId?: string
  replaceMatchId?: string
  signal?: AbortSignal
}

export function createSeededBotSession(input: CreateSeededBotSessionOptions) {
  return startInSlot(input, startSeeded)
}

async function startSeeded(options: CreateSeededBotSessionOptions) {
  return engineFetch<SessionPayload & { villainSampling?: VillainSampling }>('/seeded', {
    method: 'POST',
    signal: options.signal,
    json: {
      humanPlayer: options.humanPlayer ?? 0,
      score: options.score,
      dealer: options.dealer,
      viraRank: options.viraRank,
      heroHand: options.heroHand,
      villainHand: options.villainHand,
      history: options.history,
      botKind: options.botKind,
      botProfile: options.botProfile,
      botModel: options.botModel,
      apiKey: options.apiKey,
      seed: options.seed,
      requestId: options.requestId,
      replaceMatchId: isLocalMatch(options.replaceMatchId) ? undefined : options.replaceMatchId,
    },
  })
}

export async function fetchLlmProviderCatalogs(options?: { signal?: AbortSignal }) {
  return engineFetch<LlmProviderCatalog[]>('/llm-providers', { signal: options?.signal })
}

export type SolverBotStatus = { enabled: boolean; profiles: number }

export async function fetchSolverBotStatus(options?: { signal?: AbortSignal }) {
  return engineFetch<SolverBotStatus>('/solver-bot', { signal: options?.signal })
}

function hostedResume(id: string, signal?: AbortSignal, checkpoint?: string) {
  return hostedSession(`/${id}/resume`, {
    method: 'POST', signal, json: checkpoint ? { checkpoint } : undefined,
  })
}

export function fetchSession(id: string, options?: { signal?: AbortSignal }) {
  return withSavedPosition(id, async checkpoint => {
    if (isLocalMatch(id)) return loadLocal(id, options?.signal)
    try {
      return await hostedSession(`/${id}`, { signal: options?.signal })
    } catch (error) {
      if (!checkpoint || !(error instanceof SessionRequestError) ||
          !['MATCH_EXPIRED', 'MATCH_NOT_FOUND'].includes(error.code ?? '')) throw error
      return hostedResume(id, options?.signal, checkpoint)
    }
  }, true)
}

export function resumeSession(id: string, options?: { signal?: AbortSignal }) {
  return withSavedPosition(id, checkpoint => isLocalMatch(id)
    ? loadLocal(id, options?.signal) : hostedResume(id, options?.signal, checkpoint), true)
}

type MoveOptions = { deferBotEleven?: boolean; viraRank?: string; signal?: AbortSignal }

function updateSession(id: string, op: 'action' | 'deal' | 'advance', options?: MoveOptions, action?: SessionAction) {
  return withSavedPosition(id, async checkpoint => {
    if (isLocalMatch(id)) return updateLocal(id, op, options, action)
    const path = { action: 'actions', deal: 'start-hand', advance: 'bot-turns' }[op]
    const submit = () => hostedSession(`/${id}/${path}`, {
      method: 'POST', signal: options?.signal,
      json: action ? { action } : op === 'deal'
        ? { deferBotEleven: options?.deferBotEleven === true, viraRank: options?.viraRank } : undefined,
    }, action)
    try {
      return await submit()
    } catch (error) {
      if (!checkpoint || !(error instanceof SessionRequestError) ||
          !['MATCH_EXPIRED', 'MATCH_NOT_FOUND'].includes(error.code ?? '')) throw error
      await hostedResume(id, options?.signal, checkpoint)
      return submit()
    }
  })
}

export function applySessionAction(id: string, action: SessionAction, options?: MoveOptions) {
  return updateSession(id, 'action', options, action)
}

export function startNextHand(id: string, options?: MoveOptions) {
  return updateSession(id, 'deal', options)
}

export function advanceBotTurns(id: string, options?: MoveOptions) {
  return updateSession(id, 'advance', options)
}
