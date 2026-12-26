import { SessionRequestError } from './session-api.ts'

const liveSessionFailureCodes = [
  'VEGA_DATA_UNAVAILABLE',
  'VEGA_VERSION_CHANGED',
  'LOCAL_STORAGE_UNAVAILABLE',
  'LOCAL_ENGINE_UNAVAILABLE',
  'MATCH_NOT_FOUND',
  'MATCH_EXPIRED',
  'MATCH_FORBIDDEN',
  'ENGINE_TIMEOUT',
  'ENGINE_UNAVAILABLE',
  'SESSION_LIMIT_REACHED',
  'RATE_LIMITED',
  'MATCH_CHANGED',
  'ENGINE_REJECTED_REQUEST',
  'BOT_PROVIDER_UNAVAILABLE',
  'BOT_MODEL_REQUIRED',
  'BOT_MODEL_UNAVAILABLE',
  'LLM_PROVIDER_EXHAUSTED',
] as const

export type LiveSessionFailureCode = (typeof liveSessionFailureCodes)[number]
export type NormalizedLiveSessionFailureCode = LiveSessionFailureCode | 'UNKNOWN'

export type LiveSessionFailure = {
  code: NormalizedLiveSessionFailureCode
  title: string
  description: string
  detail: string | null
  status: number | null
  capacityMatches?: CapacityMatch[]
  retryAt?: number
}

export type CapacityMatch = {
  match_id: string
  score: { '0': number; '1': number }
  bot_kind: string
  human_player: 0 | 1
  idle_seconds: number
}

const liveSessionFailureCodeSet = new Set<string>(liveSessionFailureCodes)

const liveSessionFailureCodeAliases: Record<string, LiveSessionFailureCode> = {
  CLIENT_TIMEOUT: 'ENGINE_TIMEOUT',
  ENGINE_SERVICE_TIMEOUT: 'ENGINE_TIMEOUT',
  ENGINE_TIMEOUT: 'ENGINE_TIMEOUT',
  GATEWAY_TIMEOUT: 'ENGINE_TIMEOUT',
  TIMEOUT: 'ENGINE_TIMEOUT',
  ENGINE_SERVICE_UNAVAILABLE: 'ENGINE_UNAVAILABLE',
  ENGINE_UNAVAILABLE: 'ENGINE_UNAVAILABLE',
  SERVICE_UNAVAILABLE: 'ENGINE_UNAVAILABLE',
  UNAVAILABLE: 'ENGINE_UNAVAILABLE',
  MATCH_EXPIRED: 'MATCH_EXPIRED',
  MATCH_FORBIDDEN: 'MATCH_FORBIDDEN',
  FORBIDDEN: 'MATCH_FORBIDDEN',
  MATCH_UNAUTHORIZED: 'MATCH_FORBIDDEN',
  MATCH_NOT_FOUND: 'MATCH_NOT_FOUND',
  MATCH_UNKNOWN: 'MATCH_NOT_FOUND',
  NOT_FOUND: 'MATCH_NOT_FOUND',
  SESSION_LIMIT_REACHED: 'SESSION_LIMIT_REACHED',
  RATE_LIMITED: 'RATE_LIMITED',
  TOO_MANY_REQUESTS: 'RATE_LIMITED',
  TOO_MANY_SESSIONS: 'SESSION_LIMIT_REACHED',
  ENGINE_REJECTED_REQUEST: 'ENGINE_REJECTED_REQUEST',
  REQUEST_REJECTED: 'ENGINE_REJECTED_REQUEST',
  UNPROCESSABLE_ENTITY: 'ENGINE_REJECTED_REQUEST',
  BOT_PROVIDER_UNAVAILABLE: 'BOT_PROVIDER_UNAVAILABLE',
  BOT_MODEL_REQUIRED: 'BOT_MODEL_REQUIRED',
  BOT_MODEL_UNAVAILABLE: 'BOT_MODEL_UNAVAILABLE',
  LLM_PROVIDER_EXHAUSTED: 'LLM_PROVIDER_EXHAUSTED',
  INSUFFICIENT_CREDITS: 'LLM_PROVIDER_EXHAUSTED',
}

