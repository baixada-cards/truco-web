import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { emptyBehavior } from '../../src/lib/scorebook'
import { localVega, release } from '../../src/lib/vega/assets'
import { equityRelease } from '../../src/lib/vega/equity'

if (!localVega) {
  test('Hosted Practice keeps local mistake drills unavailable even with saved grades', async ({ page }) => {
    await seedMistakes(page)
    await expect(page.getByRole('button', { name: 'Start practice' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Practice my mistakes' })).toHaveCount(0)
  })
} else {
  test('Practice my mistakes restores the decision and advances to the next saved position', async ({ page }, info) => {
    expect(release).toBe(equityRelease)
    await seedMistakes(page)
    await runDrill(page, info)
  })
}

async function seedMistakes(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('truco.live.strengthGuide.discovery', JSON.stringify({ opened: true }))
    localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({ fastMode: true }))
  })
  await page.goto('/en/history')
  await expect(page.getByText('No matches recorded yet.')).toBeVisible()
  const first = {
    hand: 1, number: 1, cost: 9, code: 31, alternatives: [32], conditional: false,
    spot: { score: [0, 0], dealer: 1, vira: '6', text: '0x0 v6 pe![7c 7h a] : r', openingOnly: false },
  }
  const second = {
    hand: 2, number: 2, cost: 3, code: 7, alternatives: [1], conditional: false,
    spot: { score: [8, 3], dealer: 0, vira: '4', text: '8x3 v4 mao![2 6 4] : 4 7 / 3', openingOnly: false },
  }
  const saved = {
    id: 'local-mistakes', version: 1, botKind: 'simple', botProfile: null, opponent: 'simple',
    opponentVersion: '1', humanPlayer: 1, source: 'local', score: [8, 12], outcome: 'loss',
    updatedAt: 123456, frameCount: 12, behavior: emptyBehavior(),
    report: { version: 1, release: equityRelease, decisions: 5, graded: 5, compared: 1,
      moves: [first, second, { ...first, cost: 2 }, { ...second, cost: 0.4 }, { ...first, cost: 12, conditional: true }] },
  }
  await page.evaluate(match => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('truco-local', 2)
    request.onsuccess = () => {
      const tx = request.result.transaction('scorebook', 'readwrite')
      tx.objectStore('scorebook').put(match, match.id)
      tx.oncomplete = () => { request.result.close(); resolve() }
      tx.onabort = () => reject(tx.error)
    }
    request.onerror = () => reject(request.error)
  }), saved)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/en')
  await expect(page.locator('html')).toHaveAttribute('data-offline-shell', 'ready', { timeout: 30000 })
  await page.getByTestId('launcher-learn').click()
}

async function runDrill(page: Page, info: TestInfo) {
  await page.getByRole('button', { name: 'Practice my mistakes' }).click()
  const dialog = page.getByRole('dialog', { name: 'Practice my mistakes' })
  const positions = dialog.locator('ol button')
  await expect(positions).toHaveCount(2)
  await expect(positions.first()).toContainText('7♣ 7♥ A')
  await expect(dialog).not.toContainText(/fold|accept|raise|pp/i)
  await page.screenshot({ path: info.outputPath('mistakes.png') })
  await positions.first().click()
  await expect(page).toHaveURL(/match=local-/)
  const current = () => page.evaluate(() => JSON.parse(localStorage.getItem('truco-live-practice-v1') ?? 'null'))
  expect(await current()).toMatchObject({ practiceOpening: '0x0',
    drill: { dealer: 0, vira: '6', range: '7c 7h a', history: 'r', mistakes: true } })
  const firstUrl = page.url()
  await page.getByRole('button', { name: 'Fold', exact: true }).click()
  const next = page.getByRole('button', { name: 'Next mistake' })
  await expect(next).toBeVisible()
  await page.screenshot({ path: info.outputPath('next-mistake.png') })
  await next.click()
  await expect(page).not.toHaveURL(firstUrl)
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '8')
  await expect(page.getByTestId('score-row-villain')).toHaveAttribute('data-score-points', '3')
  expect(await current()).toMatchObject({ practiceOpening: '8x3',
    drill: { dealer: 1, vira: '4', range: '2 6 4', history: '4 7 / 3', mistakes: true } })
  await expect(page.locator('.player-hand .card')).toHaveCount(2)
}
