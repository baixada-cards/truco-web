import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

type StudyGuideFixture = {
  docs: Record<string, unknown>
}

const guideFixture = JSON.parse(gunzipSync(readFileSync(new URL(
  '../../src/guide/fixtures/study-guide-data.json.gz',
  import.meta.url,
))).toString('utf8')) as StudyGuideFixture
const chartFixture = guideFixture.docs['11x11-tc0-d0.json']
const STUDY_LAB_TEST_URL = process.env.STUDY_LAB_BASE_URL ?? '/en/lab/study'

async function mockStudyFixture(page: Page) {
  await page.route('**/study/manifest.json', async (route) => {
    await route.fulfill({
      json: {
        format: 'study-manifest/v1',
        spots: [{
          score: [11, 11],
          tc: 0,
          dealer: 0,
          file: 'study-e2e-chart.json',
        }],
        queued: [],
      },
    })
  })
  await page.route('**/study/study-e2e-chart.json', async (route) => {
    await route.fulfill({ json: chartFixture })
  })
}

test('study lab tour opens even when browser storage is denied', async ({ page }, testInfo) => {
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))
  await page.addInitScript(() => {
    const getItem = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      if (key === 'truco-study-tour-v3') throw new DOMException('Storage denied', 'SecurityError')
      return getItem.call(this, key)
    }
  })
  await mockStudyFixture(page)
  await page.goto(`${STUDY_LAB_TEST_URL}?tour=1`)
  await expect(page.getByRole('dialog', { name: 'Study lab tour' })).toBeVisible()
  expect(pageErrors).toEqual([])
  await page.screenshot({ path: testInfo.outputPath('blocked-storage-tour.png') })
})

test('Study Lab route loads a deterministic solution fixture', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('truco-study-tour-v3', '1')
  })
  await mockStudyFixture(page)
  await page.goto(STUDY_LAB_TEST_URL)

  await expect(page.getByRole('heading', { name: 'Solution charts' })).toBeVisible()
  await expect(page.getByRole('toolbar', { name: 'Spot selector' })).toBeVisible()
  const labBackground = await page.getByTestId('study-lab-page').evaluate((labPage) => {
    const style = window.getComputedStyle(labPage)
    return {
      image: style.backgroundImage,
      attachment: style.backgroundAttachment,
    }
  })
  expect(labBackground.image).not.toContain('rich-walnut.webp')
  expect(labBackground.image).toContain('linear-gradient')
  expect(labBackground.attachment.split(', ')).toEqual(Array(3).fill('scroll'))

  // The lab can resume the viewed position as a live match; with no draft the
  // engine deals unspecified cards, so the action is available immediately.
  await page.getByRole('button', { name: 'Help: tour & guide' }).click()
  const playHand = page.getByTestId('study-lab-play-hand-button')
  await expect(playHand).toBeVisible()
  await expect(playHand).toBeEnabled()
})

test('starting a study hand asks before replacing the saved match', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('truco-study-tour-v3', '1')
    localStorage.setItem('truco-live-recent-match-v1', JSON.stringify({
      matchId: 'local-saved', opponent: 'Dante', botKind: 'zeca', youScore: 2, themScore: 3, updatedAt: Date.now(),
    }))
  })
  await mockStudyFixture(page)
  const attempts: Record<string, unknown>[] = []
  await page.route('**/api/game/session/seeded', route => {
    attempts.push(route.request().postDataJSON())
    return route.fulfill({ status: 503, json: { code: 'ENGINE_UNAVAILABLE' } })
  })
  await page.goto(STUDY_LAB_TEST_URL)
  await page.getByRole('button', { name: 'Help: tour & guide' }).click()
  const play = page.getByTestId('study-lab-play-hand-button')
  await play.click()
  const confirmation = page.getByRole('dialog', { name: /start another match/i })
  await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirmation).toHaveCount(0)
  expect(attempts).toHaveLength(0)
  if (!await play.isVisible()) await page.getByRole('button', { name: 'Help: tour & guide' }).click()
  await play.click()
  await confirmation.getByRole('button', { name: /play/i }).click()
  await expect(page.getByTestId('live-session-failure')).toBeVisible()
  expect(attempts).toHaveLength(1)
  expect(attempts[0]?.replaceMatchId).toBeUndefined()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('truco-live-recent-match-v1')!).matchId)).toBe('local-saved')
})

