import { isDrill, type Drill } from './practice-drill.ts'
import { isPracticeOpening } from './practice-openings.ts'
import { botKindLabel } from './live-bot-selection.ts'
import type { BotKind, BotProfile, SessionPayload } from './session-api.ts'

export type RecentLiveMatch = {
  learn?: boolean
  practiceOpening?: string
  drill?: Drill
  checkpoint?: string
  matchId: string
  opponent: string
  youScore: number
  themScore: number
  updatedAt: number
  botKind: BotKind
  botProfile: BotProfile | null
  botModel: string | null
}

export type RecentLiveMatchDisplay = {
  opponent: string
  youScore: number
  themScore: number
  when: string
  matchId: string
}

export const RECENT_LIVE_MATCH_STORAGE_KEY = 'truco-live-recent-match-v1' // gitleaks:allow — browser storage key, not a credential

const botKinds = new Set<BotKind>([
  'bento', 'zeca', 'lucia', 'helena',
  'random',
  'simple',
  'heuristic',
  'solver',
  'openai',
  'anthropic',
  'openrouter',
])

function profileLabel(botProfile: BotProfile | null | undefined) {
  return botProfile ?? 'balanced'
}

export function formatRecentOpponent(
  session: Pick<SessionPayload, 'botKind' | 'botProfile' | 'botModel'>,
) {
  if (!session.botKind) return 'Local table'

  if (session.botModel) {
    return `${botKindLabel(session.botKind)} · ${session.botModel}`
  }

  if (session.botKind === 'heuristic') {
    return `${botKindLabel(session.botKind)} · ${profileLabel(session.botProfile)}`
  }

  if (session.botProfile && !['bento', 'zeca', 'lucia', 'helena', 'simple', 'solver'].includes(session.botKind)) {
    return `${botKindLabel(session.botKind)} · ${profileLabel(session.botProfile)}`
  }

  return botKindLabel(session.botKind)
}

export function buildRecentLiveMatch(
  session: Pick<SessionPayload, 'matchId' | 'humanPlayer' | 'botPlayer' | 'botKind' | 'botProfile' | 'botModel' | 'publicView'>,
  now = Date.now(),
): RecentLiveMatch | null {
  if (!session.botKind || session.publicView.winner != null) {
    return null
  }

  return {
    matchId: session.matchId,
    opponent: formatRecentOpponent(session),
    youScore: session.publicView.score[String(session.humanPlayer) as '0' | '1'],
    themScore: session.publicView.score[String(session.botPlayer) as '0' | '1'],
    updatedAt: now,
    botKind: session.botKind,
    botProfile: session.botProfile,
    botModel: session.botModel,
  }
}

export function sanitizeRecentLiveMatch(value: unknown): RecentLiveMatch | null {
  if (!value || typeof value !== 'object') return null

  const candidate = value as Partial<RecentLiveMatch>
  if (
    typeof candidate.matchId !== 'string' ||
    typeof candidate.opponent !== 'string' ||
    typeof candidate.youScore !== 'number' ||
    typeof candidate.themScore !== 'number' ||
    typeof candidate.updatedAt !== 'number' ||
    !candidate.botKind ||
    !botKinds.has(candidate.botKind)
  ) {
    return null
  }

  return {
    ...(candidate.learn === true && candidate.botKind === 'solver' ? {
      learn: true,
      ...(isPracticeOpening(candidate.practiceOpening) && isDrill(candidate.drill) ? { drill: candidate.drill } : {}),
      ...(isPracticeOpening(candidate.practiceOpening) ? { practiceOpening: candidate.practiceOpening } : {}),
    } : {}),
    ...(typeof candidate.checkpoint === 'string' && candidate.checkpoint.length <= 65536 && candidate.botKind === 'solver'
      ? { checkpoint: candidate.checkpoint } : {}),
    matchId: candidate.matchId,
    opponent: candidate.botKind === 'solver' ? botKindLabel(candidate.botKind) : candidate.opponent,
    youScore: candidate.youScore,
    themScore: candidate.themScore,
    updatedAt: candidate.updatedAt,
    botKind: candidate.botKind,
    botProfile: candidate.botProfile ?? null,
    botModel: candidate.botModel ?? null,
  }
}

export const PRACTICE_STORAGE_KEY = 'truco-live-practice-v1'

function readSlot(key: string) {
  try {
    const stored = window.localStorage.getItem(key)
    return stored ? sanitizeRecentLiveMatch(JSON.parse(stored)) : null
  } catch { return null }
}

// Copy a pre-lanes Practice save before its old slot can be reused by Play.
// A retired Practice slot ('null') must never resurrect an older checkpoint.
export function readRecentLiveMatch(learn = false): RecentLiveMatch | null {
  if (typeof window === 'undefined') return null
  try {
    const play = readSlot(RECENT_LIVE_MATCH_STORAGE_KEY)
    if (play?.learn && window.localStorage.getItem(PRACTICE_STORAGE_KEY) == null) {
      try {
        window.localStorage.setItem(PRACTICE_STORAGE_KEY, JSON.stringify(play))
        window.localStorage.setItem(RECENT_LIVE_MATCH_STORAGE_KEY, 'null')
      } catch { return learn ? play : null }
    }
    if (learn) return readSlot(PRACTICE_STORAGE_KEY)
    return play?.learn ? null : play
  } catch { return null }
}

export function savedMatch(id: string) {
  const practice = readRecentLiveMatch(true)
  if (practice?.matchId === id) return practice
  const play = readRecentLiveMatch()
  return play?.matchId === id ? play : null
}

export function persistRecentLiveMatch(recent: RecentLiveMatch) {
  try {
    window.localStorage.setItem(recent.learn ? PRACTICE_STORAGE_KEY : RECENT_LIVE_MATCH_STORAGE_KEY,
      JSON.stringify(sanitizeRecentLiveMatch(recent)))
  } catch { return }
}

export function hasClosedMatchSlot() {
  try {
    return window.localStorage.getItem(RECENT_LIVE_MATCH_STORAGE_KEY) === 'null' ||
      window.localStorage.getItem(PRACTICE_STORAGE_KEY) === 'null'
  } catch { return false }
}

export function clearRecentLiveMatch(learn = false) {
  try {
    window.localStorage.setItem(learn ? PRACTICE_STORAGE_KEY : RECENT_LIVE_MATCH_STORAGE_KEY, 'null')
  } catch { return }
}

export function formatRecentLiveMatchWhen(updatedAt: number, now = Date.now()) {
  const elapsedMs = Math.max(0, now - updatedAt)
  const elapsedMinutes = Math.floor(elapsedMs / 60_000)

  if (elapsedMinutes < 1) return 'just now'
  if (elapsedMinutes < 60) return `${elapsedMinutes} min ago`

  const elapsedHours = Math.floor(elapsedMinutes / 60)
  if (elapsedHours < 24) return `${elapsedHours} hr ago`

  const elapsedDays = Math.floor(elapsedHours / 24)
  return `${elapsedDays} day${elapsedDays === 1 ? '' : 's'} ago`
}

export function formatRecentLiveMatchDisplay(
  recent: RecentLiveMatch,
  now = Date.now(),
): RecentLiveMatchDisplay {
  return {
    opponent: recent.opponent,
    youScore: recent.youScore,
    themScore: recent.themScore,
    when: formatRecentLiveMatchWhen(recent.updatedAt, now),
    matchId: recent.matchId,
  }
}