const liveSessionStatusFallbacks: Partial<Record<number, LiveSessionFailureCode>> = {
  402: 'LLM_PROVIDER_EXHAUSTED',
  403: 'MATCH_FORBIDDEN',
  404: 'MATCH_NOT_FOUND',
  410: 'MATCH_EXPIRED',
  422: 'ENGINE_REJECTED_REQUEST',
  429: 'RATE_LIMITED',
  503: 'ENGINE_UNAVAILABLE',
  504: 'ENGINE_TIMEOUT',
}

export function normalizeLiveSessionErrorCode(
  code?: string,
  status?: number,
): NormalizedLiveSessionFailureCode {
  if (typeof code === 'string') {
    const normalizedCode = code.trim().toUpperCase()
    const aliasedCode = liveSessionFailureCodeAliases[normalizedCode]

    if (aliasedCode) {
      return aliasedCode
    }

    if (liveSessionFailureCodeSet.has(normalizedCode)) {
      return normalizedCode as LiveSessionFailureCode
    }
  }

  if (typeof status === 'number') {
    const fallbackCode = liveSessionStatusFallbacks[status]
    if (fallbackCode) return fallbackCode
  }

  return 'UNKNOWN'
}

export function toLiveSessionFailure(error: unknown): LiveSessionFailure {
  if (error instanceof SessionRequestError) {
    const failure = describeLiveSessionFailure(
      normalizeLiveSessionErrorCode(error.code, error.status),
      error.message,
      error.status,
    )
    const nested = error.details?.details
    const details = nested && typeof nested === 'object'
      ? { ...error.details, ...nested }
      : error.details

    if (failure.code === 'SESSION_LIMIT_REACHED' && Array.isArray(details?.matches)) {
      failure.capacityMatches = details.matches.filter(isCapacityMatch)
    } else if (failure.code === 'RATE_LIMITED') {
      const seconds = details?.retry_after_seconds
      if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0) {
        failure.retryAt = Date.now() + seconds * 1000
      }
    }
    return failure
  }

  if (error instanceof Error) {
    return describeLiveSessionFailure('UNKNOWN', error.message)
  }

  return describeLiveSessionFailure('UNKNOWN')
}

function isCapacityMatch(value: unknown): value is CapacityMatch {
  if (!value || typeof value !== 'object') return false
  const match = value as Partial<CapacityMatch>
  return typeof match.match_id === 'string' && match.match_id.length > 0 &&
    typeof match.bot_kind === 'string' &&
    (match.human_player === 0 || match.human_player === 1) &&
    typeof match.idle_seconds === 'number' && Number.isFinite(match.idle_seconds) && match.idle_seconds >= 0 &&
    Number.isInteger(match.score?.['0']) && Number.isInteger(match.score?.['1'])
}

export function shouldClearBrokenMatchQuery(code: NormalizedLiveSessionFailureCode) {
  return code === 'MATCH_NOT_FOUND' || code === 'MATCH_EXPIRED' || code === 'MATCH_FORBIDDEN'
}

