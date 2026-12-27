import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { brotliCompressSync } from 'node:zlib'
import { checkRelease, checkQuality, frequencies, lockRows, meetsTarget, snapshot, type Lock, type Release } from '../lib/opening-locks.ts'
import { openingAsset, openingEnabled } from './opening-release.ts'

const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const chunk = brotliCompressSync(Buffer.alloc(8))
const file = hash(chunk) + '.br'
const release: Release = {
  format: 'locks-0-0-six-v2',
  index: { file: hash('index') + '.br', size: 49231696, bytes: 5 },
  warm: { file: hash('warm') + '.br', size: 8616876, bytes: 4 },
  module: hash('module') + '.wasm',
  worker: hash('worker') + '.js',
  catalog: hash('catalog') + '.json',
  bytes: 413992008, total: 9, assets: [],
}
for (let offset = 0; offset < release.bytes; offset += 8388608) {
  const size = Math.min(8388608, release.bytes - offset)
  release.assets.push({ offset, file, bytes: chunk.length, kind: 0, size })
  release.total += chunk.length
}

test('opening asset delivery requires a pinned release, an enabled lab and listed, intact files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'opening-'))
  t.after(() => rm(dir, { recursive: true }))
  const body = JSON.stringify(release)
  const env = { STUDY_LAB_MODE: 'public', STUDY_OPENING_LOCKS_DIR: dir, STUDY_OPENING_LOCKS_SHA256: hash(body) }
  assert.equal(openingEnabled({ STUDY_LAB_MODE: 'public' }), false)
  assert.equal(openingEnabled({ ...env, STUDY_OPENING_LOCKS_DIR: '../relative' }), false)
  assert.equal((await openingAsset(file, { ...env, STUDY_LAB_MODE: 'off' })).status, 404)
  assert.equal((await openingAsset('release.json', env)).status, 503)
  await writeFile(join(dir, 'release.json'), body)
  assert.equal((await openingAsset('release.json', env)).headers.get('cache-control'), 'no-store')
  assert.equal((await openingAsset('../release.json', env)).status, 404)
  assert.equal((await openingAsset(hash('other') + '.js', env)).status, 404)
  await writeFile(join(dir, file), chunk)
  const response = await openingAsset(file, env)
  assert.equal(response.status, 200)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), chunk)
  await writeFile(join(dir, file), Buffer.alloc(chunk.length))
  assert.equal((await openingAsset(file, env)).status, 503)
  for (const name of ['index', 'warm'] as const) {
    const asset = release[name].file
    await writeFile(join(dir, asset), name)
    assert.equal((await openingAsset(asset, env)).status, 200)
    await writeFile(join(dir, asset), 'corrupt')
    assert.equal((await openingAsset(asset, env)).status, 503)
  }
  await writeFile(join(dir, release.worker), 'worker')
  assert.equal((await openingAsset(release.worker, env)).headers.get('content-type'), 'text/javascript')
  await writeFile(join(dir, 'release.json'), body + ' ')
  assert.equal((await openingAsset(release.worker, env)).status, 503)
})

test('rejects incomplete, overlapping and untrusted opening manifests', () => {
  assert.throws(() => checkRelease({ ...release, worker: '../file.js' }))
  assert.throws(() => checkRelease({ ...release, assets: release.assets.slice(0, -1) }))
  assert.throws(() => checkRelease({ ...release, index: { ...release.index, file: '../data.br' } }))
  assert.throws(() => checkRelease({ ...release, warm: { ...release.warm, size: 0 } }))
  const overlap = structuredClone(release)
  overlap.assets[1].offset -= 4
  assert.throws(() => checkRelease(overlap))
})

const lock: Lock = {
  seat: 0, location: 1, path: [], mix: [0.25, 0.75],
  decision: { menu: 8, actions: ['raise3', 'card0'], hand: 0, hidden: -1, parent: 1, first: 2, base: null },
}
const reply: Lock = { ...lock, seat: 1, location: 2 }

test('private menus are seat-local and require one complete distribution', () => {
  assert.deepEqual(lockRows([lock, reply]), [[0, 8, 0.25, 0.75], [1, 8, 0.25, 0.75]])
  assert.throws(() => lockRows([]))
  assert.throws(() => lockRows([lock, lock]))
  assert.throws(() => lockRows([{ ...lock, decision: { ...lock.decision, menu: -1 } }]))
  for (const mix of [[1], [0.25, 0.65], [NaN, 1], [-0.2, 1.2]]) {
    assert.throws(() => lockRows([{ ...lock, mix }]))
  }
})

test('both checks must pass, including every distinct reachable edited history', () => {
  const q = { global: 0.1, local: 0.1, missing: 0,
    spots: [{ id: 1, reach: 1, gap: 0.1 }, { id: 2, reach: 1e-20, gap: 0.08 }] }
  checkQuality(q, [lock, reply])
  assert.ok(meetsTarget(q))
  assert.ok(!meetsTarget({ ...q, global: 0.100001 }))
  assert.ok(!meetsTarget({ ...q, local: 0.100001 }))
  const missing = { ...q, missing: 1, spots: [q.spots[0], { id: 2, reach: 0, gap: null }] }
  checkQuality(missing, [lock, reply])
  assert.ok(!meetsTarget(missing))
  for (const bad of [{ ...q, local: 0.09 }, { ...q, spots: q.spots.slice(0, 1) },
    { ...q, global: NaN }, { ...missing, missing: 0 }, { ...q, spots: [q.spots[0], q.spots[0]] }]) {
    assert.throws(() => checkQuality(bad, [lock, reply]))
  }
})

test('snapshots survive refinement and condition on the player’s preceding sequence', () => {
  const memory = new SharedArrayBuffer(8 * (1 + 2055391 + 2157281))
  const values = new Float64Array(memory, 8)
  values.set([1, 0.5, 0.125, 0.375])
  const plans = snapshot(memory, [8, 8 * 2055392])
  values.fill(0)
  assert.deepEqual(frequencies(plans[0], lock.decision), [0.25, 0.75])
  assert.equal(frequencies(plans[1], reply.decision), null)
  assert.throws(() => snapshot(memory, [8, 0]))
})
