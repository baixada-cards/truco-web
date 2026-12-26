import { handEntry, handList, handHref, recording } from './hand-history.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import type { ChartDoc, ChartRow } from './study-data.ts'

import {
  buildStudySpotString,
  cardTokenFor,
  classOf,
  manilhaRankFor,
  studySpotAvailability,
  studySpotSolved,
} from './study-link.ts'
import { actionCode, grade, matchesBand, position, reviewSpot } from './learn.ts'
import type { SessionPayload } from './session-api.ts'

function card(rank: string, suit = 'CLUBS') {
  return { id: `${rank}-${suit}`, rank, suit }
}

/** minimal live session: seat 1 deals (pé), human sits at seat 0 (mão) */
function session(over: {
  dealer?: 0 | 1
  humanPlayer?: 0 | 1
  score?: { '0': number; '1': number }
  turnupRank?: string
  handValue?: number
  completed?: Array<Array<{ player: 0 | 1; visibility: 'up' | 'down'; card: ReturnType<typeof card> }>>
  current?: Array<{ player: 0 | 1; visibility: 'up' | 'down'; card: ReturnType<typeof card> }>
  remaining?: Array<ReturnType<typeof card>>
  pendingRaise?: unknown
}): SessionPayload {
  const dealer = over.dealer ?? 1
  return {
    matchId: 'm',
    humanPlayer: over.humanPlayer ?? 0,
    botPlayer: over.humanPlayer === 1 ? 0 : 1,
    botKind: null,
    botProfile: null,
    botModel: null,
    state: {
      next_dealer: dealer,
      score: over.score ?? { '0': 11, '1': 10 },
      winner: null,
      current_hand: {
        state: {
          dealer,
          next_player: 0,
          score: over.score ?? { '0': 11, '1': 10 },
          hand_value: over.handValue ?? 3,
          turnup: { rank: over.turnupRank ?? '4', suit: 'HEARTS' },
          completed_rounds: (over.completed ?? []).map((plays) => ({
            leader: plays[0]?.player ?? 0,
            winner: null,
            plays,
          })),
          current_round: { leader: 0, plays: over.current ?? [] },
          pending_raise: (over.pendingRaise ?? null) as never,
          pending_decision: null as never,
        },
        hand_winner: null,
        match_winner: null,
      },
    },
    publicView: {
      score: over.score ?? { '0': 11, '1': 10 },
      winner: null,
      next_dealer: dealer,
      current_player: 0,
      hand_in_progress: true,
      hand: null,
    },
    playerView: {
      player: over.humanPlayer ?? 0,
      score: over.score ?? { '0': 11, '1': 10 },
      winner: null,
      next_dealer: dealer,
      current_player: 0,
      hand: { hand: over.remaining ?? [] },
    } as never,
    legalActions: [],
  } as SessionPayload
}

test('card mapping: manilhas by suit, plain ranks by ladder, vira wrap', () => {
  assert.equal(manilhaRankFor('4'), '5')
  assert.equal(manilhaRankFor('3'), '4')
  assert.equal(cardTokenFor({ rank: '5', suit: 'CLUBS' }, '4'), '5c')
  assert.equal(cardTokenFor({ rank: 'K', suit: 'CLUBS' }, '4'), 'k')
  assert.equal(classOf({ rank: '5', suit: 'CLUBS' }, '4'), 12)
  assert.equal(classOf({ rank: '3', suit: 'HEARTS' }, '4'), 8)
  assert.equal(classOf({ rank: '4', suit: 'HEARTS' }, '4'), 0)
})

test('buildStudySpotString: full hand, plays in table order, role scores', () => {
  // human is mão (seat 0), dealer seat 1; mão led the 4, pé answered the 4
  const s = session({
    completed: [],
    current: [
      { player: 0, visibility: 'up', card: card('4', 'SPADES') },
      { player: 1, visibility: 'up', card: card('4', 'DIAMONDS') },
    ],
    remaining: [card('5', 'DIAMONDS'), card('6', 'HEARTS')],
  })
  const spot = buildStudySpotString(s)
  assert.ok(spot.ok)
  assert.equal(spot.text, '11x10 v4 mao![5d 6 4] : 4 4')
})

