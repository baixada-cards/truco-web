import { chromium, expect, test, type Page } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { localVega } from '../../src/lib/vega/assets'
import { equityRelease } from '../../src/lib/vega/equity'
import { elevenPins } from '../../src/lib/practice-pins'
import { practiceRelease, sources } from '../../src/lib/practice-source'
import { gzipSync, gunzipSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function install(page: Page, bot: string, seed = 42) {
  await page.addInitScript(({ kind, seed }) => {
    localStorage.setItem('truco.live.strengthGuide.discovery', JSON.stringify({ opened: true }))
    // Fix the deal and bot stream so the first card cannot end the hand.
    const random = crypto.getRandomValues.bind(crypto)
    Object.defineProperty(crypto, 'getRandomValues', { value: (buffer: Uint32Array) =>
      buffer instanceof Uint32Array && buffer.length === 1 ? buffer.fill(seed) : random(buffer) })
    localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({ fastMode: true }))
    localStorage.setItem('truco-live-match-setup-v1', JSON.stringify({ selectedBotKind: kind, newMatchDealerChoice: 1 }))
  }, { kind: bot, seed })
  await page.goto('/en', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('html')).toHaveAttribute('data-offline-shell', 'ready', { timeout: 30000 })
}

test('Clara leads quietly and counters Truco to six offline', async ({ page, context }, info) => {
  await install(page, 'lucia', 16)
  await context.setOffline(true)
  await page.getByTestId('launcher-play').click()
  await expect(page.getByTestId('live-game-launcher-bot-option-lucia')).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Start Match' }).click()
  await expect(page).toHaveURL(/match=local-/)
  await page.getByRole('button', { name: 'Truco', exact: true }).click()
  const accept = page.locator('[data-response="accept_raise"]')
  await expect(accept).toHaveAccessibleDescription('Play for 6')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(accept).toHaveAccessibleDescription('Play for 6')
  await page.screenshot({ path: info.outputPath('clara-counter.png') })
})

for (const bot of ['bento', 'zeca', 'lucia', 'simple']) {
  test(`${bot} plays without the session service and survives offline reload`, async ({ page, context }, info) => {
    const calls: string[] = []
    page.on('request', request => {
      if (request.url().includes('/api/game/session') && request.method() === 'POST') calls.push(request.url())
    })
    await install(page, bot)
    await context.setOffline(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('.roster-players')).toHaveCount(0)
    const play = page.getByRole('button', { name: 'Play', exact: true })
    await play.click()
    await expect(page.getByTestId('live-game-launcher-bot-option-' + bot)).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('launcher-back').click()
    await page.getByTestId('launcher-learn').click()
    await page.getByTestId('launcher-back').click()
    await play.click()
    await expect(page.getByTestId('live-game-launcher-bot-option-' + bot)).toHaveAttribute('aria-pressed', 'true')
    await page.screenshot({ path: info.outputPath('roster.png') })
    await page.getByRole('button', { name: 'Start Match' }).click()
    await expect(page).toHaveURL(/match=local-/)
    await page.locator('.player-hand .card.is-playable').first().click()
    await expect(page.locator('.player-hand .card')).toHaveCount(2)
    // A card leaves the hand optimistically before the worker returns.
    await expect.poll(() => revision(page)).toBe(2)
    const url = page.url()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('.player-hand .card')).toHaveCount(2)
    await page.goto('/en/history')
    await expect(page.locator('article h2')).toContainText(({ bento: 'Augusto', zeca: 'Dante', lucia: 'Clara', simple: 'Nico' })[bot]!, { ignoreCase: true })
    await page.getByRole('button', { name: 'Replay' }).click()
    const replay = page.getByRole('dialog', { name: 'Replay' })
    const cards = replay.locator('[data-hand="hero"] .fcard')
    await expect(cards).toHaveCount(3)
    await replay.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(replay.getByRole('slider')).toHaveValue('1')
    await expect(replay.locator('[data-side]')).toHaveCount(1)
    if (bot === 'zeca') await expect(replay.getByRole('button', { name: /^Hand 1 Raise 3 / })).toBeVisible()
    await expect(cards).toHaveCount(2)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: info.outputPath('history.png'), animations: 'disabled' })
    await replay.getByRole('link', { name: 'Resume' }).click()
    await expect(page).toHaveURL(url)
    await expect(page.locator('.player-hand .card')).toHaveCount(2)
    expect(calls).toEqual([])
  })
}

