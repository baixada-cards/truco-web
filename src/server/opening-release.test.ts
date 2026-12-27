import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { brotliCompressSync } from 'node:zlib'
import { checkRelease, lockRows, readPlans, type Release } from '../lib/opening-locks.ts'
import { openingAsset, openingEnabled } from './opening-release.ts'

const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const chunk = brotliCompressSync(Buffer.alloc(8))
const file = hash(chunk) + '.br'
const release: Release = {
  format: 'opening-0-0-six-v1',
  module: hash('module') + '.wasm',
  worker: hash('worker') + '.js',
  catalog: hash('catalog') + '.json',
  bytes: 413992008, total: 0, assets: [],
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
  await writeFile(join(dir, release.worker), 'worker')
  assert.equal((await openingAsset(release.worker, env)).headers.get('content-type'), 'text/javascript')
  await writeFile(join(dir, 'release.json'), body + ' ')
  assert.equal((await openingAsset(release.worker, env)).status, 503)
})

test('rejects incomplete, overlapping and untrusted opening manifests', () => {
  assert.throws(() => checkRelease({ ...release, worker: '../file.js' }))
  assert.throws(() => checkRelease({ ...release, assets: release.assets.slice(0, -1) }))
  const overlap = structuredClone(release)
  overlap.assets[1].offset -= 4
  assert.throws(() => checkRelease(overlap))
})

const hands = [{ hand: [0, 0, 0], offsets: [1, 3, 0], base: [[1, 0], [1, 0], null] }]
test('opening rows require one valid distribution per distinct hand', () => {
  const lock = { id: 0, mix: [0.25, 0.75] }
  assert.deepEqual(lockRows(hands, [lock]), [[0, 0.25, 0.75]])
  assert.throws(() => lockRows(hands, []))
  assert.throws(() => lockRows(hands, [lock, lock]))
  assert.throws(() => lockRows(hands, [{ ...lock, id: 1 }]))
  for (const mix of [[1], [0.25, 0.65], [NaN, 1], [-0.2, 1.2]]) {
    assert.throws(() => lockRows(hands, [{ id: 0, mix }]))
  }
})

test('opening results snapshot the correct seat and leave impossible observations empty', () => {
  const memory = new ArrayBuffer(8 * (2055391 + 2157281))
  const values = new Float64Array(memory)
  values.set([0.25, 0.75], 1)
  values.set([0.5, 0.5], 2055391 + 3)
  const offsets = [0, 8 * 2055391]
  const plans = readPlans(hands, memory, offsets)
  values[1] = 0
  assert.deepEqual(plans, [[[0.25, 0.75], [0.5, 0.5], null]])
  assert.throws(() => readPlans(hands, memory, offsets))
})
