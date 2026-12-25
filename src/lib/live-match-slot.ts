import { buildRecentLiveMatch, clearRecentLiveMatch, hasClosedMatchSlot, persistRecentLiveMatch, readRecentLiveMatch, savedMatch } from './live-recent-match.ts'
import type { Drill } from './practice-drill.ts'
import type { SessionPayload } from './session-api.ts'
import { SessionRequestError } from './session-error.ts'

// Serialize the check and publication, including across tabs. IndexedDB
// separately compares revisions when a local engine operation commits.
async function exclusive<T>(run: () => Promise<T>) {
  return typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('truco-match', run) : run()
}

const changed = () => new SessionRequestError('Match changed in another tab', 'MATCH_CHANGED', 409)

type PracticeOptions = { learn?: boolean; practiceOpening?: string; drill?: Drill }

function publish(session: SessionPayload, { learn, practiceOpening, drill }: PracticeOptions = {}) {
  const recent = buildRecentLiveMatch(session)
  if (recent) {
    persistRecentLiveMatch({ ...recent, learn, practiceOpening, drill, checkpoint: session.checkpoint })
  } else if (readRecentLiveMatch(learn)?.matchId === session.matchId) {
    clearRecentLiveMatch(learn)
  }
}

export function startInSlot<O extends PracticeOptions & { replaceMatchId?: string }, T extends SessionPayload>(
  options: O,
  create: (attempt: O) => Promise<T>,
) {
  return exclusive(async () => {
    const before = readRecentLiveMatch(options.learn)
    if (before && before.matchId !== options.replaceMatchId) throw changed()
    if (options.replaceMatchId && savedMatch(options.replaceMatchId) && !before) throw changed()
    let session: T
    try {
      session = await create(options)
    } catch (error) {
      // The confirmed predecessor may be gone or owned by a lost cookie.
      // In either case start a new game without touching that server match.
      if (!before || !(error instanceof SessionRequestError)) throw error
      const lostOwner = before.checkpoint && error.code === 'MATCH_FORBIDDEN'
      if (!lostOwner && !['MATCH_EXPIRED', 'MATCH_NOT_FOUND'].includes(error.code ?? '')) throw error
      session = await create({ ...options, replaceMatchId: undefined })
    }
    if (before && session.publicView.winner != null) clearRecentLiveMatch(options.learn)
    publish(session, options)
    return session
  })
}

export function withSavedPosition(
  id: string, load: (checkpoint?: string) => Promise<SessionPayload>, readOnly = false,
) {
  return exclusive(async () => {
    const current = savedMatch(id)
    const occupied = !current && (readRecentLiveMatch() || readRecentLiveMatch(true) || hasClosedMatchSlot())
    if (!readOnly && occupied) throw changed()
    let session: SessionPayload
    try {
      session = await load(current?.checkpoint)
    } catch (error) {
      // A different revision may still be able to open this save. Only a
      // successful replacement, completion or explicit deletion retires it.
      if (readOnly && current && !current.checkpoint && error instanceof SessionRequestError &&
        ['MATCH_NOT_FOUND', 'MATCH_EXPIRED', 'MATCH_FORBIDDEN'].includes(error.code ?? '')) {
        clearRecentLiveMatch(current.learn)
      }
      throw error
    }
    if (session.publicView.winner == null && occupied) {
      throw new SessionRequestError('Another match is in progress', 'MATCH_NOT_FOUND', 404)
    }
    publish(session, current ?? undefined)
    return session
  })
}

export function unlockPractice(id: string) {
  return exclusive(async () => {
    const current = readRecentLiveMatch(true)
    if (!current?.drill || current.matchId !== id) throw changed()
    persistRecentLiveMatch({ ...current, drill: undefined })
  })
}