test('all roster names fit inside their portrait buttons with the loaded typeface', async ({ page }) => {
  await install(page, 'bento')
  await page.getByTestId('launcher-play').click()
  await page.locator('.roster-players').waitFor()
  for (const width of [320, 375, 390, 510, 640, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.evaluate(() => document.fonts.ready)
    const overflow = await page.locator('.roster-players button').evaluateAll(buttons =>
      buttons.filter(button => button.scrollWidth > button.clientWidth).map(button => button.textContent))
    expect(overflow, `Roster at ${width}px`).toEqual([])
  }
})

test('reopens a saved game in an offline browser after restart', async ({ baseURL }, info) => {
  const dir = await mkdtemp(join(tmpdir(), 'truco-offline-'))
  const launch = (offline: boolean) => chromium.launchPersistentContext(dir, { baseURL, offline, viewport: { width: 390, height: 844 } })
  let context = await launch(false)
  try {
    let page = await context.newPage()
    await page.addInitScript(() => localStorage.setItem('baixada-arrival-seen-v1', '1'))
    await install(page, 'bento')
    await page.getByTestId('launcher-play').click()
    await page.getByRole('button', { name: 'Start Match' }).click()
    await expect(page).toHaveURL(/match=local-/)
    const url = page.url()
    await context.close()
    context = await launch(true)
    page = await context.newPage()
    await page.goto('/' + new URL(url).search)
    await expect(page.locator('.player-hand .card.is-playable')).toHaveCount(3)
    await page.locator('.player-hand .card.is-playable').first().click()
    await expect(page.locator('.player-hand .card')).toHaveCount(2)
    await expect.poll(() => revision(page)).toBe(2)
    await page.goto('/en/history')
    const remove = page.getByRole('article').getByRole('button', { name: 'Delete' })
    await page.getByLabel('Match options').click()
    await remove.click()
    const confirmation = page.getByRole('dialog', { name: 'Delete this match and its replay?' })
    await expect(confirmation).toHaveCSS('user-select', 'none')
    await confirmation.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('article')).toHaveCount(1)
    await page.getByLabel('Match options').click()
    await remove.click()
    await confirmation.getByRole('button', { name: 'Delete' }).click()
    await expect(page.locator('article')).toHaveCount(0)
    await page.goto('/en')
    await expect(page.getByTestId('launcher-play')).toBeEnabled()
    await page.screenshot({ path: info.outputPath('offline-mobile.png') })
  } finally {
    await context.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('play through a local match and start the next deal entirely by keyboard', async ({ page, context }, info) => {
  await install(page, 'zeca')
  await context.setOffline(true)
  for (const name of ['Play', 'Start Match']) {
    const button = page.getByRole('button', { name, exact: true })
    await expect(button).toBeEnabled()
    for (let step = 0; step < 20 && !await button.evaluate(el => el === document.activeElement); step++) {
      await page.keyboard.press('Tab')
    }
    await expect(button).toBeFocused()
    await page.keyboard.press('Enter')
  }
  await expect(page).toHaveURL(/match=local-/)
  const first = page.url()
  const keys: string[] = []
  const result = page.getByTestId('match-complete-overlay')
  for (let move = 0; move < 100; move++) {
    const key = await page.waitForFunction(() => {
      if (document.querySelector('[data-testid="match-complete-overlay"]')) return 'done'
      if (document.querySelector('.td-decision button:enabled[data-response="accept_raise"]')) return 'Space'
      if (document.querySelector('.player-hand .card.is-playable')) return 'Enter'
      return null
    }, undefined, { timeout: 6000 }).then(handle => handle.jsonValue())
    if (!key || key === 'done') break
    keys.push(key)
    await page.keyboard.press(key)
  }
  await expect(result.getByRole('button', { name: 'Rematch' })).toBeFocused()
  await expect(result.locator('kbd')).toHaveCount(0)
  await page.keyboard.press('ArrowDown')
  const change = result.getByRole('button', { name: 'Change opponent' })
  await expect(change).toBeFocused()
  await expect(change).toHaveCSS('background-color', 'rgb(136, 47, 32)')
  await page.keyboard.press('ArrowUp')
  await expect(result.getByRole('button', { name: 'Rematch' })).toBeFocused()
  await info.attach('keys played', { body: keys.join(' '), contentType: 'text/plain' })
  await page.screenshot({ path: info.outputPath('offline-result.png'), animations: 'disabled' })
  await change.hover()
  await expect(change).toHaveCSS('background-color', 'rgb(136, 47, 32)')
  await expect(result.getByRole('button', { name: 'Rematch' })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await page.mouse.move(0, 0)
  const viewport = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(result.locator('.paper-links')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('phone-result.png'), animations: 'disabled' })
  await page.setViewportSize(viewport)
  await page.keyboard.press('Enter')
  await expect(page).not.toHaveURL(first)
  await expect(page).toHaveURL(/match=local-/)
  await expect(result).toHaveCount(0)
  await expect(page.locator('.player-hand .card')).toHaveCount(3)
  await expect.poll(() => revision(page)).toBe(1)
})

test('a saved match review opens at the largest loss and returns to the exact move', async ({ page }, info) => {
  await install(page, 'zeca')
  await page.goto('/en/history')
  await expect(page.getByText('No matches recorded yet.')).toBeVisible()
  const id = 'local-review'
  const text = '10x10 v4 mao![a 7 4]'
  await page.evaluate(async ({ id, text, release }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('truco-local', 2)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const score = [10, 10]
    const dealer = 1
    const vira = '4'
    const spot = { dealer, score, vira, text, openingOnly: false }
    const report = {
      release, version: 1, graded: 3, decisions: 3, compared: 3, performance: 72,
      moves: [
        { hand: 1, number: 2, code: 0, alternatives: [6, 2], cost: 8.25, bestWin: 0.5825, conditional: false,
          spot: { ...spot, text: text + ' : r a' } },
        { hand: 1, number: 1, code: 27, alternatives: [6], cost: 2, conditional: false, spot },
      ],
    }
    const card = (rank: string) => ({ rank, suit: 'CLUBS' })
    const play = (player: number, rank: string) => ({ player, card: card(rank), visibility: 'up' })
    const deal = { score, dealer, turnup: card(vira), remaining: ['A', '7', '4'].map(card),
      rounds: [], currentPlayer: 0, stake: 1, inProgress: true }
    const first = [play(0, '4'), play(1, '2')]
    const frames = [
      deal,
      { ...deal, action: 'raise', raiseTo: 3, stake: 3 },
      { ...deal, action: 'play_face_up', remaining: [card('A'), card('7')], stake: 3,
        rounds: [first, [play(1, '3')]], winners: [1] },
      { ...deal, action: 'play_face_up', remaining: [card('A')], stake: 3, currentPlayer: null,
        rounds: [first, [play(1, '3'), play(0, '7')]], winners: [1, 1], inProgress: false, score: [10, 13] },
    ]
    const match = { id, version: 1, opponent: 'zeca', botKind: 'zeca', humanPlayer: 0,
      source: 'local', score: [10, 13], outcome: 'loss', updatedAt: Date.now(), frameCount: frames.length,
      behavior: { actions: 3, trucoCalls: 1, raises: 0, accepted: 0, folded: 0, hiddenPlays: 0, cardsPlayed: 2 }, report }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['scorebook', 'frames'], 'readwrite')
      tx.objectStore('scorebook').put(match, id)
      frames.forEach((frame, index) => tx.objectStore('frames').put(frame, [id, index + 1]))
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    db.close()
  }, { id, text, release: equityRelease })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.getByRole('button', { name: 'Review match' }).click()
  const replay = page.getByRole('dialog', { name: 'Replay' })
  const slider = replay.getByRole('slider')
  const selected = replay.locator('aside button[aria-current][aria-expanded="true"]')
  const openRecord = replay.getByRole('button', { name: /Mistake 1 of 2.*4 → A, 7/ })
  await expect(page.getByRole('dialog', { name: 'Review match' })).toHaveCount(0)
  await expect(slider).toHaveValue('2')
  await expect(replay.locator('[data-hand="hero"] [role="img"]')).toHaveCount(3)
  await expect(openRecord).toBeInViewport()
  await replay.getByRole('button', { name: 'Next mistake' }).click()
  await expect(slider).toHaveValue('0')
  await expect(selected).toContainText('−2 pp')
  await expect(selected).toContainText('percentage points')
  await expect(replay.getByRole('button', { name: 'Next mistake' })).toBeDisabled()
  await page.keyboard.press('[')
  await expect(slider).toHaveValue('2')
  await page.screenshot({ path: info.outputPath('mobile.png'), animations: 'disabled' })
  await openRecord.click()
  await expect(selected).toBeInViewport()
  await expect(selected).toContainText('−8.25 pp')
  await expect(selected).toContainText('A, 7')
  await expect(selected).toContainText('50% → 58.3%')
  await page.screenshot({ path: info.outputPath('record.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 320, height: 568 })
  await expect.poll(() => replay.locator('aside').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(selected).toBeInViewport()
  await page.screenshot({ path: info.outputPath('compact.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of localVega ? ['Lab', 'Practice'] : ['Lab']) {
    const href = await replay.getByRole('link', { name }).getAttribute('href')
    const url = new URL(href!, page.url())
    expect(url.searchParams.get('review')).toBe(id)
    expect(url.searchParams.get('fromReview')).toBe('1')
    expect(url.searchParams.get('move')).toBe('2')
    expect(name === 'Lab' ? url.searchParams.get('s') : new URLSearchParams(url.hash.slice(1)).get('practice')).toBe(text + ' : r a')
    if (localVega) {
      await replay.getByRole('link', { name }).click()
      const back = page.getByRole('link', { name: /Back to replay/ })
      await expect(back).toBeVisible()
      await back.click()
      await expect(slider).toHaveValue('2')
      await openRecord.click()
      await expect(selected).toBeInViewport()
    }
  }
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 800 })
  await replay.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(slider).toHaveValue('3')
  await expect(selected).toHaveCount(0)
  await replay.getByRole('button', { name: 'Biggest mistake' }).click()
  await expect(slider).toHaveValue('2')
  await expect(selected).toBeVisible()
  await page.keyboard.press(']')
  await expect(slider).toHaveValue('0')
  await replay.getByRole('button', { name: 'Previous mistake' }).click()
  await expect(slider).toHaveValue('2')
  await page.screenshot({ path: info.outputPath('desktop.png'), animations: 'disabled' })
  await replay.getByRole('button', { name: 'Match stats' }).click()
  const stats = page.getByRole('dialog', { name: 'Match stats' })
  const performance = stats.getByRole('button', { name: /Performance/ })
  await expect(performance).toHaveText('Performance72')
  await performance.click()
  await expect(stats).toContainText('3 of 3 moves graded')
  await expect(stats).toContainText('You start at 100')
  await page.screenshot({ path: info.outputPath('performance.png'), animations: 'disabled' })
  await expect(stats.getByRole('button', { name: /Card luck/ })).toBeVisible()
  await page.goto('/en/history#match=' + id + '&frame=2')
  await expect(replay.getByRole('slider')).toHaveValue('2')
  await page.goto('/en/history#match=' + id + '&review=1&hand=1&move=2')
  await expect(selected).toContainText('−8.25 pp')
  await page.goto('/en/history#match=' + id + '&frame=2')
  await expect(replay.getByRole('slider')).toHaveValue('2')
  await expect(selected).toHaveCount(0)
  await replay.locator('aside').getByRole('button', { name: /You raised to 3/ }).click()
  await expect(selected).toContainText('−2 pp')
  await expect(slider).toHaveValue('0')
  await replay.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(selected).toHaveCount(0)
  await expect(slider).toHaveValue('1')
})

async function revision(page: Page) {
  return page.evaluate(() => new Promise<number>((resolve, reject) => {
    const db = indexedDB.open('truco-local')
    db.onerror = () => reject(db.error)
    db.onsuccess = () => {
      const request = db.result.transaction('matches').objectStore('matches').get(new URL(location.href).searchParams.get('match')!)
      request.onsuccess = () => resolve(request.result.revision)
      request.onerror = () => reject(request.error)
      db.result.close()
    }
  }))
}

test('offline launcher keeps online opponents separate and allows switching to a local bot', async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 660 })
  await install(page, 'solver')
  await context.setOffline(true)
  await page.goto('/en?match=hosted-example')
  await page.getByRole('button', { name: /play on this device/i }).click()
  const start = page.getByTestId('live-game-launcher-start-button')
  await page.getByTestId('launcher-play').click()
  await page.getByTestId('live-game-launcher-bot-option-solver').click()
  await expect(start).toBeDisabled()
  await expect(page.getByTestId('opponent-roster')).not.toContainText(/OpenAI|OpenRouter|Anthropic/)
  await page.getByTestId('launcher-back').click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.getByTestId('live-game-launcher-bot-option-lucia').click()
  await start.click()
  await expect(page).toHaveURL(/match=local-/)
})

test('two offline tabs cannot overwrite each other’s moves', async ({ page, context }) => {
  await install(page, 'bento')
  await context.setOffline(true)
  await page.getByTestId('launcher-play').click()
  await page.getByTestId('live-game-launcher-start-button').click()
  await expect(page).toHaveURL(/match=local-/)
  const other = await context.newPage()
  await other.goto(page.url())
  const cards = '.player-hand .card.is-playable'
  await expect(other.locator(cards)).toHaveCount(3)
  await page.locator(cards).first().click()
  await expect.poll(() => revision(page)).toBe(2)
  await other.locator(cards).last().click()
  await expect(other.getByText(/match changed|another tab/i).first()).toBeVisible()
  await expect.poll(() => revision(page)).toBe(2)
  await other.getByRole('button', { name: 'Retry loading match' }).click()
  await expect(other.locator('.player-hand .card')).toHaveCount(2)
  await expect(other.getByTestId('live-session-failure')).toHaveCount(0)
})

test('a browser with local play still sends the solved opponent to the server', async ({ page }) => {
  await page.route('**/api/game/session/solver-bot', route => route.fulfill({ json: { enabled: true, profiles: 1 } }))
  await page.route('**/api/game/session', route => route.fulfill({ status: 503, json: { code: 'ENGINE_UNAVAILABLE' } }))
  await install(page, 'solver')
  const request = page.waitForRequest('**/api/game/session')
  await page.getByTestId('launcher-play').click()
  await page.getByTestId('live-game-launcher-bot-option-solver').click()
  await page.getByTestId('live-game-launcher-start-button').click()
  expect((await request).postDataJSON().botKind).toBe('solver')
  await expect(page.getByTestId('live-session-failure')).toBeVisible()
  await expect(page).not.toHaveURL(/match=local-/)
})

test('unavailable storage reports a local failure without sending the deal online', async ({ page }) => {
  await page.addInitScript(() => {
    indexedDB.open = () => { throw new DOMException('Storage blocked', 'SecurityError') }
  })
  const requests: string[] = []
  page.on('request', request => { if (request.method() === 'POST') requests.push(request.url()) })
  await install(page, 'bento')
  await page.getByTestId('launcher-play').click()
  await page.getByTestId('live-game-launcher-start-button').click()
  await expect(page.getByText('Cannot access saved games')).toBeVisible()
  expect(requests.filter(url => url.includes('/api/game/session'))).toEqual([])
})

test('first visit in English also installs Portuguese and Spanish tables and history', async ({ page, context }) => {
  await install(page, 'bento')
  await context.setOffline(true)
  for (const locale of ['pt-BR', 'es']) {
    await page.getByTestId('language-picker-launcher').getByRole('button').click()
    await page.getByTestId('language-picker-option-' + locale).click()
    await expect(page).toHaveURL(new RegExp('/' + locale + '$'))
    await expect(page.getByTestId('launcher-play')).toBeEnabled()
  }
  await page.getByTestId('live-game-launcher-history-link').click()
  await expect(page).toHaveURL('/es/history')
  await expect(page.getByRole('heading', { name: 'Cuaderno de resultados' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Partidas', pressed: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Historial de partidas' })).toContainText('Aún no hay partidas registradas.')
})

test('quit dialog keeps the current opponent separate from the next choice', async ({ page }, info) => {
  await install(page, 'zeca')
  await page.getByTestId('launcher-play').click()
  await page.getByRole('button', { name: 'Start Match' }).click()
  await page.getByTestId('live-game-settings-button').click()
  await page.getByTestId('live-game-new-match-button').click()
  const dialog = page.getByTestId('live-game-new-match-confirmation')
  const current = dialog.locator('.rm-live')
  await expect(current).toContainText('Dante')
  await expect(current.locator('img')).toHaveAttribute('src', '/portraits/zeca.png')
  await expect(dialog).toHaveCSS('opacity', '1')
  await page.screenshot({ path: info.outputPath('quit.png') })
  await page.setViewportSize({ width: 375, height: 740 })
  const trigger = dialog.getByTestId('new-match-confirm-bot-trigger')
  await trigger.click()
  await expect(dialog.locator('.rm-menu-option img')).toHaveCount(4)
  await page.screenshot({ path: info.outputPath('choices.png') })
  await dialog.getByTestId('new-match-confirm-bot-option-lucia').click()
  await expect(trigger.locator('img')).toHaveAttribute('src', '/portraits/lucia.png')
  await expect(current.locator('img')).toHaveAttribute('src', '/portraits/zeca.png')
  await page.screenshot({ path: info.outputPath('clara.png') })
})

async function practice(page: Page) {
  const score = { 0: 10, 1: 10 }
  const cards = [
    { id: 'a', rank: '4', suit: 'HEARTS' },
    { id: 'b', rank: '7', suit: 'SPADES' },
    { id: 'c', rank: 'A', suit: 'DIAMONDS' },
  ]
  const hand = { next_player: 0, hand_value: 1, hand_winner: null, match_winner: null, score, completed_rounds: [],
    current_round: { leader: 0, plays: [] }, pending_raise: null, pending_decision: null }
  const view = { score, winner: null, next_dealer: 0, current_player: 0, hand_in_progress: true }
  const session = {
    checkpoint: 'initial-save', matchId: 'learn-test', humanPlayer: 0, botPlayer: 1, botKind: 'solver', botProfile: null, botModel: null,
    state: { score, winner: null, next_dealer: 0, current_hand: { state: { ...hand, dealer: 1, turnup: { rank: '4', suit: 'CLUBS' } }, hand_winner: null, match_winner: null } },
    publicView: { ...view, hand }, playerView: { ...view, player: 0, hand: { public_state: hand, hand: cards } },
    legalActions: cards.map(card => ({ type: 'play_face_up', card_id: card.id })),
  }
  const band = { score: [10,10], tc: 0, dealer: 0 }
  await page.context().route('**/study/manifest.json', route => route.fulfill({ json: { format: 'study-manifest/v1', queued: [], spots: [{ ...band, file: 'test.json' }] } }))
  await page.context().route('**/study/test.json', route => route.fulfill({ json: {
    ...band, format: 'study-chart/v1', nodes: [{ history: [], player: 1, is_dealer: false,
      rows: [{ hand: [6,2,0], w: 1, actions: [0,2,6].map(c => ({ c, p: 0.25, q: 0.2 })).concat({ c: 27, p: 0.25, q: 0.2004 }) }] }],
  } }))
  await page.route('**/api/game/session/solver-bot', route => route.fulfill({ json: { enabled: true, profiles: 1 } }))
  await page.route('**/api/game/session', route => route.fulfill({ json: session }))
  await page.route('**/api/game/session/learn-test/actions', route => route.fulfill({ json: {
    ...session, checkpoint: 'after-move', playerView: { ...session.playerView, hand: { public_state: hand, hand: cards.slice(1) } },
  } }))
  return { session, hand, cards }
}

test('Practice offers all public openings and keeps You × Vega independent of the dealer', async ({ page }, info) => {
  const { session } = await practice(page)
  await install(page, 'simple')
  await page.getByTestId('launcher-learn').click()
  await page.getByRole('checkbox', { name: 'Keep the same setup each hand' }).uncheck()
  const opening = page.getByRole('combobox', { name: /Starting score/ })
  await expect(page.locator('.roster-bio')).toHaveCount(0)
  await expect(opening).toHaveValue('10x10')
  await expect(opening.locator('option')).toHaveCount(24)
  await opening.selectOption('11x0')
  await page.getByRole('combobox', { name: 'Your position' }).selectOption('0')
  await expect(opening).toHaveValue('11x0')
  await page.screenshot({ path: info.outputPath('opening-desktop.png') })
  await page.setViewportSize({ width: 375, height: 667 })
  await opening.selectOption('4x11')
  await page.screenshot({ path: info.outputPath('opening-phone.png') })
  const score = { 0: 4, 1: 11 }
  Object.assign(session.state.current_hand.state, { score, dealer: 0 })
  Object.assign(session.publicView.hand, { score })
  for (const view of [session.publicView, session.playerView, session.state]) view.score = score
  const nextStart = () => page.waitForRequest(r => r.url().endsWith('/api/game/session') && r.method() === 'POST')
  const request = nextStart()
  await page.getByRole('button', { name: 'Start practice' }).click()
  expect((await request).postDataJSON()).toMatchObject({ practiceOpening: '4x11', startingDealer: 0, botKind: 'solver' })
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '4')
  await expect(page.getByTestId('score-row-villain')).toHaveAttribute('data-score-points', '11')
  const end = { score: { 0: 4, 1: 12 }, winner: 1, current_player: null, hand_in_progress: false, hand: null, next_dealer: 1 }
  await page.route('**/api/game/session/learn-test/actions', route => route.fulfill({ json: {
    ...session, state: { ...end, current_hand: null }, publicView: end, playerView: { ...end, player: 0 }, legalActions: [],
  } }))
  await page.locator('.player-hand .card.is-playable').first().click()
  const rematch = page.getByRole('button', { name: 'Rematch' })
  await expect(rematch).toBeVisible()
  const again = nextStart()
  await rematch.click()
  expect((await again).postDataJSON()).toMatchObject({ practiceOpening: '4x11', botKind: 'solver' })
})

test('a failed hosted resume keeps the last Practice save until retry succeeds', async ({ page }, info) => {
  const { session, hand, cards } = await practice(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('baixada-arrival-seen-v1', '1'))
  await install(page, 'bento')
  await page.getByTestId('launcher-learn').click()
  await page.getByRole('button', { name: 'Start practice' }).click()
  await page.locator('.player-hand .card.is-playable').first().click()
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('truco-live-practice-v1') ?? 'null'))
  await expect.poll(saved).toMatchObject({ learn: true, checkpoint: 'after-move' })

  const attempts: unknown[] = []
  const failures = [[410, 'MATCH_EXPIRED'], [404, 'MATCH_NOT_FOUND'], [403, 'MATCH_FORBIDDEN']] as const
  await page.route('**/api/game/session/learn-test/resume', route => {
    const failure = failures[attempts.length]
    attempts.push(route.request().postDataJSON())
    if (failure) return route.fulfill({ status: failure[0], json: { code: failure[1] } })
    return route.fulfill({ json: {
      ...session, checkpoint: 'renewed', playerView: { ...session.playerView, hand: { public_state: hand, hand: cards.slice(1) } },
    } })
  })
  await page.reload()
  for (let i = 0; i < failures.length; i++) {
    await expect.poll(() => attempts.length).toBe(i + 1)
    const retry = page.getByRole('button', { name: /try to resume/i })
    await expect(retry).toBeVisible()
    expect(await saved()).toMatchObject({ learn: true, checkpoint: 'after-move' })
    if (i === 0) await page.screenshot({ path: info.outputPath('saved-retry.png') })
    await retry.click()
  }
  await expect(page.locator('.player-hand .card')).toHaveCount(2)
  await expect.poll(saved).toMatchObject({ learn: true, checkpoint: 'renewed' })
  expect(attempts).toEqual(Array(4).fill({ checkpoint: 'after-move' }))
})

