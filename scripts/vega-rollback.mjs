// Private loopback rehearsal. Start separate web builds on 3311 and 3312
// with NEXT_PUBLIC_VEGA_URL=http://127.0.0.1:3310/{old,candidate},
// the corresponding NEXT_PUBLIC_VEGA_SHA256, STUDY_LAB_MODE=public,
// NEXT_PUBLIC_STUDY_LAB_LINKS=true and NEXT_PUBLIC_SHOW_DEV_CONTROLS=false.
// node scripts/vega-rollback.mjs OLD_JSON OLD_SHA NEW_JSON NEW_SHA [--offline]
// --offline requires two complete optimized builds with the offline shell.
import assert from 'node:assert/strict'
import { mkdtemp, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { origin, serve } from './vega-rehearsal-host.mjs'

const [oldPath, oldPin, newPath, newPin, mode] = process.argv.slice(2)
assert.ok(!mode || mode === '--offline')
const evidence = await mkdtemp(join(tmpdir(), 'vega-rollback-'))
await chmod(evidence, 0o700)
console.log('Private evidence', evidence)
const { state, close } = await serve(oldPath, oldPin, newPath, newPin)
let browser
const errors = []
const card = page => page.locator('.player-hand .card.is-playable').first()
const failure = page => page.getByTestId('live-session-failure')
const pin = () => state.versions[state.active].digest

async function snapshot(page, match) {
  return page.evaluate(async id => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('truco-local')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const tx = db.transaction(['matches', 'scorebook', 'frames'])
      const save = tx.objectStore('matches').get(id)
      const summary = tx.objectStore('scorebook').get(id)
      const frames = tx.objectStore('frames').getAll(IDBKeyRange.bound([id, 0], [id, Infinity]))
      return await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve({ save: save.result, summary: summary.result, frames: frames.result })
        tx.onabort = () => reject(tx.error)
      })
    } finally { db.close() }
  }, match)
}

async function open(context, path = '/en') {
  const page = await context.newPage()
  page.setDefaultTimeout(25000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.url().includes('/api/game/session')) errors.push('Unexpected hosted request')
  })
  await page.goto(origin + path, { waitUntil: 'domcontentloaded' })
  return page
}

async function switchShell(context) {
  if (!mode) return
  // A local match bookmark intentionally uses the installed shell even
  // online. Wait for the actual update before testing the other build.
  const page = await open(context)
  const expected = await page.evaluate(async () => {
    const manifest = await fetch('/offline/shell-manifest.js', { cache: 'no-store' }).then(r => r.text())
    const build = JSON.parse(manifest.slice(manifest.indexOf('{'), manifest.lastIndexOf('}') + 1)).buildId
    const registration = await navigator.serviceWorker.ready
    await registration.update()
    return build
  })
  await expect(page.locator('html')).toHaveAttribute('data-offline-shell-build', expected, { timeout: 60000 })
  await page.close()
}

async function start(page, practice = false) {
  const action = page.getByTestId('live-game-launcher-start-button')
  if (!practice) {
    await page.getByTestId('launcher-play').click()
    await page.getByTestId('live-game-launcher-bot-option-solver').click()
  }
  await action.click()
  await page.waitForURL(/match=local-/)
  const id = new URL(page.url()).searchParams.get('match')
  await card(page).or(page.locator('[data-response="accept_raise"]:visible')).first().waitFor()
  const view = await snapshot(page, id)
  assert.equal(view.save.record.vega.version, pin())
  assert.equal(view.summary.opponentVersion, pin())
  assert.equal(view.save.record.vega.practice, practice)
  assert.equal(view.save.record.vega.player.tc, 0)
  assert.equal(view.save.revision, 1)
  assert.equal(view.frames.length, 1)
  return { id, path: new URL(page.url()).search, view }
}

async function lab(context, shot, spot='10x10 v4 mao![mc 7 4]') {
  const page = await open(context, '/en/lab/study?s=' + encodeURIComponent(spot) + '&seat=1')
  const table = page.locator('table[data-tour="hand-win"]')
  await table.waitFor()
  const rows = await table.locator('tbody tr').evaluateAll(nodes => nodes.map(row =>
    Array.from(row.cells, cell => cell.innerText)))
  assert.ok(rows.length >= 2)
  assert.ok(rows.every(row => row[1].endsWith('%') && row[2].endsWith('%')))
  await page.screenshot({ path: join(evidence, shot + '-lab.png') })
  return { page, rows }
}