test('seeded match capacity picker replaces only the chosen table and keeps the study position', async ({ page }, testInfo) => {
  await page.addInitScript(() => { window.localStorage.setItem('truco-study-tour-v3', '1') })
  await mockStudyFixture(page)
  const attempts: Array<Record<string, unknown>> = []
  await page.route('**/api/game/session/seeded', async (route) => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length === 1) {
      await route.fulfill({ status: 429, json: { code: 'SESSION_LIMIT_REACHED', message: 'Full', details: { matches: [
        { match_id: 'seeded-predecessor', score: { '0': 1, '1': 4 }, bot_kind: 'random', human_player: 0, idle_seconds: 12 },
      ] } } })
    } else {
      await route.fulfill({ json: { matchId: 'seeded-successor' } })
    }
  })
  await page.route('**/api/game/session/seeded-successor/resume', (route) => route.fulfill({ status: 404, json: { code: 'MATCH_NOT_FOUND' } }))
  await page.goto(STUDY_LAB_TEST_URL)
  await page.getByRole('button', { name: 'Help: tour & guide' }).click()
  await page.getByTestId('study-lab-play-hand-button').click()
  const picker = page.getByTestId('capacity-matches')
  await expect(picker).toContainText('You 1, them 4')
  const notice = page.getByTestId('live-session-failure')
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(notice.locator('.fsfn-note__folio')).toContainText('429')
    await expect(notice.locator('.fsfn-note__stamp')).toBeVisible()
    const separated = await notice.evaluate((node) => {
      const folio = node.querySelector('.fsfn-note__folio')!.getBoundingClientRect()
      const stamp = node.querySelector('.fsfn-note__stamp')!.getBoundingClientRect()
      return folio.right <= stamp.left || folio.bottom <= stamp.top
    })
    expect(separated, `status and stamp at ${width}px`).toBe(true)
    await notice.screenshot({ path: testInfo.outputPath(`notice-${width}.png`) })
  }
  await page.screenshot({ path: testInfo.outputPath('seeded-capacity-picker.png') })
  await picker.getByRole('button', { name: 'End and replace' }).click()
  await expect(page).toHaveURL(/match=seeded-successor$/)
  expect(attempts[0]?.replaceMatchId).toBeUndefined()
  expect(attempts[1]?.replaceMatchId).toBe('seeded-predecessor')
  expect(attempts[1]?.requestId).not.toBe(attempts[0]?.requestId)
  expect(attempts[1]).toEqual({ ...attempts[0], requestId: attempts[1]?.requestId, replaceMatchId: 'seeded-predecessor' })
})

test('rules plate moves compact raise actions clear of the stake peg', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 430, height: 900 })
  await page.goto('/en/lab/study/guide/rules')

  const openRaise = page.locator('button:visible').filter({ hasText: 'Raise 1 → 3' })
  await expect(openRaise).toHaveCount(1)
  await openRaise.click()

  const actions = page.locator('[role="menu"]:visible button')
  await expect(actions).toHaveCount(3)
  const peg = page.getByLabel('3 point(s) at stake')
  const pegBox = await peg.boundingBox()
  if (!pegBox) throw new Error('Missing compact raise-table stake peg.')

  const actionBoxes = await actions.evaluateAll((buttons) => buttons.map((button) => {
    const { bottom, left, right, top } = button.getBoundingClientRect()
    return { bottom, left, right, top }
  }))

  for (const actionBox of actionBoxes) {
    const overlapsPeg = actionBox.left < pegBox.x + pegBox.width &&
      actionBox.right > pegBox.x &&
      actionBox.top < pegBox.y + pegBox.height &&
      actionBox.bottom > pegBox.y
    expect(overlapsPeg).toBe(false)
  }

  const screenshotPath = testInfo.outputPath('guide-compact-raise-actions.png')
  await page.screenshot({ path: screenshotPath, fullPage: true })
  await testInfo.attach('guide-compact-raise-actions', {
    path: screenshotPath,
    contentType: 'image/png',
  })
})