test('Practice grades only a committed move using the original hand and Study values', async ({ page }, info) => {
  const { session, hand, cards } = await practice(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await install(page, 'bento')
  await page.getByTestId('launcher-learn').click()
  await page.getByRole('checkbox', { name: 'Keep the same setup each hand' }).uncheck()
  await page.screenshot({ path: info.outputPath('learn-title.png') })
  await page.getByRole('button', { name: 'Start practice' }).click()
  const card = page.locator('.player-hand .card.is-playable').first()
  await expect(card).toBeVisible()
  await expect(page.getByTestId('learn-feedback')).toHaveCount(0)
  await card.click()
  const feedback = page.getByTestId('learn-feedback')
  const slip = page.getByTestId('practice-slip')
  await expect(slip).toHaveText('In the mix')
  await expect(slip).toHaveCSS('opacity', '1')
  await expect(feedback.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
  await expect(feedback).not.toContainText(/pp|%/)
  await expect(page.getByTestId('study-lab-page')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('practice-slip.png') })
  await expect(slip).toHaveCSS('opacity', '0')
  await page.screenshot({ path: info.outputPath('learn-tab.png') })
  await feedback.getByRole('button').press('Enter')
  await expect(feedback.getByRole('listitem')).toContainText('In the mix')
  await page.screenshot({ path: info.outputPath('learn.png') })
  await page.keyboard.press('Escape')
  await expect(feedback.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
  await page.getByTestId('live-game-settings-button').click()
  await page.getByTestId('table-main-menu').click()
  await page.getByTestId('launcher-learn').click()
  await page.getByTestId('live-game-launcher-start-button').click()
  const confirmation = page.getByTestId('live-game-new-match-confirmation')
  await expect(confirmation.getByRole('button', { name: 'Start practice' })).toBeVisible()
  await confirmation.getByRole('button', { name: 'Cancel' }).click()
  const fresh = await page.context().newPage()
  await fresh.route('**/api/game/session/learn-test/resume', route => route.fulfill({ json: {
    ...session, checkpoint: 'restored', playerView: { ...session.playerView, hand: { public_state: hand, hand: cards.slice(1) } },
  } }))
  await fresh.goto('/en')
  await expect(fresh.getByTestId('launcher-resume')).toHaveCount(0)
  await fresh.getByTestId('launcher-learn').click()
  await expect(fresh.getByTestId('launcher-resume')).toContainText('Resume practice')
  await expect(fresh.getByTestId('launcher-resume')).toContainText('Vega')
  await expect(fresh.getByTestId('launcher-resume').locator('img')).toHaveAttribute('src', '/portraits/solver.png')
  const resume = fresh.waitForRequest('**/api/game/session/learn-test/resume')
  await fresh.getByTestId('launcher-resume').click()
  expect((await resume).postDataJSON()).toEqual({ checkpoint: 'after-move' })
  await expect(fresh.locator('.player-hand .card')).toHaveCount(2)
  await expect(fresh.getByTestId('learn-feedback')).toHaveCount(0)
  expect(await fresh.evaluate(() => sessionStorage.getItem('truco-practice'))).toBe('learn-test')
  await fresh.goto('/en/history')
  await fresh.getByRole('combobox').selectOption('practice')
  await expect(fresh.locator('article h2')).toHaveText('Vega')
  await fresh.getByRole('combobox').selectOption('solver')
  await expect(fresh.locator('article')).toHaveCount(0)
  await fresh.close()
})

async function twoPracticePlays(page: Page) {
  const { session, cards } = await practice(page)
  // Synthetic comparison for the second trick after a tie.
  await page.route('**/study/test.json', async route => {
    const row = { hand: [6, 2, 0], w: 1 }
    await route.fulfill({ json: {
      score: [10, 10], tc: 0, dealer: 0, format: 'study-chart/v1',
      nodes: [
        { history: [], player: 1, is_dealer: false, rows: [{ ...row, actions: [
          { c: 0, p: .25, q: .2 }, { c: 2, p: .75, q: .2004 }, { c: 6, p: 0, q: .08 },
        ] }] },
        { history: [0, 0], player: 1, is_dealer: false, rows: [{ ...row, actions: [
          { c: 2, p: 0, q: .152 }, { c: 6, p: 1, q: .2 },
        ] }] },
      ],
    } })
  })
  const plays = [
    { player: 0, visibility: 'up', card: cards[0] },
    { player: 1, visibility: 'up', card: { id: 'r', rank: '4', suit: 'SPADES' } },
  ]
  await page.route('**/api/game/session/learn-test/actions', route => {
    const second = route.request().postDataJSON().action.card_id === 'b'
    const hand = { ...session.state.current_hand.state, completed_rounds: [{ leader: 0, plays, winner: null }],
      current_round: { leader: 0, plays: second ? [{ player: 0, visibility: 'up', card: cards[1] }] : [] } }
    const view = { ...session.publicView, hand }
    const remaining = cards.slice(second ? 2 : 1)
    return route.fulfill({ json: { ...session,
      state: { ...session.state, current_hand: { ...session.state.current_hand, state: hand } },
      publicView: view, playerView: { ...view, player: 0, hand: { public_state: hand, hand: remaining } },
      legalActions: remaining.map(card => ({ type: 'play_face_up', card_id: card.id })),
    } })
  })
}

test('Practice keeps the slip beside its trick and files each play below the scorepad', async ({ page }, info) => {
  await twoPracticePlays(page)
  await page.setViewportSize({ width: 1710, height: 954 })
  await install(page, 'bento')
  await page.getByTestId('launcher-learn').click()
  await page.getByRole('button', { name: 'Start practice' }).click()
  const sheet = page.getByTestId('learn-feedback')
  const rows = sheet.getByRole('listitem')
  const slip = page.getByTestId('practice-slip')
  await page.locator('.player-hand [data-card-id="a"].is-playable').click()
  await expect(rows.first()).toContainText('In the mix')
  await expect(slip).toHaveCSS('opacity', '1')
  await expect(slip).toHaveCSS('pointer-events', 'none')
  const played = (await page.locator('.ft-played-pair').first().boundingBox())!
  // A late font swap can resize the label while it is over the trick.
  const centers = await slip.evaluate(el => {
    const center = () => {
      const rect = el.getBoundingClientRect()
      return rect.x + rect.width / 2
    }
    const initial = center()
    el.style.letterSpacing = '4px'
    const wider = center()
    el.style.removeProperty('letter-spacing')
    return [initial, wider]
  })
  for (const center of centers) expect(Math.abs(center - played.x - played.width / 2)).toBeLessThan(8)
  await page.screenshot({ path: info.outputPath('practice-desktop-slip.png') })
  const pad = (await page.locator('.ft-scorepad-slot').boundingBox())!
  const paper = (await sheet.boundingBox())!
  expect(paper.x).toBeGreaterThanOrEqual(pad.x)
  expect(paper.x + paper.width).toBeLessThanOrEqual(pad.x + pad.width)
  expect(paper.y).toBeGreaterThan(pad.y + pad.height)
  await page.locator('.player-hand [data-card-id="b"].is-playable').click()
  await expect(rows).toHaveCount(2)
  await expect(slip).toHaveText('−2.4 pp')
  await expect(slip).toHaveCSS('opacity', '1')
  await expect(rows.first().locator('em')).toHaveCSS('opacity', '1')
  await expect(sheet).not.toContainText(/%|Truco/)
  await expect(slip).toHaveCSS('opacity', '0')
  await expect(rows.last()).toContainText('−2.4 pp')
  await expect(rows.last().locator('em')).toHaveCSS('opacity', '1')
  await page.screenshot({ path: info.outputPath('practice-wide.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await sheet.getByRole('button').press('Space')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('In the mix')
  await expect(rows.last()).toContainText('−2.4 pp')
  await page.screenshot({ path: info.outputPath('practice-phone.png') })
  await sheet.getByRole('button', { name: 'Close your plays' }).click()
  await expect(rows).toHaveCount(0)
})

test('Practice respects reduced motion and keeps the slip clear of the short table controls', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 568, height: 320 })
  await twoPracticePlays(page)
  await install(page, 'bento')
  await page.getByTestId('launcher-learn').click()
  await page.getByRole('button', { name: 'Start practice' }).click()
  const slip = page.getByTestId('practice-slip')
  await expect(slip).toHaveCount(0)
  for (const id of ['a', 'b']) {
    if (id === 'b') await page.setViewportSize({ width: 320, height: 568 })
    await page.locator('.player-hand [data-card-id="' + id + '"].is-playable').click()
    await expect(slip).toHaveText(id === 'a' ? 'In the mix' : '−2.4 pp')
    await expect(slip).toHaveCSS('opacity', '1')
    const overlaps = await slip.evaluate(el => {
      const s = el.getBoundingClientRect()
      return Array.from(document.querySelectorAll('.ft-stake, .td-rail, .ft-played-pair .card')).some(other => {
        const b = other.getBoundingClientRect()
        return b.width && b.right > s.left && b.left < s.right && b.bottom > s.top && b.top < s.bottom
      })
    })
    expect(overlaps).toBe(false)
    const portrait = (await page.locator('.ft-portrait:visible').first().boundingBox())!
    const tab = (await page.getByTestId('learn-feedback').boundingBox())!
    expect(tab.x >= portrait.x + portrait.width || tab.y + tab.height <= portrait.y).toBe(true)
    expect(await slip.evaluate(el => el.getAnimations().some(a =>
      (a.effect as KeyframeEffect).getKeyframes().some(k => 'transform' in k)))).toBe(false)
  }
})

test('Vega keeps practice separate and returns to the right mode from history', async ({ page }, info) => {
  const { session } = await practice(page)
  const end = { score: { 0: 12, 1: 10 }, winner: 0, current_player: null, hand_in_progress: false, hand: null, next_dealer: 1 }
  await page.route('**/api/game/session/learn-test/actions', route => route.fulfill({ json: {
    ...session, state: { ...end, current_hand: null }, publicView: end, playerView: { ...end, player: 0 }, legalActions: [],
  } }))
  await install(page, 'zeca')
  await page.getByTestId('launcher-learn').click()
  await page.getByRole('checkbox', { name: 'Keep the same setup each hand' }).uncheck()
  await page.getByRole('button', { name: 'Start practice' }).click()
  await expect(page.locator('.ft-portrait[data-persona="solver"]').first()).toBeAttached()
  await expect(page.locator('.scorepad-header-right')).toHaveText('Vega')
  await expect(page.getByTestId('score-row-villain').getByLabel('Vega score 10')).toBeVisible()
  await page.screenshot({ path: info.outputPath('vega-table.png') })
  await page.getByTestId('live-game-settings-button').click()
  await page.getByTestId('live-game-new-match-button').click()
  const current = page.locator('.rm-live')
  await expect(current).toContainText('Vega')
  await expect(current.locator('img')).toHaveAttribute('src', '/portraits/solver.png')
  await expect(page.getByTestId('new-match-confirm-dealer-trigger')).toContainText('Vega')
  await page.screenshot({ path: info.outputPath('vega-replace.png') })
  await page.keyboard.press('Escape')
  await page.locator('.player-hand .card.is-playable').first().click()
  const result = page.getByTestId('match-complete-overlay')
  await expect(result).toContainText('Vega')
  await expect(result).toContainText('Practice complete')
  await expect(result.getByRole('group', { name: /Vega 10/ })).toBeVisible()
  await expect(result.locator('.match-result-portrait img')).toHaveAttribute('src', '/portraits/solver.png')
  await page.screenshot({ path: info.outputPath('vega-result.png') })
  await page.goto('/en')
  for (const [title, filter] of [['Practice', 'practice'], ['Play', 'solver']]) {
    await page.getByRole('button', { name: title, exact: true }).click()
    if (filter === 'practice') await page.getByRole('checkbox', { name: 'Keep the same setup each hand' }).uncheck()
    else await page.getByRole('button', { name: 'Vega', exact: true }).click()
    const history = page.locator('.rival-history')
    await expect(history).toContainText(filter === 'practice' ? '100%' : 'No matches yet')
    await history.click()
    await expect(page.getByRole('combobox')).toHaveValue(filter)
    await expect(page.locator('article')).toHaveCount(filter === 'practice' ? 1 : 0)
    await page.getByRole('button', { name: 'Statistics' }).click()
    await expect(page.getByText(filter === 'practice' ? '1 win' : 'Play a match to start your record.', { exact: true })).toBeVisible()
    await page.getByRole('link', { name: /^←/ }).first().click()
    await expect(page.getByTestId('opponent-roster')).toBeVisible()
    if (filter === 'solver') await expect(page.getByTestId('live-game-launcher-start-button')).toHaveText('Vega')
    await page.getByTestId('launcher-back').click()
  }
})

test('main menu resumes the same offline hand and only replaces on confirmation', async ({ page, context }, info) => {
  await install(page, 'zeca')
  await context.setOffline(true)
  const id = (name: string) => page.getByTestId(name)
  await id('launcher-play').click()
  await id('live-game-launcher-start-button').click()
  await expect(page).toHaveURL(/match=local-/)
  const original = page.url()
  const cards = () => page.locator('.player-hand .card').evaluateAll(list => list.map(c => c.getAttribute('data-card-id')))
  await page.locator('.player-hand .card.is-playable').first().click()
  await expect.poll(() => revision(page)).toBe(2)
  const remaining = await cards()
  expect(remaining).toHaveLength(2)
  for (const [width, height] of [[1280, 820], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await id('return-to-menu').click({ trial: true })
    await page.getByRole('link', { name: 'Scorebook' }).click({ trial: true })
    await page.screenshot({ path: info.outputPath(`nav-${width}.png`), animations: 'disabled' })
    await id('live-game-settings-button').click()
    const settings = id('live-settings-drawer')
    await expect(settings).toBeVisible()
    expect(await settings.ariaSnapshot()).toContain('Main menu')
    await expect(id('table-main-menu')).toBeInViewport()
    await page.screenshot({ path: info.outputPath(`settings-${width}.png`) })
    await id('live-settings-section-deck-toggle').click()
    await expect(id('deck-settings-spanish')).toBeVisible()
    await page.screenshot({ path: info.outputPath(`deck-${width}.png`) })
    await settings.getByRole('button', { name: 'Settings', exact: true }).click()
    if (width === 390) {
      await page.keyboard.press('Escape')
      await id('return-to-menu').click()
    } else {
      await id('table-main-menu').click()
    }
    await expect(page).toHaveURL(/\/en$/)
    await page.reload()
    await expect(id('launcher-resume')).toHaveCount(0)
    await id('launcher-play').click()
    await expect(id('launcher-resume')).toContainText('Dante')
    await expect(id('launcher-resume')).toContainText('0 – 0')
    await page.screenshot({ path: info.outputPath(`resume-${width}.png`) })
    await id('live-game-launcher-bot-option-lucia').click()
    await id('live-game-launcher-start-button').click()
    const dialog = id('live-game-new-match-confirmation')
    await expect(dialog).toContainText('Dante')
    await page.screenshot({ path: info.outputPath(`confirm-${width}.png`) })
    await dialog.getByRole('button', { name: /cancel/i }).click()
    await id('launcher-resume').click()
    await expect(page).toHaveURL(original)
    await expect.poll(cards).toEqual(remaining)
  }
  await id('live-game-settings-button').click()
  await id('table-main-menu').click()
  await id('launcher-play').click()
  await id('live-game-launcher-bot-option-lucia').click()
  await id('live-game-launcher-start-button').click()
  await id('live-game-new-match-confirmation').getByRole('button', { name: /play clara/i }).click()
  await expect(page).toHaveURL(/match=local-/)
  const current = page.url()
  expect(current).not.toBe(original)
  await page.goto('/en/history')
  await expect(page.locator('article')).toHaveCount(2)
  await expect(page.getByRole('link', { name: 'Resume' })).toHaveCount(1)
  const archived = page.locator('article').filter({ hasText: 'Dante' })
  await expect(archived).toContainText('Unfinished')
  await page.goto('/en/history#match=' + new URL(original).searchParams.get('match'))
  const replay = page.getByRole('dialog', { name: 'Replay' })
  await expect(replay).toContainText('Dante')
  await expect(replay.getByRole('slider')).toHaveValue('0')
  await expect(replay.getByRole('link', { name: 'Resume' })).toHaveCount(0)
  await expect(page.getByRole('slider')).toHaveCount(1)
  const picker = replay.getByRole('button', { name: 'Match history' })
  const paper = page.getByRole('dialog', { name: 'Match history' })
  await picker.click()
  await expect(paper.locator('[aria-current]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(paper).toBeHidden()
  await expect(picker).toBeFocused()
  await picker.click()
  await paper.getByRole('button', { name: 'Clara' }).click()
  await paper.locator('time').click()
  await expect(page).toHaveURL(/history#match=/)
  expect(new URL(page.url()).hash).toBe('#match=' + new URL(current).searchParams.get('match'))
  await expect(replay.getByRole('link', { name: 'Resume' })).toBeVisible()
  await expect(replay.getByRole('slider')).toHaveValue('0')
  await page.reload()
  await picker.click()
  await expect(paper.locator('section[aria-label="Clara"] [aria-current]')).toBeVisible()
  await paper.locator('section[aria-label="Dante"] time').click()
  expect(new URL(page.url()).hash).toBe('#match=' + new URL(original).searchParams.get('match'))
  await expect(replay.getByRole('link', { name: 'Resume' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(replay).toHaveCount(0)
  await page.getByRole('button', { name: 'Rivals' }).click()
  await page.getByRole('button', { name: /Dante/ }).click()
  await expect(page.locator('article')).toHaveCount(1)
  await expect(archived).toBeVisible()
  await expect(page.getByRole('slider')).toHaveCount(0)
  await page.goto(original)
  const recovery = id('live-match-not-found')
  await expect(recovery).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height })
    await expect(recovery).toBeInViewport({ ratio: 1 })
    expect(await recovery.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(recovery.getByRole('button', { name: /rejoin last match/i })).toContainText('Clara')
    await page.screenshot({ path: info.outputPath(`archived-${width}.png`) })
  }
  await recovery.getByRole('button', { name: /rejoin last match/i }).click()
  await expect(page).toHaveURL(current)
  await expect(id('live-game-settings-button')).toBeVisible()
})

test('arcade remembers the preview across solver modes and reloads, including Vega', async ({ page }) => {
  await page.goto('/en')
  const open = (id: string) => page.getByTestId(id).click()
  const hero = page.getByTestId('live-game-launcher-start-button')
  await expect(page.getByTestId('launcher-learn')).toHaveText('Practice')
  await open('launcher-play')
  await expect(hero).toHaveText('Nico')
  for (const rival of ['Clara', 'Vega']) {
    await page.getByRole('button', { name: rival }).click()
    await open('launcher-back')
    await open('launcher-play')
    await expect(hero).toHaveText(rival)
    await open('launcher-back')
    await open('launcher-learn')
    await expect(page.getByRole('button', { name: 'Start practice' })).toBeVisible()
    await page.locator('.rival-history').click()
    await page.getByRole('link', { name: '← Practice' }).click()
    await expect(page.getByRole('heading', { name: 'Practice', exact: true })).toBeVisible()
    await page.reload()
    await open('launcher-play')
    await expect(hero).toHaveText(rival)
    await expect(page.getByRole('button', { name: rival })).toHaveAttribute('aria-pressed', 'true')
  }
})

test('arcade previews rivals, returns from filtered history and leaves deck selection in Settings', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.goto('/en')
  await page.getByTestId('launcher-play').click()
  const roster = page.getByTestId('opponent-roster')
  await expect(roster.locator('select, .roster-deck')).toHaveCount(0)
  await expect(roster.locator('.roster-players button')).toHaveText(['Nico', 'Dante', 'Vega', 'Augusto', 'Clara'])
  const hero = page.getByTestId('live-game-launcher-start-button')
  await expect(hero).toHaveText('Nico')
  await page.screenshot({ path: info.outputPath('arcade.png') })
  const box = (await hero.boundingBox())!
  await page.mouse.move(box.x + box.width * .8, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * .2, box.y + box.height / 2)
  await page.mouse.up()
  await expect(hero).toHaveText('Dante')
  await roster.getByRole('button', { name: 'Next rival' }).click()
  await expect(hero).toHaveText('Vega')
  await roster.getByRole('button', { name: 'Previous rival' }).click()
  await expect(hero).toHaveText('Dante')
  await roster.getByRole('button', { name: 'Vega' }).click()
  await expect(hero).toHaveText('Vega')
  await roster.getByRole('button', { name: 'Nico' }).click()
  await expect(hero).toHaveText('Nico')
  await roster.locator('.rival-history').click()
  await expect(page.locator('select')).toHaveValue('simple')
  await page.getByRole('link', { name: /Choose an opponent/i }).click()
  await expect(hero).toHaveText('Nico')
  await roster.locator('.rival-history').click()
  await expect(page.locator('select')).toHaveValue('simple')
  await page.goBack()
  await expect(hero).toHaveText('Nico')
  await hero.click()
  await expect(page.getByTestId('strength-guide-host')).toHaveAttribute('data-phase', 'open')
  await page.getByRole('button', { name: 'Close card strength guide' }).click()
  await expect(page.locator('.player-hand .fcard')).toHaveCount(3)
  await page.getByTestId('live-game-settings-button').click()
  await page.getByTestId('live-settings-section-deck-toggle').click()
  await page.getByTestId('deck-settings-spanish').click()
  await page.screenshot({ path: info.outputPath('deck-setup.png') })
  await expect(page.locator('.player-hand .spcard')).toHaveCount(3)
  await expect(page.getByTestId('first-run-deck-picker')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.player-hand .spcard')).toHaveCount(3)
})

test('scorebook playback respects hand boundaries, decision time, offline navigation and controls', async ({ page, context }, info) => {
  await install(page, 'zeca')
  await context.setOffline(true)
  await page.getByTestId('launcher-play').click()
  await page.getByRole('button', { name: 'Start Match' }).click()
  await expect(page).toHaveURL(/match=local-/)
  const original = page.url()
  await page.locator('.player-hand .card.is-playable').first().click()
  await expect(page.locator('.td-decision button[data-response="accept_raise"]')).toBeEnabled()
  await page.keyboard.press('d')
  await page.keyboard.press('a')
  await page.keyboard.down('Space')
  await expect(page.locator('.player-hand .card.is-playable')).toHaveCount(2)
  await page.keyboard.down('Space')
  await page.keyboard.up('Space')
  await expect(page.locator('.player-hand .card.is-playable')).toHaveCount(2)
  // Navigating the bid leaves the selection in the hand untouched.
  await expect(page.getByTestId('hero-hand-slot-1')).toHaveAttribute('data-selected', 'true')
  await page.keyboard.press('d')
  await expect(page.getByTestId('hero-hand-slot-2')).toHaveAttribute('data-selected', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('hero-hand-slot-1')).toHaveAttribute('data-selected', 'true')
  await page.keyboard.press('Enter')
  await expect.poll(() => revision(page)).toBeGreaterThanOrEqual(5)
  await page.goto('/en/history')
  await page.getByRole('combobox').selectOption('zeca')
  await expect(page.locator('article')).toContainText('2 hands')
  await expect(page.getByRole('img', { name: /Score by hand/ })).toBeVisible()
  await page.getByRole('button', { name: 'Replay' }).click()
  const replay = page.getByRole('dialog', { name: 'Replay' })
  await expect(replay.getByRole('slider')).toBeFocused()
  await expect(replay.getByRole('slider', { name: 'Hand 1 / 2' })).toHaveValue('0')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(replay.locator('.peg-pending')).toHaveText('3')
  await expect(replay.locator('strong').filter({ hasText: 'Dante raised to 3' })).toBeVisible()
  await replay.getByRole('button', { name: 'Match stats' }).click()
  const stats = page.getByRole('dialog', { name: 'Match stats' })
  await expect(stats.getByRole('row', { name: /Raises/ })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Escape')
  await expect(stats).toBeHidden()
  await expect(replay.getByRole('slider')).toHaveValue('2')
  await page.keyboard.press('Shift+ArrowRight')
  await expect(replay.getByRole('slider', { name: 'Hand 2 / 2' })).toHaveValue('0')
  await page.keyboard.press('a')
  await expect(replay).toContainText('Dante +3')
  await page.keyboard.press('d')
  await expect(replay.getByRole('slider', { name: 'Hand 2 / 2' })).toHaveValue('0')
  await page.keyboard.press('ArrowLeft')
  await expect(replay).toContainText('Dante +3')
  await replay.getByRole('combobox', { name: 'Jump to' }).selectOption('decisions')
  await replay.getByRole('button', { name: /Hand 1.*Play 2/ }).click()
  await expect(replay).toContainText('Dante raised to 3')
  await expect(replay).not.toContainText('You accepted')
  await replay.getByRole('combobox', { name: 'Speed' }).selectOption('2')
  await replay.getByRole('slider').focus()
  await page.keyboard.press('Enter')
  await expect(replay.getByRole('button', { name: 'Pause' })).toBeEnabled()
  await expect(replay).toContainText('You accepted 3')
  await page.keyboard.press('Space')
  await expect(replay.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await page.keyboard.press('End')
  await expect(replay).toContainText('Dante +3')
  await expect(replay.getByRole('button', { name: 'Next hand' })).toBeEnabled()
  await replay.getByRole('slider').fill('1')
  await expect(replay.getByRole('slider')).toHaveValue('1')
  await replay.getByRole('button', { name: 'Next hand' }).click()
  await page.setViewportSize({ width: 320, height: 568 })
  await replay.getByRole('button', { name: 'Match record' }).click()
  await replay.getByRole('combobox', { name: 'Jump to' }).selectOption('hands')
  await page.screenshot({ path: info.outputPath('hand-index.png'), animations: 'disabled' })
  await replay.getByRole('button', { name: /^Hand 1/ }).click()
  await expect(replay.getByRole('slider', { name: 'Hand 1 / 2' })).toHaveValue('0')
  await expect(replay.getByText('Hand record')).toBeVisible()
  await replay.getByRole('button', { name: /Dante raised to 3/ }).click()
  await expect(replay.getByRole('slider')).toHaveValue('2')
  await expect(replay.getByRole('slider')).toBeInViewport()
  await page.goBack()
  await expect(replay).toHaveCount(0)
  await expect(page.getByRole('combobox')).toHaveValue('zeca')
  await expect(page.getByRole('link', { name: 'Resume' })).toHaveAttribute('href', new URL(original).pathname + new URL(original).search)
  await page.getByRole('button', { name: 'Statistics' }).click()
  await page.getByRole('button', { name: /Raises accepted/ }).click()
  await page.getByRole('button', { name: /hand 1, decision 2/ }).click()
  await expect(replay.getByRole('slider')).toHaveValue('2')
  await expect(replay).toContainText('Dante raised to 3')
  await page.goBack()
  await expect(page.getByRole('button', { name: /Raises accepted/ })).toHaveAttribute('aria-pressed', 'true')
})

test('a completed local hand reveals the rival’s face-down play in replay', async ({ page }, info) => {
  await install(page, 'lucia')
  await page.getByTestId('launcher-play').click()
  await page.getByRole('button', { name: 'Start Match' }).click()
  const cards = page.locator('.player-hand .card.is-playable')
  await expect(cards).toHaveCount(3)
  await page.getByTestId('deck-longpress').click()
  const guide = page.getByTestId('strength-guide-panel')
  await expect(guide.locator('.sg3-rank-direction')).toHaveText(['weakeststrongest', 'weakeststrongest'])
  await expect(page.getByTestId('strength-guide-host')).toHaveAttribute('data-phase', 'open')
  await guide.screenshot({ path: info.outputPath('manilhas.png') })
  await guide.getByRole('button', { name: 'Close card strength guide' }).click()
  await cards.first().click()
  await expect(page.locator('.td-decision button[data-response="accept_raise"]')).toBeEnabled()
  await page.keyboard.press('Space')
  await expect(cards).toHaveCount(2)
  await cards.first().click()
  await expect(cards).toHaveCount(1)
  await cards.first().click()
  await expect.poll(() => revision(page)).toBeGreaterThanOrEqual(6)
  await page.goto('/en/history')
  await page.getByRole('button', { name: 'Replay' }).click()
  const replay = page.getByRole('dialog', { name: 'Replay' })
  await replay.getByRole('slider').press('End')
  const king = replay.getByRole('img', { name: 'K♥, Face down' })
  await expect(king).toBeVisible()
  await replay.screenshot({ path: info.outputPath('revealed.png') })
  await replay.getByRole('slider').press('ArrowLeft')
  await expect(king).toBeVisible()
  await page.setViewportSize({ width: 375, height: 667 })
  await replay.screenshot({ path: info.outputPath('revealed-phone.png') })
})

test('first deal unfolds the strength guide once and folds back under the deck', async ({ page }, info) => {
  await page.goto('/en')
  await page.getByTestId('launcher-play').click()
  await page.getByTestId('live-game-launcher-start-button').click()
  const host = page.getByTestId('strength-guide-host')
  const peek = page.getByTestId('strength-guide-peek')
  await expect(host).toHaveAttribute('data-phase', 'opening')
  await expect(page.getByTestId('deal-overlay-card')).toHaveCount(0)
  await expect(host).toHaveAttribute('data-phase', 'open')
  await expect(host.locator('.sg3-rank-direction')).toHaveText(['weakeststrongest', 'weakeststrongest'])
  await page.screenshot({ path: info.outputPath('first-guide.png') })
  await page.getByRole('button', { name: 'Close card strength guide' }).click()
  await expect(host).toHaveAttribute('data-phase', 'closing')
  await expect(host).toHaveAttribute('data-phase', 'closed')
  await expect(peek).toHaveCSS('outline-style', 'none')
  await page.screenshot({ path: info.outputPath('folded.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await peek.click()
  await expect(host).toHaveAttribute('data-phase', 'open')
  await page.keyboard.press('Escape')
  await expect(host).toHaveAttribute('data-phase', 'closed')
  await expect(peek).toHaveCSS('outline-style', 'none')
  await page.screenshot({ path: info.outputPath('folded-phone.png') })
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('truco.live.strengthGuide.discovery')!).opened)).toBe(true)
  await page.reload()
  await expect(peek).toBeVisible()
  await expect(host).toHaveAttribute('data-phase', 'closed')
})

test('game screens resist browser selection and dragging while controls still work', async ({ page }, info) => {
  await install(page, 'zeca')
  const title = page.getByTestId('truco-home').locator('h1')
  await title.click({ clickCount: 3 })
  await expect(title).toHaveCSS('user-select', 'none')
  const menuSuppressed = await title.evaluate(element =>
    !element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))
  expect(menuSuppressed).toBe(true)
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
  await expect(page.getByTestId('live-game-launcher-history-link')).toHaveCSS('-webkit-user-drag', 'none')
  await page.getByTestId('launcher-play').press('Enter')
  await expect(page.locator('.roster-players img').first()).toHaveCSS('-webkit-user-drag', 'none')
  await page.getByRole('button', { name: 'Start Match' }).click()
  const card = page.locator('.player-hand .card.is-playable').first()
  await expect(card).toBeVisible()
  await page.screenshot({ path: info.outputPath('table.png') })
  await card.click()
  await expect.poll(() => revision(page)).toBe(2)
  // Dante raises after the opening card in seed 42.
  await expect(page.locator('.td-decision button[data-response="accept_raise"]')).toBeEnabled()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Face down', exact: true })).toBeEnabled()
  await card.click({ button: 'right' })
  await expect.poll(() => revision(page)).toBe(4)
  await page.getByTestId('live-game-settings-button').click()
  await expect(page.getByTestId('live-settings-drawer')).toHaveCSS('user-select', 'none')
  await page.goto('/en/history')
  await page.getByRole('button', { name: 'Replay' }).click()
  await page.getByRole('slider').press('ArrowRight')
  await expect(page.getByRole('slider')).toHaveValue('1')
  await page.getByRole('slider').press('End')
  await expect(page.getByRole('dialog', { name: 'Replay' }).getByRole('img', { name: '3♦, Face down' })).toBeVisible()
})

test('match recovery keeps native text editing and context menus', async ({ page }) => {
  await page.route('**/api/game/session/missing-match**', route =>
    route.fulfill({ status: 404, json: { message: 'Missing match record.' } }))
  await page.goto('/en?match=missing-match', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: /paste link again/i }).click({ timeout: 5000 })
  const link = page.getByRole('textbox', { name: 'Match link' })
  await link.fill('old link')
  await link.press('ControlOrMeta+a')
  await link.press('x')
  await expect(link).toHaveValue('x')
  await expect(link).toHaveCSS('user-select', 'text')
  expect(await link.evaluate(element =>
    element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))).toBe(true)
})

test('menu keys move through home, opponents and settings without a pointer', async ({ page, context }, info) => {
  await install(page, 'bento')
  await context.setOffline(true)
  const play = page.getByTestId('launcher-play')
  await expect(play).toBeEnabled()
  await page.keyboard.press('s')
  await expect(page.getByText('The Solution', { exact: true })).toHaveCount(0)
  await expect(page.getByTestId('launcher-learn')).toBeFocused()
  await page.screenshot({ path: info.outputPath('home.png') })
  await page.keyboard.press('ArrowUp')
  await expect(play).toBeFocused()
  await page.keyboard.press('w')
  await expect(page.getByTestId('language-picker-launcher').getByRole('button')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(play).toBeFocused()
  await page.keyboard.press('Space')
  const start = page.getByTestId('live-game-launcher-start-button')
  await expect(start).toBeFocused()
  const name = await start.innerText()
  await page.keyboard.press('d')
  await expect(start).not.toHaveText(name)
  await expect(start).toBeFocused()
  await page.screenshot({ path: info.outputPath('opponent-focus.png') })
  await expect(start).toHaveCSS('outline-style', 'none')
  await expect(start.locator('span')).toHaveCSS('text-decoration-line', 'none')
  const selected = page.locator('.roster-players button[aria-pressed="true"]')
  await expect(selected).toHaveText(await start.innerText())
  await expect(selected).toHaveCSS('border-bottom-width', '2px')
  await expect(selected).not.toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)')
  await page.keyboard.press('ArrowLeft')
  await expect(start).toHaveText(name)
  await expect(selected).toHaveText(name)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/match=local-/)
  await expect(page.locator('.player-hand .card.is-playable').first()).toBeVisible()
  await page.keyboard.press('Escape')
  const drawer = page.getByTestId('live-settings-drawer')
  await expect(drawer).toBeVisible()
  const close = drawer.locator('.settings-close')
  await expect(close).toBeFocused()
  await page.keyboard.press('s')
  await expect(drawer.locator('.settings-options button').first()).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(close).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
})

for (const complete of [false, true]) {
  test('Practice reviews the accepted action after ' + (complete ? 'match end' : 'a hand'), async ({ page }, info) => {
    const { session } = await practice(page)
    const score = { 0: complete ? 12 : 11, 1: 10 }
    const winner = complete ? 0 : null
    const end = { ...session.publicView, score, winner, current_player: null, hand_in_progress: false, hand: null }
    await page.route('**/api/game/session/learn-test/actions', route => route.fulfill({ json: {
      ...session, state: { ...session.state, score, winner, current_hand: null },
      publicView: end, playerView: { ...end, player: 0 }, legalActions: [],
    } }))
    let deals = 0
    await page.route('**/api/game/session/learn-test/start-hand', route => {
      deals++
      return route.fulfill({ json: session })
    })
    await page.setViewportSize(complete ? { width: 390, height: 844 } : { width: 1280, height: 900 })
    await install(page, 'bento')
    await page.getByTestId('launcher-learn').click()
    await page.getByRole('checkbox', { name: 'Keep the same setup each hand' }).uncheck()
    await page.getByRole('button', { name: 'Start practice' }).click()
    const card = page.locator('.player-hand .card.is-playable').first()
    await card.click()
    const review = page.getByRole('button', { name: 'Review hand' })
    await expect(review).toBeVisible()
    const url = page.url()
    await review.click()
    const dialog = page.getByRole('dialog', { name: 'Review hand' })
    await expect(dialog).toContainText('25%')
    await expect(dialog.getByRole('heading')).toHaveText('In the mix')
    await expect(dialog.locator('tr[aria-current=true]')).toContainText('25%')
    await expect(dialog.getByTestId('study-lab-page')).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('comparison.png') })
    await dialog.getByRole('button', { name: 'Explore in the Lab' }).click()
    await expect(dialog.locator('tr[aria-current=true]')).toContainText('In the mix')
    await expect(dialog.getByTestId('hand-variations')).toBeVisible()
    await expect(dialog.getByTestId('study-lab-play-hand-button')).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('review.png') })
    await expect(page).toHaveURL(url)
    expect(deals).toBe(0)
    await dialog.getByRole('button', { name: 'Back to table' }).click()
    await expect(review).toBeVisible()
    if (!complete) {
      await page.getByRole('button', { name: 'Next hand' }).click()
      await expect(card).toBeVisible()
      await expect(page.getByTestId('learn-feedback')).toHaveCount(0)
      expect(deals).toBe(1)
    }
  })
}

test('Practice at 11–11 selects the largest cost and restores each decision before the play', async ({ page }, info) => {
  const { session } = await practice(page)
  const cards = [
    { id: 'm', rank: '5', suit: 'HEARTS' },
    { id: 'n', rank: '3', suit: 'SPADES' },
    { id: 'o', rank: '4', suit: 'DIAMONDS' },
  ]
  const score = { 0: 11, 1: 11 }
  function at(second: boolean) {
    const remaining = cards.slice(second ? 1 : 0)
    const plays = [
      { player: 0, visibility: 'up', card: cards[0] },
      { player: 1, visibility: 'up', card: { id: 'r', rank: '4', suit: 'SPADES' } },
    ]
    const hand = { ...session.state.current_hand.state, score, hand_value: 3,
      completed_rounds: second ? [{ leader: 0, plays, winner: 0 }] : [] }
    const view = { ...session.publicView, score, hand }
    return { ...session, state: { ...session.state, score, current_hand: { ...session.state.current_hand, state: hand } },
      publicView: view, playerView: { ...view, player: 0, hand: { public_state: hand, hand: remaining } },
      legalActions: remaining.map(card => ({ type: 'play_face_up', card_id: card.id })) }
  }
  const band = { score: [11, 11], tc: 0, dealer: 1 }
  const chart = JSON.parse(gunzipSync(readFileSync(new URL(
    '../../src/guide/fixtures/study-guide-data.json.gz', import.meta.url,
  ))).toString('utf8')).docs['11x11-tc0-d0.json']
  // Relabel the guide fixture for seat 1 dealing. The other file is
  // deliberately unavailable, so both the review and Lab must select seat 1.
  chart.dealer = 1
  for (const node of chart.nodes) node.player = 1 - node.player
  chart.nodes.push({ history: [11, 0], player: 0, is_dealer: false,
    rows: [{ hand: [11, 8, 0], w: 1, actions: [{ c: 8, p: 1, q: 0.4 }, { c: 0, p: 0, q: 0.4 }] }] })
  await page.route('**/study/manifest.json', r => r.fulfill({ json: {
    format: 'study-manifest/v1', queued: [], spots: [
      { ...band, dealer: 0, file: 'other-seat.json' }, { ...band, file: 'sample.json' },
    ],
  } }))
  await page.route('**/study/sample.json', r => r.fulfill({ json: chart }))
  await page.route('**/api/game/session', r => r.fulfill({ json: at(false) }))
  let count = 0
  await page.route('**/api/game/session/learn-test/actions', r => {
    if (!count++) return r.fulfill({ json: at(true) })
    const end = { score: { 0: 12, 1: 11 }, winner: 0, current_player: null, hand_in_progress: false, hand: null, next_dealer: 1 }
    return r.fulfill({ json: { ...session, state: { ...end, current_hand: null }, publicView: end, playerView: { ...end, player: 0 }, legalActions: [] } })
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  await install(page, 'bento')
  await page.getByTestId('launcher-learn').click()
  await page.getByRole('checkbox', { name: 'Keep the same setup each hand' }).uncheck()
  await page.getByRole('button', { name: 'Start practice' }).click()
  await page.locator('.player-hand [data-card-id="m"].is-playable').click({ timeout: 10000 })
  await expect(page.getByTestId('learn-feedback')).toContainText('10.62 pp')
  await expect(page.getByTestId('study-lab-page')).toHaveCount(0)
  await page.locator('.player-hand [data-card-id="n"].is-playable').click({ timeout: 10000 })
  await page.getByRole('button', { name: 'Review hand' }).click()
  const dialog = page.getByRole('dialog', { name: 'Review hand' })
  await expect(dialog.getByRole('button', { pressed: true, name: /1\. 5♥/ })).toBeVisible()
  await expect(dialog.getByRole('heading')).toContainText('10.62 pp')
  await dialog.getByRole('button', { name: 'Explore in the Lab' }).click()
  await expect(dialog.locator('tr[aria-current=true]')).toContainText('10.6 pp')
  await page.screenshot({ path: info.outputPath('learn-two-decisions.png') })
  await dialog.getByTestId('hand-variations').getByRole('group', { name: 'middle' }).getByRole('button', { name: /^K,/ }).click()
  await expect(dialog.locator('tr[aria-current=true]')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Return to your decision' }).click()
  await expect(dialog.locator('tr[aria-current=true]')).toContainText('10.6 pp')
  await dialog.getByRole('button', { name: /2\. 3♠/ }).click()
  await expect(dialog.locator('tr[aria-current=true]')).toContainText('3 You')
  await dialog.getByRole('button', { name: /1\. 5♥/ }).click()
  await expect(dialog.getByRole('heading')).toContainText('10.62 pp')
  await dialog.getByRole('button', { name: 'Explore in the Lab' }).click()
  await expect(dialog.locator('tr[aria-current=true]')).toContainText('10.6 pp')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('match-complete-overlay')).toBeVisible()
})

for (const signal of ['unreliable', 'unavailable']) {
  test('Practice withholds the cost when values are ' + signal, async ({ page }) => {
    await practice(page)
    await page.route('**/study/test.json', route => signal === 'unavailable'
      ? route.fulfill({ status: 404 })
      : route.fulfill({ json: {
        score: [10, 10], tc: 0, dealer: 0, format: 'study-chart/v1',
        certificate: { assert_qgap_pp: 5 },
        nodes: [{ history: [], player: 1, is_dealer: false, rows: [{
          hand: [6, 2, 0], w: 1,
          actions: [{ c: 0, p: 1, q: 0.1 }, { c: 2, p: 0, q: 0.16 }, { c: 6, p: 0, q: 0.1 }],
        }] }],
      } }))
    await page.setViewportSize({ width: 390, height: 844 })
    await install(page, 'bento')
    await page.getByTestId('launcher-learn').click()
    await page.getByRole('button', { name: 'Start practice' }).click()
    await page.locator('.player-hand .card.is-playable').first().click()
    const feedback = page.getByTestId('learn-feedback')
    await expect(feedback).toContainText(signal === 'unavailable' ? 'No estimate' : 'Uncertain')
    await expect(feedback).not.toContainText('pp')
  })
}

for (const retry of [false, true]) {
  test('Practice compact review survives offline reload' + (retry ? ' after retry' : ''), async ({ page, context }, info) => {
    const { session } = await practice(page)
    await page.setViewportSize(retry ? { width: 375, height: 812 } : { width: 1280, height: 840 })
    let packets = 0
    let charts = 0
    await page.route('**/study/manifest.json', r => r.fulfill({ json: {
      release: { id: practiceRelease }, spots: [{ score: [10,10], tc: 0, dealer: 0, file: 'test.json' }],
    } }))
    await context.route('**/study/test.json', r => { charts++; return r.abort() })
    await page.route('**/practice/**', r => {
      expect(new URL(r.request().url()).pathname).toBe('/practice/v1/' + practiceRelease + '/0/0.bin')
      expect(r.request().headers().referer).toBeUndefined()
      packets++
      if (retry && packets === 1) return r.fulfill({ status: 503 })
      return r.fulfill({ body: gzipSync(JSON.stringify({
        source: sources[0][0].sha256, key: '0', threshold: 5, residue: .01,
        nodes: [[[], [{ hand: [6,2,0], w: 1, actions: [
          { c: 0, p: .25, q: .2 }, { c: 2, p: .75, q: .2004 }, { c: 6, p: 0, q: .08 },
        ] }]]],
      })) })
    })
    const end = { ...session.publicView, hand_in_progress: false, hand: null, score: { 0: 12, 1: 10 }, winner: 0, current_player: null }
    await page.route('**/api/game/session/learn-test/actions', r => r.fulfill({ json: {
      ...session, state: { ...session.state, ...end, current_hand: null }, publicView: end,
      playerView: { ...end, player: 0 }, legalActions: [],
    } }))
    await install(page, 'bento')
    await page.getByTestId('launcher-learn').click()
    await page.getByRole('button', { name: 'Start practice' }).click()
    await expect.poll(() => packets).toBe(1)
    await expect(page.getByTestId('learn-feedback')).toHaveCount(0)
    await page.locator('.player-hand [data-card-id="a"].is-playable').click()
    await page.getByRole('button', { name: 'Review hand' }).click()
    const dialog = page.getByRole('dialog', { name: 'Review hand' })
    await expect(dialog.getByRole('heading')).toHaveText('In the mix')
    expect(packets).toBe(retry ? 2 : 1)
    expect(charts).toBe(0)
    await context.setOffline(true)
    await page.goto('/en/history')
    await page.reload()
    await page.getByRole('button', { name: /Review hand 1/ }).click()
    await expect(dialog.locator('tr[aria-current=true]')).toContainText('25%')
    await expect(dialog.locator('tr[aria-current=true]')).toContainText('60%')
    await expect(dialog.getByTestId('study-lab-page')).toHaveCount(0)
    await expect(dialog).toContainText('Reconnect to explore')
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('saved.png') })
    await dialog.getByRole('button', { name: 'Scorebook' }).click()
    await expect(dialog).toHaveCount(0)
    await page.getByLabel('Match options').click()
    await page.getByRole('article').getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page.locator('article')).toHaveCount(0)
    await page.reload()
    await expect(page.getByText('No matches recorded yet.')).toBeVisible()
    expect(charts).toBe(0)
    expect(packets).toBe(retry ? 2 : 1)
  })
}

