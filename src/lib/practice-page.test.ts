import assert from 'node:assert/strict'
import test from 'node:test'
import { packetPath, packetSource, publicKey, selectEvidence, type Packet, type Position } from './practice-page.ts'
import { practiceRelease, sources } from './practice-source.ts'
import { evaluate, focusDecision, retryComparison, type Decision } from './practice-review.ts'
import type { ChartRow } from './study-data.ts'

const point: Position = {
  band: { score: [10, 10], dealer: 0, tc: 0 }, hand: [8, 7, 5], dealer: false, vira: '4', history: [18, 4], playCount: 2,
}
const item: Decision = { point, action: 'play_face_up', id: 1, trick: 1, code: 7, analysis: 'pending' }
const row: ChartRow = { hand: [8, 7, 5], w: 1, actions: [
  { c: 7, p: .25, q: .21 }, { c: 8, p: .75, q: .2101 }, { c: 27, p: 0, q: .01 },
] }
const page: Packet = { key: '0-26-4', source: sources[0][0].sha256, threshold: 5, residue: .01,
  nodes: [[[17, 4], [row]], [[18, 4], [{ ...row, hand: [7, 6, 5] }, row]]] }

test('routing conceals the hand and face-down identities but selection is exact', () => {
  for (let c = 13; c <= 26; c++) {
    assert.equal(publicKey(false, [c, 4]), '0-26-4')
  }
  assert.equal(packetPath(0, publicKey(false, point.history)), '/practice/v1/' + practiceRelease + '/0/0-26-4.bin')
  assert.equal(selectEvidence(page, point)?.row, row)
  assert.equal(selectEvidence(page, { ...point, history: [26, 4] }), null)
  assert.equal(selectEvidence(page, { ...point, hand: [9, 8, 7] }), null)
  assert.throws(() => selectEvidence(page, { ...point, dealer: true }))
  assert.throws(() => selectEvidence(page, { ...point, band: { ...point.band, tc: 1 } }))
  assert.throws(() => selectEvidence({ ...page, source: sources[0][1].sha256 }, point))
  assert.throws(() => selectEvidence({ ...page, nodes: [[point.history, [row, row]]] }, point))
})

test('windows use the reviewed sources only at the supported score and depth', () => {
  for (let tc = 0; tc < 9; tc++) {
    const p = { ...point, band: { ...point.band, tc } }
    assert.equal(packetSource(p), sources[tc][0])
    assert.equal(packetSource({ ...p, history: [8, 4, 5] }), sources[tc][1])
    assert.equal(packetSource({ ...p, history: [8, 4, 5, 2] }), undefined)
  }
  assert.equal(packetSource({ ...point, band: { ...point.band, score: [11, 10] } }), undefined)
})

test('offline comparisons keep the exact mix and distinguish a loss, a suspect row and a missing action', () => {
  const evidence = selectEvidence(page, point)!
  const mix = evaluate(item, evidence)
  const loss = evaluate({ ...item, code: 27 }, evidence)
  assert.deepEqual(mix.analysis, { kind: 'mix', frequency: .25, win: 60.5 })
  assert.deepEqual(JSON.parse(JSON.stringify(mix.evidence)), evidence)
  assert.equal(typeof loss.analysis === 'object' && loss.analysis.kind, 'loss')
  assert.equal(focusDecision([mix, loss]), 1)
  assert.equal(evaluate(item, { ...evidence, row: { ...row, w: 0 } }).analysis, 'uncertain')
  assert.equal(evaluate({ ...item, code: 32 }, evidence).analysis, 'missing')
})

test('retry cannot apply a new release to an archived decision', async () => {
  await retryComparison({ ...item, analysis: 'unavailable', packetRelease: 'earlier' }, () => assert.fail())
})