test('rules plate preserves a manilha arc without crossing into the rank rail', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/en/lab/study/guide/rules')

  const plate = page.getByRole('group', { name: 'Choose the turn-up rank' })
  await plate.scrollIntoViewIfNeeded()
  const cards = plate.locator('button')
  await expect(cards).toHaveCount(12)

  async function expectIsolatedArc() {
    const boxes = await cards.evaluateAll((buttons) => {
      const cardBox = (button: Element) => {
        const { bottom, left, right, top } = button.getBoundingClientRect()
        return { bottom, left, right, top }
      }
      return {
        rail: buttons.slice(0, -4).map(cardBox),
        fan: buttons.slice(-4).map(cardBox),
      }
    })

    for (const fanCard of boxes.fan) {
      for (const railCard of boxes.rail) {
        const crossesRail = fanCard.left < railCard.right && fanCard.right > railCard.left &&
          fanCard.top < railCard.bottom && fanCard.bottom > railCard.top
        expect(crossesRail).toBe(false)
      }
    }

    const fanHasIntentionalArcOverlap = boxes.fan.some((card, index) => boxes.fan.slice(index + 1).some((next) => (
      card.left < next.right && card.right > next.left && card.top < next.bottom && card.bottom > next.top
    )))
    expect(fanHasIntentionalArcOverlap).toBe(true)
    return boxes
  }

  await plate.evaluate((element) => { element.style.width = '760px' })
  await page.waitForTimeout(100)
  const compactBoxes = await expectIsolatedArc()
  expect(Math.min(...compactBoxes.fan.map((card) => card.top))).toBeGreaterThan(
    Math.max(...compactBoxes.rail.map((card) => card.bottom)),
  )
  const compactOverflow = await plate.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }))
  expect(compactOverflow.scrollHeight).toBeLessThanOrEqual(compactOverflow.clientHeight + 1)
  const compactScreenshotPath = testInfo.outputPath('guide-manilha-arc-compact.png')
  await plate.screenshot({ path: compactScreenshotPath })
  await testInfo.attach('guide-manilha-arc-compact', {
    path: compactScreenshotPath,
    contentType: 'image/png',
  })

  await plate.evaluate((element) => { element.style.width = '830px' })
  await page.waitForTimeout(100)
  const wideBoxes = await expectIsolatedArc()
  expect(Math.min(...wideBoxes.fan.map((card) => card.top))).toBeLessThan(
    Math.max(...wideBoxes.rail.map((card) => card.bottom)),
  )
  await plate.getByRole('button', { name: 'Make A the turn-up' }).click()
  await expect(plate.getByRole('button', { name: 'Make 2 the turn-up' })).toHaveCount(4)
  await page.waitForTimeout(120)
  const movingScreenshotPath = testInfo.outputPath('guide-manilha-arc-moving.png')
  await plate.screenshot({ path: movingScreenshotPath })
  await testInfo.attach('guide-manilha-arc-moving', {
    path: movingScreenshotPath,
    contentType: 'image/png',
  })
  await page.waitForTimeout(900)
  await expectIsolatedArc()

  const screenshotPath = testInfo.outputPath('guide-manilha-arc.png')
  await plate.screenshot({ path: screenshotPath })
  await testInfo.attach('guide-manilha-arc', {
    path: screenshotPath,
    contentType: 'image/png',
  })
})

test('a complete hand varies one slot and keeps the action values, table and chart together', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockStudyFixture(page)
  await page.goto(`${STUDY_LAB_TEST_URL}?s=${encodeURIComponent('11x11 v4 mao[5h 3 4]')}`)
  const chart = page.getByTestId('hand-variations')
  const comparison = page.getByRole('table', { name: 'Action comparison' })
  await expect(chart).toBeInViewport({ ratio: 1 })
  await expect(comparison).toBeInViewport({ ratio: 1 })
  // A published value of +0.7412 gives 87.06% to win. The 5♥ at
  // +0.5288 gives 76.44%, a difference of 10.62 percentage points.
  const cells = (move: string) => comparison.getByRole('rowheader', { name: move, exact: true })
    .locator('..').getByRole('cell')
  await expect(cells('4')).toHaveText(['99.7%', '87.1%', '0.0 pp'])
  await expect(cells('5♥')).toHaveText(['0%', '76.4%', '10.6 pp'])
  await expect(cells('3').first()).toHaveText('0.3%')
  const middle = chart.getByRole('group', { name: 'middle' })
  const king = middle.getByRole('button', { name: /^K,/ })
  await king.hover()
  await expect(chart).toContainText('5♥ K 4')
  await expect(cells('3').first()).toHaveText('0.3%')
  await king.click()
  await expect(king).toHaveAttribute('aria-pressed', 'true')
  await expect(cells('K')).toHaveText(['0%', '35.6%', '16.0 pp'])
  await expect(page.locator('[data-tour="rail"]')).toContainText('how this hand plays here')
  await expect.poll(() => new URL(page.url()).searchParams.get('s')?.toLowerCase()).toContain('5h k 4')
  await page.reload()
  await expect(king).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'grid', exact: true }).click()
  await expect(chart).toHaveCount(0)
  await page.getByRole('button', { name: 'Cost', exact: true }).click()
  await expect(page.getByText(/match-win pp lost/)).toBeVisible()
  await expect(page.getByText(/cost-flat/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Strategy', exact: true }).click()
  await page.getByRole('button', { name: 'Vary', exact: true }).click()
  await expect(king).toHaveAttribute('aria-pressed', 'true')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(comparison).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: testInfo.outputPath('vary-phone.png') })
  await page.locator('[data-tour-id="hand-slot-1"]').click()
  await expect(chart).toHaveCount(0)
  await expect(page.locator('[data-tour="hand-vary"]')).toBeVisible()
})

