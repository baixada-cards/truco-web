import assert from 'node:assert/strict'
import test from 'node:test'
import { allHands, formatRange, holdings, isDrill, matchingHands, parseRange, sampleHand, turnups } from './practice-drill.ts'
import { classOf } from './study-link.ts'
import { practiceMistakes } from './practice-mistakes.ts'
import type { Decision } from './practice-review.ts'
import type { ScorebookMatch } from './scorebook.ts'
import { checkedSetup } from './vega/setup.ts'

test('every concrete three-card deal is counted once under all ten vira ranks', () => {
  for (const { rank, tc } of turnups) {
    const deck = turnups.flatMap(r => ['HEARTS', 'DIAMONDS', 'SPADES', 'CLUBS']
      .filter(s => !(s === 'HEARTS' && r.rank === rank)).map(suit => classOf({ rank: r.rank, suit }, rank)))
    const expected = new Map<string, number>()
    for (let i = 0; i < 39; i++) for (let j = 0; j < i; j++) for (let k = 0; k < j; k++) {
      const key = [deck[i], deck[j], deck[k]].sort((a,b) => b-a).join()
      expected.set(key, (expected.get(key) ?? 0) + 1)
    }
    assert.deepEqual(new Map(holdings(tc).map(h => [h.hand.join(), h.copies])), expected)
    assert.equal(matchingHands(tc, parseRange(allHands, rank)!).count, 9139)
  }
})

test('a pinned range draws different hands, with exact weights even for overlapping patterns', () => {
  const drill = { vira: '4', range: 'mc ? ? | ? 3 ? | 5c 3 2', dealer: 1 as const }
  const range = parseRange(drill.range, drill.vira)!
  assert.equal(formatRange(range, '4'), '5c ? ? | ? 3 ? | 5c 3 2')
  const { choices, count } = matchingHands(0, range)
  assert.equal(matchingHands(0, [range[0]]).count, 703)
  assert.equal(count, matchingHands(0, range.slice(0, 2)).count)
  assert(choices.length > 1)
  let offset = 0
  for (const { hand, copies } of choices) {
    assert(hand[0] === 12 || hand[1] === 8)
    for (const n of [offset, offset + copies - 1]) assert.deepEqual(sampleHand(drill, () => n), hand)
    offset += copies
  }
  assert.equal(offset, count)
})

test('reject illegal or out of order cards, bad settings and empty alternatives', () => {
  const drill = { vira: '4', range: '5c 3 ?', dealer: 1 }
  assert(isDrill(drill))
  assert(isDrill({ ...drill, mistakes: true }))
  assert(!isDrill({ ...drill, mistakes: 'true' }))
  for (const range of ['5c 5c ?', '4 3 ?', '3 2', '5 ? ?', '3 2 ? |', '', '4 4 4 4', '? ? mc', 'mc ? ? | '.repeat(36)]) {
    assert(!isDrill({ ...drill, range }))
  }
  assert(!isDrill({ ...drill, dealer: 'random' }))
  assert(!isDrill({ ...drill, vira: '7' }))
  assert(!isDrill({ ...drill, vira: '8' }))
})

test('mistake drills restore the viewer’s decision and keep the opponent’s hidden card unknown', () => {
  const item: Decision = {
    id: 1, trick: 2, code: 8, action: 'play_face_up',
    point: { band: { score: [3, 8], dealer: 1, tc: 0 }, dealer: true, vira: '4',
      hand: [8, 1, 0], history: [2, 1, 26], playCount: 3 },
    analysis: { kind: 'loss', loss: 4, frequency: 0, win: 45 },
    evidence: { release: 'v', threshold: 0, row: { hand: [8, 1, 0], w: 1, actions: [] } },
  }
  const match = {
    practice: true, opponentVersion: 'v', reviews: [{
      id: 'example', version: 1, gradeVersion: 1, score: [8, 3], decisions: [item, item],
    }],
  } as ScorebookMatch
  const queue = practiceMistakes([match], 'v')
  assert.equal(queue.length, 1)
  const { setup } = queue[0]
  assert.equal(setup.score, '8x3')
  assert.deepEqual(setup.drill, { dealer: 0, vira: '4', range: '3 6 4', history: '7 6 / ?*' })
  const replay = checkedSetup(setup)!
  assert.deepEqual(replay.line, [2, 1, 26])
  assert.deepEqual(replay.steps.map(step => step.seat), [1, 0, 1])
  assert.deepEqual(replay.deal()[1][0].map(card => classOf(card, '4')), [0, 1, 8])
  assert.deepEqual(practiceMistakes([match], 'other'), [])
  match.reviews![0].decisions = [
    { ...item, analysis: 'offPath' },
    { ...item, proof: { offPath: true } },
    { ...item, translation: 'counter' },
    { ...item, analysis: { kind: 'conditional', loss: 3, win: 20 } },
    { ...item, analysis: { kind: 'recovered', loss: 0.99, win: 20 } },
    { ...item, point: { ...item.point!, history: [2, 1, 16] } },
  ]
  assert.deepEqual(practiceMistakes([match], 'v'), [])
  match.reviews![0].decisions = [item]
  delete match.reviews![0].gradeVersion
  assert.deepEqual(practiceMistakes([match], 'v'), [])
})

test('only compatible report losses enter the queue, with the largest loss first', () => {
  const move = {
    hand: 1, number: 1, code: 31, alternatives: [32], cost: 1, conditional: false,
    spot: { score: [0, 0], dealer: 1, vira: '6', text: '0x0 v6 pe![7c 7h a] : r', openingOnly: false },
  }
  const later = { ...move, cost: 2, spot: { ...move.spot, text: '0x0 v6 pe![7c 7h 2] : r' } }
  const match = { report: { version: 1, release: 'v', moves: [
    move, later, { ...move, cost: 9, conditional: true }, { ...move, cost: 8, proof: { offPath: true } },
    { ...move, cost: 0.99, spot: { ...move.spot, text: '0x0 v6 pe![7c 7h 3] : r' } },
    { ...move, cost: 6, spot: { ...move.spot, text: '0x0 v6 pe![7c 7h a]' } },
  ] } } as unknown as ScorebookMatch
  assert.deepEqual(practiceMistakes([match], 'v').map(item => item.setup.drill.range), ['7c 7h 2', '7c 7h a'])
  assert.deepEqual(practiceMistakes([match], 'other'), [])
})
