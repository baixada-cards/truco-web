// node scripts/pack-practice.mjs <manifest URL or local path> <empty output directory> [profile ...]
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { grade } from '../src/lib/learn.ts'
import { packetPath, publicKey, selectEvidence } from '../src/lib/practice-page.ts'
import { elevenPins } from '../src/lib/practice-pins.ts'
import { sources, practiceRelease } from '../src/lib/practice-source.ts'

const [manifest, output, ...selection] = process.argv.slice(2)
assert(output, 'Supply a manifest and an output directory')
const base = new URL(manifest, pathToFileURL(resolve('.') + '/'))
// A numeric selector preserves the original single-class 10–10 command.
const profiles = selection.length ? selection : [...sources.keys(), ...Object.keys(elevenPins)]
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
for (const profile of profiles) {
  assert(/^[0-8]$/.test(profile) || Object.hasOwn(elevenPins, profile), 'Unknown profile ' + profile)
  const match = /^11x(\d+)-tc(\d)-d(\d)$/.exec(profile)
  const tc = Number(match ? match[2] : profile)
  const dealer = match ? Number(match[3]) : 0
  const score = match ? [11, Number(match[1])] : [10, 10]
  const windows = match ? elevenPins[profile].map((sha256, deep) => ({
    file: profile + (deep ? '-deep.json.gz' : '.json'), sha256,
  })) : sources[tc]
  const spot = index.spots.find(s => s.file === windows[0].file)
  assert.deepEqual([spot.score, spot.dealer, spot.tc, spot.deep], [score, dealer, tc, windows[1].file])
  for (const [deep, source] of windows.entries()) {
    const { file, sha256 } = source
    assert.equal(index.release.artifacts[file].sha256, sha256)
    const buf = await load(new URL(file, base))
    assert.equal(createHash('sha256').update(buf).digest('hex'), sha256)
    const chart = JSON.parse(deep ? gunzipSync(buf) : buf)
    assert.equal(chart.format, 'study-chart/v1')
    assert.deepEqual([chart.score, chart.dealer, chart.tc], [score, dealer, tc])
    const threshold = chart.certificate?.assert_qgap_pp ?? 1
    const residue = chart.certificate?.purify_max_prob ?? 0.01
    const buckets = new Map()
    for (const node of chart.nodes) {
      const { history, is_dealer } = node
      assert(deep ? history.length >= 3 : history.length <= 2)
      const key = publicKey(is_dealer, history)
      if (!buckets.has(key)) buckets.set(key, [])
      buckets.get(key).push(node)
    }
    assert(buckets.size)
    const root = join(output, 'practice-grid')
    await mkdir(match ? root : join(output, dirname(packetPath(tc, ''))), { recursive: true })
    // Keep the additional positions out of Next's public file inventory.
    // Per source window: a four-byte index size, JSON offsets, gzip members.
    const offsets = {}
    const chunks = []
    let offset = 0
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
      if (match) {
        assert(bytes.length <= 131072, 'Practice entry exceeds read limit')
        offsets[key] = [offset, bytes.length]
        chunks.push(bytes)
        offset += bytes.length
      } else {
        await writeFile(join(output, packetPath(tc, key)), bytes, { flag: 'wx' })
      }
      size += bytes.length
      largest = Math.max(largest, bytes.length)
      pages++
    }
    if (match) {
      const contents = Buffer.from(JSON.stringify(offsets))
      assert(contents.length <= 131072, 'Practice index exceeds read limit')
      const header = Buffer.alloc(4)
      header.writeUInt32LE(contents.length)
      await writeFile(join(root, sha256 + '.pack'), Buffer.concat([header, contents, ...chunks]), { flag: 'wx' })
    }
    console.log(JSON.stringify({ file, rows, actions, pages, largest, size }))
  }
}
