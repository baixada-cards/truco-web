import { expect, test } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('truco.live.strengthGuide.discovery', JSON.stringify({ opened: true }))
  })
})

test('first visit, blocked audio, skip, return and replay', async ({ page }) => {
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play
    let blocked = false
    HTMLMediaElement.prototype.play = function () {
      if (!blocked && this.closest('#arrival')) {
        blocked = true
        return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'))
      }
      return play.call(this)
    }
  })
  await page.goto('/en', { waitUntil: 'domcontentloaded' })
  const film = page.getByRole('dialog', { name: 'The Arrival' })
  await film.getByRole('button', { name: 'Unmute' }).click()
  await expect.poll(() => film.locator('audio').evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0)
  await film.getByRole('button', { name: 'Pause' }).click()
  await film.getByRole('button', { name: 'Play' }).click()
  await film.getByText('Skip').click()
  await expect(page.getByRole('heading', { name: 'Baixada Truco' })).toBeVisible()
  await page.reload()
  await page.getByTestId('launcher-play').click()
  await page.getByTestId('live-game-launcher-start-button').click()
  await page.getByTestId('live-game-settings-button').click()
  await page.getByTestId('live-settings-section-extras-toggle').click()
  await page.getByTestId('replay-arrival').click()
  await expect(film).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(film).toHaveCount(0)
  await expect(page.getByTestId('replay-arrival')).toBeVisible()
})

test('deep links defer the intro until the first plain launcher visit', async ({ page }) => {
  await page.goto('/pt-BR?source=link')
  await page.getByTestId('launcher-play').click()
  await page.goto('/pt-BR')
  await page.getByRole('dialog', { name: 'A chegada' }).getByText('Pular').click()
})

test('reduced motion bypasses the intro and still allows offline replay', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/es')
  await expect(page.locator('html')).toHaveAttribute('data-offline-shell', 'ready', { timeout: 30000 })
  await context.setOffline(true)
  await page.getByTestId('launcher-play').click()
  await page.getByTestId('live-game-launcher-start-button').click()
  await page.getByTestId('live-game-settings-button').click()
  await page.getByTestId('live-settings-section-extras-toggle').click()
  await page.getByTestId('replay-arrival').click()
  const film = page.getByRole('dialog', { name: 'La llegada' })
  await expect.poll(() => film.locator('audio').evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0)
  await film.getByText('Saltar').click()
})

test('Extras replays the opening from home and the film fits the browser', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/en')
  const film = page.getByRole('dialog', { name: 'The Arrival' })
  const canvas = film.locator('canvas')
  const waitForPicture = () => expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => {
    const pixel = el.getContext('2d')!.getImageData(el.width / 2, el.height / 2, 1, 1)
    return Math.max(...pixel.data.slice(0, 3))
  })).toBeGreaterThan(35)
  await waitForPicture()
  await expect(film).toHaveCSS('width', '960px')
  await expect(film).toHaveCSS('height', '540px')
  await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width / el.height)).toBeCloseTo(16 / 9)
  await page.screenshot({ path: info.outputPath('desktop.png') })
  await film.getByText('Skip').click()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Extras' }).click()
  const replay = page.getByRole('button', { name: /The Arrival/ })
  await page.screenshot({ path: info.outputPath('extras.png') })
  await replay.click()
  await waitForPicture()
  await expect(film).toHaveCSS('width', '390px')
  await expect(film).toHaveCSS('height', '844px')
  await page.screenshot({ path: info.outputPath('phone.png') })
  await page.keyboard.press('Escape')
  await expect(replay).toBeFocused()
})