test('pinned variations stay fixed and use inline measurements without the full tree', async ({ page }) => {
  const requested: string[] = []
  await page.route('**/study/*', async (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop()!
    requested.push(file)
    if (file === 'manifest.json') return route.fulfill({ json: {
      format: 'study-manifest/v1', queued: [],
      spots: [
        { score: [10, 10], tc: 0, dealer: 0, file: 'other.json' },
        { score: [11, 11], tc: 0, dealer: 0, file: 'selected.json', br_gaps: 'quality.gz', deep: 'deep.gz' },
      ],
    } })
    if (file === 'selected.json') return route.fulfill({ json: chartFixture })
    return route.fulfill({ status: 404 })
  })
  await page.goto(`${STUDY_LAB_TEST_URL}?s=${encodeURIComponent('11x11 v4 mao![5h 3 4]')}`)
  const king = page.getByTestId('hand-variations').getByRole('group', { name: 'middle' })
    .getByRole('button', { name: /^K,/ })
  await expect(king).toBeDisabled()
  await expect(page.getByText(/measured solid/)).toBeVisible()
  await page.locator('[data-tour-id="hand-pin"]').click()
  await expect(king).toBeEnabled()
  await king.click()
  await expect(king).toHaveAttribute('aria-pressed', 'true')
  expect(requested).toEqual(['manifest.json', 'selected.json'])
})

