import { expect, test } from '@playwright/test'
import { assessment } from '../../src/lib/vega/analysis'
import { emptyBehavior, type ScorebookMatch } from '../../src/lib/scorebook'
import type { Decision } from '../../src/lib/practice-review'

test('Practice review distinguishes a rare range, a proven win and a priced concession', async ({ page }, info) => {
  const fold: Decision = { id: 1, action: 'fold', code: 32, trick: 2, analysis: 'pending',
    point: { hand: [12, 11, 6], band: { tc: 2, score: [0, 0], dealer: 1 },
      dealer: true, history: [7, 6, 8, 27, 28], vira: '6', playCount: 3 } }
  const off = assessment(fold, { translation: 'counter', ownZero: null, opponentZero: null,
    total: 10928424, actions: [{ move: 'fold', weight: 3446587, win: null },
      { move: 'call', weight: 7481837, win: null }] }, 'test', { at: 4, by: 'opponent', code: 28, counter: true })
  const range = assessment({ ...fold, id: 2, trick: 1, action: 'accept_raise', code: 31,
    point: { ...fold.point!, history: [27], playCount: 0, hand: [11, 3, 0],
      band: { tc: 2, score: [5, 1], dealer: 1 } } },
    { total: 100, own: 1, ownZero: false, reach: 6.8e-10, opponentZero: false,
      actions: [{ move: 'fold', weight: 45, win: .209 }, { move: 'call', weight: 55, win: .168 }] }, 'test')
  const giveUp = assessment({ ...fold, id: 3, trick: 1, action: 'concede_hand', code: 35,
    point: { ...fold.point!, hand: [3, 2, 2], history: [4], playCount: 1, vira: '7',
      band: { tc: 3, score: [4, 0], dealer: 1 } } },
    { total: 1, own: 1, ownZero: false, reach: .0001, opponentZero: false,
      actions: [{ move: 'raise', weight: 1, win: .24246 }, { move: 'up:2', weight: 0, win: .23 }] }, 'test')
  const saved: ScorebookMatch = { id: 'local-grades', version: 1, botKind: 'solver', botProfile: null,
    opponent: 'solver', opponentVersion: null, practice: true, humanPlayer: 1,
    source: 'local', score: [11, 12], outcome: 'loss', updatedAt: 123456, frameCount: 0, behavior: emptyBehavior(),
    reviews: [off, range, giveUp].map(d => ({ id: String(d.id), version: 1, score: [0, 0], decisions: [d] })) }
  await page.goto('/en/history')
  await expect(page.getByText('No matches recorded yet.')).toBeVisible()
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
  await page.reload()
  const dialog = page.getByRole('dialog', { name: 'Review hand' })
  for (const [i, heading] of ['Off path', 'Rare position', '−2.1 pp'].entries()) {
    await page.setViewportSize(i === 1 ? { width: 1280, height: 840 } : { width: 390, height: 844 })
    await page.getByRole('button', { name: new RegExp('Review hand ' + (i + 1)) }).click()
    await expect(dialog.getByRole('heading')).toHaveText(heading)
    if (i === 0) {
      await expect(dialog).toContainText('7♥ → 7♣')
      await expect(dialog).toContainText('31.54%')
    }
    if (i === 1) await expect(dialog).toContainText('almost never')
    if (i === 2) await expect(dialog.locator('tr[aria-current=true]')).toContainText('Give up')
    await expect(dialog).not.toContainText('In the mix')
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('review-' + i + '.png') })
    await dialog.getByRole('button', { name: 'Scorebook' }).click()
  }
})
