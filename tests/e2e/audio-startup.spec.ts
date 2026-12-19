import { expect, test } from '@playwright/test'

for (const mode of ['audible', 'muted', 'unavailable'] as const) {
  test(`starting a match with ${mode} audio`, async ({ page }) => {
    await page.addInitScript(mode => {
      localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({ deckPickerCompleted: true }))
      localStorage.setItem('truco-live-sound-settings-v1', JSON.stringify({ soundEnabled: mode !== 'muted' }))
      const probe = window as Window & { contexts?: number }
      probe.contexts = 0
      window.AudioContext = new Proxy(window.AudioContext, {
        construct(target, args) {
          probe.contexts = (probe.contexts ?? 0) + 1
          if (mode === 'unavailable') throw new Error('No audio output')
          return Reflect.construct(target, args)
        },
      })
    }, mode)
    await page.goto('/en')
    const attempts = () => page.evaluate(() => (window as Window & { contexts?: number }).contexts)
    await page.getByTestId('launcher-play').click()
    const start = page.getByTestId('live-game-launcher-start-button')
    await expect(start).toBeEnabled()
    if (mode !== 'muted') await expect.poll(attempts).toBe(1)
    await start.click()
    await expect(page).toHaveURL(/match=/)
    await expect(page.locator('.hand.player-hand .card').first()).toBeVisible()
    if (mode === 'muted') expect(await attempts()).toBe(0)
    if (mode === 'audible') expect(await attempts()).toBe(1)
  })
}