test('buildStudySpotString: face-down plays keep the * marker', () => {
  const s = session({
    current: [{ player: 0, visibility: 'down', card: card('6', 'HEARTS') }],
    remaining: [card('3', 'CLUBS'), card('2', 'CLUBS')],
  })
  const spot = buildStudySpotString(s)
  assert.ok(spot.ok)
  assert.equal(spot.text, '11x10 v4 mao![3 2 6] : 6*')
})

test('a local opponent discard cannot put its hidden rank in the Lab URL', () => {
  const s = session({
    completed: [[
      { player: 0, visibility: 'up', card: card('4') },
      { player: 1, visibility: 'down', card: card('5') },
    ]],
    remaining: [card('3'), card('2')],
  })
  const spot = buildStudySpotString(s)
  assert.ok(!spot.ok)
  assert.equal(spot.code, 'hidden-card')
})

test('buildStudySpotString: resolved raises refuse honestly', () => {
  const s = session({ score: { '0': 10, '1': 10 }, handValue: 3 })
  const spot = buildStudySpotString(s)
  assert.ok(!spot.ok)
  assert.match((spot as { reason: string }).reason, /raised/)
})

test('buildStudySpotString: a pending first raise serializes as r', () => {
  const s = session({
    score: { '0': 10, '1': 10 },
    handValue: 1,
    current: [{ player: 0, visibility: 'up', card: card('4', 'SPADES') }],
    remaining: [card('3', 'CLUBS'), card('2', 'CLUBS')],
    pendingRaise: { raised_by: 1, to: 3, previous_value: 1 },
  })
  const spot = buildStudySpotString(s)
  assert.ok(spot.ok)
  assert.equal(spot.text, '10x10 v4 mao![3 2 4] : 4 r')
  // a pending re-raise over an already-resolved raise still refuses
  const reraise = session({
    score: { '0': 10, '1': 10 },
    handValue: 3,
    pendingRaise: { raised_by: 1, to: 6, previous_value: 3 },
  })
  assert.ok(!buildStudySpotString(reraise).ok)
})

test('studySpotSolved: role scores + vira against the manifest', () => {
  const manifest = {
    spots: [
      { score: [11, 10] as [number, number], tc: 0, dealer: 1 }, // mão 11 × pé 10
    ],
  }
  const solved = buildStudySpotString(
    session({ dealer: 1, score: { '0': 11, '1': 10 }, remaining: [] }),
  )
  assert.ok(solved.ok)
  assert.equal(studySpotSolved(manifest, solved), true)
  const other = buildStudySpotString(
    session({ dealer: 1, score: { '0': 9, '1': 10 }, handValue: 1, remaining: [] }),
  )
  assert.ok(other.ok)
  assert.equal(studySpotSolved(manifest, other), false)
})

test('studySpotAvailability distinguishes vira gaps from unsolved scores', () => {
  // Manifest ships only turn-up class 0 (vira = 4) at 11 × 10, mirroring the
  // local build where a Jack vira (class 5) is a data gap, not an unsolved score.
  const manifest = {
    spots: [{ score: [11, 10] as [number, number], tc: 0, dealer: 1 }],
  }
  const base = { dealer: 1 as const, score: { '0': 11, '1': 10 }, remaining: [] }

  const tc0 = buildStudySpotString(session({ ...base, turnupRank: '4' }))
  assert.ok(tc0.ok)
  assert.equal(studySpotAvailability(manifest, tc0), 'available')

  // Jack vira: same 11 × 10 score, but the class isn't shipped here.
  const jack = buildStudySpotString(session({ ...base, turnupRank: 'J' }))
  assert.ok(jack.ok)
  assert.equal(studySpotAvailability(manifest, jack), 'vira-unavailable')
  assert.equal(studySpotSolved(manifest, jack), false)

  // A score with no chart at all.
  const unsolved = buildStudySpotString(
    session({ dealer: 1, score: { '0': 9, '1': 10 }, handValue: 1, remaining: [] }),
  )
  assert.ok(unsolved.ok)
  assert.equal(studySpotAvailability(manifest, unsolved), 'score-unsolved')
})

