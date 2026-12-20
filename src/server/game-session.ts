import type { MoveTiming } from './move-timing.ts'
import {
  EngineServiceRequestError,
  jsonEngineRequest,
} from './engine-service.ts'
import { withAnonymousSubjectHeader } from './anonymous-subject.ts'

type Seat = 0 | 1

type ActionType =
  | 'play_face_up'
  | 'play_face_down'
  | 'raise'
  | 'accept_raise'
  | 'fold'
  | 'accept_eleven'
  | 'concede_hand'
  | 'fold_eleven'

type BotOverrideType = ActionType | 'next_legal_raise'

export type MatchMetadata = {
  human_player: Seat
  bot_player?: Seat | null
  bot_kind?: 'random' | 'simple' | 'heuristic' | 'solver' | 'openai' | 'anthropic' | 'openrouter' | null
  bot_profile?: 'conservative' | 'balanced' | 'aggressive' | 'tricky' | null
  bot_model?: string | null
  last_bot_decision?: {
    action: {
      type: ActionType
      card_id?: string
      to?: number
    }
    plan: {
      choices: Array<{
        action: {
          type: ActionType
          card_id?: string
          to?: number
        }
        weight: number
      }>
      reasoning?: string | null
    }
  } | null
  pending_bot_override?: {
    type: BotOverrideType
    card_id?: string
    to?: number
  } | null
}

function ownedMatchRequestInit(ownerSubject?: string) {
  if (!ownerSubject) return undefined

  return {
    headers: withAnonymousSubjectHeader(undefined, ownerSubject),
  }
}

export async function loadMatchMetadata(matchId: string, ownerSubject?: string) {
  return jsonEngineRequest<MatchMetadata>(
    `/matches/${matchId}/meta`,
    ownedMatchRequestInit(ownerSubject),
  )
}

type EngineSnapshot = {
  checkpoint?: string
  metadata: MatchMetadata
  state: unknown
  public_view: unknown
  player_view: unknown
  legal_actions: unknown[]
}

function sessionPayload(matchId: string, snapshot: EngineSnapshot, notice?: string) {
  const { metadata, state, public_view: publicView, player_view: playerView, legal_actions: legalActions } = snapshot
  const humanPlayer = metadata.human_player
  return {
    matchId,
    ...(snapshot.checkpoint ? { checkpoint: snapshot.checkpoint } : {}),
    humanPlayer,
    botPlayer: metadata.bot_player ?? (humanPlayer === 0 ? 1 : 0),
    botKind: metadata.bot_kind ?? null,
    botProfile: metadata.bot_profile ?? null,
    botModel: metadata.bot_model ?? null,
    lastBotDecision: metadata.last_bot_decision ?? null,
    pendingBotOverride: metadata.pending_bot_override ?? null,
    state,
    publicView,
    playerView,
    legalActions,
    notice: notice ?? null,
  }
}

function missingEndpoint(error: unknown) {
  return error instanceof EngineServiceRequestError && error.status === 404 && !error.code
}

export async function mutateSession(
  matchId: string,
  ownerSubject: string,
  operation: 'actions' | 'start-hand/random' | 'bot-turns' | 'resume',
  json?: unknown,
  timing?: MoveTiming,
) {
  const headers = withAnonymousSubjectHeader(undefined, ownerSubject)
  headers.set('x-truco-session-snapshot', 'true')
  try {
    const result = await jsonEngineRequest<EngineSnapshot | { state: unknown } | { hand: unknown } | null>(
      `/matches/${matchId}/${operation}`,
      { method: 'POST', headers, json },
      timing,
    )
    // Old servers ignore the header. Never repeat a mutation to obtain its result.
    if (result && 'metadata' in result) {
      return sessionPayload(matchId, result)
    }
  } catch (error) {
    if (operation !== 'resume' || !missingEndpoint(error)) throw error
  }
  return loadLegacySession(matchId, { ownerSubject })
}

type LoadOptions = { notice?: string; ownerSubject?: string }

export async function loadSessionPayload(matchId: string, options: LoadOptions = {}) {
  try {
    const snapshot = await jsonEngineRequest<EngineSnapshot>(
      `/matches/${matchId}/session`,
      ownedMatchRequestInit(options.ownerSubject),
    )
    return sessionPayload(matchId, snapshot, options.notice)
  } catch (error) {
    if (!missingEndpoint(error)) throw error
    return loadLegacySession(matchId, options)
  }
}

async function loadLegacySession(matchId: string, options: LoadOptions) {
  const metadata = await loadMatchMetadata(matchId, options.ownerSubject)
  const humanPlayer = metadata.human_player
  const ownerRequestInit = ownedMatchRequestInit(options.ownerSubject)
  const results = await Promise.allSettled([
    jsonEngineRequest(`/matches/${matchId}`, ownerRequestInit),
    jsonEngineRequest(`/matches/${matchId}/public-view`, ownerRequestInit),
    jsonEngineRequest(`/matches/${matchId}/players/${humanPlayer}/view`, ownerRequestInit),
    loadLegalActions(matchId, options.ownerSubject),
  ])

  const [state, publicView, playerView, legalActions] = results
  if (state.status !== 'fulfilled' || publicView.status !== 'fulfilled' ||
      playerView.status !== 'fulfilled' || legalActions.status !== 'fulfilled') {
    const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
    throw prioritizeSessionLoadError(errors)
  }
  return sessionPayload(matchId, {
    metadata,
    state: state.value,
    public_view: publicView.value,
    player_view: playerView.value,
    legal_actions: legalActions.value,
  }, options.notice)
}

function prioritizeSessionLoadError(errors: unknown[]) {
  const prioritizedCodes = [
    'MATCH_EXPIRED',
    'MATCH_FORBIDDEN',
    'MATCH_NOT_FOUND',
    'SESSION_LIMIT_REACHED',
    'RATE_LIMITED',
    'ENGINE_TIMEOUT',
    'ENGINE_UNAVAILABLE',
  ]

  for (const code of prioritizedCodes) {
    const matchingError = errors.find(
      (error) => error instanceof EngineServiceRequestError && error.code === code,
    )
    if (matchingError) return matchingError
  }

  const statusSortedError = errors.find(
    (error) => error instanceof EngineServiceRequestError && error.status === 410,
  )
  if (statusSortedError) return statusSortedError

  return errors[0] ?? new Error('Failed to load session')
}

async function loadLegalActions(matchId: string, ownerSubject?: string) {
  try {
    return await jsonEngineRequest<unknown[]>(
      `/matches/${matchId}/legal-actions`,
      ownedMatchRequestInit(ownerSubject),
    )
  } catch (error) {
    if (
      error instanceof EngineServiceRequestError &&
      (
        error.code === 'NO_ACTIVE_HAND' ||
        error.code === 'HAND_ALREADY_DECIDED' ||
        error.code === 'MATCH_ALREADY_DECIDED'
      )
    ) {
      return []
    }

    throw error
  }
}
