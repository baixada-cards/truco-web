import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { SessionPayload } from './session-api.ts'
import { SessionRequestError } from './session-error.ts'
import { startInSlot, withSavedPosition } from './live-match-slot.ts'
import {
  buildRecentLiveMatch,
  formatRecentLiveMatchDisplay,
  formatRecentOpponent,
  readRecentLiveMatch,
  sanitizeRecentLiveMatch,
} from './live-recent-match.ts'

function createSession(overrides: Partial<SessionPayload> = {}): SessionPayload {
  return {
    matchId: 'recent-match-1',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 1,
      score: { '0': 12, '1': 9 },
      winner: null,
      current_hand: null,
    },
    publicView: {
      score: { '0': 12, '1': 9 },
      winner: null,
      next_dealer: 1,
      current_player: null,
      hand_in_progress: false,
      hand: null,
    },
    playerView: {
      player: 0,
      score: { '0': 12, '1': 9 },
      winner: null,
      next_dealer: 1,
      current_player: null,
      hand_in_progress: false,
      hand: null,
    },
    legalActions: [],
    ...overrides,
  }
}

test('recent match summaries preserve opponent and player-relative score', () => {
  const recent = buildRecentLiveMatch(createSession(), 1_000_000)

  assert.deepEqual(recent, {
    matchId: 'recent-match-1',
    opponent: 'Heuristic · balanced',
    youScore: 12,
    themScore: 9,
    updatedAt: 1_000_000,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
  })
})

test('recent match summaries flip score from villain perspective', () => {
  const recent = buildRecentLiveMatch(
    createSession({
      humanPlayer: 1,
      botPlayer: 0,
      publicView: {
        score: { '0': 5, '1': 8 },
        winner: null,
        next_dealer: 0,
        current_player: 1,
        hand_in_progress: true,
        hand: null,
      },
    }),
    1_000_000,
  )

  assert.equal(recent?.youScore, 8)
  assert.equal(recent?.themScore, 5)
})

test('completed matches are not offered as recent matches to rejoin', () => {
  const recent = buildRecentLiveMatch(
    createSession({
      publicView: {
        score: { '0': 12, '1': 9 },
        winner: 0,
        next_dealer: 1,
        current_player: null,
        hand_in_progress: false,
        hand: null,
      },
    }),
  )

  assert.equal(recent, null)
})

test('recent match display formats elapsed time', () => {
  const recent = buildRecentLiveMatch(createSession(), 1_000_000)

  assert.deepEqual(
    recent && formatRecentLiveMatchDisplay(recent, 1_000_000 + 3 * 60_000),
    {
      opponent: 'Heuristic · balanced',
      youScore: 12,
      themScore: 9,
      when: '3 min ago',
      matchId: 'recent-match-1',
    },
  )
})

test('opponent labels prefer model names for model-backed bots', () => {
  assert.equal(
    formatRecentOpponent({
      botKind: 'openai',
      botProfile: null,
      botModel: 'gpt-test',
    }),
    'OpenAI · gpt-test',
  )
})

test('malformed recent match storage is ignored', () => {
  assert.equal(sanitizeRecentLiveMatch({ matchId: 'x' }), null)
  assert.equal(sanitizeRecentLiveMatch({
    matchId: 'x',
    opponent: 'Unknown',
    youScore: 1,
    themScore: 2,
    updatedAt: 1,
    botKind: 'bogus',
  }), null)
  assert.equal(sanitizeRecentLiveMatch(null), null)
})

test('Vega replaces stale opponent labels and retains practice mode and the checkpoint', () => {
  const recent = buildRecentLiveMatch(createSession())!
  assert.deepEqual(sanitizeRecentLiveMatch({ ...recent, learn: true, checkpoint: 'save' }), recent)
  const practice = { ...recent, opponent: 'The Solution', botKind: 'solver', learn: true, checkpoint: 'save' }
  assert.deepEqual(sanitizeRecentLiveMatch(practice), { ...practice, opponent: 'Vega' })
  assert.equal(sanitizeRecentLiveMatch({ ...practice, checkpoint: 'a'.repeat(65537) })?.checkpoint, undefined)
})

test('a lost cookie allows only a confirmed new start and keeps the old save until success', async t => {
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) } },
  })
  t.after(() => { Reflect.deleteProperty(globalThis, 'window') })
  const old = createSession({ botKind: 'solver', checkpoint: 'saved' })
  const drill = { vira: '4', range: 'mc ? ? | 3 2 ?', dealer: 1 as const }
  await startInSlot({ learn: true, practiceOpening: '11x3', drill }, async () => old)
  await withSavedPosition(old.matchId, async () => old, true)
  assert.equal(readRecentLiveMatch(true)?.practiceOpening, '11x3')
  assert.deepEqual(readRecentLiveMatch(true)?.drill, drill)
  const forbidden = new SessionRequestError('Wrong browser', 'MATCH_FORBIDDEN', 403)
  await assert.rejects(withSavedPosition(old.matchId, async () => { throw forbidden }, true), forbidden)
  await assert.rejects(startInSlot({ learn: true }, async () => assert.fail('unconfirmed start')), { code: 'MATCH_CHANGED' })

  const play = createSession({ matchId: 'play' })
  await startInSlot({}, async () => play)
  await withSavedPosition('play', async () => play)
  assert.equal(readRecentLiveMatch()?.matchId, 'play')
  await assert.rejects(startInSlot({ replaceMatchId: old.matchId }, async () => play), { code: 'MATCH_CHANGED' })
  const next = createSession({ matchId: 'next', botKind: 'solver', checkpoint: 'new' })
  const confirmed = { learn: true, requestId: 'start', replaceMatchId: old.matchId }
  const attempts: unknown[] = []
  await startInSlot(confirmed, async attempt => {
    attempts.push(attempt)
    assert.equal(readRecentLiveMatch(true)?.checkpoint, 'saved')
    if (attempt.replaceMatchId) throw forbidden
    return next
  })
  assert.deepEqual(attempts, [confirmed, { ...confirmed, replaceMatchId: undefined }])
  assert.equal(readRecentLiveMatch(true)?.checkpoint, 'new')
  assert.equal(readRecentLiveMatch(true)?.practiceOpening, undefined)
  await withSavedPosition(next.matchId, async () => ({
    ...next, publicView: { ...next.publicView, winner: 0 },
  }))
  assert.equal(readRecentLiveMatch(true), null)
  assert.equal(readRecentLiveMatch()?.matchId, 'play')
})

test('legacy Practice moves out of Play and cannot return after retirement', async t => {
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) } },
  })
  t.after(() => { Reflect.deleteProperty(globalThis, 'window') })
  const legacy = createSession({ botKind: 'solver' })
  storage.set('truco-live-recent-match-v1', JSON.stringify({
    ...buildRecentLiveMatch(legacy), learn: true, checkpoint: 'legacy',
  }))
  assert.equal(readRecentLiveMatch(), null)
  assert.equal(readRecentLiveMatch(true)?.checkpoint, 'legacy')
  await withSavedPosition(legacy.matchId, async () => ({
    ...legacy, publicView: { ...legacy.publicView, winner: 0 },
  }))
  assert.equal(readRecentLiveMatch(true), null)
  assert.equal(readRecentLiveMatch(), null)
})
