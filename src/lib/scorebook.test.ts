import assert from 'node:assert/strict'
import test from 'node:test'
import type { SessionPayload } from './session-api.ts'
import { countAction, emptyBehavior, makeScorebookMatch, scorebookOpponent, summarizeScorebook, visibleFrame, type Outcome, type ScorebookMatch, type ScorebookOpponent } from './scorebook.ts'

function match(opponent: ScorebookOpponent | null, outcome: Outcome | null, index: number): ScorebookMatch {
  return {
    version: 1, id: String(index), opponent, opponentVersion: opponent ? '1' : null,
    botKind: opponent === 'solver' ? 'solver' : 'heuristic', botProfile: null, humanPlayer: 0,
    source: opponent === 'solver' ? 'hosted' : 'local', score: outcome === 'win' ? [12, 5] : outcome === 'loss' ? [5, 12] : [3, 5],
    outcome, updatedAt: index, frameCount: 1, behavior: emptyBehavior(),
  }
}

test('persona results are chronological; incomplete and solver challenges do not change their win rate', () => {
  const summary = summarizeScorebook([
    match('bento', 'loss', 5), match('bento', 'win', 2), match('bento', 'win', 4),
    match('bento', null, 6), match('bento', 'win', 3), match('bento', 'loss', 1),
    match('zeca', 'win', 7), match('solver', 'loss', 8), match(null, 'loss', 9),
  ])
  const bento = summary.opponents.bento
  assert.deepEqual(bento.lastFive, ['loss', 'win', 'win', 'win', 'loss'])
  assert.equal(bento.bestWinStreak, 3)
  assert.deepEqual(bento.currentStreak, { outcome: 'loss', count: 1 })
  assert.equal(summary.overall.wins, 4)
  assert.equal(summary.overall.losses, 2)
  assert.equal(summary.overall.winRate, 4 / 6)
  assert.equal(summary.opponents.solver.winRate, 0)
  assert.equal(summary.opponents.helena.winRate, null)
})

test('rolling chart drops results older than its last ten completed matches', () => {
  const results = Array.from({ length: 11 }, (_, index) => match('bento', index === 0 ? 'loss' : 'win', index))
  const { rolling, bestWinStreak } = summarizeScorebook(results).opponents.bento
  assert.equal(rolling[0].rate, 0)
  assert.equal(rolling[9].rate, .9)
  assert.equal(rolling[10].rate, 1)
  assert.equal(bestWinStreak, 10)
})

test('legacy bot kinds remain separate and recorded actions capture only aggregate behavior', () => {
  assert.equal(scorebookOpponent('heuristic'), null)
  assert.equal(scorebookOpponent('bento'), 'bento')
  let behavior = emptyBehavior()
  behavior = countAction(behavior, { type: 'raise', to: 3 })
  behavior = countAction(behavior, { type: 'raise', to: 6 })
  behavior = countAction(behavior, { type: 'accept_raise' })
  behavior = countAction(behavior, { type: 'fold' })
  behavior = countAction(behavior, { type: 'play_face_down', card_id: 'private-id' })
  behavior = countAction(behavior, { type: 'play_face_up', card_id: 'other-id' })
  assert.deepEqual(behavior, { actions: 6, trucoCalls: 1, raises: 2, accepted: 1, folded: 1, hiddenPlays: 1, cardsPlayed: 2 })
})

test('hosted summary and visible replay omit private card identities, metadata, and model details', () => {
  const session = {
    matchId: 'hosted', botKind: 'solver', humanPlayer: 1, botPlayer: 0, botProfile: null,
    botModel: 'private-model', playerView: { hand: ['private-hand'] },
    state: { current_hand: { state: { hand_value: 3, turnup: { rank: 'K', suit: 'SPADES', id: 'private-turnup-id' },
      completed_rounds: [{ plays: [
        { player: 0, visibility: 'down', card: { rank: 'A', suit: 'CLUBS', id: 'private-hidden-card' } },
        { player: 1, visibility: 'up', card: { rank: '7', suit: 'HEARTS', id: 'private-play-id' } },
      ] }], current_round: { plays: [] } } } },
    publicView: { score: { 0: 10, 1: 12 }, winner: 1 },
  } as unknown as SessionPayload
  const action = { type: 'play_face_down', card_id: 'private-action-id' } as const
  const frame = visibleFrame(session, action)
  const record = makeScorebookMatch(session, 'hosted', 10, 1, undefined, action)
  assert.deepEqual(record.score, [12, 10])
  assert.equal(record.outcome, 'win')
  assert.equal(record.behavior.hiddenPlays, 1)
  assert.deepEqual(frame.rounds[0][0], { player: 0, visibility: 'down', card: undefined })
  assert.deepEqual(frame.rounds[0][1].card, { rank: '7', suit: 'HEARTS' })
  assert.doesNotMatch(JSON.stringify([record, frame]), /private-/)
})