if (process.env.TEST_OPENING_LOCKS !== '1') {
  test('desktop node locks stay unavailable without a release', async ({ page, request }) => {
    await mockStudyFixture(page)
    await page.goto(STUDY_LAB_TEST_URL)
    await expect(page.getByRole('dialog', { name: 'Study lab tour' })).toBeVisible()
    await expect(page.locator('a[href$="/lab/study/locks"]')).toHaveCount(0)
    expect((await request.get('/en/lab/study/locks')).status()).toBe(404)
    expect((await request.get('/api/study/opening/release.json')).status()).toBe(404)
  })
} else test('desktop node locks adapt both seats and refine offline', async ({ page, context }, testInfo) => {
  test.setTimeout(180_000)
  const errors: Error[] = []
  page.on('pageerror', error => errors.push(error))
  await page.addInitScript(() => localStorage.setItem('truco-study-tour-v3', '1'))
  await mockStudyFixture(page)
  await page.goto(STUDY_LAB_TEST_URL)
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false)
  await page.route('**/api/study/opening/release.json', route => route.abort(), { times: 1 })
  await page.getByRole('link', { name: 'Node locking' }).click()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Try again').click()
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true)
  const status = page.getByRole('status')
  await expect(status).toContainText('Ready on this device', { timeout: 120_000 })
  await context.setOffline(true)
  const find = page.getByRole('searchbox')
  async function hand(name: string) {
    await find.fill(name)
    await page.locator('aside button').filter({ hasText: name }).click()
  }
  for (const rank of ['Q', 'J', 'K', 'A', '2', '3']) {
    await hand('Q ' + rank + ' 3')
    await page.getByRole('spinbutton', { name: 'Truco' }).fill('83')
    await button('Lock hand').click()
  }
  await find.clear()
  const range = page.locator('aside button')
  await page.getByRole('checkbox').check()
  await expect(range).toHaveCount(6)
  await button('Solve (6)').click()
  await expect(status).toContainText('Target met', { timeout: 30_000 })
  await expect(status).toContainText(/Global 0\.\d+ pp/)
  await expect(status).toContainText(/Worst local 0\.\d+ pp/)
  const adapted = page.locator('tbody tr').first().locator('td').nth(1)
  await expect(adapted).toHaveText('83%')
  console.log(await status.textContent())
  await page.screenshot({ path: testInfo.outputPath('six-hands.png'), fullPage: true })
  const next = page.getByRole('combobox', { name: 'Next decision' })
  const inputs = page.getByRole('spinbutton')
  const follow = async (label: string) => {
    await next.selectOption({ label })
    await expect(page.getByText('Opening position…')).toHaveCount(0)
  }
  await follow('Truco → Dealer / Answer a raise')
  await expect(range).toHaveCount(403)
  const accept = page.locator('tbody tr').last().locator('td')
  expect(await accept.first().textContent()).not.toEqual(await accept.nth(1).textContent())
  await button('Clear locks').click()
  await hand('4 5 6')
  await page.getByRole('spinbutton', { name: 'Fold' }).fill('28')
  await button('Lock hand').click()
  await expect(button('Solve (1)')).toBeEnabled()
  await follow('Accept → Opener / Opening')
  await hand('Q 2 3')
  await inputs.first().fill('80')
  await button('Lock hand').click()
  await button('Solve (2)').click()
  await expect(status).toContainText('Global', { timeout: 30_000 })
  await expect(adapted).toHaveText('80%')
  await expect(page.getByText(/^Local /)).toHaveCount(2)
  await page.screenshot({ path: testInfo.outputPath('nested.png'), fullPage: true })
  await page.getByRole('button', { name: /4 5 6.*Fold/ }).click()
  await expect(inputs.first()).toHaveValue('28')
  await button('Unlock').click()
  await expect(button('Solve (1)')).toBeEnabled()
  await button('Clear locks').click()
  await button('Opening').click()
  await expect(inputs.first()).toHaveAccessibleName('Truco')
  await follow('Play 4 → Dealer / First reply')
  await follow('Play 5 → Dealer / Second trick lead')
  await follow('Play 6 → Opener / Second trick reply')
  await inputs.first().fill('64')
  await button('Lock hand').click()
  await button('Solve (1)').click()
  await expect(status).toContainText('Global', { timeout: 30_000 })
  await expect(adapted).toHaveText('64%')
  await page.screenshot({ path: testInfo.outputPath('second-trick.png'), fullPage: true })
  await button('Clear locks').click()
  await button('Opening').click()
  await expect(range).toHaveCount(403)
  await hand('4 5 6')
  await inputs.first().fill('100')
  await page.getByRole('spinbutton', { name: 'Play 4' }).fill('10')
  await button('Lock hand').click()
  await expect(button('Solve (0)')).toBeDisabled()
  await button('Clear locks').click()
  await find.clear()
  // A difficult pure edit. Columns follow the action order in the release.
  for (const [index, action] of [[211, 3], [7, 0], [212, 1], [179, 0], [153, 0], [375, 2],
    [93, 0], [325, 0], [338, 0], [226, 0], [131, 0], [119, 3]]) {
    await range.nth(index).click()
    await inputs.first().fill(action === 0 ? '100' : '0')
    if (action) {
      for (let j = 1; j < await inputs.count(); j++) await inputs.nth(j).fill(j === action ? '100' : '0')
    }
    await button('Lock hand').click()
  }
  const before = await range.allTextContents()
  await button('Solve (12)').click()
  await expect(status).toContainText('Refining in background', { timeout: 30_000 })
  await expect(status).toContainText('Approximate result')
  await page.screenshot({ path: testInfo.outputPath('refining.png'), fullPage: true })
  await expect(status).toContainText('Target met', { timeout: 60_000 })
  console.log(await status.textContent())
  const after = await range.allTextContents()
  expect(after.some((text, i) => !text.includes('Locked') && text !== before[i])).toBe(true)
  await button('Solve (12)').click()
  await expect(status).toContainText('Refining in background', { timeout: 30_000 })
  await button('Stop').click()
  await expect(status).toContainText('Approximate result')
  await button('Clear locks').click()
  await expect(button('Solve (0)')).toBeDisabled()
  await expect(status).toContainText('Ready on this device')
  await context.setOffline(false)
  await page.setViewportSize({ width: 390, height: 800 })
  let assets = 0
  page.on('request', req => { if (req.url().includes('/api/study/opening/')) assets++ })
  await page.reload()
  await expect(status).toContainText('Use a desktop browser')
  expect(assets).toBe(0)
  expect(errors).toEqual([])
})