async function mismatch(context, hand) {
  const before = state.reads.length
  const page = await open(context, '/en' + hand.path)
  await expect(failure(page)).toContainText('Vega has changed', { timeout: 20000 })
  assert.equal(state.reads.length, before)
  assert.deepEqual(await snapshot(page, hand.id), hand.view)
  await page.close()
}

async function practice(context, label, grade='In the mix') {
  const { page, rows } = await lab(context, label)
  await page.getByTestId('practice-here').click()
  const hand = await start(page, true)
  const rule = rows.find(row => row[3] === grade && /^(4|7)$/.test(row[0]))
  assert.ok(rule, 'Expected a ' + grade + ' action in the Lab')
  const selected = hand.view.save.record.session.playerView.hand.hand.find(c => c.rank === rule[0])
  await page.locator('.player-hand .card.is-playable[data-card-id="' + selected.id + '"]').click()
  const slip = page.getByTestId('practice-slip')
  await slip.waitFor()
  const verdict = await slip.innerText()
  assert.equal(verdict, rule[3])
  await page.screenshot({ path: join(evidence, label + '-practice.png') })
  await expect.poll(async () => (await snapshot(page, hand.id)).save.revision).toBe(2)
  hand.view = await snapshot(page, hand.id)
  assert.equal(hand.view.summary.opponentVersion, pin())
  console.log(label, 'Practice verdict', verdict, 'Lab rows', rows.length)
  await page.close()
  return { hand, rows, verdict }
}

async function reload(context, hand, offline) {
  const page = await open(context, '/en' + hand.path)
  await card(page).or(page.locator('[data-response="accept_raise"]:visible')).first().waitFor()
  if (offline) {
    await expect(page.locator('html')).toHaveAttribute('data-offline-shell', 'ready', { timeout: 60000 })
    await context.setOffline(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await card(page).or(page.locator('[data-response="accept_raise"]:visible')).first().waitFor()
    await context.setOffline(false)
  }
  assert.deepEqual(await snapshot(page, hand.id), hand.view)
  return page
}

async function corrupt(page, hand) {
  const damaged = await page.evaluate(async digest => {
    const store = await caches.open('truco-vega-parts-v1')
    const key = (await store.keys()).find(request => request.url.endsWith('/' + digest))
    if (!key) throw Error('Root missing from verified cache')
    await store.put(key, new Response('bad digest'))
    return key.url
  }, pin())
  state.blocked = true
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(failure(page)).toContainText('Could not load Vega', { timeout: 20000 })
  assert.deepEqual(await snapshot(page, hand.id), hand.view)
  assert.equal(await page.evaluate(async key => !!await caches.match(key), damaged), false)
  await page.screenshot({ path: join(evidence, 'damaged.png') })
  state.blocked = false
  await failure(page).getByRole('button').first().click()
  await card(page).or(page.locator('[data-response="accept_raise"]:visible')).first().waitFor()
  assert.deepEqual(await snapshot(page, hand.id), hand.view)
  console.log('Corrupted root evicted, unavailable release rejected, retry restored original save')
}

const profiles = []
async function profile(label) {
  const context = await browser.newContext({ viewport: { width: 1300, height: 840 } })
  profiles.push({ context, label })
  await context.tracing.start({ screenshots: true, snapshots: true })
  await context.addInitScript(() => {
    localStorage.setItem('baixada-arrival-seen-v1', '1')
    localStorage.setItem('truco-study-tour-v3', '1')
    localStorage.setItem('truco.live.strengthGuide.discovery', JSON.stringify({ opened: true }))
    localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({ fastMode: true }))
    // Freeze only the first physical deal to the retained turn-up class.
    // The sampling RNG, the WASM engine and all policy data remain real.
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (message, ...args) {
      if (message.request?.op === 'create' && !message.request.options?.openingDeal) message.request.seed = 4
      return send.call(this, message, ...args)
    }
  })
  return context
}

