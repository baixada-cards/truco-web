import { expect, test } from '@playwright/test'

for (const entry of ['/en', '/pt-BR/lab/study']) {
  test(`match identity is established before the first deal at ${entry}`, async ({ page }) => {
    const owner = async () => (await page.context().cookies())
      .find(cookie => cookie.name === 'truco_live_subject')?.value
    const first = await page.goto(entry, { waitUntil: 'domcontentloaded' })
    expect(first?.ok()).toBe(true)
    const initial = await owner()
    expect(initial).toBeTruthy()
    const next = await page.goto('/es', { waitUntil: 'domcontentloaded' })
    expect(next?.ok()).toBe(true)
    expect(await owner()).toBe(initial)
  })
}