test('Learn uses the original hand, hides opponent discards and maps scores by role', () => {
  const snapshot = session({
    remaining: [card('3'), card('5')],
    completed: [[
      { player: 0, visibility: 'down', card: card('4') },
      { player: 1, visibility: 'down', card: card('7') },
    ]],
  })
  const before = position(snapshot)!
  assert.deepEqual(before.history, [33, 13, 26])
  assert.equal(reviewSpot(before), undefined)
  assert.match(reviewSpot(before, true)!, /\?\*$/)
  assert.deepEqual(before.hand, [12, 8, 0])
  snapshot.state.current_hand!.state.completed_rounds[0].plays[1].card = card('A')
  assert.deepEqual(position(snapshot), before)
  assert.equal(matchesBand(before.band, { score: [10,11], dealer: 0, tc: 0 }), true)
  assert.equal(matchesBand(before.band, { score: [10,11], dealer: 1, tc: 0 }), false)
  assert.equal(actionCode(snapshot, { type: 'play_face_down', card_id: '5-CLUBS' }), 25)
  assert.equal(actionCode(snapshot, { type: 'concede_hand' }), undefined)
})

test('Learn requires the actual raise location and treats pending eleven as a decision', () => {
  const snapshot = session({ score: { 0: 10, 1: 10 }, handValue: 3, remaining: [card('4'), card('5'), card('6')],
    current: [{ player: 1, visibility: 'up', card: card('7') }] })
  assert.equal(position(snapshot), undefined)
  assert.deepEqual(position(snapshot, 0)?.history, [27, 31, 2])
  assert.deepEqual(position(snapshot, 1)?.history, [2, 27, 31])
  const eleven = session({ remaining: [card('4'), card('5'), card('6')] })
  eleven.state.current_hand!.state.pending_decision = { type: 'mao_de_onze', player: 0 }
  assert.deepEqual(position(eleven)?.history, [])
})

test('Learn measures actor match win probability, independently of frequency', () => {
  const row = { hand: [2,1,0] as [number,number,number], w: 1, actions: [
    { c: 0, p: 0.01, q: -0.25 }, { c: 1, p: 0.99, q: -0.25 }, { c: 2, p: 0, q: -0.75 },
  ] }
  assert.deepEqual(grade(row, 0, 1), { kind: 'mix' })
  assert.deepEqual(grade(row, 2, 1), { kind: 'loss', loss: 25 })
  assert.equal(grade(row, 27, 1), undefined)
  assert.equal(grade({ ...row, w: 0 }, 0, 1), undefined)
  row.actions[0].q = NaN
  assert.equal(grade(row, 0, 1), undefined)
})

test('Learn opens 11–11 at three with no imaginary raise and preserves the actual turn-up', () => {
  const hand = session({ score: { 0: 11, 1: 11 }, turnupRank: '4', handValue: 3,
    remaining: [card('5', 'HEARTS'), card('3'), card('4')] })
  const point = position(hand)!
  assert.deepEqual(point.history, [])
  assert.equal(reviewSpot(point), '11x11 v4 mao[5h 3 4]')
})

test('Learn excludes an unreliable published eleven opening and malformed values', () => {
  // 20260717-full-225-v1, 11x10-tc8-d1, 3 / J / Q, player 0 to act.
  const row = { hand: [8,4,3] as [number,number,number], w: 0.005252, actions: [
    { c: 33, p: 0.003424, q: 0.1338 }, { c: 34, p: 0.996576, q: 0.1063 },
  ] }
  assert.equal(grade(row, 33, 5), undefined)
  assert.equal(grade(row, 34, 5), undefined)
  row.actions[0].p = 1
  row.actions[1].p = 0
  const verdict = grade(row, 34, 5)
  assert.ok(verdict?.kind === 'loss' && Math.abs(verdict.loss - 1.375) < 1e-10)
  assert.equal(grade({ ...row, br: { gap: 0.0381, br_value: 0.1445, eq_value: 0.1064, weight: row.w } }, 34, 5), undefined)
  assert.equal(grade({ ...row, w: Infinity }, 33, 5), undefined)
  assert.equal(grade(row, 33, NaN), undefined)
  row.actions[1].c = 33
  assert.equal(grade(row, 33, 5), undefined)
})


