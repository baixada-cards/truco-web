// node scripts/pack-practice.mjs <manifest URL or local path> <empty output directory> [tc ...]
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { grade } from '../src/lib/learn.ts'
import { packetPath, publicKey, selectEvidence } from '../src/lib/practice-page.ts'
import { sources, practiceRelease } from '../src/lib/practice-source.ts'

const [manifest, output, ...selection] = process.argv.slice(2)
assert(output, 'Supply a manifest and an output directory')
const base = new URL(manifest, pathToFileURL(resolve('.') + '/'))
const classes = selection.length ? selection.map(Number) : sources.map((_, i) => i)
let rows = 0, actions = 0, pages = 0, largest = 0, size = 0

async function load(url) {
  if (url.protocol === 'file:') return readFile(url)
  assert.equal(url.protocol, 'https:')
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120000) })
      if (!res.ok) throw Error('Study export status ' + res.status)
      return Buffer.from(await res.arrayBuffer())
    } catch (error) {
      if (attempt >= 2) throw error
    }
  }
}

const index = JSON.parse(await load(base))
assert.equal(index.release.id, practiceRelease)
for (const tc of classes) {
  for (const [deep, source] of sources[tc].entries()) {
    const { file, sha256 } = source
    assert.equal(index.release.artifacts[file].sha256, sha256)
    const buf = await load(new URL(file, base))
    assert.equal(createHash('sha256').update(buf).digest('hex'), sha256)
    const chart = JSON.parse(deep ? gunzipSync(buf) : buf)
    assert.equal(chart.format, 'study-chart/v1')
    assert.deepEqual([chart.score, chart.dealer, chart.tc], [[10, 10], 0, tc])
    const threshold = chart.certificate?.assert_qgap_pp ?? 1
    const residue = chart.certificate?.purify_max_prob ?? 0.01
    const buckets = new Map()
    for (const node of chart.nodes) {
      const { history, is_dealer } = node
      assert(deep ? history.length === 3 : history.length <= 2)
      const key = publicKey(is_dealer, history)
      if (!buckets.has(key)) buckets.set(key, [])
      buckets.get(key).push(node)
    }
    assert(buckets.size)
    await mkdir(join(output, dirname(packetPath(tc, ''))), {recursive:true})
    for (const [key, group] of buckets) {
      const nodes = group.map(node => [node.history, node.rows.map(({ hand, w, own_reach, br, actions }) =>
        ({ hand, w, own_reach, br: br && { gap: br.gap }, actions: actions.map(({c,p,q}) => ({c,p,q})) }))])
      const bytes = gzipSync(JSON.stringify({ source: sha256, key, threshold, residue, nodes }))
      const page = JSON.parse(gunzipSync(bytes))
      for (const node of group) {
        for (const row of node.rows) {
          const point = { dealer: node.is_dealer, history: node.history, hand: row.hand, band: chart }
          const evidence = selectEvidence(page, point)
          assert(evidence)
          for (const {c} of row.actions) {
            assert.deepEqual(grade(evidence.row, c, evidence.threshold, evidence.residue), grade(row, c, threshold, residue))
            actions++
          }
          rows++
        }
      }
      await writeFile(join(output, packetPath(tc, key)), bytes, {flag:'wx'})
      size += bytes.length
      largest = Math.max(largest, bytes.length)
      pages++
    }
    console.log(file, { rows, actions, pages, largest, size })
  }
}
