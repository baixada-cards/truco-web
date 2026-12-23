import { chromium, expect, test, type Page } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function install(page: Page, bot: string) {
  await page.addInitScript(kind => {
    // Fix the deal and bot stream so the first card cannot end the hand.
    const random = crypto.getRandomValues.bind(crypto)
    Object.defineProperty(crypto, 'getRandomValues', { value: (buffer: Uint32Array) =>
      buffer instanceof Uint32Array && buffer.length === 1 ? buffer.fill(42) : random(buffer) })
    localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({ fastMode: true }))
    localStorage.setItem('truco-live-match-setup-v1', JSON.stringify({ selectedBotKind: kind, newMatchDealerChoice: 1 }))
  }, bot)
  await page.goto('/en', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('html')).toHaveAttribute('data-offline-shell', 'ready', { timeout: 30000 })
}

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
    await page.getByTestId('live-game-launcher-bot-option-solver').click()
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
    await replay.getByRole('button', { name: 'Next' }).click()
    await expect(replay).toContainText('Step 2 / 2')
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
      if (document.querySelector('.td-decision button:enabled[aria-keyshortcuts="Space"]')) return 'Space'
      if (document.querySelector('.player-hand .card.is-playable')) return 'w'
      return null
    }, undefined, { timeout: 6000 }).then(handle => handle.jsonValue())
    if (!key || key === 'done') break
    keys.push(key)
    await page.keyboard.press(key)
  }
  await expect(result.getByRole('button', { name: 'Rematch' })).toBeFocused()
  await info.attach('keys played', { body: keys.join(' '), contentType: 'text/plain' })
  await page.screenshot({ path: info.outputPath('offline-result.png'), animations: 'disabled' })
  await page.keyboard.press('Enter')
  await expect(page).not.toHaveURL(first)
  await expect(page).toHaveURL(/match=local-/)
  await expect(result).toHaveCount(0)
  await expect(page.locator('.player-hand .card')).toHaveCount(3)
  await expect.poll(() => revision(page)).toBe(1)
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

