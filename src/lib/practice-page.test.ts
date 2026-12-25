import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readPosition } from '../server/practice-grid.ts'
import { elevenPins } from './practice-pins.ts'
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
  assert.equal(packetSource({ ...point, band: { ...point.band, score: [9, 10] } }), undefined)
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

test('all 225 profiles route both windows, transposing only when required', () => {
  const seen = new Set()
  for (let a = 0; a <= 11; a++) for (let b = 0; b <= 11; b++) {
    for (const dealer of [0, 1]) for (let tc = 0; tc < 9; tc++) {
      const band: Position['band'] = { score: [a, b], dealer, tc }
      const gated = (a === 11) !== (b === 11)
      const histories = [[], gated ? [33, 8, 4, 7] : [8, 4, 7]]
      for (const history of histories) {
        const source = packetSource({ ...point, band, history })
        if (a !== 11 && b !== 11 && !(a === 10 && b === 10)) {
          assert.equal(source, undefined)
          continue
        }
        assert(source)
        const name = a === 10 && b === 10 ? '10x10-tc' + tc + '-d0'
          : '11x' + Math.min(a, b) + '-tc' + tc + '-d' + (b === 11 && a !== 11 ? 1 - dealer : dealer)
        assert.equal(source.file, name + (history.length ? '-deep.json.gz' : '.json'))
        seen.add(source.sha256)
      }
    }
  }
  assert.equal(seen.size, 450)
  const band: Position['band'] = { score: [11, 10], dealer: 1, tc: 0 }
  assert.equal(packetSource({ ...point, band, history: [0, 1, 2, 3] }), undefined)
  assert.equal(packetSource({ ...point, band, history: [33, 0, 1, 2, 3] }), undefined)
})

test('indexed reads expose just the requested public position and reject invalid input', async t => {
  const root = await mkdtemp(join(tmpdir(), 'practice-grid-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const hash = elevenPins['11x10-tc0-d1'][1]
  const index = Buffer.from(JSON.stringify({ '1-33-8-4-26': [3, 2], '0-33-8-4': [0, 3] }))
  const size = Buffer.alloc(4)
  size.writeUInt32LE(index.length)
  const path = join(root, hash + '.pack')
  await writeFile(path, Buffer.concat([size, index, Buffer.from('abcde')]))
  assert.equal((await readPosition(root, hash, '1-33-8-4-26.bin'))?.toString(), 'de')
  assert.equal((await readPosition(root, hash, '0-33-8-4.bin'))?.toString(), 'abc')
  for (const key of ['0.bin', '../abc.bin', '1-33-8-4-18.bin', '1-33-8-4-26.bin/..']) {
    assert.equal(await readPosition(root, hash, key), null)
  }
  assert.equal(await readPosition(root, '../other', '0.bin'), null)
  await writeFile(path, size)
  await assert.rejects(readPosition(root, hash, '0-33-8-4.bin'), /Truncated/)
})