// Run with PRACTICE_PACK_TEST=1 after materializing the public release.
// Only the deal and session replies are fixtures. Both grades come from real files.
if (process.env.PRACTICE_PACK_TEST === '1') {
  for (const eleven of [false, true]) test('Practice serves real opening and continuation packets without full charts at ' +
    (eleven ? '11–11' : '10–10'), async ({ page }, info) => {
    const { session } = await practice(page)
    const score = eleven ? { 0: 11, 1: 11 } : session.publicView.score
    const cards = (eleven ? ['K', '2', '3'] : ['3', '2', 'K']).map((rank, i) => ({ id: String(i), rank, suit: 'HEARTS' }))
    const received: string[] = []
    const large: string[] = []
    page.on('response', response => {
      const path = new URL(response.url()).pathname
      if (path.startsWith('/practice/')) received.push(path)
      if (path.endsWith('/test.json') || path.includes('-tc0-d')) large.push(path)
    })
    await page.route('**/study/manifest.json', r => r.fulfill({ json: { release: { id: practiceRelease }, spots: [] } }))
    const at = (next: boolean) => {
      const plays = [
        { player: 0, visibility: 'up', card: cards[0] },
        { player: 1, visibility: 'up', card: { id: 'j', rank: 'J', suit: 'DIAMONDS' } },
      ]
      const hand = { ...session.state.current_hand.state, score, hand_value: eleven ? 3 : 1, completed_rounds: next ? [{ leader: 0, plays, winner: 0 }] : [] }
      const view = { ...session.publicView, score, hand }
      const remaining = cards.slice(Number(next))
      return { ...session, state: { ...session.state, score, current_hand: { ...session.state.current_hand, state: hand } },
        publicView: view, playerView: { ...view, player: 0, hand: { public_state: hand, hand: remaining } },
        legalActions: remaining.map(card => ({ type: 'play_face_up', card_id: card.id })) }
    }
    await page.route('**/api/game/session', r => r.fulfill({ json: at(false) }))
    await page.route('**/api/game/session/learn-test/actions', r => {
      if (r.request().postDataJSON().action.card_id === '0') return r.fulfill({ json: at(true) })
      const end = { score: eleven ? { 0: 12, 1: 11 } : { 0: 10, 1: 12 }, winner: eleven ? 0 : 1, hand_in_progress: false, current_player: null, hand: null }
      return r.fulfill({ json: { ...session, state: { ...end, current_hand: null },
        publicView: end, playerView: { ...end, player: 0 }, legalActions: [] } })
    })
    await page.setViewportSize({ width: 1280, height: 840 })
    await install(page, 'bento')
    await page.getByTestId('launcher-learn').click()
    await page.getByRole('button', { name: 'Start practice' }).click()
    await page.locator('.player-hand [data-card-id="0"].is-playable').click()
    await expect(page.getByTestId('practice-slip')).toHaveText(eleven ? '−8.72 pp' : 'In the mix')
    await page.locator('.player-hand [data-card-id="1"].is-playable').click()
    await page.getByRole('button', { name: 'Review hand' }).click()
    const dialog = page.getByRole('dialog', { name: 'Review hand' })
    if (eleven) {
      const prefix = '/practice/v2/' + elevenPins['11x11-tc0-d1'][0] + '/'
      expect(received).toEqual([prefix + '0.bin', prefix + '0-5-4.bin'])
      expect(large).toEqual([])
      await expect(dialog.getByRole('heading')).toHaveText('−8.72 pp')
      await dialog.getByRole('button', { name: /2\. 2♥/ }).click()
      await expect(dialog.getByRole('heading')).toHaveText('In the mix')
      await page.context().setOffline(true)
      await page.goto('/en/history')
      await page.reload()
      await page.getByRole('button', { name: /Review hand 1/ }).click()
      await expect(dialog.getByRole('heading')).toHaveText('−8.72 pp')
      await page.screenshot({ path: info.outputPath('eleven-offline.png') })
      return
    }
    await expect(dialog.getByRole('heading')).toHaveText('−5.1 pp')
    await expect(dialog.locator('tr[aria-current=true]')).toContainText('58.5%')
    await page.screenshot({ path: info.outputPath('actual-desktop.png') })
    await dialog.getByRole('button', { name: /1\. 3♥/ }).click()
    await expect(dialog.locator('tr[aria-current=true]')).toContainText('23.5%')
    await page.setViewportSize({ width: 375, height: 812 })
    await page.screenshot({ path: info.outputPath('actual-phone.png') })
    expect(received).toEqual(['0', '0-8-4'].map(key => '/practice/v1/' + practiceRelease + '/0/' + key + '.bin'))
    expect(large).toEqual([])
  })

  test('Practice includes the fourth action after accepting eleven', async ({ request }) => {
    const hash = elevenPins['11x10-tc0-d1'][1]
    const base = '/practice/v2/' + hash + '/'
    const response = await request.get(base + '1-33-8-4-7.bin')
    expect(response.status()).toBe(200)
    expect(response.headers()['cache-control']).toContain('immutable')
    const data = JSON.parse(gunzipSync(await response.body()).toString())
    expect(data.source).toBe(hash)
    expect(data.key).toBe('1-33-8-4-7')
    expect(data.nodes[0][0]).toEqual([33, 8, 4, 7])
    const miss = await request.get(base + '1-33-8-4-18.bin')
    expect(miss.status()).toBe(404)
    expect(miss.headers()['cache-control']).toContain('no-store')
  })

  test('Practice keeps the numbered dealer seat distinct from the acting role at 11–11', async ({ request }) => {
    // Same opening player holding 3, 2, K after K beats J. Both solves
    // contain the opening player and dealer, but use different mixtures.
    for (const seat of [0, 1]) {
      const hash = elevenPins['11x11-tc0-d' + seat][0]
      const weights = async (key: string) => {
        const response = await request.get('/practice/v2/' + hash + '/' + key + '.bin')
        expect(response.status()).toBe(200)
        const node = JSON.parse(gunzipSync(await response.body()).toString()).nodes[0]
        const row = node[1].find((r: { hand: number[] }) => r.hand.join() === '8,7,5')
        return row.actions.map((a: { p: number }) => a.p)
      }
      expect((await weights('0-5-4'))[0]).toBe(seat ? .989419 : .640925)
      expect(await weights('1-4')).toEqual([1, 0, 0])
    }
  })
}

