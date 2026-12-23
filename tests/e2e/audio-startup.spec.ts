import { expect, test } from '@playwright/test'

for (const mode of ['audible', 'muted', 'unavailable'] as const) {
  test(`starting a match with ${mode} audio`, async ({ page }) => {
    await page.addInitScript(mode => {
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

test('normal deal plays six separate slides in three pairs', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('truco-live-sound-settings-v1', JSON.stringify({ soundEnabled: true }))
    localStorage.setItem('truco-live-match-setup-v1', JSON.stringify({ selectedBotKind: 'bento' }))
    // Arcade picks a random dealer. Seed 42 lets the human lead, so the
    // bot's opening play cannot add sounds to the six dealing slides.
    const random = crypto.getRandomValues.bind(crypto)
    Object.defineProperty(crypto, 'getRandomValues', { value: (buffer: Uint32Array) =>
      buffer instanceof Uint32Array && buffer.length === 1 ? buffer.fill(42) : random(buffer) })
    const slides: { at: number; duration: number }[] = []
    const paper: { at: number; slice: number }[] = []
    Object.assign(window, { slides, paper })
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (when = 0, offset, duration) {
      if (this.buffer?.duration === 0.9) paper.push({ at: when, slice: Math.floor((offset ?? 0) / .3) })
      else if (duration !== undefined) slides.push({ at: when, duration })
      start.call(this, when, offset, duration)
    }
  })
  await page.goto('/en')
  await page.getByTestId('launcher-play').click()
  await page.getByTestId('live-game-launcher-start-button').click()
  const flights = page.getByTestId('deal-overlay-card')
  await expect.poll(() => flights.count(), { intervals: [16, 32] }).toBeGreaterThan(1)
  const readSlides = () => page.evaluate(() =>
    (window as Window & { slides?: { at: number; duration: number }[] }).slides ?? [])
  await expect.poll(async () => (await readSlides()).length).toBe(6)
  const slides = await readSlides()
  const gaps = slides.slice(1).map(({ at }, i) => at - slides[i].at)
  for (const [i, gap] of gaps.entries()) expect(gap).toBeGreaterThan(slides[i].duration)
  // Compare groups rather than asserting exact timer deadlines on busy CI machines.
  const within = (gaps[0] + gaps[2] + gaps[4]) / 3
  const between = (gaps[1] + gaps[3]) / 2
  expect(between).toBeGreaterThan(within)
  await expect(flights).toHaveCount(0)
  await expect(page.locator('.hand.player-hand .card')).toHaveCount(3)
  await expect(page.locator('.hand.opponent-hand .card')).toHaveCount(3)
  await page.screenshot({ path: test.info().outputPath('paired-deal.png') })
  const host = page.getByTestId('strength-guide-host')
  await expect(host).toHaveAttribute('data-phase', 'open')
  await page.keyboard.press('Escape')
  await expect(host).toHaveAttribute('data-phase', 'closed')
  const slices = await page.evaluate(() =>
    (window as Window & { paper?: { at: number; slice: number }[] }).paper?.sort((a, b) => a.at - b.at).map(item => item.slice))
  expect(slices).toEqual([0, 1, 2, 2, 1, 0])
})