try {
  if (mode) assert.ok(Object.values(state.versions).every(v => v.complete))
  browser = await chromium.launch({ channel: 'chrome',
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  try {
    const original = await profile('original')
    console.log('Initial build', pin())
    const first = await open(original)
    const old = await start(first)
    await first.close()
    const oldPractice = await practice(original, 'old')
    state.active = 'candidate'
    console.log('Activate candidate', pin())
    await switchShell(original)
    await mismatch(original, old)
    await mismatch(original, oldPractice.hand)
    // Starting another match in a save lane replaces the current hand.
    // Use a separate profile so the test never overwrites either save.
    const context = await profile('candidate')
    state.dropNext = true
    const second = await open(context)
    const candidate = await start(second)
    assert.equal(state.dropNext, false)
    await second.screenshot({ path: join(evidence, 'candidate-play.png') })
    const newPractice = await practice(context, 'candidate')
    assert.ok(state.reads.some(read => read.version === 'candidate' && read.file === 'openings.bin'))
    const extra = await profile('extra')
    const rare = await practice(extra, 'rare', 'Rare')
    assert.deepEqual(rare.rows, newPractice.rows)
    const eleven = await lab(extra, 'eleven', '11x11 v4 mao![mc 7 4]')
    assert.ok(state.reads.some(read => read.version === 'candidate' && read.file === 'eleven.bin'))
    await eleven.page.close()
    const startReads = state.reads.length
    const deep = await lab(extra, 'deep', '0x0 v4 mao![mh md 6] : 6 4')
    assert.ok(state.reads.slice(startReads).filter(read => read.file === '0-0-0.bin').length > 10)
    await deep.page.close()
    console.log('Candidate Lab eleven-point document and deep range passed')
    await second.close()
    const revived = await reload(context, candidate, !!mode)
    await corrupt(revived, candidate)
    await revived.close()
    // A separate, cold profile has no verified parts to serve during a halt.
    state.blocked = true
    const cold = await profile('halt')
    const stopped = await open(cold)
    await stopped.getByTestId('launcher-play').click()
    await stopped.getByTestId('live-game-launcher-bot-option-solver').click()
    await stopped.getByTestId('live-game-launcher-start-button').click()
    await expect(failure(stopped)).toContainText('Could not load Vega', { timeout: 20000 })
    assert.doesNotMatch(stopped.url(), /match=local-/)
    state.active = 'old'
    state.blocked = false
    console.log('Rollback', pin())
    await switchShell(context)
    await switchShell(original)
    await mismatch(context, candidate)
    await mismatch(context, newPractice.hand)
    const resumed = await reload(original, old, !!mode)
    const stale = await reload(original, old, false)
    const move = page => card(page).or(page.locator('[data-response="accept_raise"]:visible')).first()
    await move(resumed).click()
    await expect.poll(async () => (await snapshot(resumed, old.id)).save.revision).toBe(2)
    const changed = await snapshot(resumed, old.id)
    await move(stale).click()
    await expect(failure(stale)).toContainText('This match changed in another tab.', { timeout: 20000 })
    await expect(failure(stale)).toContainText('MATCH_CHANGED')
    assert.deepEqual(await snapshot(stale, old.id), changed)
    await resumed.close()
    await stale.close()
    await (await reload(original, oldPractice.hand, false)).close()
    const freshProfile = await profile('restored')
    const restored = await practice(freshProfile, 'restored')
    assert.deepEqual(restored.rows, oldPractice.rows)
    assert.equal(restored.verdict, oldPractice.verdict)
    const fresh = await open(freshProfile)
    const newStart = await start(fresh)
    assert.equal(newStart.view.summary.opponentVersion, oldPin)
    assert.deepEqual(await snapshot(fresh, newStart.id), newStart.view)
    assert.ok(!state.credentials)
    assert.deepEqual(errors, [])
    console.log('PASS', state.reads.length, 'verified-asset requests, stale tab, rollback and fresh starts',
      mode ? 'including offline reload' : 'development mode, offline reload skipped')
  } finally {
    for (const { context, label } of profiles) {
      await context.tracing.stop({ path: join(evidence, label + '.zip') })
      await context.close()
    }
  }
} finally {
  await browser?.close()
  close()
}