test('Practice separates supported plays, residue and clear deviations on published 11–11 hands', () => {
  const data = JSON.parse(gunzipSync(readFileSync(new URL('../guide/fixtures/study-guide-data.json.gz', import.meta.url))).toString())
  const chart: ChartDoc = data.docs['11x11-tc0-d0.json']
  const cert = chart.certificate!
  const at = (hand: string, code: number) => grade(
    chart.nodes[0].rows.find(row => row.hand.join() === hand)!, code, cert.assert_qgap_pp, cert.purify_max_prob,
  )
  // 74.5109% vs 25.2705%, separated by 0.02 pp. The 0.2185% tail is inconclusive.
  assert.deepEqual(at('11,10,5', 11), { kind: 'mix' })
  assert.deepEqual(at('11,10,5', 10), { kind: 'mix' })
  assert.equal(at('11,10,5', 5), undefined)
  assert.deepEqual(at('10,8,2', 8), { kind: 'mix' })
  assert.deepEqual(at('11,8,0', 0), { kind: 'best' })
  assert.equal(at('11,8,0', 8), undefined)
  const missed = at('11,8,0', 11)
  assert.ok(missed?.kind === 'loss' && Math.abs(missed.loss - 10.62) < 1e-9)
})

test('Practice never charges positive probability or treats weak evidence as a free play', () => {
  const row: ChartRow = { hand: [6,2,0], w: 1, actions: [
    { c: 0, p: .25, q: .20 }, { c: 2, p: .75, q: .22 }, { c: 6, p: 0, q: .21 },
  ] }
  assert.deepEqual(grade(row, 0, 1), { kind: 'mix' })
  assert.equal(grade(row, 6, 1), undefined)
  assert.equal(grade(row, 0, 1, .3), undefined)
  assert.equal(grade({ ...row, own_reach: 0 }, 0, 1), undefined)
  assert.equal(grade({ ...row, actions: [{ c: 0, p: 1, q: .2 }] }, 0, 1), undefined)
  row.actions[0].q = .18
  assert.equal(grade(row, 0, 1), undefined)
  assert.equal(grade(row, 2, 1), undefined)
})

test('history never exports the opponent holding, a hidden rank or the final reveal', () => {
  const deal = session({ score: { 0: 0, 1: 0 }, handValue: 1, remaining: [card('3'), card('2'), card('A')] })
  const plays = [{ player: 0 as const, visibility: 'up' as const, card: card('A') },
    { player: 1 as const, visibility: 'down' as const, card: card('5') }]
  const hidden = session({ score: deal.state.score, handValue: 1, current: plays, remaining: [card('3'), card('2')] })
  const first = handEntry(hidden)!
  assert.equal(first.text, '0x0 v4 mao![3 2 a]')
  plays[1].card = card('6')
  assert.deepEqual(handEntry(hidden), first)
  const next = session({ score: { 0: 11, 1: 11 }, dealer: 0, remaining: [card('3'), card('2'), card('7')] })
  const history = handList([
    { score: deal.state.score, rounds: [], study: handEntry(deal), inProgress: true },
    { score: deal.state.score, rounds: [plays], study: first, inProgress: true },
    { score: next.state.score, rounds: [plays], inProgress: false },
  ], next)
  assert.deepEqual(history, [first, handEntry(next)])
  assert.equal(recording(first.text)?.ranks.join(), '3,2,A')
  assert.match(handHref('en', history[1]), /&seat=0$/)
})

test('hand history includes only plays already face up and the human draft', () => {
  const s = session({ dealer: 0, handValue: 1, score: { 0: 2, 1: 4 },
    current: [{ player: 1, visibility: 'up', card: card('5') }], remaining: [card('A'), card('Q'), card('7')] })
  assert.equal(handEntry(s)?.text, '4x2 v4 pe![a q 7] : 5c')
  assert.equal(recording(handEntry(s)!.text)?.steps[0].code, 12)
})

test('a first ace at eleven survives the Lab acceptance token', () => {
  const s = session({ current: [{ player: 0, visibility: 'up', card: card('A') }], remaining: [card('2'), card('3')] })
  assert.deepEqual(recording(handEntry(s)!.text)?.steps.map(step => step.code), [33, 6])
})