test('Practice pins a range, repeats after match point and separates drill statistics', async ({ page }, info) => {
  const { session } = await practice(page)
  const starts: Record<string, unknown>[] = []
  await page.route('**/api/game/session', route => {
    starts.push(route.request().postDataJSON())
    return route.fulfill({ json: { ...session, matchId: starts.length === 1 ? 'learn-test' : 'another-deal' } })
  })
  const end = { score: { 0: 13, 1: 10 }, winner: 0, current_player: null, hand_in_progress: false, hand: null, next_dealer: 0 }
  await page.route('**/api/game/session/learn-test/actions', route => route.fulfill({ json: {
    ...session, state: { ...end, current_hand: null }, publicView: end, playerView: { ...end, player: 0 }, legalActions: [],
  } }))
  await install(page, 'simple')
  await page.getByTestId('launcher-learn').click()
  await expect(page.getByRole('checkbox', { name: 'Keep the same setup each hand' })).toBeChecked()
  await expect(page.getByRole('combobox', { name: 'Your position' }).locator('option')).toHaveCount(2)
  const range = page.getByRole('button', { name: /Starting hands/ })
  await expect(range).toContainText('All hands')
  await range.click()
  const dialog = page.getByRole('dialog', { name: 'Starting hands' })
  const text = dialog.getByRole('textbox')
  await dialog.getByRole('combobox', { name: /Highest/ }).selectOption('12')
  await expect(text).toHaveValue('5c ? ?')
  await expect(dialog).toContainText('703 possible hands')
  await dialog.getByRole('button', { name: 'Add pattern' }).click()
  await expect(text).toHaveValue('5c ? ? | ? ? ?')
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeDisabled()
  await text.press('Enter')
  await expect(dialog).toContainText('Choose a card or remove the empty row.')
  await text.fill('mc mc ?')
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeDisabled()
  await text.fill('mc ? ? | A 7 4')
  await expect(dialog.getByRole('combobox', { name: /Middle.*2/ })).toHaveValue('2')
  await page.screenshot({ path: info.outputPath('hands-wide.png') })
  await page.setViewportSize({ width: 390, height: 740 })
  await page.screenshot({ path: info.outputPath('hands.png') })
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(range).toContainText('5c ? ? | a 7 4')
  const vira = page.getByRole('combobox', { name: 'Vira' })
  await vira.selectOption('3')
  await expect(range).toContainText('All hands')
  await vira.selectOption('4')
  await expect(range).toContainText('5c ? ? | a 7 4')
  await expect(page.getByTestId('live-match-connection-note')).toBeEmpty()
  await page.screenshot({ path: info.outputPath('spot.png') })
  await page.setViewportSize({ width: 1280, height: 840 })
  await page.screenshot({ path: info.outputPath('spot-wide.png') })
  await page.getByRole('button', { name: 'Start practice' }).click()
  await page.locator('.player-hand .card.is-playable').first().click()
  const again = page.getByRole('button', { name: /Deal again/ })
  await expect(again).toBeVisible()
  await expect(page.getByTestId('match-complete-overlay')).toHaveCount(0)
  await page.getByRole('button', { name: 'Review hand' }).click()
  await expect(page.getByRole('dialog', { name: 'Review hand' })).toContainText('25%')
  await page.getByRole('button', { name: 'Back to table' }).click()
  await again.click()
  await expect(page).toHaveURL(/match=another-deal/)
  await page.getByTestId('live-game-study-hand-button').click()
  await expect(page.getByRole('dialog', { name: 'Hands' }).getByRole('link')).toHaveCount(2)
  await page.keyboard.press('Escape')
  expect(starts).toHaveLength(2)
  for (const start of starts) {
    expect(start).toMatchObject({ practiceOpening: '10x10', startingDealer: 1,
      drill: { vira: '4', dealer: 1, range: '5c ? ? | a 7 4' } })
    expect(start).not.toHaveProperty('heroHand')
  }
  expect(starts[0].requestId).not.toEqual(starts[1].requestId)
  await page.goto('/en/history')
  await page.getByRole('combobox').selectOption('practice')
  await expect(page.getByRole('article')).toHaveCount(0)
  await page.getByRole('combobox').selectOption('drills')
  await expect(page.getByRole('article')).toHaveCount(2)
  await page.getByRole('button', { name: 'Statistics' }).click()
  await expect(page.getByText('Rated plays').locator('..')).toContainText('1')
  await expect(page.getByText('Plays with a cost').locator('..')).toContainText('0')
  await page.screenshot({ path: info.outputPath('drill-stats.png') })
})