test('Learn grades only a committed move using the original hand and Study values', async ({ page }, info) => {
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
  await page.context().route('**/study/manifest.json', route => route.fulfill({ json: { spots: [{ ...band, file: 'test.json' }] } }))
  await page.context().route('**/study/test.json', route => route.fulfill({ json: {
    ...band, format: 'study-chart/v1', nodes: [{ history: [], player: 1, is_dealer: false,
      rows: [{ hand: [6,2,0], w: 1, actions: [0,2,6].map(c => ({ c, p: 0.25, q: 0.2 })).concat({ c: 27, p: 0.25, q: 0.22 }) }] }],
  } }))
  await page.route('**/api/game/session/solver-bot', route => route.fulfill({ json: { enabled: true, profiles: 1 } }))
  await page.route('**/api/game/session', route => route.fulfill({ json: session }))
  await page.route('**/api/game/session/learn-test/actions', route => route.fulfill({ json: {
    ...session, checkpoint: 'after-move', playerView: { ...session.playerView, hand: { public_state: hand, hand: cards.slice(1) } },
  } }))
  await page.setViewportSize({ width: 390, height: 844 })
  await install(page, 'bento')
  await page.getByTestId('launcher-learn').click()
  await page.screenshot({ path: info.outputPath('learn-title.png') })
  await page.getByRole('button', { name: 'Start practice' }).click()
  const card = page.locator('.player-hand .card.is-playable').first()
  await expect(card).toBeVisible()
  await expect(page.getByTestId('learn-feedback')).toHaveCount(0)
  await card.click()
  const feedback = page.getByTestId('learn-feedback')
  await expect(feedback).toContainText('1.00 pp')
  await expect(feedback).toContainText('mixes')
  await page.screenshot({ path: info.outputPath('learn.png') })
  await page.getByTestId('live-game-settings-button').click()
  await page.getByTestId('table-main-menu').click()
  const fresh = await page.context().newPage()
  await fresh.route('**/api/game/session/learn-test/resume', route => route.fulfill({ json: {
    ...session, checkpoint: 'restored', playerView: { ...session.playerView, hand: { public_state: hand, hand: cards.slice(1) } },
  } }))
  await fresh.goto('/en')
  await expect(fresh.getByTestId('launcher-resume')).toContainText('Resume practice')
  const resume = fresh.waitForRequest('**/api/game/session/learn-test/resume')
  await fresh.getByTestId('launcher-resume').click()
  expect((await resume).postDataJSON()).toEqual({ checkpoint: 'after-move' })
  await expect(fresh.locator('.player-hand .card')).toHaveCount(2)
  await expect(fresh.getByTestId('learn-feedback')).toHaveCount(0)
  expect(await fresh.evaluate(() => sessionStorage.getItem('truco-practice'))).toBe('learn-test')
  await fresh.close()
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
    await expect(id('launcher-resume')).toContainText('Dante')
    await expect(id('launcher-resume')).toContainText('0 – 0')
    await page.screenshot({ path: info.outputPath(`resume-${width}.png`) })
    await id('launcher-play').click()
    await id('live-game-launcher-bot-option-lucia').click()
    await id('live-game-launcher-start-button').click()
    const dialog = id('live-game-new-match-confirmation')
    await expect(dialog).toContainText('Dante')
    await page.screenshot({ path: info.outputPath(`confirm-${width}.png`) })
    await dialog.getByRole('button', { name: /cancel/i }).click()
    await id('launcher-back').click()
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
  await expect(replay).toContainText('Step 1')
  await expect(replay.getByRole('link', { name: 'Resume' })).toHaveCount(0)
  await expect(page.getByRole('slider')).toHaveCount(1)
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

test('arcade previews rivals, returns from filtered history and leaves deck selection in Settings', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.goto('/en')
  await page.getByTestId('launcher-play').click()
  const roster = page.getByTestId('opponent-roster')
  await expect(roster.locator('select, .roster-deck')).toHaveCount(0)
  await expect(roster.locator('.roster-players button')).toHaveText(['Nico', 'Dante', 'Vega', 'Augusto', 'Clara'])
  const hero = page.getByTestId('live-game-launcher-start-button')
  await expect(hero).toHaveText('Dante')
  await page.screenshot({ path: info.outputPath('arcade.png') })
  const box = (await hero.boundingBox())!
  await page.mouse.move(box.x + box.width * .8, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * .2, box.y + box.height / 2)
  await page.mouse.up()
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
  await expect(page.locator('.td-decision button[aria-keyshortcuts="Space"]')).toBeEnabled()
  await page.keyboard.press('d')
  await page.keyboard.down('Space')
  await expect(page.locator('.player-hand .card.is-playable')).toHaveCount(2)
  await page.keyboard.down('Space')
  await page.keyboard.up('Space')
  await expect(page.locator('.player-hand .card.is-playable')).toHaveCount(2)
  await expect(page.getByTestId('hero-hand-slot-2')).toHaveAttribute('data-selected', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('hero-hand-slot-1')).toHaveAttribute('data-selected', 'true')
  await page.keyboard.press('w')
  await expect.poll(() => revision(page)).toBeGreaterThanOrEqual(5)
  await page.goto('/en/history')
  await page.getByRole('combobox').selectOption('zeca')
  await expect(page.locator('article')).toContainText('2 hands')
  await expect(page.getByRole('img', { name: /Score by hand/ })).toBeVisible()
  await page.getByRole('button', { name: 'Replay' }).click()
  const replay = page.getByRole('dialog', { name: 'Replay' })
  await expect(replay.getByRole('slider')).toBeFocused()
  await expect(replay).toContainText('Step 1 /')
  await page.keyboard.press('Shift+ArrowRight')
  await expect(replay).toContainText('Step 5 /')
  await page.keyboard.press('ArrowLeft')
  await expect(replay).toContainText('Dante +3')
  await replay.getByRole('combobox', { name: 'Jump to' }).selectOption('decisions')
  await replay.getByRole('button', { name: /Hand 1.*Step 2/ }).click()
  await expect(replay).toContainText('Dante raised to 3')
  await expect(replay).not.toContainText('You accepted')
  await replay.getByRole('combobox', { name: 'Speed' }).selectOption('2')
  await replay.getByRole('slider').focus()
  await page.keyboard.press('Space')
  await expect(replay.getByRole('button', { name: 'Pause' })).toBeEnabled()
  await expect(replay).toContainText('You accepted 3')
  await page.keyboard.press('Space')
  await expect(replay.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await page.keyboard.press('End')
  await expect(replay.getByRole('button', { name: 'Next' })).toBeDisabled()
  await replay.getByRole('slider').fill('1')
  await expect(replay).toContainText('Step 2 /')
  await page.keyboard.press('End')
  await page.setViewportSize({ width: 320, height: 568 })
  await replay.getByRole('button', { name: 'Hand 2 / 2' }).click()
  await replay.getByRole('combobox', { name: 'Jump to' }).selectOption('hands')
  await page.screenshot({ path: info.outputPath('hand-index.png'), animations: 'disabled' })
  await replay.getByRole('button', { name: /^Hand 1/ }).click()
  await expect(replay).toContainText('Step 1 /')
  await expect(replay.getByRole('slider')).toBeInViewport()
  await page.goBack()
  await expect(replay).toHaveCount(0)
  await expect(page.getByRole('combobox')).toHaveValue('zeca')
  await expect(page.getByRole('link', { name: 'Resume' })).toHaveAttribute('href', new URL(original).pathname + new URL(original).search)
})
