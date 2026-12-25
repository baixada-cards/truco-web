import assert from 'node:assert/strict'
import test from 'node:test'
import { allHands, formatRange, holdings, isDrill, matchingHands, parseRange, sampleHand, turnups } from './practice-drill.ts'
import { classOf } from './study-link.ts'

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
  for (const range of ['5c 5c ?', '4 3 ?', '3 2', '5 ? ?', '3 2 ? |', '', '4 4 4 4', '? ? mc', 'mc ? ? | '.repeat(36)]) {
    assert(!isDrill({ ...drill, range }))
  }
  assert(!isDrill({ ...drill, dealer: 'random' }))
  assert(!isDrill({ ...drill, vira: '7' }))
  assert(!isDrill({ ...drill, vira: '8' }))
})