test('Practice keeps the selected range, score and position across a Scorebook visit', async ({ page }) => {
  // install() would reset the saved dealer preference on every navigation.
  await page.goto('/en')
  await page.getByTestId('launcher-learn').click()
  const opening = page.getByRole('combobox', { name: /Starting score/ })
  const position = page.getByRole('combobox', { name: 'Your position' })
  const vira = page.getByRole('combobox', { name: 'Vira' })
  await opening.selectOption('11x7')
  await position.selectOption('0')
  await vira.selectOption('6')
  const range = page.getByRole('button', { name: /Starting hands/ })
  await range.click()
  await page.getByRole('textbox').fill('mc ? ? | 3 2 ?')
  await page.getByRole('button', { name: 'Done' }).click()
  await page.locator('.rival-history').click()
  await expect(page.getByRole('combobox')).toHaveValue('drills')
  await page.getByRole('link', { name: '← Practice' }).click()
  await expect(opening).toHaveValue('11x7')
  await expect(position).toHaveValue('0')
  await expect(vira).toHaveValue('6')
  await expect(range).toContainText('7c ? ? | 3 2 ?')
})

test('Practice allows a new drill deal after Vega passes before the player acts', async ({ page }) => {
  const { session } = await practice(page)
  const end = { score: { 0: 8, 1: 11 }, winner: null, current_player: null, hand_in_progress: false, hand: null, next_dealer: 1 }
  const starts: Record<string, unknown>[] = []
  await page.route('**/api/game/session', route => {
    starts.push(route.request().postDataJSON())
    if (starts.length === 2) return route.fulfill({ status: 429,
      json: { code: 'RATE_LIMITED', message: 'Wait', details: { retry_after_seconds: 2 } } })
    return route.fulfill({ json: { ...session, matchId: 'pass-' + starts.length,
      state: { ...end, current_hand: null }, publicView: end, playerView: { ...end, player: 0 }, legalActions: [] } })
  })
  await install(page, 'simple')
  await page.getByTestId('launcher-learn').click()
  await page.getByRole('combobox', { name: /Starting score/ }).selectOption('7x11')
  await page.getByRole('button', { name: 'Start practice' }).click()
  await expect(page.getByRole('button', { name: 'Review hand' })).toHaveCount(0)
  await page.getByRole('button', { name: /Deal again/ }).click()
  const note = page.getByTestId('live-session-failure')
  await expect(note.getByTestId('rate-limit-countdown')).toBeVisible()
  const retry = note.getByRole('button', { name: /try again/i })
  await expect(retry).toBeDisabled()
  await retry.click()
  await expect(page).toHaveURL(/match=pass-3/)
  expect(starts[2]).toEqual(starts[1])
  expect(starts[1]).toMatchObject({ replaceMatchId: 'pass-1', practiceOpening: '7x11' })
})