function describeLiveSessionFailure(
  code: NormalizedLiveSessionFailureCode,
  detail?: string,
  status?: number,
): LiveSessionFailure {
  switch (code) {
    case 'VEGA_DATA_UNAVAILABLE':
    case 'VEGA_VERSION_CHANGED':
      return {
        code,
        title: code==='VEGA_VERSION_CHANGED'?'Vega has changed':'Could not load Vega',
        description: code==='VEGA_VERSION_CHANGED'?'This hand uses an older strategy. Your save is unchanged.':'Check your connection and try again.',
        detail:null,status:null,
      }
    case 'LOCAL_STORAGE_UNAVAILABLE':
    case 'LOCAL_ENGINE_UNAVAILABLE':
      return {
        code,
        title: code === 'LOCAL_STORAGE_UNAVAILABLE' ? 'Cannot access saved games' : 'Local engine unavailable',
        description: 'Check browser storage and reopen the game while connected.',
        detail: null, status: null,
      }
    case 'MATCH_NOT_FOUND':
      return {
        code,
        title: 'Match not found',
        description: 'That live match is no longer available. Start a fresh match to jump back in.',
        detail: null,
        status: status ?? null,
      }
    case 'MATCH_EXPIRED':
      return {
        code,
        title: 'Match expired',
        description: 'That live match expired after sitting idle. Start a fresh match to keep playing.',
        detail: null,
        status: status ?? null,
      }
    case 'MATCH_FORBIDDEN':
      return {
        code,
        title: 'Match unavailable',
        description: 'That live match could not be opened here. Start a fresh match to keep playing.',
        detail: null,
        status: status ?? null,
      }
    case 'ENGINE_TIMEOUT':
      return {
        code,
        title: 'Live service timed out',
        description: 'The live game service took too long to respond. Retry in a moment or start fresh if the board stays stuck.',
        detail: null,
        status: status ?? null,
      }
    case 'ENGINE_UNAVAILABLE':
      return {
        code,
        title: 'Live service unavailable',
        description: 'The browser is up, but the live game engine cannot be reached right now. Retry in a moment.',
        detail: null,
        status: status ?? null,
      }
    case 'SESSION_LIMIT_REACHED':
      return {
        code,
        title: 'Session limit reached',
        description: 'This browser has too many unfinished matches. Resume one, end and replace one, or wait for a match to expire.',
        detail: null,
        status: status ?? null,
      }
    case 'RATE_LIMITED':
      return {
        code,
        title: 'Too many match starts',
        description: 'Too many matches have been started recently. Wait before trying again.',
        detail: null,
        status: status ?? null,
      }
    case 'MATCH_CHANGED':
      return {
        code,
        title: 'The match changed',
        description: 'The chosen table advanced while the new match was opening. Review the table before replacing it again.',
        detail: null,
        status: status ?? null,
      }
    case 'ENGINE_REJECTED_REQUEST':
      return {
        code,
        title: 'The table needs a refresh',
        description: 'The live game service rejected the last request. Try loading the match again before making another move.',
        detail: detail ?? null,
        status: status ?? null,
      }
    case 'BOT_PROVIDER_UNAVAILABLE':
      return {
        code,
        title: 'LLM bot unavailable',
        description: 'That provider is not ready on this service right now. Reload the provider list or switch back to a heuristic bot.',
        detail: detail ?? null,
        status: status ?? null,
      }
    case 'BOT_MODEL_REQUIRED':
      return {
        code,
        title: 'Choose a bot model',
        description: 'Select a model for the LLM bot before starting the next live match.',
        detail: detail ?? null,
        status: status ?? null,
      }
    case 'BOT_MODEL_UNAVAILABLE':
      return {
        code,
        title: 'Bot model unavailable',
        description: 'That model is no longer exposed by the selected provider. Pick another model or switch back to heuristic play.',
        detail: detail ?? null,
        status: status ?? null,
      }
    case 'LLM_PROVIDER_EXHAUSTED':
      return {
        code,
        title: 'Shared AI bot is out of credits',
        description: 'Our shared AI opponent has used up its credits for now. Add your own key in Settings to keep playing, or switch to a heuristic bot.',
        detail: detail ?? null,
        status: status ?? null,
      }
    default:
      return {
        code: 'UNKNOWN',
        title: 'Could not load the live session',
        description: 'Something unexpected went wrong while talking to the live game service.',
        detail: detail ?? null,
        status: status ?? null,
      }
  }
}