test('Play and Practice have independent saves and a drill can continue as a match', async ({ page }, info) => {
  const { session } = await practice(page)
  const id = (name: string) => page.getByTestId(name)
  const hands = id('live-game-study-hand-button')
  const playStart = id('live-game-launcher-start-button')
  const menu = id('return-to-menu')
  const log = page.getByRole('dialog', { name: 'Hands' })
  await page.route('**/api/game/session/learn-test/resume', route => route.fulfill({ json: session }))
  await install(page, 'bento')
  await page.setViewportSize({ width: 1280, height: 820 })
  await id('launcher-learn').hover()
  await page.screenshot({ path: info.outputPath('menu.png') })
  await id('launcher-learn').click()
  await playStart.click()
  await hands.click()
  const current = log.getByRole('link', { name: /Current hand/ })
  await expect(current).toHaveAttribute('href', '/en/lab/study?s=10x10%20v4%20mao!%5Ba%207%204%5D&seat=1')
  await page.screenshot({ path: info.outputPath('practice-hands.png') })
  await page.keyboard.press('Escape')
  await menu.click()
  await id('launcher-play').click()
  await id('live-game-launcher-bot-option-bento').click()
  await playStart.click()
  await expect(page).toHaveURL(/match=local-/)
  await expect(hands).toBeEnabled()
  await page.screenshot({ path: info.outputPath('walnut.png') })
  await menu.click()
  await id('launcher-play').click()
  await id('live-game-launcher-bot-option-lucia').click()
  await playStart.click()
  const replace = id('live-game-new-match-confirmation')
  await expect(replace.locator('.rm-live')).not.toContainText('Vega')
  await replace.getByRole('button', { name: 'Play Clara' }).click()
  await expect(hands).toBeEnabled()
  const game = page.url()
  await menu.click()
  await page.reload()
  await expect(page.locator('.home-menu button')).toHaveText(['Play', 'Practice'])
  await expect(id('launcher-resume')).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 760 })
  await page.screenshot({ path: info.outputPath('lanes.png') })
  const resume = id('launcher-resume')
  await id('launcher-learn').click()
  await expect(resume).toContainText('Vega')
  await expect(resume).not.toContainText('Clara')
  await expect(resume).toBeFocused()
  await page.screenshot({ path: info.outputPath('practice-resume.png') })
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.screenshot({ path: info.outputPath('practice-wide.png') })
  await page.setViewportSize({ width: 390, height: 760 })
  await resume.click()
  await expect(page).toHaveURL(/match=learn-test/)
  await hands.click()
  await page.screenshot({ path: info.outputPath('phone-hands.png') })
  await log.getByRole('button', { name: /Continue as a match/ }).click()
  await expect(log).toHaveCount(0)
  await expect(page.locator('.player-hand .card')).toHaveCount(3)
  await expect(page).toHaveURL(/match=learn-test/)
  await page.reload()
  await hands.click()
  await expect(current).toBeVisible()
  await expect(log.getByText('Continue as a match')).toHaveCount(0)
  await page.keyboard.press('Escape')
  const score = { 0: 11, 1: 10 }
  const end = { ...session.publicView, score, current_player: null, hand_in_progress: false, hand: null }
  await page.route('**/api/game/session/learn-test/actions', route => route.fulfill({ json: {
    ...session, state: { ...session.state, score, current_hand: null },
    publicView: end, playerView: { ...end, player: 0 }, legalActions: [],
  } }))
  const next = structuredClone(session)
  next.state.current_hand.state.dealer = 0
  next.state.current_hand.state.turnup.rank = '7'
  for (const view of [next.state.current_hand.state, next.publicView, next.playerView, next.state]) view.score = score
  await page.route('**/api/game/session/learn-test/start-hand', route => route.fulfill({ json: next }))
  await page.locator('.player-hand .card.is-playable').first().click()
  await page.getByRole('button', { name: 'Next hand' }).click()
  await hands.click()
  await expect(current).toContainText('11 × 10 / Vira 7 / Pé')
  await expect(log.getByRole('link', { name: /Hand 1/ })).toContainText('10 × 10 / Vira 4 / Mão')
  await page.keyboard.press('Escape')
  await menu.click()
  await id('launcher-play').click()
  await expect(resume).toContainText('Clara')
  await expect(resume).not.toContainText('Vega')
  await expect(resume).toBeFocused()
  await page.screenshot({ path: info.outputPath('play-resume.png') })
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.screenshot({ path: info.outputPath('play-wide.png') })
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(game)
})

test('Play opens previous and current hands in the Lab from a local match', async ({ page, context }, info) => {
  await practice(page)
  await install(page, 'bento')
  await page.getByTestId('launcher-play').click()
  await page.getByTestId('live-game-launcher-start-button').click()
  const hands = page.getByTestId('live-game-study-hand-button')
  await expect(hands).toBeEnabled()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: info.outputPath('table.png') })
  await page.locator('.td-rail-fold').click()
  await expect(page.getByTestId('score-row-villain')).toHaveAttribute('data-score-points', '1')
  await expect.poll(() => revision(page)).toBeGreaterThanOrEqual(3)
  await hands.click()
  const dialog = page.getByRole('dialog', { name: 'Hands' })
  await expect(dialog.getByRole('link')).toHaveCount(2)
  await expect(dialog.getByRole('link', { name: /Current hand/ })).toContainText('0 × 1')
  await page.screenshot({ path: info.outputPath('history.png') })
  const opened = context.waitForEvent('page')
  await dialog.getByRole('link', { name: /Hand 1/ }).click()
  const lab = await opened
  await expect(lab).toHaveURL(/lab\/study\?s=0x0/)
  await expect(lab.getByText(/hasn’t been published/)).toBeVisible()
  await expect(lab.locator('strong')).toHaveCount(3)
  await lab.screenshot({ path: info.outputPath('recording.png') })
  await lab.close()
  await context.setOffline(true)
  await expect(dialog.getByRole('link')).toHaveCount(0)
  await expect(dialog).toContainText('Reconnect')
})

test('Scorebook estimates Truco Elo from saved full games offline', async ({ page, context }, info) => {
  await install(page, 'simple')
  await page.goto('/en/history')
  const stats = page.getByRole('button', { name: 'Statistics' })
  const elo = page.getByRole('region', { name: 'Your Truco Elo' })
  await stats.click()
  await expect(elo).toContainText('Finish a full match')
  // Seed the same summaries the offline engine saves. No replay frames are required.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const db = indexedDB.open('truco-local')
    db.onerror = () => reject(db.error)
    db.onsuccess = () => {
      const tx = db.result.transaction('scorebook', 'readwrite')
      const book = tx.objectStore('scorebook')
      for (let i = 0; i < 24; i++) {
        const win = i % 3 !== 0
        book.put({
          version: 1, id: String(i), opponent: 'simple', botKind: 'simple', opponentVersion: '1',
          source: 'local', botProfile: null, humanPlayer: 0, frameCount: 0, updatedAt: Date.now() + i,
          score: win ? [12, 8] : [7, 12], outcome: win ? 'win' : 'loss',
          behavior: { actions: 0, trucoCalls: 0, raises: 0, accepted: 0, folded: 0, hiddenPlays: 0, cardsPlayed: 0 },
        }, String(i))
      }
      tx.oncomplete = () => { db.result.close(); resolve() }
      tx.onabort = () => reject(tx.error)
    }
  }))
  await context.setOffline(true)
  await page.reload()
  await stats.click()
  await expect(elo).toContainText('24 rated matches')
  const rating = await elo.locator('strong').innerText()
  await expect(elo.locator('strong')).toHaveText('1613')
  await expect(elo).toContainText('+59 after beating Nico')
  await expect(elo).toContainText('All against Nico')
  await expect(elo.getByRole('link', { name: /Try Dante/ })).toBeVisible()
  await page.screenshot({ path: info.outputPath('stats.png') })
  await elo.locator('summary').click()
  await expect(elo).toContainText('20 matches ago 1252 → 1613')
  await expect(elo.getByRole('row', { name: /Vega/ })).toContainText('2400')
  await expect(elo.getByRole('row', { name: /Nico/ })).toContainText('16–8')
  await page.screenshot({ path: info.outputPath('elo.png') })
  await page.getByRole('combobox').selectOption('simple')
  await expect(elo).toHaveCount(0)
  await page.getByRole('combobox').selectOption('all')
  await expect(elo.locator('strong')).toHaveText(rating)
  await page.setViewportSize({ width: 360, height: 780 })
  await expect(elo).toBeInViewport()
  await page.screenshot({ path: info.outputPath('elo-phone.png') })
  await expect.poll(() => elo.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await elo.getByRole('link', { name: /Try Dante/ }).click()
  await expect(page.getByTestId('live-game-launcher-bot-option-zeca')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Start Match' })).toBeVisible()
  await expect(page).not.toHaveURL(/match=local-/)
  for (const [locale, tab, name] of [
    ['pt-BR', 'Estatísticas', 'Seu Elo no truco'],
    ['es', 'Estadísticas', 'Tu Elo de truco'],
  ]) {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/' + locale + '/history')
    await page.getByRole('button', { name: tab }).click()
    const section = page.getByRole('region', { name })
    await expect(section.locator('strong')).toHaveText(rating)
    await section.locator('summary').click()
    await expect(section.getByRole('row', { name: /Nico/ })).toContainText('16–8')
    await expect.poll(() => section.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await section.evaluate(el => el.scrollIntoView({block:'start'}))
    await page.screenshot({ path: info.outputPath('elo-' + locale + '.png') })
  }
})
