import { expect, test, type Locator, type Page, type Request } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

type ObservedSessionAction = {
  type: string
  cardId?: string
  to?: number
}

type HeroPlayOverlayProbeState = {
  sawOverlay: boolean
  overlayGoneAt: number | null
  firstAngle: number | null
  maxAngleDelta: number
  maxWidth: number
  maxHeight: number
  hasFarolMotionClass: boolean
  cardBackCount: number
  cardBackBackgroundImage: string
  maxHeroTableCardsDuringOverlay: number
  minHeroHandCardsDuringOverlay: number | null
}

// These fixtures exercise the hosted transport and mock its HTTP responses.
// Real browser-engine games are covered in offline.spec.ts.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'Worker', { value: undefined })
    localStorage.setItem('truco.live.strengthGuide.discovery', JSON.stringify({ opened: true }))
  })
})

const LIVE_GAME_TEST_URL = process.env.LIVE_GAME_BASE_URL ?? 'http://127.0.0.1:3002'
const SCORE_DISPLAY_STYLE_STORAGE_KEY = 'truco.live.scoreDisplayStyle'
function isSessionReadRequest(request: Request, matchId: string) {
  const path = `/api/game/session/${matchId}`
  const pathname = new URL(request.url()).pathname
  return (request.method() === 'GET' && pathname === path) ||
    (request.method() === 'POST' && pathname === `${path}/resume`)
}

async function expectPendingAnnouncement(page: Page) {
  await expect(page.getByTestId('live-pending-action')).toHaveCount(0)
  const announcement = page.getByTestId('table-announcement')
  await expect(announcement).not.toBeEmpty()
  await expect(announcement).toHaveAttribute('role', 'status')
  await expect(announcement).toHaveCSS('clip-path', 'inset(50%)')
  await expect(announcement).toHaveCSS('pointer-events', 'none')
}

async function waitForHeroTurn(page: Page) {
  const deadline = Date.now() + 12_000

  while (Date.now() < deadline) {

    const tableStatusLocator = page.locator('.table-status')
    const tableStatus = await tableStatusLocator.count() > 0
      ? ((await tableStatusLocator.textContent({ timeout: 500 }).catch(() => '')) ?? '')
      : ''
    if (tableStatus.includes('Your turn')) {
      await expect(page.locator('.hand.player-hand .card')).toHaveCount(3)
      return
    }

    const playableHeroCards = page.locator('.hand.player-hand .card.is-playable')
    if (await playableHeroCards.count() > 0) {
      await expect(playableHeroCards.first()).toBeVisible()
      return
    }

    const acceptButton = page.getByRole('button', { name: /^Accept\b/ }).first()
    if ((await acceptButton.count()) > 0 && (await acceptButton.isEnabled().catch(() => false))) {
      await acceptButton.click()
      continue
    }

    const acceptElevenButton = page.getByRole('button', { name: /Play For 3|Accept Eleven/ }).first()
    if (
      (await acceptElevenButton.count()) > 0 &&
      (await acceptElevenButton.isEnabled().catch(() => false))
    ) {
      await acceptElevenButton.click()
      continue
    }

    await page.waitForTimeout(200)
  }

  throw new Error('Timed out waiting for a hero card-play turn.')
}

async function ensureLauncherReady(page: Page) {
  const startButton = page.getByRole('button', { name: 'Start Match' })

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const isVisible = await startButton.isVisible({ timeout: 5_000 }).catch(() => false)
    if (isVisible) return
    if (attempt === 2) break

    await page.waitForTimeout(250)
    await page.goto(page.url(), { waitUntil: 'domcontentloaded' })
  }

  await expect(startButton).toBeVisible()
}

async function chooseHiddenCard(page: Page, position: number) {
  const control = page.getByTestId('face-down-control')
  await control.getByRole('button', { name: 'Face down' }).click()
  await expect(control.getByRole('button')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('.player-hand .card').nth(position).click()
}

async function expectLiveMatchReady(page: Page) {
  await expect(page.locator('.live-arena__board')).toBeVisible()
  const compactMatchStrip = page.getByTestId('live-arena-match-strip')
  if (await compactMatchStrip.isVisible().catch(() => false)) {
    await expect(compactMatchStrip).toBeVisible()
    return
  }
  const farolScorepad = page.locator('.ft-scorepad-slot .scorepad')
  if (await farolScorepad.isVisible().catch(() => false)) {
    await expect(farolScorepad).toBeVisible()
    return
  }
  const farolScoreRail = page.getByTestId('farol-score-rail')
  if (await farolScoreRail.isVisible().catch(() => false)) {
    await expect(farolScoreRail).toBeVisible()
    return
  }
  await expect(page.getByTestId('score-row-hero')).toBeVisible()
  await expect(page.getByTestId('score-row-villain')).toBeVisible()
}

async function waitForMotionOverlaysToSettle(page: Page) {
  await expect(page.getByTestId('deal-overlay-card')).toHaveCount(0)
  await expect(page.getByTestId('hero-play-overlay')).toHaveCount(0)
  await expect(page.getByTestId('opponent-play-overlay')).toHaveCount(0)
}

async function installHeroPlayOverlayProbe(page: Page) {
  await page.evaluate(() => {
    const state: HeroPlayOverlayProbeState = {
      sawOverlay: false,
      overlayGoneAt: null,
      firstAngle: null,
      maxAngleDelta: 0,
      maxWidth: 0,
      maxHeight: 0,
      hasFarolMotionClass: false,
      cardBackCount: 0,
      cardBackBackgroundImage: '',
      maxHeroTableCardsDuringOverlay: 0,
      minHeroHandCardsDuringOverlay: null,
    }

    const readAngle = (element: Element) => {
      const transform = window.getComputedStyle(element).transform
      if (!transform || transform === 'none') return 0

      try {
        const matrix = new DOMMatrixReadOnly(transform)
        const angle = Math.atan2(matrix.b, matrix.a) * (180 / Math.PI)
        return Number.isFinite(angle) ? angle : 0
      } catch {
        return 0
      }
    }

    let animationFrameId = 0
    const tick = () => {
      const overlay = document.querySelector('[data-testid="hero-play-overlay"]')
      if (overlay instanceof HTMLElement) {
        const angle = readAngle(overlay)
        const style = window.getComputedStyle(overlay)
        const width = Number.parseFloat(style.width)
        const height = Number.parseFloat(style.height)
        const cardBacks = overlay.querySelectorAll('.spcard-back, .fcard-back')
        const firstCardBack = cardBacks[0]

        state.sawOverlay = true
        state.hasFarolMotionClass = state.hasFarolMotionClass || overlay.classList.contains('farol-motion-card-back')
        state.cardBackCount = cardBacks.length
        state.maxWidth = Math.max(state.maxWidth, Number.isFinite(width) ? width : 0)
        state.maxHeight = Math.max(state.maxHeight, Number.isFinite(height) ? height : 0)
        state.maxHeroTableCardsDuringOverlay = Math.max(
          state.maxHeroTableCardsDuringOverlay,
          document.querySelectorAll('[data-testid="hero-table-slot"] .card:not(.placeholder)').length,
        )

        const heroHandCards = document.querySelectorAll('.hand.player-hand .card').length
        state.minHeroHandCardsDuringOverlay = state.minHeroHandCardsDuringOverlay == null
          ? heroHandCards
          : Math.min(state.minHeroHandCardsDuringOverlay, heroHandCards)

        if (firstCardBack instanceof HTMLElement) {
          state.cardBackBackgroundImage = window.getComputedStyle(firstCardBack).backgroundImage
        }

        if (state.firstAngle == null) {
          state.firstAngle = angle
        } else {
          state.maxAngleDelta = Math.max(state.maxAngleDelta, Math.abs(angle - state.firstAngle))
        }
      } else if (state.sawOverlay && state.overlayGoneAt == null) {
        state.overlayGoneAt = performance.now()
        return
      }

      animationFrameId = window.requestAnimationFrame(tick)
    }

    animationFrameId = window.requestAnimationFrame(tick)
    ;(window as typeof window & {
      __heroPlayOverlayProbe?: {
        state: HeroPlayOverlayProbeState
        cancel: () => void
      }
    }).__heroPlayOverlayProbe = {
      state,
      cancel: () => window.cancelAnimationFrame(animationFrameId),
    }
  })
}

async function readHeroPlayOverlayProbe(page: Page) {
  return page.evaluate(() => {
    const globalWindow = window as typeof window & {
      __heroPlayOverlayProbe?: {
        state: HeroPlayOverlayProbeState
        cancel: () => void
      }
    }
    const probe = globalWindow.__heroPlayOverlayProbe
    if (!probe) return null

    probe.cancel()
    return probe.state
  })
}

async function waitForFarolIntroToSettle(page: Page) {
  await expect(page.locator('.ft-root.ft-root-intro-tilted, .ft-root.ft-root-intro-settling')).toHaveCount(0, { timeout: 6_000 })
}

function activeOpponentTableSlot(page: Page) {
  return page.locator('.ft-played-round-active .current-opponent-card')
}

function activeHeroTableSlot(page: Page) {
  return page.locator('.ft-played-round-active .current-player-card')
}

function farolRound(page: Page, index: number) {
  return page.locator('.ft-played-round').nth(index)
}

async function setStoredScoreDisplayStyle(page: Page, style: string) {
  await page.evaluate(
    ([key, value]) => {
      window.localStorage.setItem(key, value)
    },
    [SCORE_DISPLAY_STYLE_STORAGE_KEY, style],
  )
}

async function confirmHeuristicReplacement(page: Page) {
  await page.getByRole('alertdialog', { name: 'Replace match?' }).getByRole('button', { name: 'Play Heuristic' }).click()
}

async function startMockedMatch(page: Page, replace = false) {
  await page.goto(LIVE_GAME_TEST_URL)
  const board = page.locator('.live-arena__board')
  if (await board.isVisible({ timeout: 1_500 }).catch(() => false)) {
    await expectLiveMatchReady(page)
    return
  }
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()
  if (replace) await confirmHeuristicReplacement(page)
  await expectLiveMatchReady(page)
}

test('Farol keeps the photographic walnut on the table and a separate dark-walnut rail', async ({ page }) => {
  await startMockedMatch(page)

  const materials = await page.evaluate(() => {
    const stage = document.querySelector('.ft-root-rich-walnut')
    const table = document.querySelector('.ft-root-rich-walnut .ft-table-surface.walnut')
    const rail = document.querySelector('.ft-root-rich-walnut .td-rail')
    if (!stage || !table || !rail) {
      throw new Error('Missing Farol stage, walnut table surface, or action rail.')
    }

    return {
      bodyBackgroundColor: window.getComputedStyle(document.body).backgroundColor,
      bodyBackgroundImage: window.getComputedStyle(document.body).backgroundImage,
      stageBackgroundImage: window.getComputedStyle(stage).backgroundImage,
      tableBackgroundImage: window.getComputedStyle(table).backgroundImage,
      railBackgroundColor: window.getComputedStyle(rail).backgroundColor,
      railBackgroundImage: window.getComputedStyle(rail).backgroundImage,
    }
  })

  expect(materials.bodyBackgroundColor).toBe('rgb(10, 7, 5)')
  expect(materials.bodyBackgroundImage).toBe('none')
  expect(materials.stageBackgroundImage).not.toContain('rich-walnut.webp')
  expect(materials.tableBackgroundImage).toContain('rich-walnut.webp')
  expect(materials.railBackgroundColor).toBe('rgb(22, 13, 8)')
  expect(materials.railBackgroundImage).not.toContain('rich-walnut.webp')
  expect(materials.railBackgroundImage).toContain('repeating-linear-gradient')
})

test('round numerals remain legible across the photographic walnut grain', async ({ page }) => {
  await startMockedMatch(page)

  const markerStyles = await page.evaluate(() => {
    const markers = Array.from(document.querySelectorAll('.ft-played-marker'))
    if (markers.length !== 3) {
      throw new Error(`Expected three round markers, found ${markers.length}.`)
    }

    const style = window.getComputedStyle(markers[0])
    return {
      color: style.color,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      textShadow: style.textShadow,
    }
  })

  expect(markerStyles.color).toBe('rgba(243, 231, 207, 0.88)')
  expect(markerStyles.fontSize).toBe('15px')
  expect(markerStyles.fontWeight).toBe('600')
  expect(markerStyles.textShadow).not.toBe('none')
})

test('launcher walnut is one continuous full-screen surface', async ({ page }) => {
  await page.goto(LIVE_GAME_TEST_URL)
  await ensureLauncherReady(page)

  const launcherMaterial = await page.getByTestId('live-game-launcher-screen').evaluate((launcher) => {
    const style = window.getComputedStyle(launcher)
    const bounds = launcher.getBoundingClientRect()
    return {
      backgroundImage: style.backgroundImage,
      backgroundPosition: style.backgroundPosition,
      backgroundRepeat: style.backgroundRepeat,
      backgroundSize: style.backgroundSize,
      height: bounds.height,
      width: bounds.width,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
    }
  })

  expect(launcherMaterial.backgroundImage).toContain('rich-walnut.webp')
  // CSS repeats shorter background lists across layers. Chromium can serialize that as one value.
  expect([...new Set(launcherMaterial.backgroundPosition.split(', '))]).toEqual(['50% 50%'])
  expect([...new Set(launcherMaterial.backgroundRepeat.split(', '))]).toEqual(['no-repeat'])
  expect([...new Set(launcherMaterial.backgroundSize.split(', '))]).toEqual(['cover'])
  expect(launcherMaterial.height).toBe(launcherMaterial.viewportHeight)
  expect(launcherMaterial.width).toBe(launcherMaterial.viewportWidth)
})

async function openSettingsDrawer(page: Page) {
  await page.getByTestId('live-game-settings-button').click()
  const drawer = page.getByTestId('live-settings-drawer')
  await expect(drawer).toBeVisible()
  await expect(drawer).not.toHaveClass(/is-opening/)
  return drawer
}

async function closeSettingsDrawer(page: Page) {
  const drawer = page.getByTestId('live-settings-drawer')
  await drawer.getByRole('button', { name: /close/i }).click()
  await expect(drawer).toBeHidden()
}

async function openSettingsSection(page: Page, section: 'match' | 'experience' | 'shortcuts') {
  const toggle = page.getByTestId(`live-settings-section-${section}-toggle`)
  if (await toggle.count() === 0) {
    return null
  }
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click()
  }
  return toggle
}

async function expectComputedSize(locator: Locator, width: number, height: number, tolerance = 1) {
  const size = await locator.evaluate((element) => {
    const style = window.getComputedStyle(element)
    return {
      width: Number.parseFloat(style.width),
      height: Number.parseFloat(style.height),
    }
  })

  expect(size.width).toBeGreaterThanOrEqual(width - tolerance)
  expect(size.width).toBeLessThanOrEqual(width + tolerance)
  expect(size.height).toBeGreaterThanOrEqual(height - tolerance)
  expect(size.height).toBeLessThanOrEqual(height + tolerance)
}

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  return a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
}

async function expectSessionFailureCopy(page: Page, text: string) {
  const failure = page.getByTestId('live-session-failure')
  await expect(failure).toContainText(text, { timeout: 12_000 })
  return failure
}

async function dragBetweenLocators(
  page: Page,
  from: ReturnType<Page['locator']>,
  toX: number,
  toY: number,
) {
  const startBox = await from.boundingBox()
  if (!startBox) throw new Error('Missing drag source box.')

  const startX = startBox.x + startBox.width / 2
  const startY = startBox.y + startBox.height / 2

  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.waitForTimeout(50)
  await page.mouse.move(startX + 12, startY - 8, { steps: 4 })
  await page.waitForTimeout(50)
  await page.mouse.move(toX, toY, { steps: 16 })
  await page.mouse.up()
}

async function dragCardToSlot(
  page: Page,
  card: ReturnType<Page['locator']>,
  slot: ReturnType<Page['locator']>,
) {
  await card.scrollIntoViewIfNeeded()
  await slot.scrollIntoViewIfNeeded()
  const slotBox = await slot.boundingBox()
  if (!slotBox) throw new Error('Missing drop slot box.')

  await dragBetweenLocators(
    page,
    card,
    slotBox.x + slotBox.width / 2,
    slotBox.y + slotBox.height / 2,
  )
}


async function setRangeValue(
  locator: ReturnType<Page['locator']>,
  nextValue: string,
) {
  await locator.evaluate((element, value) => {
    const input = element as HTMLInputElement
    const prototype = window.HTMLInputElement.prototype
    const valueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
    if (!valueSetter) {
      throw new Error('Missing native input value setter.')
    }

    valueSetter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, nextValue)
}

function observeSessionActionRequests(page: Page) {
  const actionRequests: ObservedSessionAction[] = []

  const handleRequest = (request: Request) => {
    const { pathname } = new URL(request.url())
    if (request.method() !== 'POST' || !pathname.match(/\/api\/game\/session\/[^/]+\/actions$/)) {
      return
    }

    const body = request.postData()
    if (!body) return

    const payload = JSON.parse(body) as {
      action?: {
        type?: string
        card_id?: string
        to?: number
      }
    }

    actionRequests.push({
      type: payload.action?.type ?? 'unknown',
      cardId: payload.action?.card_id,
      to: typeof payload.action?.to === 'number' ? payload.action.to : undefined,
    })
  }

  page.on('request', handleRequest)

  return {
    actionRequests,
    dispose: () => page.off('request', handleRequest),
  }
}

async function expectOnlyFaceUpPlayRequest(
  actionRequests: ObservedSessionAction[],
  cardId?: string,
) {
  await expect.poll(() => actionRequests.length).toBe(1)
  expect(actionRequests[0]?.type).toBe('play_face_up')
  if (cardId) {
    expect(actionRequests[0]?.cardId).toBe(cardId)
  }
}

function buildFinishedMatchSession(options: {
  winner: 0 | 1
  heroScore: number
  villainScore: number
}) {
  const { winner, heroScore, villainScore } = options
  const score = { '0': heroScore, '1': villainScore } as const

  return {
    matchId: 'mock-finished-match',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: winner === 0 ? 1 : 0,
      score,
      winner,
      current_hand: null,
    },
    publicView: {
      score,
      winner,
      next_dealer: winner === 0 ? 1 : 0,
      current_player: null,
      hand_in_progress: false,
      hand: null,
    },
    playerView: {
      player: 0,
      score,
      winner,
      next_dealer: winner === 0 ? 1 : 0,
      current_player: null,
      hand_in_progress: false,
      hand: null,
    },
    legalActions: [],
  }
}

async function mockFinishedMatch(page: Page, options: {
  winner: 0 | 1
  heroScore: number
  villainScore: number
}) {
  const session = buildFinishedMatchSession(options)

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })

  await page.route(`**/api/game/session/${session.matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })
}

function buildWaitingTurnSession(options?: { dealer?: 0 | 1; score?: { '0': number; '1': number } }) {
  const dealer = options?.dealer ?? 0
  const score = options?.score ?? { '0': 4, '1': 3 } as const

  return {
    matchId: 'mock-waiting-turn-match',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 0,
      score,
      winner: null,
      current_hand: {
        state: {
          dealer,
          next_player: dealer === 0 ? 1 : 0,
          score,
          hand_value: 1,
          turnup: { rank: 'K', suit: 'CLUBS' },
          completed_rounds: [],
          current_round: {
            leader: dealer === 0 ? 0 : 1,
            plays: [],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand_winner: null,
        match_winner: null,
      },
    },
    publicView: {
      score,
      winner: null,
      next_dealer: 0,
      current_player: dealer === 0 ? 1 : 0,
      hand_in_progress: true,
      hand: {
        next_player: dealer === 0 ? 1 : 0,
        hand_value: 1,
        hand_winner: null,
        match_winner: null,
        score,
        completed_rounds: [],
        current_round: {
          leader: dealer === 0 ? 0 : 1,
          plays: [],
        },
        pending_raise: null,
        pending_decision: null,
      },
    },
    playerView: {
      player: 0,
      score,
      winner: null,
      next_dealer: 0,
      current_player: dealer === 0 ? 1 : 0,
      hand_in_progress: true,
      hand: {
        public_state: {
          next_player: dealer === 0 ? 1 : 0,
          hand_value: 1,
          hand_winner: null,
          match_winner: null,
          score,
          completed_rounds: [],
          current_round: {
            leader: dealer === 0 ? 0 : 1,
            plays: [],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand: [
          { id: 'hero-1', rank: '4', suit: 'HEARTS' },
          { id: 'hero-2', rank: '7', suit: 'SPADES' },
          { id: 'hero-3', rank: 'A', suit: 'DIAMONDS' },
        ],
      },
    },
    legalActions: [],
  }
}

async function mockWaitingTurnMatch(page: Page, options?: { dealer?: 0 | 1 }) {
  const session = buildWaitingTurnSession(options)

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })

  await page.route(`**/api/game/session/${session.matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })
}

function buildHeroLeadReadySession() {
  const session = cloneJson(buildWaitingTurnSession())

  session.matchId = 'mock-hero-lead-sequence'
  session.state.current_hand.state.next_player = 0
  session.publicView.current_player = 0
  session.publicView.hand!.next_player = 0
  session.playerView.current_player = 0
  session.playerView.hand!.public_state.next_player = 0
  session.legalActions = session.playerView.hand!.hand.map((card) => ({
    type: 'play_face_up' as const,
    card_id: card.id,
  }))

  return session
}

function buildBotLeadAfterDealSession() {
  const session = buildHeroLeadReadySession()

  session.matchId = 'mock-bot-lead-after-deal'
  session.state.current_hand.state.dealer = 1
  session.state.current_hand.state.current_round = {
    leader: 1,
    plays: [
      {
        player: 1,
        visibility: 'up',
        card: { id: 'villain-lead-1', rank: '6', suit: 'DIAMONDS' },
      },
    ],
  }
  session.publicView.hand!.current_round = {
    leader: 1,
    plays: [
      {
        player: 1,
        visibility: 'up',
        card: { rank: '6', suit: 'DIAMONDS' },
      },
    ],
  }
  session.playerView.hand!.public_state.current_round = {
    leader: 1,
    plays: [
      {
        player: 1,
        visibility: 'up',
        card: { rank: '6', suit: 'DIAMONDS' },
      },
    ],
  }

  return session
}

function buildHeroLeadVillainResponseSession() {
  const session = buildHeroLeadReadySession()
  const [heroCard, ...remainingHeroCards] = session.playerView.hand!.hand

  session.playerView.hand!.hand = remainingHeroCards
  session.state.current_hand.state.next_player = null
  session.publicView.current_player = null
  session.publicView.hand!.next_player = null
  session.playerView.current_player = null
  session.playerView.hand!.public_state.next_player = null
  session.state.current_hand.state.current_round = {
    leader: 0,
    plays: [
      {
        player: 0,
        visibility: 'up',
        card: heroCard,
      },
      {
        player: 1,
        visibility: 'up',
        card: { id: 'villain-response-1', rank: 'K', suit: 'CLUBS' },
      },
    ],
  }
  session.publicView.hand!.current_round = {
    leader: 0,
    plays: [
      {
        player: 0,
        visibility: 'up',
        card: { rank: heroCard.rank, suit: heroCard.suit },
      },
      {
        player: 1,
        visibility: 'up',
        card: { rank: 'K', suit: 'CLUBS' },
      },
    ],
  }
  session.playerView.hand!.public_state.current_round = {
    leader: 0,
    plays: [
      {
        player: 0,
        visibility: 'up',
        card: { rank: heroCard.rank, suit: heroCard.suit },
      },
      {
        player: 1,
        visibility: 'up',
        card: { rank: 'K', suit: 'CLUBS' },
      },
    ],
  }
  session.legalActions = []

  return session
}

function buildHeroPlayedWithVisibleHandSession() {
  const session = buildHeroLeadReadySession()
  const [heroCard, ...remainingHeroCards] = session.playerView.hand!.hand

  session.matchId = 'mock-hero-played-visible-hand'
  session.playerView.hand!.hand = remainingHeroCards
  session.legalActions = remainingHeroCards.map((card) => ({
    type: 'play_face_up' as const,
    card_id: card.id,
  }))
  session.state.current_hand.state.current_round = {
    leader: 0,
    plays: [
      {
        player: 0,
        visibility: 'up',
        card: heroCard,
      },
    ],
  }
  session.publicView.hand!.current_round = {
    leader: 0,
    plays: [
      {
        player: 0,
        visibility: 'up',
        card: { rank: heroCard.rank, suit: heroCard.suit },
      },
    ],
  }
  session.playerView.hand!.public_state.current_round = {
    leader: 0,
    plays: [
      {
        player: 0,
        visibility: 'up',
        card: { rank: heroCard.rank, suit: heroCard.suit },
      },
    ],
  }

  return session
}

function buildHeroPlayIntoVillainRaiseSession() {
  const session = buildHeroLeadReadySession()
  const [heroCard, ...remainingHeroCards] = session.playerView.hand!.hand

  session.playerView.hand!.hand = remainingHeroCards
  session.state.current_hand.state.next_player = 0
  session.publicView.current_player = 0
  session.publicView.hand!.next_player = 0
  session.playerView.current_player = 0
  session.playerView.hand!.public_state.next_player = 0
  session.state.current_hand.state.current_round = {
    leader: 0,
    plays: [
      {
        player: 0,
        visibility: 'up',
        card: heroCard,
      },
    ],
  }
  session.publicView.hand!.current_round = {
    leader: 0,
    plays: [
      {
        player: 0,
        visibility: 'up',
        card: { rank: heroCard.rank, suit: heroCard.suit },
      },
    ],
  }
  session.playerView.hand!.public_state.current_round = {
    leader: 0,
    plays: [
      {
        player: 0,
        visibility: 'up',
        card: { rank: heroCard.rank, suit: heroCard.suit },
      },
    ],
  }
  session.state.current_hand.state.last_raised_by = 1
  session.state.current_hand.state.pending_raise = {
    raised_by: 1,
    to: 3,
    previous_value: 1,
  }
  session.publicView.hand!.pending_raise = {
    raised_by: 1,
    to: 3,
    previous_value: 1,
  }
  session.playerView.hand!.public_state.pending_raise = {
    raised_by: 1,
    to: 3,
    previous_value: 1,
  }
  session.legalActions = [
    { type: 'accept_raise' as const },
    { type: 'fold' as const },
    { type: 'raise' as const, to: 6 },
  ]

  return session
}

function buildHeroLeadIntoVillainLeadSession() {
  const session = buildHeroLeadReadySession()
  const [heroCard, ...remainingHeroCards] = session.playerView.hand!.hand

  session.playerView.hand!.hand = remainingHeroCards
  session.state.current_hand.state.next_player = 0
  session.publicView.current_player = 0
  session.publicView.hand!.next_player = 0
  session.playerView.current_player = 0
  session.playerView.hand!.public_state.next_player = 0
  session.state.current_hand.state.completed_rounds = [
    {
      leader: 0,
      winner: 1,
      plays: [
        {
          player: 0,
          visibility: 'up',
          card: heroCard,
        },
        {
          player: 1,
          visibility: 'up',
          card: { id: 'villain-round-1', rank: '7', suit: 'SPADES' },
        },
      ],
    },
  ]
  session.publicView.hand!.completed_rounds = [
    {
      leader: 0,
      winner: 1,
    },
  ]
  session.playerView.hand!.public_state.completed_rounds = [
    {
      leader: 0,
      winner: 1,
    },
  ]
  session.state.current_hand.state.current_round = {
    leader: 1,
    plays: [
      {
        player: 1,
        visibility: 'up',
        card: { id: 'villain-round-2', rank: 'Q', suit: 'HEARTS' },
      },
    ],
  }
  session.publicView.hand!.current_round = {
    leader: 1,
    plays: [
      {
        player: 1,
        visibility: 'up',
        card: { rank: 'Q', suit: 'HEARTS' },
      },
    ],
  }
  session.playerView.hand!.public_state.current_round = {
    leader: 1,
    plays: [
      {
        player: 1,
        visibility: 'up',
        card: { rank: 'Q', suit: 'HEARTS' },
      },
    ],
  }
  session.legalActions = remainingHeroCards.map((card) => ({
    type: 'play_face_up' as const,
    card_id: card.id,
  }))

  return session
}

function buildHeroLeadIntoVillainRaiseSession() {
  const session = buildHeroLeadReadySession()
  const [heroCard, ...remainingHeroCards] = session.playerView.hand!.hand

  session.playerView.hand!.hand = remainingHeroCards
  session.state.current_hand.state.next_player = 0
  session.publicView.current_player = 0
  session.publicView.hand!.next_player = 0
  session.playerView.current_player = 0
  session.playerView.hand!.public_state.next_player = 0
  session.state.current_hand.state.completed_rounds = [
    {
      leader: 0,
      winner: 1,
      plays: [
        {
          player: 0,
          visibility: 'up',
          card: heroCard,
        },
        {
          player: 1,
          visibility: 'up',
          card: { id: 'villain-round-1', rank: '7', suit: 'SPADES' },
        },
      ],
    },
  ]
  session.publicView.hand!.completed_rounds = [
    {
      leader: 0,
      winner: 1,
    },
  ]
  session.playerView.hand!.public_state.completed_rounds = [
    {
      leader: 0,
      winner: 1,
    },
  ]
  session.state.current_hand.state.current_round = {
    leader: 1,
    plays: [],
  }
  session.publicView.hand!.current_round = {
    leader: 1,
    plays: [],
  }
  session.playerView.hand!.public_state.current_round = {
    leader: 1,
    plays: [],
  }
  session.state.current_hand.state.last_raised_by = 1
  session.state.current_hand.state.pending_raise = {
    raised_by: 1,
    to: 3,
    previous_value: 1,
  }
  session.publicView.hand!.pending_raise = {
    raised_by: 1,
    to: 3,
    previous_value: 1,
  }
  session.playerView.hand!.public_state.pending_raise = {
    raised_by: 1,
    to: 3,
    previous_value: 1,
  }
  session.legalActions = [
    { type: 'accept_raise' as const },
    { type: 'fold' as const },
    { type: 'raise' as const, to: 6 },
  ]

  return session
}

async function mockStaticSession(page: Page, session: ReturnType<typeof buildWaitingTurnSession> | ReturnType<typeof buildFinishedMatchSession>) {
  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })

  await page.route(`**/api/game/session/${session.matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })

  await page.route(`**/api/game/session/${session.matchId}/actions`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })

  await page.route(`**/api/game/session/${session.matchId}/start-hand`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })
}

async function mockActionSequenceMatch(page: Page, options: {
  initialSession: ReturnType<typeof buildWaitingTurnSession>
  actionSession: ReturnType<typeof buildWaitingTurnSession>
  actionDelayMs?: number
  pendingCapture?: Promise<void>
}) {
  const { initialSession, actionSession, actionDelayMs = 0 } = options
  let currentSession = cloneJson(initialSession)

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/actions`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    if (actionDelayMs > 0) {
      await Promise.all([page.waitForTimeout(actionDelayMs), options.pendingCapture])
    }

    currentSession = cloneJson(actionSession)

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/start-hand`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })
}

async function mockFreshMatchWithStableId(page: Page, matchId: string) {
  const session = cloneJson(buildWaitingTurnSession())
  session.matchId = matchId

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })

  await page.route(`**/api/game/session/${matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })
}

async function mockSequentialMatchStarts(page: Page, matchIds: string[]) {
  const startRequests: Array<Record<string, unknown>> = []
  let activeSession: ReturnType<typeof buildWaitingTurnSession> | null = null

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    startRequests.push(route.request().postDataJSON() as Record<string, unknown>)

    const nextSession = cloneJson(buildWaitingTurnSession())
    nextSession.matchId = matchIds[Math.min(startRequests.length - 1, matchIds.length - 1)] ?? nextSession.matchId
    activeSession = nextSession

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(nextSession),
    })
  })

  await page.route('**/api/game/session/**', async (route) => {
    const request = route.request()
    if (!activeSession) {
      await route.continue()
      return
    }

    if (!isSessionReadRequest(request, activeSession.matchId)) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(activeSession),
    })
  })

  return { startRequests }
}

function buildHideCardReadySession() {
  const score = { '0': 4, '1': 3 } as const

  return {
    matchId: 'mock-hide-card-match',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'zeca',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 0,
      score,
      winner: null,
      current_hand: {
        state: {
          dealer: 0,
          next_player: 0,
          score,
          hand_value: 1,
          turnup: { rank: 'Q', suit: 'CLUBS' },
          completed_rounds: [
            {
              leader: 0,
              winner: 0,
              plays: [
                {
                  player: 0,
                  visibility: 'up',
                  card: { id: 'hero-prev', rank: '5', suit: 'HEARTS' },
                },
                {
                  player: 1,
                  visibility: 'up',
                  card: { id: 'villain-prev', rank: '4', suit: 'SPADES' },
                },
              ],
            },
          ],
          current_round: {
            leader: 1,
            plays: [
              {
                player: 1,
                visibility: 'up',
                card: { id: 'villain-open', rank: '6', suit: 'DIAMONDS' },
              },
            ],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand_winner: null,
        match_winner: null,
      },
    },
    publicView: {
      score,
      winner: null,
      next_dealer: 0,
      current_player: 0,
      hand_in_progress: true,
      hand: {
        next_player: 0,
        hand_value: 1,
        hand_winner: null,
        match_winner: null,
        score,
        completed_rounds: [
          {
            leader: 0,
            winner: 0,
          },
        ],
        current_round: {
          leader: 1,
          plays: [
            {
              player: 1,
              visibility: 'up',
              card: { rank: '6', suit: 'DIAMONDS' },
            },
          ],
        },
        pending_raise: null,
        pending_decision: null,
      },
    },
    playerView: {
      player: 0,
      score,
      winner: null,
      next_dealer: 0,
      current_player: 0,
      hand_in_progress: true,
      hand: {
        public_state: {
          next_player: 0,
          hand_value: 1,
          hand_winner: null,
          match_winner: null,
          score,
          completed_rounds: [
            {
              leader: 0,
              winner: 0,
            },
          ],
          current_round: {
            leader: 1,
            plays: [
              {
                player: 1,
                visibility: 'up',
                card: { rank: '6', suit: 'DIAMONDS' },
              },
            ],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand: [
          { id: 'hero-hide-1', rank: 'Q', suit: 'SPADES' },
          { id: 'hero-hide-2', rank: 'J', suit: 'DIAMONDS' },
          { id: 'hero-hide-3', rank: '3', suit: 'DIAMONDS' },
        ],
      },
    },
    legalActions: [
      { type: 'play_face_up', card_id: 'hero-hide-1' },
      { type: 'play_face_down', card_id: 'hero-hide-1' },
      { type: 'play_face_up', card_id: 'hero-hide-2' },
      { type: 'play_face_down', card_id: 'hero-hide-2' },
      { type: 'play_face_up', card_id: 'hero-hide-3' },
      { type: 'play_face_down', card_id: 'hero-hide-3' },
      { type: 'raise', to: 3 },
      { type: 'concede_hand' },
    ],
  }
}

function buildHiddenPlayTableSession() {
  const score = { '0': 4, '1': 3 } as const

  return {
    matchId: 'mock-hide-card-match',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 0,
      score,
      winner: null,
      current_hand: {
        state: {
          dealer: 0,
          next_player: 1,
          score,
          hand_value: 1,
          turnup: { rank: 'Q', suit: 'CLUBS' },
          completed_rounds: [
            {
              leader: 0,
              winner: 0,
              plays: [
                {
                  player: 0,
                  visibility: 'up',
                  card: { id: 'hero-prev', rank: '5', suit: 'HEARTS' },
                },
                {
                  player: 1,
                  visibility: 'up',
                  card: { id: 'villain-prev', rank: '4', suit: 'SPADES' },
                },
              ],
            },
          ],
          current_round: {
            leader: 1,
            plays: [
              {
                player: 1,
                visibility: 'up',
                card: { id: 'villain-open', rank: '6', suit: 'DIAMONDS' },
              },
              {
                player: 0,
                visibility: 'down',
                card: { id: 'hero-hide-1', rank: 'Q', suit: 'SPADES' },
              },
            ],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand_winner: null,
        match_winner: null,
      },
    },
    publicView: {
      score,
      winner: null,
      next_dealer: 0,
      current_player: 1,
      hand_in_progress: true,
      hand: {
        next_player: 1,
        hand_value: 1,
        hand_winner: null,
        match_winner: null,
        score,
        completed_rounds: [
          {
            leader: 0,
            winner: 0,
          },
        ],
        current_round: {
          leader: 1,
          plays: [
            {
              player: 1,
              visibility: 'up',
              card: { rank: '6', suit: 'DIAMONDS' },
            },
            {
              player: 0,
              visibility: 'down',
              card: null,
            },
          ],
        },
        pending_raise: null,
        pending_decision: null,
      },
    },
    playerView: {
      player: 0,
      score,
      winner: null,
      next_dealer: 0,
      current_player: 1,
      hand_in_progress: true,
      hand: {
        public_state: {
          next_player: 1,
          hand_value: 1,
          hand_winner: null,
          match_winner: null,
          score,
          completed_rounds: [
            {
              leader: 0,
              winner: 0,
            },
          ],
          current_round: {
            leader: 1,
            plays: [
              {
                player: 1,
                visibility: 'up',
                card: { rank: '6', suit: 'DIAMONDS' },
              },
              {
                player: 0,
                visibility: 'down',
                card: null,
              },
            ],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand: [
          { id: 'hero-hide-2', rank: 'J', suit: 'DIAMONDS' },
          { id: 'hero-hide-3', rank: '3', suit: 'DIAMONDS' },
        ],
      },
    },
    legalActions: [],
  }
}

function buildHiddenPlayTraceSession() {
  const score = { '0': 4, '1': 3 } as const

  return {
    matchId: 'mock-hide-card-match',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 0,
      score,
      winner: null,
      current_hand: {
        state: {
          dealer: 0,
          next_player: 1,
          score,
          hand_value: 1,
          turnup: { rank: 'Q', suit: 'CLUBS' },
          completed_rounds: [
            {
              leader: 0,
              winner: 0,
              plays: [
                {
                  player: 0,
                  visibility: 'up',
                  card: { id: 'hero-prev', rank: '5', suit: 'HEARTS' },
                },
                {
                  player: 1,
                  visibility: 'up',
                  card: { id: 'villain-prev', rank: '4', suit: 'SPADES' },
                },
              ],
            },
            {
              leader: 1,
              winner: 1,
              plays: [
                {
                  player: 1,
                  visibility: 'up',
                  card: { id: 'villain-open', rank: '6', suit: 'DIAMONDS' },
                },
                {
                  player: 0,
                  visibility: 'down',
                  card: { id: 'hero-hide-1', rank: 'Q', suit: 'SPADES' },
                },
              ],
            },
          ],
          current_round: {
            leader: 1,
            plays: [],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand_winner: null,
        match_winner: null,
      },
    },
    publicView: {
      score,
      winner: null,
      next_dealer: 0,
      current_player: 1,
      hand_in_progress: true,
      hand: {
        next_player: 1,
        hand_value: 1,
        hand_winner: null,
        match_winner: null,
        score,
        completed_rounds: [
          {
            leader: 0,
            winner: 0,
          },
          {
            leader: 1,
            winner: 1,
          },
        ],
        current_round: {
          leader: 1,
          plays: [],
        },
        pending_raise: null,
        pending_decision: null,
      },
    },
    playerView: {
      player: 0,
      score,
      winner: null,
      next_dealer: 0,
      current_player: 1,
      hand_in_progress: true,
      hand: {
        public_state: {
          next_player: 1,
          hand_value: 1,
          hand_winner: null,
          match_winner: null,
          score,
          completed_rounds: [
            {
              leader: 0,
              winner: 0,
            },
            {
              leader: 1,
              winner: 1,
            },
          ],
          current_round: {
            leader: 1,
            plays: [],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand: [
          { id: 'hero-hide-2', rank: 'J', suit: 'DIAMONDS' },
          { id: 'hero-hide-3', rank: '3', suit: 'DIAMONDS' },
        ],
      },
    },
    legalActions: [],
  }
}

async function mockHideCardMatch(page: Page) {
  const initialSession = buildHideCardReadySession()
  const hiddenPlayTableSession = buildHiddenPlayTableSession()
  const hiddenPlayTraceSession = buildHiddenPlayTraceSession()
  let currentSession = cloneJson(initialSession)
  let shouldServeTraceSessionOnReload = false

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    if (shouldServeTraceSessionOnReload) {
      currentSession = cloneJson(hiddenPlayTraceSession)
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/actions`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    const payload = JSON.parse(route.request().postData() ?? '{}') as {
      action?: {
        type?: string
      }
    }

    if (payload.action?.type === 'play_face_down') {
      currentSession = cloneJson(hiddenPlayTableSession)
      shouldServeTraceSessionOnReload = true
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })
}

function buildHandEndPayoffReadySession() {
  const score = { '0': 4, '1': 3 } as const

  return {
    matchId: 'mock-hand-end-payoff-match',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 0,
      score,
      winner: null,
      current_hand: {
        state: {
          dealer: 0,
          next_player: 0,
          score,
          hand_value: 3,
          turnup: { rank: 'K', suit: 'HEARTS' },
          completed_rounds: [
            {
              leader: 0,
              winner: 0,
              plays: [
                {
                  player: 0,
                  visibility: 'up',
                  card: { id: 'hero-round-1', rank: 'A', suit: 'SPADES' },
                },
                {
                  player: 1,
                  visibility: 'up',
                  card: { id: 'villain-round-1', rank: '7', suit: 'CLUBS' },
                },
              ],
            },
          ],
          current_round: {
            leader: 1,
            plays: [
              {
                player: 1,
                visibility: 'up',
                card: { id: 'villain-round-2', rank: '6', suit: 'DIAMONDS' },
              },
            ],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand_winner: null,
        match_winner: null,
      },
    },
    publicView: {
      score,
      winner: null,
      next_dealer: 0,
      current_player: 0,
      hand_in_progress: true,
      hand: {
        next_player: 0,
        hand_value: 3,
        hand_winner: null,
        match_winner: null,
        score,
        completed_rounds: [
          {
            leader: 0,
            winner: 0,
          },
        ],
        current_round: {
          leader: 1,
          plays: [
            {
              player: 1,
              visibility: 'up',
              card: { rank: '6', suit: 'DIAMONDS' },
            },
          ],
        },
        pending_raise: null,
        pending_decision: null,
      },
    },
    playerView: {
      player: 0,
      score,
      winner: null,
      next_dealer: 0,
      current_player: 0,
      hand_in_progress: true,
      hand: {
        public_state: {
          next_player: 0,
          hand_value: 3,
          hand_winner: null,
          match_winner: null,
          score,
          completed_rounds: [
            {
              leader: 0,
              winner: 0,
            },
          ],
          current_round: {
            leader: 1,
            plays: [
              {
                player: 1,
                visibility: 'up',
                card: { rank: '6', suit: 'DIAMONDS' },
              },
            ],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand: [
          { id: 'hero-payoff-1', rank: 'Q', suit: 'HEARTS' },
          { id: 'hero-payoff-2', rank: '4', suit: 'CLUBS' },
        ],
      },
    },
    legalActions: [
      { type: 'play_face_up', card_id: 'hero-payoff-1' },
      { type: 'play_face_up', card_id: 'hero-payoff-2' },
      { type: 'raise', to: 6 },
    ],
  }
}

function buildHandEndPayoffResolvedSession() {
  const score = { '0': 7, '1': 3 } as const

  return {
    matchId: 'mock-hand-end-payoff-match',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 1,
      score,
      winner: null,
      current_hand: {
        state: {
          dealer: 0,
          next_player: null,
          score,
          hand_value: 3,
          turnup: { rank: 'K', suit: 'HEARTS' },
          completed_rounds: [
            {
              leader: 0,
              winner: 0,
              plays: [
                {
                  player: 0,
                  visibility: 'up',
                  card: { id: 'hero-round-1', rank: 'A', suit: 'SPADES' },
                },
                {
                  player: 1,
                  visibility: 'up',
                  card: { id: 'villain-round-1', rank: '7', suit: 'CLUBS' },
                },
              ],
            },
            {
              leader: 1,
              winner: 0,
              plays: [
                {
                  player: 1,
                  visibility: 'up',
                  card: { id: 'villain-round-2', rank: '6', suit: 'DIAMONDS' },
                },
                {
                  player: 0,
                  visibility: 'up',
                  card: { id: 'hero-payoff-1', rank: 'Q', suit: 'HEARTS' },
                },
              ],
            },
          ],
          current_round: {
            leader: 0,
            plays: [],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand_winner: 0,
        match_winner: null,
      },
    },
    publicView: {
      score,
      winner: null,
      next_dealer: 1,
      current_player: null,
      hand_in_progress: false,
      hand: {
        next_player: null,
        hand_value: 3,
        hand_winner: 0,
        match_winner: null,
        score,
        completed_rounds: [
          {
            leader: 0,
            winner: 0,
          },
          {
            leader: 1,
            winner: 0,
          },
        ],
        current_round: {
          leader: 0,
          plays: [],
        },
        pending_raise: null,
        pending_decision: null,
      },
    },
    playerView: {
      player: 0,
      score,
      winner: null,
      next_dealer: 1,
      current_player: null,
      hand_in_progress: false,
      hand: {
        public_state: {
          next_player: null,
          hand_value: 3,
          hand_winner: 0,
          match_winner: null,
          score,
          completed_rounds: [
            {
              leader: 0,
              winner: 0,
            },
            {
              leader: 1,
              winner: 0,
            },
          ],
          current_round: {
            leader: 0,
            plays: [],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand: [
          { id: 'hero-payoff-2', rank: '4', suit: 'CLUBS' },
        ],
      },
    },
    legalActions: [],
  }
}

function buildMatchWinningHandEndPayoffReadySession() {
  const session = cloneJson(buildHandEndPayoffReadySession())
  const score = { '0': 9, '1': 3 } as const

  session.matchId = 'mock-match-winning-hand-end-payoff-match'
  session.state.score = score
  session.state.current_hand.state.score = score
  session.publicView.score = score
  session.publicView.hand!.score = score
  session.playerView.score = score
  session.playerView.hand!.public_state.score = score

  return session
}

function buildMatchWinningHandEndPayoffResolvedSession() {
  const session = cloneJson(buildHandEndPayoffResolvedSession())
  const score = { '0': 12, '1': 3 } as const

  session.matchId = 'mock-match-winning-hand-end-payoff-match'
  session.state.next_dealer = 1
  session.state.score = score
  session.state.winner = 0
  session.state.current_hand!.state.score = score
  session.state.current_hand!.match_winner = 0
  session.publicView.score = score
  session.publicView.winner = 0
  session.publicView.next_dealer = 1
  session.publicView.hand!.score = score
  session.publicView.hand!.match_winner = 0
  session.playerView.score = score
  session.playerView.winner = 0
  session.playerView.next_dealer = 1
  session.playerView.hand!.public_state.score = score
  session.playerView.hand!.public_state.match_winner = 0

  return session
}

async function mockHandEndPayoffMatch(page: Page) {
  const initialSession = buildHandEndPayoffReadySession()
  const resolvedSession = buildHandEndPayoffResolvedSession()
  let currentSession = cloneJson(initialSession)

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/actions`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    currentSession = cloneJson(resolvedSession)

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/start-hand`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })
}

async function mockMatchWinningHandEndPayoffMatch(page: Page) {
  const initialSession = buildMatchWinningHandEndPayoffReadySession()
  const resolvedSession = buildMatchWinningHandEndPayoffResolvedSession()
  let currentSession = cloneJson(initialSession)

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/actions`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    currentSession = cloneJson(resolvedSession)

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/start-hand`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })
}

function buildOpponentThirdCardPendingSession() {
  const score = { '0': 0, '1': 0 } as const

  return {
    matchId: 'mock-opponent-third-card',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 0,
      score,
      winner: null,
      current_hand: {
        state: {
          dealer: 0,
          next_player: 1,
          score,
          hand_value: 3,
          turnup: { rank: '4', suit: 'CLUBS' },
          hands: {
            '0': [{ id: 'p0c2', rank: '2', suit: 'DIAMONDS' }],
            '1': [{ id: 'p1c1', rank: 'Q', suit: 'HEARTS' }],
          },
          completed_rounds: [
            {
              leader: 1,
              winner: 0,
              plays: [
                { player: 1, visibility: 'up', card: { id: 'p1c0', rank: '4', suit: 'SPADES' } },
                { player: 0, visibility: 'up', card: { id: 'p0c0', rank: '6', suit: 'CLUBS' } },
              ],
            },
            {
              leader: 0,
              winner: 1,
              plays: [
                { player: 0, visibility: 'up', card: { id: 'p0c1', rank: 'J', suit: 'CLUBS' } },
                { player: 1, visibility: 'up', card: { id: 'p1c2', rank: 'K', suit: 'SPADES' } },
              ],
            },
          ],
          current_round: {
            leader: 1,
            plays: [],
          },
          last_raised_by: 0,
          pending_raise: null,
          pending_decision: null,
        },
        hand_winner: null,
        match_winner: null,
      },
    },
    publicView: {
      score,
      winner: null,
      next_dealer: 0,
      current_player: 1,
      hand_in_progress: true,
      hand: {
        next_player: 1,
        hand_value: 3,
        hand_winner: null,
        match_winner: null,
        score,
        completed_rounds: [
          { leader: 1, winner: 0 },
          { leader: 0, winner: 1 },
        ],
        current_round: {
          leader: 1,
          plays: [],
        },
        pending_raise: null,
        pending_decision: null,
      },
    },
    playerView: {
      player: 0,
      score,
      winner: null,
      next_dealer: 0,
      current_player: 1,
      hand_in_progress: true,
      hand: {
        public_state: {
          next_player: 1,
          hand_value: 3,
          hand_winner: null,
          match_winner: null,
          score,
          completed_rounds: [
            { leader: 1, winner: 0 },
            { leader: 0, winner: 1 },
          ],
          current_round: {
            leader: 1,
            plays: [],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand: [{ id: 'p0c2', rank: '2', suit: 'DIAMONDS' }],
      },
    },
    legalActions: [],
  }
}

function buildOpponentThirdCardPlayedSession() {
  const score = { '0': 0, '1': 0 } as const

  return {
    matchId: 'mock-opponent-third-card',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 0,
      score,
      winner: null,
      current_hand: {
        state: {
          dealer: 0,
          next_player: 0,
          score,
          hand_value: 3,
          turnup: { rank: '4', suit: 'CLUBS' },
          hands: {
            '0': [{ id: 'p0c2', rank: '2', suit: 'DIAMONDS' }],
            '1': [],
          },
          completed_rounds: [
            {
              leader: 1,
              winner: 0,
              plays: [
                { player: 1, visibility: 'up', card: { id: 'p1c0', rank: '4', suit: 'SPADES' } },
                { player: 0, visibility: 'up', card: { id: 'p0c0', rank: '6', suit: 'CLUBS' } },
              ],
            },
            {
              leader: 0,
              winner: 1,
              plays: [
                { player: 0, visibility: 'up', card: { id: 'p0c1', rank: 'J', suit: 'CLUBS' } },
                { player: 1, visibility: 'up', card: { id: 'p1c2', rank: 'K', suit: 'SPADES' } },
              ],
            },
          ],
          current_round: {
            leader: 1,
            plays: [
              { player: 1, visibility: 'up', card: { id: 'p1c1', rank: 'Q', suit: 'HEARTS' } },
            ],
          },
          last_raised_by: 0,
          pending_raise: null,
          pending_decision: null,
        },
        hand_winner: null,
        match_winner: null,
      },
    },
    publicView: {
      score,
      winner: null,
      next_dealer: 0,
      current_player: 0,
      hand_in_progress: true,
      hand: {
        next_player: 0,
        hand_value: 3,
        hand_winner: null,
        match_winner: null,
        score,
        completed_rounds: [
          { leader: 1, winner: 0 },
          { leader: 0, winner: 1 },
        ],
        current_round: {
          leader: 1,
          plays: [
            { player: 1, visibility: 'up', card: { rank: 'Q', suit: 'HEARTS' } },
          ],
        },
        pending_raise: null,
        pending_decision: null,
      },
    },
    playerView: {
      player: 0,
      score,
      winner: null,
      next_dealer: 0,
      current_player: 0,
      hand_in_progress: true,
      hand: {
        public_state: {
          next_player: 0,
          hand_value: 3,
          hand_winner: null,
          match_winner: null,
          score,
          completed_rounds: [
            { leader: 1, winner: 0 },
            { leader: 0, winner: 1 },
          ],
          current_round: {
            leader: 1,
            plays: [
              { player: 1, visibility: 'up', card: { rank: 'Q', suit: 'HEARTS' } },
            ],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand: [{ id: 'p0c2', rank: '2', suit: 'DIAMONDS' }],
      },
    },
    legalActions: [
      { type: 'play_face_up', card_id: 'p0c2' },
    ],
  }
}

function buildVisibleOpponentCurrentRoundSession() {
  const score = { '0': 3, '1': 0 } as const

  return {
    matchId: 'mock-visible-opponent-current-round',
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 1,
      score,
      winner: null,
      current_hand: {
        state: {
          dealer: 1,
          next_player: 0,
          score,
          hand_value: 1,
          turnup: { rank: '6', suit: 'HEARTS' },
          hands: {
            '0': [
              { id: 'p0c1', rank: '2', suit: 'DIAMONDS' },
              { id: 'p0c2', rank: '3', suit: 'DIAMONDS' },
            ],
            '1': [
              { id: 'p1c1', rank: 'Q', suit: 'HEARTS' },
            ],
          },
          completed_rounds: [
            {
              leader: 0,
              winner: 1,
              plays: [
                { player: 0, visibility: 'up', card: { id: 'p0c0', rank: 'Q', suit: 'SPADES' } },
                { player: 1, visibility: 'up', card: { id: 'p1c2', rank: '3', suit: 'SPADES' } },
              ],
            },
          ],
          current_round: {
            leader: 1,
            plays: [
              { player: 1, visibility: 'up', card: { id: 'p1c0', rank: '4', suit: 'DIAMONDS' } },
            ],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand_winner: null,
        match_winner: null,
      },
    },
    publicView: {
      score,
      winner: null,
      next_dealer: 1,
      current_player: 0,
      hand_in_progress: true,
      hand: {
        next_player: 0,
        hand_value: 1,
        hand_winner: null,
        match_winner: null,
        score,
        completed_rounds: [
          { leader: 0, winner: 1 },
        ],
        current_round: {
          leader: 1,
          plays: [
            { player: 1, visibility: 'up', card: { rank: '4', suit: 'DIAMONDS' } },
          ],
        },
        pending_raise: null,
        pending_decision: null,
      },
    },
    playerView: {
      player: 0,
      score,
      winner: null,
      next_dealer: 1,
      current_player: 0,
      hand_in_progress: true,
      hand: {
        public_state: {
          next_player: 0,
          hand_value: 1,
          hand_winner: null,
          match_winner: null,
          score,
          completed_rounds: [
            { leader: 0, winner: 1 },
          ],
          current_round: {
            leader: 1,
            plays: [
              { player: 1, visibility: 'up', card: { rank: '4', suit: 'DIAMONDS' } },
            ],
          },
          pending_raise: null,
          pending_decision: null,
        },
        hand: [
          { id: 'p0c1', rank: '2', suit: 'DIAMONDS' },
          { id: 'p0c2', rank: '3', suit: 'DIAMONDS' },
        ],
      },
    },
    legalActions: [
      { type: 'play_face_up', card_id: 'p0c1' },
      { type: 'play_face_up', card_id: 'p0c2' },
    ],
  }
}

async function mockVisibleOpponentCurrentRoundMatch(page: Page) {
  const session = cloneJson(buildVisibleOpponentCurrentRoundSession())

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })

  await page.route(`**/api/game/session/${session.matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })

  await page.route(`**/api/game/session/${session.matchId}/actions`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })

  await page.route(`**/api/game/session/${session.matchId}/start-hand`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session),
    })
  })
}

async function mockOpponentThirdCardTableRender(page: Page) {
  const initialSession = buildOpponentThirdCardPendingSession()
  const resolvedSession = buildOpponentThirdCardPlayedSession()
  let currentSession = cloneJson(initialSession)

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/actions`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/start-hand`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  return {
    advanceToPlayedState() {
      currentSession = cloneJson(resolvedSession)
    },
  }
}

async function mockSessionLoadFailure(page: Page, options: {
  matchId: string
  status: number
  code?: string
  message: string
}) {
  const { matchId, status, code, message } = options

  await page.route('**/api/game/session/**', async (route) => {
    const request = route.request()
    if (!isSessionReadRequest(request, matchId)) {
      await route.continue()
      return
    }

    const payload = code ? { code, message } : { message }

    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(payload),
    })
  })
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function buildStakeFxScenarioSession(options: {
  matchId: string
  handValue: number
  currentPlayer: 0 | 1 | null
  score?: { '0': number; '1': number }
  pendingRaise?: { raised_by: 0 | 1; to: number; previous_value: number } | null
  pendingDecision?: { type: 'mao_de_onze'; player: 0 | 1 } | null
  lastRaisedBy?: 0 | 1 | null
  legalActions?: Array<Record<string, unknown>>
}) {
  const {
    matchId,
    handValue,
    currentPlayer,
    score = { '0': 4, '1': 3 } as const,
    pendingRaise = null,
    pendingDecision = null,
    lastRaisedBy = null,
    legalActions = [],
  } = options
  const publicHandState = {
    next_player: currentPlayer,
    hand_value: handValue,
    hand_winner: null,
    match_winner: null,
    score,
    completed_rounds: [],
    current_round: {
      leader: 0 as const,
      plays: [],
    },
    pending_raise: pendingRaise,
    pending_decision: pendingDecision,
  }

  return {
    matchId,
    humanPlayer: 0,
    botPlayer: 1,
    botKind: 'heuristic',
    botProfile: 'balanced',
    botModel: null,
    notice: null,
    state: {
      next_dealer: 0,
      score,
      winner: null,
      current_hand: {
        state: {
          dealer: 0,
          next_player: currentPlayer,
          score,
          hand_value: handValue,
          turnup: { rank: 'A', suit: 'SPADES' },
          completed_rounds: [],
          current_round: {
            leader: 0,
            plays: [],
          },
          last_raised_by: lastRaisedBy,
          pending_raise: pendingRaise,
          pending_decision: pendingDecision,
        },
        hand_winner: null,
        match_winner: null,
      },
    },
    publicView: {
      score,
      winner: null,
      next_dealer: 0,
      current_player: currentPlayer,
      hand_in_progress: true,
      hand: publicHandState,
    },
    playerView: {
      player: 0,
      score,
      winner: null,
      next_dealer: 0,
      current_player: currentPlayer,
      hand_in_progress: true,
      hand: {
        public_state: publicHandState,
        hand: [
          { id: 'stake-fx-hero-1', rank: '4', suit: 'HEARTS' },
          { id: 'stake-fx-hero-2', rank: '7', suit: 'DIAMONDS' },
          { id: 'stake-fx-hero-3', rank: 'A', suit: 'CLUBS' },
        ],
      },
    },
    legalActions,
  }
}

async function mockStakeFxScenario(page: Page, options: {
  initialSession: ReturnType<typeof buildStakeFxScenarioSession>
  nextSessionsByAction: Record<string, ReturnType<typeof buildStakeFxScenarioSession>>
  actionDelayMs?: number
}) {
  const { initialSession, nextSessionsByAction, actionDelayMs = 0 } = options
  let currentSession = cloneJson(initialSession)

  await page.route('**/api/game/session', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}{,/resume}`, async (route) => {
    if (route.request().method() !== 'GET' && !route.request().url().endsWith('/resume')) {
      await route.continue()
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/actions`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }

    const payload = JSON.parse(route.request().postData() ?? '{}') as {
      action?: {
        type?: string
      }
    }
    const actionType = payload.action?.type
    if (actionType && nextSessionsByAction[actionType]) {
      currentSession = cloneJson(nextSessionsByAction[actionType])
    }

    if (actionDelayMs > 0) await page.waitForTimeout(actionDelayMs)

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })

  await page.route(`**/api/game/session/${initialSession.matchId}/start-hand`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentSession),
    })
  })
}

async function expectOnlyHiddenPlayRequest(actionRequests: ObservedSessionAction[]) {
  await expect.poll(() => actionRequests.length).toBe(1)
  expect(actionRequests[0]?.type).toBe('play_face_down')
  expect(actionRequests[0]?.cardId).toBeTruthy()
  expect(actionRequests.map((action) => action.type)).toEqual(['play_face_down'])
}

test('new match overlay keeps its fixed shell and dismisses before the opening deal animation', async ({ page }, testInfo) => {
  const matchId = 'fresh-match-1'
  const { startRequests } = await mockSequentialMatchStarts(page, [matchId])

  await page.goto('/')
  await ensureLauncherReady(page)

  const launcherScreen = page.getByTestId('live-game-launcher-screen')
  const launcherCard = page.locator('.match-setup-card--launcher')
  const botPickerTrigger = page.getByTestId('live-game-launcher-bot-trigger')
  const dealerTrigger = page.getByTestId('live-game-launcher-dealer-trigger')
  const startButton = page.getByTestId('live-game-launcher-start-button')
  const baselineHeight = await launcherCard.evaluate((element) => element.clientHeight)

  await expect(launcherScreen).toBeVisible()
  await expect(startButton).toBeVisible()
  await expect(launcherScreen).toContainText('Truco')
  await expect(launcherScreen).toContainText('Start match')
  await expect(launcherScreen.getByText('opponent', { exact: true })).toBeVisible()
  await expect(launcherScreen.getByText('dealer', { exact: true })).toBeVisible()
  await expect(startButton).toContainText('Start')
  await expect(botPickerTrigger).toContainText('Heuristic')
  await expect(botPickerTrigger).not.toContainText('Balanced')
  await expect(page.getByTestId('live-game-launcher-bot-profile-trigger')).toContainText('Balanced')
  await expect(page.getByTestId('live-game-launcher-play-to-row')).toHaveCount(0)
  await expect(page.getByTestId('live-game-launcher-play-to-trigger')).toHaveCount(0)
  await expect(page.getByTestId('live-game-launcher-bot-config')).toHaveCount(1)
  await expect(dealerTrigger).toContainText('Random')
  await expect(page.getByTestId('live-game-launcher-bot-settings-button')).toHaveCount(0)
  await launcherCard.screenshot({
    path: testInfo.outputPath('launcher-screen.png'),
  })

  await botPickerTrigger.click()
  await expect(page.getByTestId('live-game-launcher-bot-menu')).toBeVisible()
  await expect(page.getByTestId('live-game-launcher-bot-option-openai')).toHaveCount(0)
  await expect(page.getByTestId('live-game-launcher-bot-option-anthropic')).toHaveCount(0)
  const openHeight = await launcherCard.evaluate((element) => element.clientHeight)
  expect(Math.abs(openHeight - baselineHeight)).toBeLessThanOrEqual(1)
  await page.getByTestId('live-game-launcher-bot-option-heuristic').click()

  await startButton.click()

  await expect(launcherScreen).toBeHidden()
  await expect.poll(() => page.locator('.hand.player-hand .card').count()).toBeLessThan(3)
  await expect.poll(() => startRequests.length).toBe(1)
  expect(startRequests[0]?.startingDealer).toBeUndefined()
  await expect.poll(() => new URL(page.url()).searchParams.get('match')).toBe(matchId)
})

test('launcher dealer picker uses the simplified menu copy and starts with the chosen opener', async ({ page }, testInfo) => {
  const matchId = 'fresh-match-2'
  const { startRequests } = await mockSequentialMatchStarts(page, [matchId])

  await page.goto('/')
  await ensureLauncherReady(page)

  const launcherCard = page.locator('.match-setup-card--launcher')
  const dealerTrigger = page.getByTestId('live-game-launcher-dealer-trigger')
  const closedHeight = await launcherCard.evaluate((element) => element.clientHeight)

  await dealerTrigger.click({ force: true })
  const dealerMenu = page.getByTestId('live-game-launcher-dealer-menu')
  await expect(dealerMenu).toBeVisible()
  await expect(dealerMenu).toContainText('Them')
  const openHeight = await launcherCard.evaluate((element) => element.clientHeight)
  expect(Math.abs(openHeight - closedHeight)).toBeLessThanOrEqual(1)
  const menuGeometry = await page.evaluate(() => {
    const trigger = document.querySelector('[data-testid="live-game-launcher-dealer-trigger"]')
    const menu = document.querySelector('[data-testid="live-game-launcher-dealer-menu"]')
    if (!(trigger instanceof HTMLElement) || !(menu instanceof HTMLElement)) {
      throw new Error('Missing launcher dealer menu geometry targets.')
    }

    const triggerRect = trigger.getBoundingClientRect()
    const menuRect = menu.getBoundingClientRect()

    return {
      menuLeft: menuRect.left,
      triggerLeft: triggerRect.left,
    }
  })
  expect(Math.abs(menuGeometry.menuLeft - menuGeometry.triggerLeft)).toBeLessThanOrEqual(10)
  await launcherCard.screenshot({
    path: testInfo.outputPath('launcher-dealer-menu.png'),
  })
  await dealerMenu.getByTestId('live-game-launcher-dealer-option-1').click()

  await expect(page.getByTestId('live-game-launcher-dealer-menu')).toHaveCount(0)
  await expect(dealerTrigger).toContainText('Them')

  await page.getByTestId('live-game-launcher-start-button').click({ force: true })

  await expect.poll(() => startRequests.length).toBe(1)
  expect(startRequests[0]?.startingDealer).toBe(1)
  await expect.poll(() => new URL(page.url()).searchParams.get('match')).toBe(matchId)
})

test('launcher bot setup keeps follow-up fields on the title screen instead of using settings', async ({ page }) => {
  await page.goto('/')
  await ensureLauncherReady(page)

  const botPickerTrigger = page.getByTestId('live-game-launcher-bot-trigger')

  await botPickerTrigger.click()
  const pickerMenu = page.getByTestId('live-game-launcher-bot-menu')
  await expect(pickerMenu).toBeVisible()
  await expect(page.getByTestId('live-game-launcher-bot-option-openai')).toHaveCount(0)
  await expect(page.getByTestId('live-game-launcher-bot-option-anthropic')).toHaveCount(0)
  await pickerMenu.getByTestId('live-game-launcher-bot-option-random').click()

  await expect(page.getByTestId('live-game-launcher-bot-menu')).toHaveCount(0)
  await expect(botPickerTrigger).toContainText('Random')
  await expect(page.getByTestId('live-game-launcher-bot-config')).toHaveCount(0)

  await botPickerTrigger.click()
  await page.getByTestId('live-game-launcher-bot-option-heuristic').click()
  const botConfig = page.getByTestId('live-game-launcher-bot-config')
  await expect(botConfig).toBeVisible()
  await expect(botConfig).toContainText('style')
  await expect(botPickerTrigger).not.toContainText('Balanced')
  await page.getByTestId('live-game-launcher-bot-profile-trigger').click()
  await page.getByTestId('live-game-launcher-bot-profile-option-aggressive').click()
  await expect(botPickerTrigger).toContainText('Heuristic')
  await expect(botPickerTrigger).not.toContainText('Aggressive')
  await expect(page.getByTestId('live-game-launcher-bot-profile-trigger')).toContainText('Aggressive')
  await expect(page.getByTestId('live-settings-drawer')).toHaveCount(0)
})

test('mid-match replacement setup keeps dealer and bot choices while cancel preserves the live table', async ({ page }, testInfo) => {
  const activeMatchId = 'active-match-1'
  const replacementMatchId = 'replacement-match-2'
  const { startRequests } = await mockSequentialMatchStarts(page, [activeMatchId, replacementMatchId])

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByTestId('live-game-launcher-start-button').click({ force: true })

  await expect.poll(() => new URL(page.url()).searchParams.get('match')).toBe(activeMatchId)

  await openSettingsDrawer(page)
  await page.getByTestId('live-game-new-match-button').click()
  const confirmation = page.getByTestId('live-game-new-match-confirmation')
  await expect(confirmation).toBeVisible()
  await expect(confirmation).toContainText('confirm')
  await expect(confirmation.getByRole('heading', { name: 'Quit match?' })).toBeVisible()
  await expect(confirmation.locator('.rm-live')).toContainText('in progress')
  await expect(confirmation.locator('.rm-live')).toContainText('against Heuristic · Balanced')
  await expect(confirmation.locator('.rm-live-num.is-ahead')).toHaveText('4')
  await expect(confirmation.getByTestId('new-match-confirm-dealer-trigger')).toContainText('Random')
  await expect(confirmation.getByTestId('new-match-confirm-bot-trigger')).toContainText('Heuristic')
  await expect(confirmation.getByTestId('new-match-confirm-bot-trigger')).not.toContainText('Balanced profile')
  await expect(confirmation.getByTestId('new-match-confirm-bot-config')).toContainText('style')
  await expect(confirmation.getByTestId('new-match-confirm-bot-profile-trigger')).toContainText('Balanced')
  await confirmation.screenshot({
    path: testInfo.outputPath('new-match-confirmation-modal.png'),
  })
  await confirmation.getByTestId('new-match-confirm-dealer-trigger').click()
  await confirmation.getByTestId('new-match-confirm-dealer-option-1').click()
  await confirmation.getByTestId('new-match-confirm-bot-trigger').click()
  await expect(confirmation.getByTestId('new-match-confirm-bot-option-simple')).toBeVisible()
  await confirmation.getByTestId('new-match-confirm-bot-option-random').click()
  await expect.poll(() => startRequests.length).toBe(1)

  await confirmation.getByRole('button', { name: 'keep playing' }).click()

  await expect(confirmation).toBeHidden()
  await expect.poll(() => new URL(page.url()).searchParams.get('match')).toBe(activeMatchId)

  await openSettingsDrawer(page)
  await page.getByTestId('live-game-new-match-button').click()
  const reopenedConfirmation = page.getByTestId('live-game-new-match-confirmation')
  await expect(reopenedConfirmation).toBeVisible()
  await expect(reopenedConfirmation.getByTestId('new-match-confirm-dealer-trigger')).toContainText('Them')
  await expect(reopenedConfirmation.getByTestId('new-match-confirm-bot-trigger')).toContainText('Random')
  await expect(reopenedConfirmation.getByTestId('new-match-confirm-bot-config')).toHaveCount(0)
  await expect(reopenedConfirmation.getByTestId('new-match-confirm-bot-profile-trigger')).toHaveCount(0)
})

test('replacement confirmation launches the chosen dealer and bot after an explicit confirm', async ({ page }) => {
  const activeMatchId = 'active-match-1'
  const replacementMatchId = 'replacement-match-2'
  const { startRequests } = await mockSequentialMatchStarts(page, [activeMatchId, replacementMatchId])

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByTestId('live-game-launcher-start-button').click({ force: true })

  await expect.poll(() => new URL(page.url()).searchParams.get('match')).toBe(activeMatchId)

  await openSettingsDrawer(page)
  await page.getByTestId('live-game-new-match-button').click()
  const confirmation = page.getByTestId('live-game-new-match-confirmation')
  await expect(confirmation.getByTestId('new-match-confirm-bot-profile-trigger')).toBeVisible()
  await confirmation.getByTestId('new-match-confirm-bot-profile-trigger').click()
  await confirmation.getByTestId('new-match-confirm-bot-profile-option-aggressive').click()
  await confirmation.getByTestId('new-match-confirm-dealer-trigger').click()
  await confirmation.getByTestId('new-match-confirm-dealer-option-1').click()
  await confirmation.getByRole('button', { name: /quit match/i }).click()

  await expect.poll(() => startRequests.length).toBe(2)
  expect(startRequests[1]?.startingDealer).toBe(1)
  expect(startRequests[1]?.botKind).toBe('heuristic')
  expect(startRequests[1]?.botProfile).toBe('aggressive')
  expect(startRequests[0]?.replaceMatchId).toBeUndefined()
  expect(startRequests[1]?.replaceMatchId).toBe(activeMatchId)
  expect(startRequests[1]?.requestId).not.toBe(startRequests[0]?.requestId)
  await expect.poll(() => new URL(page.url()).searchParams.get('match')).toBe(replacementMatchId)
})

test('lost replacement response preserves the old table and retries the same request', async ({ page }, testInfo) => {
  const activeSession = buildWaitingTurnSession()
  const successor = buildWaitingTurnSession({ score: { '0': 0, '1': 0 } })
  successor.matchId = 'retried-successor'
  const attempts: Array<Record<string, unknown>> = []
  await page.route(`**/api/game/session/${activeSession.matchId}/resume`, (route) => route.fulfill({ json: activeSession }))
  await page.route('**/api/game/session', async (route) => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length === 1) await route.abort('connectionreset')
    else await route.fulfill({ json: successor })
  })

  await page.goto(`/?match=${activeSession.matchId}`)
  await expectLiveMatchReady(page)
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '4')
  await openSettingsDrawer(page)
  await page.getByTestId('live-game-new-match-button').click()
  await page.getByTestId('live-game-new-match-confirmation').getByRole('button', { name: /quit match/i }).click()

  const note = page.getByTestId('live-session-failure')
  await expect(note).toBeVisible()
  await expect(note).toBeInViewport({ ratio: 0.95 })
  await expect(page).toHaveURL(new RegExp(`match=${activeSession.matchId}$`))
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '4')
  await expect(page.getByTestId('score-row-villain')).toHaveAttribute('data-score-points', '3')
  expect(attempts[0]).toMatchObject({ requestId: expect.any(String), replaceMatchId: activeSession.matchId })
  await page.screenshot({ path: testInfo.outputPath('failed-replacement.png'), animations: 'disabled' })

  await note.getByRole('button', { name: /try again/i }).click()
  await expect(page).toHaveURL(/match=retried-successor$/)
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '0')
  expect(attempts).toEqual([attempts[0], attempts[0]])
})

for (const choice of ['Resume', 'End and replace'] as const) {
  test(`capacity picker can ${choice.toLowerCase()} a specifically selected table`, async ({ page }, testInfo) => {
    const matches = [
      { match_id: 'other-table', score: { '0': 2, '1': 3 }, bot_kind: 'random', human_player: 0, idle_seconds: 20 },
      { match_id: 'chosen-table', score: { '0': 5, '1': 9 }, bot_kind: 'heuristic', human_player: 1, idle_seconds: 120 },
    ]
    const attempts: Array<Record<string, unknown>> = []
    const resumed: string[] = []
    const successor = buildWaitingTurnSession()
    successor.matchId = 'capacity-successor'
    const selected = buildWaitingTurnSession()
    selected.matchId = 'chosen-table'
    await page.route('**/api/game/session', async (route) => {
      attempts.push(route.request().postDataJSON())
      if (attempts.length === 1) {
        await route.fulfill({ status: 429, json: { code: 'SESSION_LIMIT_REACHED', message: 'Full', details: { matches } } })
      } else {
        await route.fulfill({ json: successor })
      }
    })
    await page.route('**/api/game/session/chosen-table/resume', async (route) => {
      resumed.push(route.request().method())
      await route.fulfill({ json: selected })
    })

    await page.goto('/')
    await page.getByRole('button', { name: 'Start Match' }).click()
    const picker = page.getByTestId('capacity-matches')
    await expect(picker).toBeVisible()
    await expect(picker.locator('li')).toHaveCount(2)
    const chosen = picker.locator('li').filter({ hasText: 'You 9, them 5' })
    await expect(chosen).toContainText('Heuristic')
    await expect(chosen).toContainText('2 minutes ago')
    await page.screenshot({ path: testInfo.outputPath('capacity-picker.png') })
    await chosen.getByRole('button', { name: choice, exact: true }).click()

    if (choice === 'Resume') {
      await expect(page).toHaveURL(/match=chosen-table$/)
      expect(resumed).toEqual(['POST'])
      expect(attempts).toHaveLength(1)
    } else {
      await expect(page).toHaveURL(/match=capacity-successor$/)
      expect(attempts[1]?.replaceMatchId).toBe('chosen-table')
      expect(attempts[1]?.requestId).not.toBe(attempts[0]?.requestId)
      expect(resumed).toEqual([])
    }
  })
}

test('match-start rate limit shows a separate countdown and retries the same start', async ({ page }, testInfo) => {
  const attempts: Array<Record<string, unknown>> = []
  const successor = buildWaitingTurnSession()
  successor.matchId = 'rate-limit-successor'
  await page.route('**/api/game/session', async (route) => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length === 1) {
      await route.fulfill({ status: 429, json: { code: 'RATE_LIMITED', message: 'Wait', details: { retry_after_seconds: 3 } } })
    } else {
      await route.fulfill({ json: successor })
    }
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Start Match' }).click()
  const note = page.getByTestId('live-session-failure')
  const retry = note.getByRole('button', { name: /try again/i })
  await expect(note).toContainText('Too many matches started.')
  await expect(note.getByTestId('rate-limit-countdown')).toBeVisible()
  await expect(retry).toBeDisabled()
  await expect(note.getByTestId('capacity-matches')).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('rate-countdown.png') })
  await expect(retry).toBeEnabled()
  expect(attempts).toHaveLength(1)
  await retry.click()
  await expect(page).toHaveURL(/match=rate-limit-successor$/)
  expect(attempts).toEqual([attempts[0], attempts[0]])
})

test('fast mode migrates the legacy preference and persists shell toggling', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('truco-ui-settings-v1', JSON.stringify({ fastMode: true }))
  })

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get('match')).not.toBeNull()

  const shell = page.getByTestId('live-game-shell')
  await openSettingsDrawer(page)
  await openSettingsSection(page, 'experience')
  const playbackPanel = page.getByTestId('live-game-settings-playback-panel')
  const fastModeOnButton = playbackPanel.getByRole('button', { name: 'Fast Mode On' })

  await expect(fastModeOnButton).toHaveAttribute('aria-pressed', 'true')
  await expect(shell).toHaveClass(/is-fast-mode/)
  const fastModeOnWidth = await fastModeOnButton.evaluate((element) =>
    Math.round(element.getBoundingClientRect().width),
  )

  await fastModeOnButton.click()

  const fastModeOffButton = playbackPanel.getByRole('button', { name: 'Fast Mode Off' })
  await expect(fastModeOffButton).toHaveAttribute('aria-pressed', 'false')
  await expect(shell).not.toHaveClass(/is-fast-mode/)
  await expect
    .poll(async () =>
      fastModeOffButton.evaluate((element) => Math.round(element.getBoundingClientRect().width)),
    )
    .toBe(fastModeOnWidth)

  const persistedFastMode = await page.evaluate(() => {
    const stored = window.localStorage.getItem('truco-live-game-preferences-v1')
    return stored ? JSON.parse(stored).fastMode : null
  })

  expect(persistedFastMode).toBe(false)

  await page.reload()
  await openSettingsDrawer(page)
  await openSettingsSection(page, 'experience')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByRole('button', { name: 'Fast Mode Off' })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('live-game-shell')).not.toHaveClass(/is-fast-mode/)
})

test('shortcuts toggle disables gameplay shortcuts until re-enabled', async ({ page }) => {
  await mockStaticSession(page, buildHeroLeadReadySession())

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await expect(page.locator('.table-status')).toContainText('Your turn')

  await openSettingsDrawer(page)
  await openSettingsSection(page, 'shortcuts')
  const shortcutsPanel = page.getByTestId('live-game-shortcuts-panel')
  const shortcutsToggle = page.getByTestId('live-shortcuts-enabled-toggle')

  await expect(shortcutsPanel).toBeVisible()
  await expect(shortcutsPanel).not.toContainText('Press a key to assign it. Use Backspace/Delete to clear, or Esc to cancel capture.')
  await expect(shortcutsToggle).toHaveAttribute('aria-pressed', 'true')

  const requestObserver = observeSessionActionRequests(page)

  try {
    await shortcutsToggle.click()
    await expect(shortcutsToggle).toHaveAttribute('aria-pressed', 'false')

    await closeSettingsDrawer(page)
    await page.keyboard.press('1')
    await page.waitForTimeout(200)
    expect(requestObserver.actionRequests).toHaveLength(0)

    const persistedDisabledState = await page.evaluate(() => {
      const stored = window.localStorage.getItem('truco-live-game-preferences-v1')
      return stored ? JSON.parse(stored).shortcutsEnabled : null
    })

    expect(persistedDisabledState).toBe(false)

    await openSettingsDrawer(page)
    await openSettingsSection(page, 'shortcuts')
    const reenabledShortcutsToggle = page.getByTestId('live-shortcuts-enabled-toggle')
    await reenabledShortcutsToggle.click()
    await expect(reenabledShortcutsToggle).toHaveAttribute('aria-pressed', 'true')

    await closeSettingsDrawer(page)
    await page.keyboard.press('1')
    await expect.poll(() => requestObserver.actionRequests.length).toBe(1)
    expect(requestObserver.actionRequests[0]).toMatchObject({
      type: 'play_face_up',
      cardId: 'hero-1',
    })
  } finally {
    requestObserver.dispose()
  }
})

test('sound controls persist across reload and sanitize stored settings', async ({ page }) => {
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem('sound-settings-seeded') === 'true') {
      return
    }

    window.localStorage.setItem(
      'truco-live-sound-settings-v1',
      JSON.stringify({ soundEnabled: 'nope', soundVolume: 3.4, soundTheme: 'broken-theme' }),
    )
    window.sessionStorage.setItem('sound-settings-seeded', 'true')
  })

  await startMockedMatch(page)
  await openSettingsDrawer(page)
  await openSettingsSection(page, 'experience')

  const playbackPanel = page.getByTestId('live-game-settings-playback-panel')
  const soundToggle = playbackPanel.getByRole('button', { name: 'Mute Sound FX' })
  const volumeSlider = playbackPanel.getByLabel('Sound Volume')

  await expect(soundToggle).toHaveAttribute('aria-pressed', 'false')
  await expect(soundToggle).toHaveText('100%')
  await expect(volumeSlider).toHaveValue('100')
  await expect(page.getByLabel('Dev Audition Theme')).toHaveCount(0)
  await expect(page.getByText('Current Theme', { exact: true })).toHaveCount(0)

  await setRangeValue(volumeSlider, '33')
  await expect(soundToggle).toHaveText('33%')

  await soundToggle.click()
  await expect(page.getByRole('button', { name: 'Unmute Sound FX' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Unmute Sound FX' })).toHaveText('0%')
  await expect(volumeSlider).toHaveValue('0')
  await expect(volumeSlider).toBeEnabled()

  await page.reload()
  await openSettingsDrawer(page)
  await openSettingsSection(page, 'experience')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByRole('button', { name: 'Unmute Sound FX' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByRole('button', { name: 'Unmute Sound FX' })).toHaveText('0%')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByLabel('Sound Volume')).toHaveValue('0')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByLabel('Sound Volume')).toBeEnabled()

  await page.getByTestId('live-game-settings-playback-panel').getByRole('button', { name: 'Unmute Sound FX' }).click()
  await expect(page.getByTestId('live-game-settings-playback-panel').getByRole('button', { name: 'Mute Sound FX' })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByRole('button', { name: 'Mute Sound FX' })).toHaveText('33%')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByLabel('Sound Volume')).toHaveValue('33')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByLabel('Sound Volume')).toBeEnabled()

  await setRangeValue(page.getByTestId('live-game-settings-playback-panel').getByLabel('Sound Volume'), '40')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByRole('button', { name: 'Mute Sound FX' })).toHaveText('40%')

  await setRangeValue(page.getByTestId('live-game-settings-playback-panel').getByLabel('Sound Volume'), '0')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByRole('button', { name: 'Unmute Sound FX' })).toHaveText('0%')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByLabel('Sound Volume')).toHaveValue('0')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByLabel('Sound Volume')).toBeEnabled()

  await page.getByTestId('live-game-settings-playback-panel').getByRole('button', { name: 'Unmute Sound FX' }).click()
  await expect(page.getByTestId('live-game-settings-playback-panel').getByRole('button', { name: 'Mute Sound FX' })).toHaveText('40%')
  await expect(page.getByTestId('live-game-settings-playback-panel').getByLabel('Sound Volume')).toHaveValue('40')
})

test('starting a fresh match clears stale last-hand review copy for a recycled match id', async ({ page }) => {
  const recycledMatchId = 'match-1'
  await mockFreshMatchWithStableId(page, recycledMatchId)

  await page.addInitScript((matchId) => {
    window.localStorage.setItem(
      `truco-live-last-hand-review:${matchId}`,
      JSON.stringify({
        state: { next_dealer: 0, score: { '0': 0, '1': 0 }, winner: null, current_hand: null },
        summary: {
          winner: 1,
          points: 1,
          scoreBefore: { hero: 0, villain: 2 },
          score: { hero: 0, villain: 3 },
          rounds: [{ winner: 1 }],
          handValue: 1,
          turnup: 'J♦',
          dealer: 0,
          reason: 'fold',
        },
      }),
    )
  }, recycledMatchId)

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await expect
    .poll(() => page.evaluate((matchId) => (
      window.localStorage.getItem(`truco-live-last-hand-review:${matchId}`)
    ), recycledMatchId))
    .toBeNull()
  await expect(page.getByTestId('live-arena-coach-dock-trigger')).toHaveCount(0)
  await expect(page.getByTestId('live-arena-compact-coach-toggle')).toHaveCount(0)
})

for (const solverAvailable of [false, true]) {
  test(`saved solver selection waits for availability (${solverAvailable ? 'enabled' : 'disabled'})`, async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('truco-live-match-setup-v1', JSON.stringify({ selectedBotKind: 'solver' }))
    })
    let releaseStatus!: () => void
    const status = new Promise<void>((resolve) => { releaseStatus = resolve })
    await page.route('**/api/game/session/solver-bot', async (route) => {
      await status
      await route.fulfill({ json: { enabled: solverAvailable, profiles: solverAvailable ? 1 : 0 } })
    })
    const requestedBotKinds: string[] = []
    await page.route('**/api/game/session', async (route) => {
      const botKind = route.request().postDataJSON().botKind as string
      requestedBotKinds.push(botKind)
      const session = buildWaitingTurnSession()
      session.botKind = botKind
      await route.fulfill({ json: session })
    })

    await page.goto('/')
    const opponent = page.getByTestId('live-game-launcher-bot-trigger')
    const start = page.getByTestId('live-game-launcher-start-button')
    try {
      await expect(opponent).toContainText('Vega')
      await expect(page.getByText('Checking whether Vega is available.')).toBeVisible()
      await expect(start).toBeDisabled()
      expect(requestedBotKinds).toEqual([])
    } finally {
      releaseStatus()
    }

    if (!solverAvailable) {
      await expect(page.getByText('Vega is unavailable. Choose another opponent to start a match.')).toBeVisible()
      await expect(opponent).toContainText('Vega')
      await expect(start).toBeDisabled()
      await page.screenshot({ path: testInfo.outputPath('solver-unavailable.png') })
      await opponent.click()
      await expect(page.getByTestId('live-game-launcher-bot-option-solver')).toHaveCount(0)
      await page.getByTestId('live-game-launcher-bot-option-heuristic').click()
    }

    await expect(start).toBeEnabled()
    await start.click()
    await expect.poll(() => requestedBotKinds).toEqual([solverAvailable ? 'solver' : 'heuristic'])
    await expectLiveMatchReady(page)
  })
}

test('starting a match syncs the url and survives reload', async ({ page }) => {
  await startMockedMatch(page)
  await expect(page.locator('.hand.player-hand .card').first()).toBeVisible()

  await expect.poll(() => new URL(page.url()).searchParams.get('match')).toBeTruthy()
  const matchId = new URL(page.url()).searchParams.get('match')
  expect(matchId).toBeTruthy()

  await page.reload()
  await expectLiveMatchReady(page)
  await expect(page.locator('.hand.player-hand .card').first()).toBeVisible()
  await expect(new URL(page.url()).searchParams.get('match')).toBe(matchId)
})

test('finished match overlay celebrates a win and keeps dealer override actions close', async ({ page }, testInfo) => {
  await mockFinishedMatch(page, { winner: 0, heroScore: 12, villainScore: 8 })
  await page.goto('/')
  await ensureLauncherReady(page)

  await page.getByRole('button', { name: 'Start Match' }).click()

  const overlay = page.getByTestId('match-complete-overlay')
  const board = page.locator('.live-arena__board')

  await expect(board).toHaveAttribute('data-match-complete-pending', 'victory')
  await expect(board).toHaveAttribute('data-match-complete-winner-side', 'hero')
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '12')
  await expect(page.getByTestId('score-row-villain')).toHaveAttribute('data-score-points', '8')
  await board.screenshot({
    path: testInfo.outputPath('match-complete-pending-board.png'),
  })

  await expect(overlay).toBeVisible()
  await expect(overlay).toContainText('match complete')
  await expect(overlay).toContainText('You won')
  await expect(overlay).toContainText('you')
  await expect(overlay).toContainText('12')
  await expect(overlay).toContainText('them')
  await expect(overlay).toContainText('8')
  await expect(overlay.locator('.mmc-history')).toHaveCount(0)
  await expect(overlay.getByRole('button', { name: /main menu/i })).toBeVisible()
  await expect(overlay.getByRole('link', { name: 'Scorebook' })).toHaveAttribute('href', '/en/history')
  await expect(overlay).not.toContainText('Final Score')
  await expect(overlay).not.toContainText('point edge')
  await expect(page.getByRole('button', { name: /rematch/i })).toBeVisible()
  await expect(page.getByRole('button', { name: /change opponent/i })).toBeVisible()
  await overlay.locator('.match-result-slab').screenshot({
    path: testInfo.outputPath('match-complete-overlay.png'),
  })

  const loserDealerRequest = page.waitForRequest((request) => {
    if (request.method() !== 'POST' || !request.url().endsWith('/api/game/session')) {
      return false
    }

    const payload = request.postDataJSON() as { startingDealer?: number }
    return payload.startingDealer === 1
  })

  await page.getByRole('button', { name: /rematch/i }).click()
  await loserDealerRequest
})

test('fast mode offers a keyboard rematch as soon as the result is ready', async ({ page }, info) => {
  await page.addInitScript(() => {
    localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({ fastMode: true }))
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-match-complete-pending]') && !performance.getEntriesByName('result-ready').length) {
        performance.mark('result-ready')
      }
      if (document.querySelector('[data-testid="match-complete-overlay"]')) {
        performance.mark('result-open')
        observer.disconnect()
      }
    })
    observer.observe(document, { childList: true, attributes: true, subtree: true })
  })
  const result = buildFinishedMatchSession({ winner: 1, heroScore: 9, villainScore: 12 })
  await mockStaticSession(page, { ...result, botKind: 'zeca' })
  await page.goto('/en?match=' + result.matchId)
  const overlay = page.getByTestId('match-complete-overlay')
  await expect(overlay).toBeVisible()
  const delay = await page.evaluate(() => performance.measure('result', 'result-ready', 'result-open').duration)
  await info.attach('result-delay-ms', { body: String(delay), contentType: 'text/plain' })
  expect(delay).toBeLessThan(1000)
  const rematch = overlay.getByRole('button', { name: 'Rematch' })
  await expect(rematch).toBeFocused()
  await expect(rematch.locator('kbd')).toBeVisible()
  await expect(overlay.locator('.op-glint')).toBeVisible()
  expect(await page.locator('.ft-portrait').evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
  await expect(overlay).toHaveAccessibleDescription('Final score you 9, Dante 12')
  await page.screenshot({ path: info.outputPath('fast-result.png'), animations: 'disabled' })
  await info.attach('result', { body: await overlay.ariaSnapshot(), contentType: 'text/plain' })
  await overlay.locator('.match-result-slab').screenshot({ path: info.outputPath('rematch.png') })
  await page.keyboard.press('s')
  await expect(overlay.getByRole('button', { name: 'Change opponent' })).toBeFocused()
  await page.keyboard.press('w')
  await expect(rematch).toBeFocused()
  await page.keyboard.press('d')
  await page.keyboard.press('a')
  await expect(rematch).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(overlay.getByRole('button', { name: 'Change opponent' })).toBeFocused()
  await expect(rematch.locator('kbd')).toBeHidden()
  await overlay.locator('.match-result-slab').screenshot({ path: info.outputPath('focus-change.png') })
  await page.keyboard.press('Tab')
  await expect(overlay.getByRole('button', { name: /Main menu/ })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(overlay.getByRole('link', { name: 'Scorebook' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(overlay.getByTestId('match-complete-lab-link')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(rematch).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(overlay.getByTestId('match-complete-lab-link')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'View result' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(rematch).toBeFocused()
  const requests: Request[] = []
  await page.route('**/api/game/session', async route => {
    requests.push(route.request())
    await route.fulfill({ json: buildHeroLeadReadySession() })
  })
  await page.keyboard.press('Space')
  await expect(overlay).toHaveCount(0)
  await expect(page.locator('.player-hand .card.is-playable').first()).toBeVisible()
  expect(requests).toHaveLength(1)
  expect(requests[0].postDataJSON()).toMatchObject({ startingDealer: 0, botKind: 'zeca' })
})

test('a held key cannot start a rematch and a fresh press follows the completed opponent', async ({ page }) => {
  const result = buildFinishedMatchSession({ winner: 0, heroScore: 12, villainScore: 8 })
  await mockStaticSession(page, { ...result, botKind: 'random', botProfile: null })
  await startMockedMatch(page)
  const rematches: Request[] = []
  await page.route('**/api/game/session', async route => {
    rematches.push(route.request())
    await route.fulfill({ json: buildHeroLeadReadySession() })
  })
  await page.keyboard.down('Enter')
  await page.keyboard.down('Space')
  await expect(page.getByRole('button', { name: 'Rematch' })).toBeFocused()
  await page.keyboard.down('Enter')
  await page.keyboard.down('Space')
  await page.keyboard.up('Enter')
  await page.keyboard.up('Space')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('button', { name: 'Change opponent' })).toBeFocused()
  expect(rematches).toHaveLength(0)
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('match-complete-overlay')).toHaveCount(0)
  expect(rematches).toHaveLength(1)
  expect(rematches[0].postDataJSON()).toMatchObject({ startingDealer: 1, botKind: 'random' })
})

test('Tab and Space reach the scorebook without playing through the result', async ({ page }, info) => {
  const result = buildFinishedMatchSession({ winner: 0, heroScore: 12, villainScore: 8 })
  await mockStaticSession(page, { ...result, botKind: 'helena' })
  await page.setViewportSize({ width: 1024, height: 560 })
  await page.goto('/pt-BR?match=' + result.matchId)
  const overlay = page.getByTestId('match-complete-overlay')
  await expect(overlay.getByRole('button', { name: 'Revanche' })).toBeFocused()
  await expect(overlay.locator('.result-keys')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('result-pt.png'), animations: 'disabled' })
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab')
  await expect(overlay.locator('a[href="/pt-BR/history"]')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page).toHaveURL(/\/pt-BR\/history/)
})

test('disabled rematch never redirects a quick Space press to another action', async ({ page }) => {
  const result = buildFinishedMatchSession({ winner: 1, heroScore: 9, villainScore: 12 })
  await mockStaticSession(page, { ...result, botKind: 'solver' })
  await page.route('**/api/game/session/solver-bot', route => route.fulfill({ json: { enabled: false, profiles: 0 } }))
  await page.goto('/en?match=' + result.matchId)
  const overlay = page.getByTestId('match-complete-overlay')
  const rematch = overlay.getByRole('button', { name: 'Rematch' })
  await expect(rematch).toBeDisabled()
  await expect(rematch.locator('kbd')).toBeHidden()
  await page.keyboard.press('Space')
  await page.keyboard.press('Enter')
  await expect(overlay).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(overlay.getByRole('button', { name: 'Change opponent' })).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('live-game-launcher-screen')).toBeVisible()
})

test('finished match overlay switches to defeat copy for a loss', async ({ page }) => {
  await mockFinishedMatch(page, { winner: 1, heroScore: 9, villainScore: 12 })
  await page.goto('/')
  await ensureLauncherReady(page)

  await page.getByRole('button', { name: 'Start Match' }).click()

  const board = page.locator('.live-arena__board')
  await expect(board).toHaveAttribute('data-match-complete-pending', 'defeat')
  await expect(board).toHaveAttribute('data-match-complete-winner-side', 'villain')
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '9')
  await expect(page.getByTestId('score-row-villain')).toHaveAttribute('data-score-points', '12')

  const overlay = page.getByTestId('match-complete-overlay')
  await expect(overlay).toBeVisible()
  await expect(overlay).toContainText('match complete')
  await expect(overlay).toContainText('You lost')
  await expect(overlay).not.toContainText('The villain got over the line first this time.')
  await expect(overlay).not.toContainText('Final Score')
  await expect(overlay).not.toContainText('point edge')
  await page.getByRole('button', { name: /change opponent/i }).click()
  await expect(overlay).toHaveCount(0)
  await expect(page.getByTestId('live-game-new-match-confirmation')).toBeVisible()
})

test('mobile viewport exposes Menu and New Match through the scoreboard dots icon', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockStaticSession(page, buildWaitingTurnSession({ dealer: 0 }))
  await startMockedMatch(page)

  const geometry = await page.evaluate(() => {
    const shell = document.querySelector('[data-testid="live-game-shell"]')
    const table = document.querySelector('.ft-root')
    if (!shell || !table) {
      throw new Error('Missing compact table geometry targets.')
    }

    const rect = (element: Element) => {
      const box = element.getBoundingClientRect()
      return {
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      }
    }

    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      documentScrollHeight: document.documentElement.scrollHeight,
      bodyScrollHeight: document.body.scrollHeight,
      scrollY: window.scrollY,
      shell: rect(shell),
      table: rect(table),
    }
  })

  expect(geometry.shell.left).toBeLessThanOrEqual(1)
  expect(geometry.shell.top).toBeLessThanOrEqual(1)
  expect(geometry.shell.right).toBeGreaterThanOrEqual(geometry.viewportWidth - 1)
  expect(geometry.shell.bottom).toBeGreaterThanOrEqual(geometry.viewportHeight - 1)
  expect(geometry.table.left).toBeLessThanOrEqual(1)
  expect(geometry.table.top).toBeLessThanOrEqual(1)
  expect(geometry.table.right).toBeGreaterThanOrEqual(geometry.viewportWidth - 1)
  expect(geometry.table.bottom).toBeGreaterThanOrEqual(geometry.viewportHeight - 1)
  expect(geometry.scrollY).toBe(0)
  expect(geometry.documentScrollHeight).toBeLessThanOrEqual(geometry.viewportHeight + 1)
  expect(geometry.bodyScrollHeight).toBeLessThanOrEqual(geometry.viewportHeight + 1)

  await page.mouse.wheel(0, 420)
  await expect.poll(async () => page.evaluate(() => window.scrollY)).toBe(0)

  await page.locator('.ft-root').screenshot({
    path: testInfo.outputPath('farol-mobile-edge-to-edge.png'),
  })

  const devDockButton = page.getByTestId('live-dev-controls-dock-button')
  await devDockButton.waitFor({ state: 'visible', timeout: 1_500 }).catch(() => {})
  if (await devDockButton.isVisible().catch(() => false)) {
    await expect(devDockButton).toBeVisible()
    await expect(page.getByTestId('live-dev-controls')).toHaveCount(0)
    await devDockButton.click()

    const devDrawer = page.getByTestId('live-dev-controls')
    await expect(devDrawer).toBeVisible()
    await expect(devDrawer).toHaveClass(/is-open/)
    await expect(devDrawer.locator('.live-dev-controls__plaque')).toHaveCount(0)
    const devDrawerGeometry = await devDrawer.evaluate((element) => {
      const box = element.getBoundingClientRect()
      return {
        left: box.left,
        right: box.right,
        width: box.width,
        viewportWidth: window.innerWidth,
      }
    })
    expect(devDrawerGeometry.left).toBeGreaterThanOrEqual(8)
    expect(devDrawerGeometry.right).toBeLessThanOrEqual(devDrawerGeometry.viewportWidth - 8)
    expect(devDrawerGeometry.width).toBeGreaterThanOrEqual(devDrawerGeometry.viewportWidth - 30)
    await devDrawer.screenshot({
      path: testInfo.outputPath('farol-mobile-dev-controls-drawer.png'),
    })
    await devDrawer.getByRole('button', { name: 'Collapse dev controls' }).click()
    await expect(page.getByTestId('live-dev-controls')).toHaveCount(0)
  }

  const menu = page.getByTestId('live-game-settings-button')
  await expect(menu).toBeVisible()
  await menu.click()

  const drawer = page.getByTestId('live-settings-drawer')
  await expect(drawer).toBeVisible()
  await expect(drawer.getByTestId('live-game-new-match-button')).toBeVisible()
  await expect(drawer.getByTestId('live-settings-section-shortcuts-toggle')).toHaveCount(0)
})

test('narrow Farol viewport forces the top score rail instead of the paper scorepad', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 880, height: 780 })
  await mockStaticSession(page, buildWaitingTurnSession({
    score: { '0': 7, '1': 5 },
  }))
  await startMockedMatch(page)

  const scoreRail = page.getByTestId('farol-score-rail')
  await expect(scoreRail).toBeVisible()
  await expect(page.getByTestId('farol-scorepad')).toHaveCount(0)
  await expect(page.getByTestId('score-row-hero').locator('.score-number')).toHaveText('7')
  await expect(page.getByTestId('score-row-villain').locator('.score-number')).toHaveText('5')
  await expect(page.getByTestId('score-row-hero').locator('.ft-score-rail-tally-stroke')).toHaveCount(7)
  await expect(page.getByTestId('score-row-villain').locator('.ft-score-rail-tally-stroke')).toHaveCount(5)
  await expect(scoreRail.getByTestId('farol-score-rail-new-match-button')).toHaveCount(0)
  await expect(scoreRail.getByTestId('live-game-settings-button')).toBeVisible()
  await expect(scoreRail.getByTestId('live-game-settings-button')).toHaveClass(/ft-settings-cog--outline/)
  await expect(scoreRail.getByRole('button', { name: 'Unroll scorepad' })).toHaveCount(0)

  const geometry = await page.evaluate(() => {
    const rail = document.querySelector('[data-testid="farol-score-rail"]')
    const score = document.querySelector('.ft-score-rail-score')
    const villainHand = document.querySelector('.ft-villain-hand .live-arena__player-hand-wrap')
    if (!rail || !score || !villainHand) {
      throw new Error('Missing narrow score rail geometry targets.')
    }
    const rect = (element: Element) => {
      const box = element.getBoundingClientRect()
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: box.width,
      }
    }
    return {
      rail: rect(rail),
      score: rect(score),
      villainHand: rect(villainHand),
    }
  })

  expect(geometry.score.left - geometry.rail.left).toBeLessThan(geometry.rail.width * 0.18)
  expect(geometry.score.right).toBeLessThan(geometry.rail.left + geometry.rail.width * 0.55)
  expect(geometry.rail.bottom).toBeLessThanOrEqual(geometry.villainHand.top)
  await page.locator('.ft-root').screenshot({
    path: testInfo.outputPath('farol-narrow-score-rail.png'),
  })
})

test('wide Farol scorepad rolls into the top rail and unrolls again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockStaticSession(page, buildWaitingTurnSession({
    score: { '0': 4, '1': 3 },
  }))
  await startMockedMatch(page)

  const scorepadSlot = page.locator('.ft-scorepad-slot')
  await expect(page.getByTestId('farol-scorepad')).toBeVisible()
  await expect(page.getByTestId('farol-score-rail')).toHaveCount(0)
  const tools = page.locator('.ft-table-tools')
  await expect(tools.getByTestId('live-game-settings-button')).toBeVisible()
  await expect(tools.getByRole('button', { name: 'Main menu' })).toBeVisible()
  const scorebook = scorepadSlot.getByRole('link', { name: 'Scorebook' })
  await expect(scorebook).toHaveAttribute('href', '/en/history')

  await page.getByRole('button', { name: 'Roll up scorepad' }).click()

  const scoreRail = page.getByTestId('farol-score-rail')
  await expect(scorepadSlot).toHaveClass(/is-rolled/)
  await expect(scoreRail).toBeVisible()
  await expect(scoreRail.getByRole('button', { name: 'Unroll scorepad' })).toBeVisible()
  await expect(tools).toHaveCount(0)
  await expect(scoreRail.getByRole('button', { name: 'Main menu' })).toBeVisible()
  await scoreRail.getByRole('link', { name: 'Scorebook' }).click({ trial: true })

  await scoreRail.getByRole('button', { name: 'Unroll scorepad' }).click()

  await expect(scorepadSlot).toHaveClass(/is-unrolled/)
  await expect(page.getByTestId('farol-scorepad')).toBeVisible()
  await expect(page.getByTestId('farol-score-rail')).toHaveCount(0)
  await scorebook.click()
  await expect(page).toHaveURL(/\/en\/history/)
})

test('hand end payoff highlights the winning trace row and transfers stake into score', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({
    }))
  })
  await mockHandEndPayoffMatch(page)
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await expect(page.locator('.table-status')).toContainText('Your turn')
  await expect(page.locator('.hand.player-hand .card')).toHaveCount(2)

  await page.locator('.hand.player-hand .card').first().click()

  await expect(activeOpponentTableSlot(page).locator('.card:not(.placeholder)')).toHaveCount(1)
  await expect(activeHeroTableSlot(page).locator('.card:not(.placeholder)')).toHaveCount(1)
  await expect(page.locator('.round-reference').nth(1).locator('.card-ref')).toHaveCount(0)
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '7')
  await expect(farolRound(page, 1).locator('.ft-played-marker-won')).toBeVisible()
  await expect(page.getByTestId('score-row-hero').locator('.score-number')).toHaveAttribute('aria-label', 'You score 7')
  await expect(page.getByTestId('live-arena-coach-dock-trigger')).toHaveCount(0)
  await expect(page.getByTestId('live-arena-compact-coach-toggle')).toHaveCount(0)
})

test('scoring, gathering and dealing return control within three seconds', async ({ page }) => {
  await mockHandEndPayoffMatch(page)
  const finished = buildHandEndPayoffResolvedSession()
  const next = buildWaitingTurnSession({ dealer: 1, score: finished.publicView.score })
  next.matchId = finished.matchId
  next.legalActions = next.playerView.hand!.hand.map(card => ({ type: 'play_face_up' as const, card_id: card.id }))
  await page.route(`**/api/game/session/${finished.matchId}/start-hand`, route => route.fulfill({ json: next }))
  await startMockedMatch(page)
  const playable = page.locator('.player-hand .card.is-playable')
  await expect(playable).toHaveCount(2)
  await playable.first().click()
  await page.waitForFunction(() => document.querySelectorAll('.player-hand .card.is-playable').length === 3,
    undefined, { timeout: 3000 })
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '7')
})

test('blocked optional storage still lets a hand finish and update the score', async ({ page }, testInfo) => {
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('truco-live-last-hand-review:') || key === 'truco.live.strengthGuide.discovery') {
        throw new DOMException('Storage full', 'QuotaExceededError')
      }
      return setItem.call(this, key, value)
    }
  })
  await mockHandEndPayoffMatch(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Start Match' }).click()
  await expect(page.locator('.table-status')).toContainText('Your turn')
  await page.locator('.hand.player-hand .card').first().click()
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '7')
  await expect(page.getByTestId('live-session-failure')).toHaveCount(0)
  expect(pageErrors).toEqual([])
  await page.screenshot({ path: testInfo.outputPath('blocked-storage-payoff.png') })
})

for (const status of [503, 504]) {
  test(`next-hand ${status} keeps the failure visible before retry${status === 504 ? ' when recovery returns the finished hand' : ''}`, async ({ page }, testInfo) => {
    const finished = buildHandEndPayoffResolvedSession()
    const next = buildWaitingTurnSession({ dealer: 1, score: finished.publicView.score })
    next.matchId = finished.matchId
    let startAttempts = 0
    let loadAttempts = 0

    await page.route(`**/api/game/session/${finished.matchId}{,/resume}`, async (route) => {
      loadAttempts += 1
      await route.fulfill({ json: finished })
    })
    await page.route(`**/api/game/session/${finished.matchId}/start-hand`, async (route) => {
      startAttempts += 1
      if (startAttempts === 1) {
        await route.fulfill({ status, json: { message: 'Next hand unavailable' } })
        return
      }
      await route.fulfill({ json: next })
    })

    await page.goto(`/?match=${finished.matchId}`)
    const failure = page.getByTestId('live-session-failure')
    const retry = failure.getByRole('button', { name: 'Retry next hand' })
    await expect(retry).toBeVisible()
    if (status === 504) expect(loadAttempts).toBeGreaterThan(1)
    await page.waitForTimeout(1600)
    await expect(retry).toBeVisible()
    expect(startAttempts).toBe(1)
    await page.screenshot({ path: testInfo.outputPath('next-hand-recovery.png') })

    await retry.click()
    await expect(page.getByTestId('live-session-failure')).toHaveCount(0)
    await expect(page.locator('.table-status')).toContainText('Your turn')
    expect(startAttempts).toBe(2)
  })
}

test('match-complete celebration and score payoff arm as soon as the final card lands', async ({ page }) => {
  await mockMatchWinningHandEndPayoffMatch(page)
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  const board = page.locator('.live-arena__board')
  const heroScoreRow = page.getByTestId('score-row-hero')

  await expect(page.locator('.table-status')).toContainText('Your turn')
  await page.locator('.hand.player-hand .card').first().click()

  await expect(activeOpponentTableSlot(page).locator('.card:not(.placeholder)')).toHaveCount(1)
  await expect(activeHeroTableSlot(page).locator('.card:not(.placeholder)')).toHaveCount(1)
  await expect(page.locator('.round-reference').nth(1).locator('.card-ref')).toHaveCount(0)
  await expect(board).toHaveAttribute('data-match-complete-pending', 'victory')

  await expect(heroScoreRow.locator('.score-number')).toHaveAttribute('aria-label', 'You score 12')
  await expect(board).toHaveAttribute('data-match-complete-pending', 'victory')
  await expect(page.getByTestId('match-complete-overlay')).toBeVisible()
})

test('villain opening lead lands on the table after match start', async ({ page }) => {
  await mockStaticSession(page, buildBotLeadAfterDealSession())
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await expect.poll(async () => (
    activeOpponentTableSlot(page).locator('.card:not(.placeholder)').count()
  )).toBe(1)
  await expect(activeOpponentTableSlot(page).locator('.card:not(.placeholder)').first()).toContainText('6')
})

test('villain response lands on the table after the hero play', async ({ page }) => {
  await mockActionSequenceMatch(page, {
    initialSession: buildHeroLeadReadySession(),
    actionSession: buildHeroLeadVillainResponseSession(),
  })
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await waitForHeroTurn(page)
  await page.locator('.hand.player-hand .card').first().click()

  await expect(activeHeroTableSlot(page).locator('.card:not(.placeholder)')).toHaveCount(1)

  await expect.poll(async () => (
    activeOpponentTableSlot(page).locator('.card:not(.placeholder)').count()
  )).toBe(1)
  await expect(activeOpponentTableSlot(page).locator('.card:not(.placeholder)').first()).toContainText('K')
})

test('villain response overlay starts after the hero card finishes moving on screen', async ({ page }) => {
  await mockActionSequenceMatch(page, {
    initialSession: buildHeroLeadReadySession(),
    actionSession: buildHeroLeadVillainResponseSession(),
  })
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await waitForHeroTurn(page)

  await page.evaluate(() => {
    const globalWindow = window as typeof window & {
      __liveSequencingObserver?: MutationObserver
      __liveSequencingTimings?: {
        heroMotionIdleAt: number | null
        opponentOverlayAt: number | null
      }
    }

    const timings = {
      heroMotionIdleAt: null as number | null,
      opponentOverlayAt: null as number | null,
    }
    const heroSlot = document.querySelector('[data-testid="hero-table-slot"]')
    let sawHeroAnimating = heroSlot?.getAttribute('data-motion-state') === 'animating'

    const record = () => {
      const heroState = heroSlot?.getAttribute('data-motion-state')
      if (heroState === 'animating') {
        sawHeroAnimating = true
      }
      if (sawHeroAnimating && heroState === 'idle' && timings.heroMotionIdleAt == null) {
        timings.heroMotionIdleAt = performance.now()
      }

      if (timings.opponentOverlayAt == null && document.querySelector('[data-testid="opponent-play-overlay"]')) {
        timings.opponentOverlayAt = performance.now()
      }
    }

    record()
    const observer = new MutationObserver(() => {
      record()
    })
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-motion-state'],
    })

    globalWindow.__liveSequencingObserver = observer
    globalWindow.__liveSequencingTimings = timings
  })

  await page.locator('.hand.player-hand .card').first().click()

  await expect(activeHeroTableSlot(page).locator('.card:not(.placeholder)')).toHaveCount(1)
  await page.screenshot({
    path: '/tmp/truco-live-hero-response-follow-through.png',
    fullPage: true,
  })
  await expect.poll(async () => (
    activeOpponentTableSlot(page).locator('.card:not(.placeholder)').count()
  )).toBe(1)

  await page.waitForFunction(() => {
    const globalWindow = window as typeof window & {
      __liveSequencingTimings?: {
        heroMotionIdleAt: number | null
        opponentOverlayAt: number | null
      }
    }

    return Boolean(
      globalWindow.__liveSequencingTimings &&
      globalWindow.__liveSequencingTimings.heroMotionIdleAt != null &&
      globalWindow.__liveSequencingTimings.opponentOverlayAt != null,
    )
  })

  const timings = await page.evaluate(() => {
    const globalWindow = window as typeof window & {
      __liveSequencingObserver?: MutationObserver
      __liveSequencingTimings?: {
        heroMotionIdleAt: number | null
        opponentOverlayAt: number | null
      }
    }

    globalWindow.__liveSequencingObserver?.disconnect()
    return globalWindow.__liveSequencingTimings ?? null
  })

  expect(timings?.heroMotionIdleAt).not.toBeNull()
  expect(timings?.opponentOverlayAt).not.toBeNull()
  expect((timings?.opponentOverlayAt ?? 0) - (timings?.heroMotionIdleAt ?? 0)).toBeGreaterThanOrEqual(0)
})

for (const fastMode of [false, true]) {
  for (const actionDelayMs of [0, 350, 900]) {
    test(`card timing ${fastMode ? 'fast' : 'normal'} with ${actionDelayMs}ms response delay`, async ({ page }, testInfo) => {
      await page.addInitScript((fastMode) => {
        window.localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({ fastMode }))
      }, fastMode)
      const capture = actionDelayMs === 900 ? Promise.withResolvers<void>() : null
      await mockActionSequenceMatch(page, {
        pendingCapture: capture?.promise,
        initialSession: buildHeroLeadReadySession(),
        actionSession: buildHeroLeadIntoVillainLeadSession(),
        actionDelayMs,
      })
      await startMockedMatch(page)
      await waitForHeroTurn(page)
      await page.evaluate(async () => { await document.fonts.ready })
      await page.evaluate(() => {
        const timings = {
          inputAt: null as number | null,
          firstFeedbackAt: null as number | null,
          heroTableAt: null as number | null,
          opponentAt: null as number | null,
          nextOpponentAt: null as number | null,
          nextInputAt: null as number | null,
          pendingAt: null as number | null,
        }
        const probe = window as typeof window & { __cardTiming?: typeof timings }
        probe.__cardTiming = timings
        document.addEventListener('pointerup', () => { timings.inputAt = performance.now() }, { once: true, capture: true })
        const record = () => {
          if (timings.inputAt != null) {
            const now = performance.now()
            if (document.querySelector('[data-testid="hero-table-slot"] .card[data-card-id="hero-1"]')) timings.heroTableAt ??= now
            if (timings.heroTableAt != null || document.querySelector('[data-testid="hero-play-overlay"]')) timings.firstFeedbackAt ??= now
            if (document.querySelector('[data-testid="opponent-play-overlay"], .current-opponent-card .card[data-card-id="villain-round-1"]')) timings.opponentAt ??= now
            if (document.querySelector('.current-opponent-card .card[data-card-id="villain-round-2"]')) timings.nextOpponentAt ??= now
            if (document.querySelector('[data-testid="table-announcement"]')?.textContent) timings.pendingAt ??= now
            if (timings.firstFeedbackAt != null && document.querySelector('.player-hand .card.is-playable')) timings.nextInputAt ??= now
          }
          if (timings.nextInputAt == null) window.requestAnimationFrame(record)
        }
        window.requestAnimationFrame(record)
      })
      const requestObserver = observeSessionActionRequests(page)
      const firstCard = page.locator('.player-hand .card').first()
      try {
        await firstCard.click()
        if (capture) {
          await expectPendingAnnouncement(page)
          // Exercise the second tap while the request is still pending.
          await page.locator('.player-hand .card').first().click({ force: true })
          await page.screenshot({ path: testInfo.outputPath('move-pending.png') })
        }
      } finally {
        // Keep the full 900 ms delay. Do not let Chromium screenshot work
        // overlap the frame measurements after the response arrives.
        capture?.resolve()
      }
      await expect(page.locator('.player-hand .card.is-playable')).toHaveCount(2)
      await expect(activeOpponentTableSlot(page).locator('.card[data-card-id="villain-round-2"]')).toBeVisible()
      await expectOnlyFaceUpPlayRequest(requestObserver.actionRequests)
      requestObserver.dispose()

      // The DOM can be playable one frame before the timing probe samples it.
      await page.waitForFunction(() => (window as typeof window & {
        __cardTiming?: { nextInputAt: number | null }
      }).__cardTiming?.nextInputAt != null)
      const result = await page.evaluate(() => {
        const timings = (window as typeof window & { __cardTiming?: Record<string, number | null> }).__cardTiming
        const resource = performance.getEntriesByType('resource').find((entry) => entry.name.endsWith('/actions')) as PerformanceResourceTiming | undefined
        return { timings, responseAt: resource?.responseEnd ?? null }
      })
      const timingPath = testInfo.outputPath('card-timings.json')
      await writeFile(timingPath, JSON.stringify(result, null, 2))
      await testInfo.attach('card-timings.json', { path: timingPath, contentType: 'application/json' })
      const timing = result.timings!
      expect(result.responseAt).not.toBeNull()
      expect(timing.firstFeedbackAt).not.toBeNull()
      expect(timing.heroTableAt).not.toBeNull()
      expect(timing.opponentAt).not.toBeNull()
      expect(timing.nextInputAt).not.toBeNull()
      expect(timing.nextOpponentAt).not.toBeNull()
      expect(timing.firstFeedbackAt! - timing.inputAt!).toBeLessThan(180)
      expect(timing.opponentAt! - timing.heroTableAt!).toBeGreaterThanOrEqual(0)
      const heroLandingDeadline = timing.inputAt! + (fastMode ? 0 : 240)
      const revealDeadline = timing.inputAt! + (fastMode ? 0 : 330)
      if (actionDelayMs === 900) {
        console.log('CARD_PROBE', JSON.stringify({
          fastMode,
          responseMs: result.responseAt! - timing.inputAt!,
          opponentMs: timing.opponentAt! - result.responseAt!,
        }))
      }
      expect(timing.heroTableAt! - Math.max(result.responseAt!, heroLandingDeadline)).toBeLessThan(180)
      expect(timing.opponentAt! - Math.max(result.responseAt!, revealDeadline)).toBeLessThan(200)
      expect(timing.nextInputAt!).toBeGreaterThanOrEqual(timing.nextOpponentAt!)
      // Two 300 ms flights with a short result preview, including frame overhead.
      expect(timing.nextInputAt! - timing.opponentAt!).toBeLessThan(fastMode ? 500 : 1200)
      if (actionDelayMs === 900) expect(timing.pendingAt).not.toBeNull()
    })
  }
}

test('slow card response reveals a villain raise without restarting hero motion', async ({ page }, testInfo) => {
  await mockActionSequenceMatch(page, {
    initialSession: buildHeroLeadReadySession(),
    actionSession: buildHeroPlayIntoVillainRaiseSession(),
    actionDelayMs: 900,
  })
  await startMockedMatch(page)
  await waitForHeroTurn(page)
  await page.locator('.player-hand .card').first().click()
  await expectPendingAnnouncement(page)
  await expect(page.locator('.live-arena__board')).not.toHaveClass(/is-response-focus/)
  await page.waitForFunction(() => document.querySelector('.live-arena__board.is-response-focus'))
  const revealDelay = await page.evaluate(() => {
    const response = performance.getEntriesByType('resource').find((entry) => entry.name.endsWith('/actions')) as PerformanceResourceTiming
    return performance.now() - response.responseEnd
  })
  expect(revealDelay).toBeLessThan(250)
  await expect(page.getByTestId('hero-play-overlay')).toHaveCount(0)
  await expect(page.getByTestId('live-stake-fx-callout')).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('recovered-raise.png') })
})

for (const fastMode of [false, true]) {
  test(`next deal pending feedback in ${fastMode ? 'fast' : 'normal'} mode`, async ({ page }, testInfo) => {
    await page.addInitScript((fastMode) => {
      window.localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({ fastMode }))
    }, fastMode)
    const finished = buildHandEndPayoffResolvedSession()
    const next = buildWaitingTurnSession({ dealer: 1, score: finished.publicView.score })
    next.matchId = finished.matchId
    next.legalActions = next.playerView.hand!.hand.map((card) => ({ type: 'play_face_up' as const, card_id: card.id }))
    let requests = 0
    const pending = Promise.withResolvers<void>()
    await page.route(`**/api/game/session/${finished.matchId}/resume`, (route) => route.fulfill({ json: finished }))
    await page.route(`**/api/game/session/${finished.matchId}/start-hand`, async (route) => {
      requests += 1
      await Promise.all([page.waitForTimeout(900), pending.promise])
      await route.fulfill({ json: next })
    })
    try {
      await page.goto(`/?match=${finished.matchId}`)
      await expectPendingAnnouncement(page)
      await expect(page.getByTestId('table-announcement')).toContainText('Waiting for the next hand')
      await expect(page.locator('.player-hand .card.is-playable')).toHaveCount(0)
      await page.screenshot({ path: testInfo.outputPath('deal-pending.png') })

      // Arm the frame probe before releasing the response. Screenshot and
      // Playwright transport time must not count as application latency.
      const probe = await page.evaluateHandle(() => ({
        delay: new Promise<number>((resolve) => {
          const tick = () => {
            const response = performance.getEntriesByType('resource').find((entry) => entry.name.endsWith('/start-hand')) as PerformanceResourceTiming | undefined
            if (response && document.querySelector('.player-hand .card.is-playable')) {
              resolve(performance.now() - response.responseEnd)
            } else {
              window.requestAnimationFrame(tick)
            }
          }
          window.requestAnimationFrame(tick)
        }),
      }))
      pending.resolve()
      const nextInputDelay = await probe.evaluate(({ delay }) => delay)
      await probe.dispose()
      await testInfo.attach('next-input-delay-ms', { body: String(nextInputDelay), contentType: 'text/plain' })
      expect(nextInputDelay).toBeLessThan(fastMode ? 200 : 1600)
      expect(requests).toBe(1)
      if (fastMode) await expect(page.getByTestId('deal-overlay-card')).toHaveCount(0)
    } finally {
      pending.resolve()
    }
  })
}

test('villain raise after hero play waits for the hero card to finish landing', async ({ page }) => {
  await mockActionSequenceMatch(page, {
    initialSession: buildHeroLeadReadySession(),
    actionSession: buildHeroPlayIntoVillainRaiseSession(),
  })
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await waitForHeroTurn(page)

  await expect(page.locator('.hand.player-hand .card').first()).toHaveClass(/is-playable/)
  await page.evaluate(async () => {
    await document.fonts.ready
    // Observe both commits and animation frames. A busy browser can batch
    // multiple DOM changes into one frame, which must still fail the test.
    const timings = {
      heroSettledAt: null as number | null,
      stakeFxAt: null as number | null,
      removedAt: null as number | null,
      insertedAt: null as number | null,
    }
    Object.assign(window, { __liveStakeSequencingTimings: timings })

    const overlay = () => document.querySelector('[data-testid="hero-play-overlay"]')
    const callout = () => document.querySelector('[data-testid="live-stake-fx-callout"]')
    let mounted = false
    const observer = new MutationObserver(() => {
      if (overlay()) mounted = true
      else if (mounted) timings.removedAt ??= performance.now()
      if (callout()) timings.insertedAt ??= performance.now()
      if (timings.removedAt != null && timings.insertedAt != null) observer.disconnect()
    })
    observer.observe(document.body, { childList: true, subtree: true })

    let sawHeroOverlay = false
    const tick = () => {
      if (overlay()) sawHeroOverlay = true
      else if (sawHeroOverlay) timings.heroSettledAt ??= performance.now()
      if (callout()) timings.stakeFxAt ??= performance.now()
      if (timings.heroSettledAt == null || timings.stakeFxAt == null) {
        window.requestAnimationFrame(tick)
      }
    }
    window.requestAnimationFrame(tick)
  })

  await page.locator('.hand.player-hand .card').first().click()

  await expect(page.getByTestId('hero-play-overlay')).toHaveCount(1)
  await expect(page.getByTestId('live-stake-fx-callout')).toHaveCount(0)
  await expect(page.locator('.live-arena__board')).not.toHaveClass(/is-response-focus/)

  const result = await page.waitForFunction(() => {
    const timings = (window as typeof window & {
      __liveStakeSequencingTimings: {
        heroSettledAt: number | null
        stakeFxAt: number | null
        removedAt: number | null
        insertedAt: number | null
      }
    }).__liveStakeSequencingTimings
    const { heroSettledAt, stakeFxAt, removedAt, insertedAt } = timings
    if (heroSettledAt == null || stakeFxAt == null || removedAt == null || insertedAt == null) return null
    return { frameGap: stakeFxAt - heroSettledAt, domGap: insertedAt - removedAt }
  })
  const gaps = await result.jsonValue()
  expect(gaps.frameGap, JSON.stringify(gaps)).toBeGreaterThanOrEqual(40)
  expect(gaps.domGap, JSON.stringify(gaps)).toBeGreaterThanOrEqual(40)
  await expect(page.locator('.live-arena__board')).toHaveClass(/is-response-focus/)
  await expect(page.getByTestId('live-stake-indicator')).toHaveAccessibleName('Accept raise')
  await expect(page.locator('.ft-stake .peg-num')).toHaveText('3')
  await expect(page.locator('.ft-stake-caption-group')).toHaveCount(0)
})

test('villain advances from the completed trace into the next Farol lead without duplicating cards', async ({ page }) => {
  await mockActionSequenceMatch(page, {
    initialSession: buildHeroLeadReadySession(),
    actionSession: buildHeroLeadIntoVillainLeadSession(),
  })
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  const opponentHandCards = page.locator('.hand.opponent-hand .card')

  await expect(page.locator('.table-status')).toContainText('Your turn')
  await expect(opponentHandCards).toHaveCount(3)

  await page.locator('.hand.player-hand .card').first().click()

  await expect(farolRound(page, 0)).toContainText('7')
  await expect(farolRound(page, 0)).toContainText('4')
  await expect(opponentHandCards).toHaveCount(1)
  await expect(activeOpponentTableSlot(page)).toContainText('Q')
})

for (const scenario of ['bot opens', 'hero already played', 'hero opens', 'public cards']) {
  test(`second opponent card flies into round two when ${scenario}`, async ({ page }) => {
    const botOpens = scenario === 'bot opens' || scenario === 'public cards'
    const initial = botOpens ? buildBotLeadAfterDealSession()
      : scenario === 'hero already played' ? buildHeroPlayIntoVillainRaiseSession() : buildHeroLeadReadySession()
    const result = buildHeroLeadIntoVillainLeadSession()
    result.matchId = initial.matchId
    if (botOpens) {
      const first = initial.state.current_hand.state.current_round.plays[0]
      for (const hand of [result.state.current_hand.state, result.publicView.hand, result.playerView.hand.public_state]) {
        hand.completed_rounds[0].leader = 1
      }
      const round = result.state.current_hand.state.completed_rounds[0]
      round.plays = [first, round.plays[0]]
      if (scenario === 'public cards') {
        initial.state.current_hand.state.current_round.plays = []
        result.state.current_hand.state.current_round.plays = []
      }
    }
    await mockActionSequenceMatch(page, { initialSession: initial, actionSession: result })
    await startMockedMatch(page)
    const trigger = scenario === 'hero already played'
      ? page.getByTestId('decision-strip').getByRole('button', { name: 'Accept', exact: true })
      : page.locator('.player-hand .card.is-playable').first()
    await trigger.waitFor()
    await page.evaluate(() => {
      const flights = new Map<Element, number[]>()
      let frame = 0
      const sample = () => {
        const overlay = document.querySelector('[data-testid="opponent-play-overlay"]')
        if (overlay) {
          const path = flights.get(overlay) ?? []
          path.push(overlay.getBoundingClientRect().left + overlay.getBoundingClientRect().width / 2, overlay.getBoundingClientRect().top)
          flights.set(overlay, path)
        }
        frame = requestAnimationFrame(sample)
      }
      sample()
      Object.assign(window, { flightDistances: () => {
        cancelAnimationFrame(frame)
        return Array.from(flights.values(), path => ({
            distance: path[1] - path[path.length - 1],
            endX: path[path.length - 2],
          }))
      } })
    })
    await trigger.click()
    await expect(activeOpponentTableSlot(page)).toContainText('Q')
    await expect(page.locator('.player-hand .card.is-playable')).toHaveCount(2)
    const paths = await page.evaluate(() => (window as Window & { flightDistances: () => { distance: number; endX: number }[] }).flightDistances())
    expect(paths).toHaveLength(botOpens ? 1 : 2)
    for (const flight of paths) expect(Math.abs(flight.distance)).toBeGreaterThan(35)
    const target = (await activeOpponentTableSlot(page).boundingBox())!
    expect(Math.abs(paths.at(-1)!.endX - (target.x + target.width / 2))).toBeLessThan(35)
  })
}

for (const seat of ['hero', 'opponent'] as const) {
  test(`Zap lands once for the ${seat} after the face is shown`, async ({ page }) => {
    const initialSession = buildHeroLeadReadySession()
    const actionSession = buildHeroLeadVillainResponseSession()
    const zap = { rank: 'A', suit: 'CLUBS' }
    if (seat === 'hero') Object.assign(initialSession.playerView.hand!.hand[0], zap)
    const plays = actionSession.state.current_hand.state.current_round.plays
    Object.assign(plays[seat === 'hero' ? 0 : 1].card, zap)
    await mockActionSequenceMatch(page, { initialSession, actionSession })
    await page.goto('/')
    await ensureLauncherReady(page)
    await page.getByRole('button', { name: 'Start Match' }).click()
    await waitForHeroTurn(page)
    await page.evaluate(() => {
      const impacts: boolean[] = []
      Object.assign(window, { impacts })
      new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) {
          if (node instanceof Element && node.matches('.ft-zap-impact')) {
            impacts.push(Boolean(document.querySelector('.ft-played .fcard-manilha')))
          }
        }
      }).observe(document.body, { childList: true })
    })
    await page.locator('.hand.player-hand .card').first().click()
    const impacts = () => page.evaluate(() => (window as Window & { impacts?: boolean[] }).impacts)
    await expect.poll(impacts).toEqual([true])
    await expect(page.locator('.ft-zap-impact')).toHaveCount(0)
    await expect(farolRound(page, 0).locator('.card')).toHaveCount(2)
    expect(await impacts()).toEqual([true])
  })
}

test('tied trick pulses both visible cards once and leaves the next lead playable', async ({ page }) => {
  const initialSession = buildHeroLeadReadySession()
  const actionSession = buildHeroLeadIntoVillainLeadSession()
  const hand = actionSession.state.current_hand.state
  hand.completed_rounds[0].plays[1].card = { id: 'villain-four', rank: '4', suit: 'SPADES' }
  for (const view of [hand, actionSession.publicView.hand!, actionSession.playerView.hand!.public_state]) {
    view.completed_rounds[0].winner = null
    view.current_round = { leader: 0, plays: [] }
  }
  await mockActionSequenceMatch(page, { initialSession, actionSession })
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()
  await waitForHeroTurn(page)
  await page.evaluate(() => {
    const pulses: number[] = []
    Object.assign(window, { pulses })
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options)
      if (animation.id === 'tied-trick') {
        pulses.push(document.querySelectorAll('.ft-played .card').length)
      }
      return animation
    }
  })
  await page.locator('.hand.player-hand .card').first().click()
  await expect(farolRound(page, 0).locator('.card')).toHaveCount(2)
  await expect(page.locator('.table-status')).toContainText('Your turn')
  await expect(page.locator('.hand.player-hand .card.is-playable')).toHaveCount(2)
  expect(await page.evaluate(() => (window as Window & { pulses?: number[] }).pulses)).toEqual([2, 2])
})

test('round preview hands off into a moving villain lead instead of leaving the table blank', async ({ page }) => {
  await mockActionSequenceMatch(page, {
    initialSession: buildHeroLeadReadySession(),
    actionSession: buildHeroLeadIntoVillainLeadSession(),
  })
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await expect(page.locator('.table-status')).toContainText('Your turn')
  await page.locator('.hand.player-hand .card').first().click()

  await expect(farolRound(page, 0)).toContainText('7')
  await expect(farolRound(page, 0)).toContainText('4')

  await expect.poll(async () => (
    activeOpponentTableSlot(page).locator('.placeholder').count()
  )).toBe(0)
  await expect(activeOpponentTableSlot(page)).toContainText('Q')
})

test('villain post-round raise waits until the round preview beat finishes', async ({ page }) => {
  await mockActionSequenceMatch(page, {
    initialSession: buildHeroLeadReadySession(),
    actionSession: buildHeroLeadIntoVillainRaiseSession(),
  })
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await waitForHeroTurn(page)
  await page.locator('.hand.player-hand .card').first().click()

  await page.waitForTimeout(150)
  await expect(page.locator('.live-arena__board')).not.toHaveClass(/is-response-focus/)
  await expect(page.getByTestId('decision-strip')).toHaveCount(0)
  await expect(page.locator('.ft-stake-caption-group')).toHaveCount(0)

  await expect(farolRound(page, 0)).toContainText('7')
  await expect(farolRound(page, 0)).toContainText('4')

  await expect(page.locator('.live-arena__board')).toHaveClass(/is-response-focus/)
  await expect(page.getByTestId('live-stake-indicator')).toHaveAccessibleName('Accept raise')
  await expect(page.locator('.ft-stake .peg-num')).toHaveText('3')
  await expect(page.locator('.ft-stake-caption-group')).toHaveCount(0)
  await expect(page.getByTestId('decision-strip').getByRole('button', { name: 'Accept' })).toHaveAccessibleDescription('Play for 3')
  await expect(page.locator('.live-arena__board')).toHaveClass(/is-response-focus/)

  await page.locator('.live-arena__board').screenshot({ path: '/tmp/truco-live-raise-focus.png' })
})

test('villain raise after hero play waits for the hero card to land', async ({ page }) => {
  await mockActionSequenceMatch(page, {
    initialSession: buildHeroLeadReadySession(),
    actionSession: buildHeroPlayIntoVillainRaiseSession(),
  })
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await waitForHeroTurn(page)
  await waitForMotionOverlaysToSettle(page)

  const board = page.locator('.live-arena__board')
  const heroSlot = page.getByTestId('hero-table-slot')
  const stake = page.getByTestId('live-stake-indicator')

  await page.locator('.hand.player-hand .card').first().click()

  await expect(heroSlot).toHaveAttribute('data-motion-state', 'animating')
  await expect(stake).toHaveAttribute('data-stake-fx-action', '')
  await expect(board).not.toHaveClass(/is-response-focus/)

  await expect(board).toHaveClass(/is-response-focus/, { timeout: 2_000 })
  await expect(heroSlot).toHaveAttribute('data-motion-state', 'idle')
  await expect(stake).toHaveAttribute('data-stake-tooltip', 'Accept raise')
})

test('fresh desktop matches skip the automatic Farol intro', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  await mockStaticSession(page, buildWaitingTurnSession())
  await startMockedMatch(page)

  const table = page.locator('.ft-root')
  const plane = page.locator('.ft-table-plane')
  const surface = page.locator('.ft-table-surface')
  await expect(table).not.toHaveClass(/ft-root-intro-tilted/)
  await expect(table).not.toHaveClass(/ft-root-intro-settling/)

  await expect(page.locator('.ft-table-plane .ft-hero-hand')).toHaveCount(0)
  const villainHandCard = page.locator('.ft-villain-hand .hand > div').first()
  await expect(villainHandCard).toBeVisible()
  const villainHandPaintsAboveTable = await villainHandCard.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const paintedElement = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    )
    return Boolean(paintedElement?.closest('.ft-villain-hand'))
  })
  expect(villainHandPaintsAboveTable).toBe(true)
  const rootTransform = await table.evaluate((element) => window.getComputedStyle(element).transform)
  const introPlaneTransform = await plane.evaluate((element) => window.getComputedStyle(element).transform)
  expect(rootTransform).toBe('none')
  expect(introPlaneTransform).toBe('none')
  await expect.poll(async () => (
    Number(await surface.evaluate((element) => window.getComputedStyle(element, '::after').opacity))
  )).toBe(0)

  const devControls = page.getByTestId('live-dev-controls')
  if (await devControls.isVisible().catch(() => false)) {
    const expandButton = devControls.getByRole('button', { name: 'Expand dev controls' })
    if (await expandButton.isVisible().catch(() => false)) {
      await expandButton.click()
    }
    await devControls.locator('summary').filter({ hasText: 'Animations' }).click()
    const calloutStyle = devControls.getByTestId('live-dev-stake-callout-style')
    await expect(calloutStyle).toHaveValue('wash')
    await expect(table).toHaveAttribute('data-stake-callout-style', 'wash')
    const calloutStyleValues = await calloutStyle.locator('option').evaluateAll((options) => (
      options.map((option) => (option as HTMLOptionElement).value)
    ))
    expect(calloutStyleValues).toEqual([
      'current',
      'halo',
      'wash',
      'smart-offset',
      'lane',
      'spotlight',
      'split',
    ])
    const deckSwitchAnimation = devControls.getByTestId('live-dev-deck-switch-animation')
    await expect(deckSwitchAnimation).toHaveValue('dissolve')
    await expect(table).toHaveAttribute('data-deck-switch-animation', 'dissolve')
    const deckSwitchAnimationValues = await deckSwitchAnimation.locator('option').evaluateAll((options) => (
      options.map((option) => (option as HTMLOptionElement).value)
    ))
    expect(deckSwitchAnimationValues).toEqual(['dissolve', 'lamp'])
    await deckSwitchAnimation.selectOption('lamp')
    await expect(table).toHaveAttribute('data-deck-switch-animation', 'lamp')
    const acceptElevenFx = devControls.getByRole('button', { name: 'Accept 11' })
    await expect(acceptElevenFx).toBeVisible()
    await acceptElevenFx.click()
    await expect(page.getByTestId('live-stake-fx-callout')).toBeVisible()
    await expect(page.getByTestId('live-stake-fx-live-badge')).toBeVisible()
    await expect.poll(async () => page.evaluate(() => {
      const callout = document.querySelector('[data-testid="live-stake-fx-callout"]')
      const badge = document.querySelector('[data-testid="live-stake-fx-live-badge"]')
      const calloutBox = callout?.getBoundingClientRect()
      const badgeBox = badge?.getBoundingClientRect()
      if (!calloutBox || !badgeBox) return -1
      return badgeBox.top - calloutBox.bottom
    })).toBeGreaterThanOrEqual(4)
    for (const style of calloutStyleValues) {
      await calloutStyle.selectOption(style)
      await expect(table).toHaveAttribute('data-stake-callout-style', style)
    }
    await calloutStyle.selectOption('spotlight')
    await devControls.getByRole('button', { name: 'Accept', exact: true }).click()
    await expect(table).toHaveClass(/ft-root-callout-spotlight/)
    await expect(page.getByTestId('live-stake-fx-callout')).toBeVisible()
    const elevenYou = devControls.getByRole('button', { name: '11 You' })
    await expect(elevenYou).toBeVisible()
    await expect(devControls.getByRole('button', { name: '11 Them' })).toBeVisible()
    await expect(devControls.getByRole('button', { name: '11v11' })).toBeVisible()
    await expect(devControls.getByRole('button', { name: 'Fold 11' })).toBeVisible()
    await elevenYou.click()
    await expect(table).toHaveAttribute('data-eleven-focus', 'hero')
    const replayStart = devControls.getByRole('button', { name: 'Replay Start' })
    await expect(replayStart).toBeEnabled()
    await replayStart.click()
    await expect(table).toHaveClass(/ft-root-intro-tilted/)
    await waitForMotionOverlaysToSettle(page)
    await expect(table).toHaveClass(/ft-root-intro-tilted/)
    await expect(table).toHaveClass(/ft-root-intro-settling/, { timeout: 6_000 })
    await waitForFarolIntroToSettle(page)
    const settledTransform = await plane.evaluate((element) => window.getComputedStyle(element).transform)
    expect(settledTransform).toBe('none')
  }
})

test('desktop screenshot coverage captures the reskinned arena states', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  await mockStaticSession(page, buildWaitingTurnSession())
  await startMockedMatch(page)
  await waitForMotionOverlaysToSettle(page)
  await waitForFarolIntroToSettle(page)

  await expectComputedSize(page.locator('.ft-root .hand.player-hand .card').first(), 120, 180)
  await expectComputedSize(page.locator('.ft-root .hand.opponent-hand .card').first(), 84, 128)
  await expectComputedSize(page.locator('.ft-root .current-player-card').first(), 84, 128)
  await expect(page.locator('.ft-played .card.placeholder')).toHaveCount(0)

  const scorepadBox = await page.locator('.ft-scorepad-slot .scorepad').boundingBox()
  const devPanel = page.locator('.live-dev-controls.is-collapsed')
  if (scorepadBox && await devPanel.isVisible().catch(() => false)) {
    const devPanelBox = await devPanel.boundingBox()
    if (!devPanelBox) throw new Error('Missing collapsed dev panel geometry.')
    expect(boxesOverlap(scorepadBox, devPanelBox)).toBe(false)
  }

  await page.locator('.live-arena__board').screenshot({
    path: testInfo.outputPath('live-arena-waiting-turn-desktop.png'),
  })

  if (await page.getByTestId('live-game-settings-button').isVisible().catch(() => false)) {
    const settingsDrawer = await openSettingsDrawer(page)
    await settingsDrawer.screenshot({
      path: testInfo.outputPath('live-arena-settings-drawer-desktop.png'),
    })
    await page.getByRole('button', { name: 'Close Settings' }).click()
    await expect(settingsDrawer).toBeHidden()
  }

  await expect(page.getByTestId('live-arena-coach-dock-trigger')).toHaveCount(0)
  await expect(page.getByTestId('live-arena-compact-coach-toggle')).toHaveCount(0)

  await page.unroute('**/api/game/session')
  await mockStaticSession(page, buildHeroLeadReadySession())
  await page.goto(LIVE_GAME_TEST_URL, { waitUntil: 'domcontentloaded' })
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()
  await confirmHeuristicReplacement(page)
  await waitForHeroTurn(page)
  await waitForMotionOverlaysToSettle(page)
  await waitForFarolIntroToSettle(page)
  await expect(page.getByTestId('hero-table-slot')).toBeVisible()

  const dragSource = page.locator('.ft-root .hand.player-hand .card').first()
  await expect(dragSource).not.toHaveClass(/is-draggable/)
  const dragSourceBox = await dragSource.boundingBox()
  const heroTableSlotBox = await page.getByTestId('hero-table-slot').boundingBox()
  if (!dragSourceBox || !heroTableSlotBox) {
    throw new Error('Missing Farol drag-over geometry.')
  }
  const dragStart = {
    x: dragSourceBox.x + dragSourceBox.width / 2,
    y: dragSourceBox.y + dragSourceBox.height / 2,
  }
  const dragTarget = {
    x: heroTableSlotBox.x + heroTableSlotBox.width / 2,
    y: heroTableSlotBox.y + heroTableSlotBox.height / 2,
  }
  await page.mouse.move(dragStart.x, dragStart.y)
  await page.mouse.down()
  await page.mouse.move(dragStart.x + 12, dragStart.y - 8, { steps: 4 })
  await page.mouse.move(dragTarget.x, dragTarget.y, { steps: 16 })
  await expect(page.getByTestId('hero-table-slot')).not.toHaveClass(/is-drop-target/)
  await expect(page.locator('.ft-played .card.placeholder')).toHaveCount(0)
  await page.locator('.live-arena__board').screenshot({
    path: testInfo.outputPath('live-arena-drag-over-desktop.png'),
  })
  await page.mouse.move(dragStart.x, dragStart.y, { steps: 8 })
  await page.mouse.up()

  await page.unroute('**/api/game/session')
  await mockStaticSession(page, buildHeroLeadIntoVillainRaiseSession())
  await page.goto(LIVE_GAME_TEST_URL, { waitUntil: 'domcontentloaded' })
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()
  await confirmHeuristicReplacement(page)
  const responseFocusBoard = page.locator('.live-arena__board.is-response-focus')
  await expect(responseFocusBoard).toBeVisible()
  await waitForMotionOverlaysToSettle(page)
  await waitForFarolIntroToSettle(page)
  await expect(page.getByTestId('live-stake-indicator')).toHaveAccessibleName('Accept raise')
  await expect(page.locator('.ft-stake .peg-num')).toHaveText('3')
  await expect(page.locator('.ft-stake-caption-group')).toHaveCount(0)
  await expect(page.getByTestId('decision-strip').getByRole('button', { name: 'Accept' })).toHaveAccessibleDescription('Play for 3')
  await expect(page.locator('.ft-played .card.placeholder')).toHaveCount(0)
  const heroFaces = page.locator('.ft-hero-hand .card-flip__face--front')
  await expect(heroFaces).toHaveCount(2)
  await expect(heroFaces.first()).toHaveCSS('visibility', 'visible')
  await expect(heroFaces.last()).toHaveCSS('visibility', 'visible')
  await expect(page.locator('.ft-deck-slot')).toBeVisible()
  await waitForMotionOverlaysToSettle(page)
  await responseFocusBoard.screenshot({
    path: testInfo.outputPath('live-arena-response-focus-desktop.png'),
  })

  const responsePeg = page.locator('.ft-stake .peg')
  for (const viewport of [{ width: 1440, height: 960 }, { width: 375, height: 667 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(viewport)
    await expect(responsePeg).toBeVisible()
    await expect(heroFaces).toHaveCount(2)
    await expect.poll(async () => {
      const responsePegBox = await responsePeg.boundingBox()
      if (!responsePegBox) return false
      const cards = await page.locator('.ft-hero-hand .card, .ft-played-slot .card').all()
      const cardBoxes = await Promise.all(cards.map(card => card.boundingBox()))
      return responsePegBox.x >= 0 && responsePegBox.x + responsePegBox.width <= viewport.width &&
        cardBoxes.every(box => !box || !boxesOverlap(responsePegBox, box))
    }, { message: `Stake peg must stay clear of cards at ${viewport.width}px` }).toBe(true)
    if (viewport.width <= 375) {
      await expect.poll(async () => {
        const pegBox = await page.locator('.ft-stake .peg').boundingBox()
        const stripBox = await page.getByTestId('decision-strip').boundingBox()
        const deckBox = await page.locator('.ft-deck-slot').boundingBox()
        const playedBox = await page.locator('.ft-played').boundingBox()
        if (!pegBox || !stripBox || !deckBox || !playedBox || deckBox.y >= playedBox.y) return false
        const backs = await page.locator('.ft-villain-hand .card').all()
        for (const back of backs) {
          const box = await back.boundingBox()
          if (!box || box.y < 48 || box.y + box.height + 6 > playedBox.y) return false
        }
        const cards = await page.locator('.ft-hero-hand .card, .ft-played-slot .card').all()
        const cardBoxes = await Promise.all(cards.map(card => card.boundingBox()))
        return cardBoxes.every(box => !box || (!boxesOverlap(pegBox, box) && !boxesOverlap(stripBox, box)))
      }, { message: `Peg and decision strip must stay clear of cards at ${viewport.width}px` }).toBe(true)
    }
    await responseFocusBoard.screenshot({
      path: testInfo.outputPath(`live-arena-response-focus-${viewport.width}.png`),
    })
  }
  await expect(page.getByTestId('decision-strip').getByRole('button', { name: 'Fold' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Raise to 6' })).toBeVisible()
})

test('Farol rail exposes the opening raise from stake one', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  const raiseReadySession = buildHeroLeadReadySession()
  raiseReadySession.legalActions = [
    ...raiseReadySession.legalActions,
    { type: 'raise', to: 3 },
  ]
  await mockActionSequenceMatch(page, {
    initialSession: raiseReadySession,
    actionSession: buildHeroLeadIntoVillainRaiseSession(),
  })
  await startMockedMatch(page)
  await waitForHeroTurn(page)
  await waitForMotionOverlaysToSettle(page)

  const requestObserver = observeSessionActionRequests(page)

  try {
    const openingRaise = page.locator('.td-rail-slot-legal').filter({ hasText: 'Truco' })
    await expect(openingRaise).toBeVisible()
    await openingRaise.click()

    await expect.poll(() => requestObserver.actionRequests.length).toBe(1)
    expect(requestObserver.actionRequests[0]?.type).toBe('raise')
  } finally {
    requestObserver.dispose()
  }
})

async function capturePin(pin: Locator, state: string) {
  const box = await pin.boundingBox()
  if (!box) throw new Error('Missing stake pin')
  await pin.page().screenshot({
    path: test.info().outputPath(state + '.png'),
    clip: { x: box.x - 90, y: box.y - 40, width: 280, height: 180 },
  })
}

async function expectPinTooltip(pin: Locator, text: string) {
  await expect(pin).toHaveAttribute('data-stake-tooltip', text)
  await expect.poll(() => pin.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('1')
}

test('Farol stake peg raises during a normal legal Hero turn', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  const matchId = 'stake-peg-normal-raise'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
      { type: 'raise', to: 3 },
    ],
  })
  const raisedSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 1,
    pendingRaise: { raised_by: 0, to: 3, previous_value: 1 },
    legalActions: [],
  })

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: { raise: raisedSession },
  })
  await startMockedMatch(page)
  await waitForMotionOverlaysToSettle(page)

  const requestObserver = observeSessionActionRequests(page)

  try {
    const stakePeg = page.getByTestId('live-stake-indicator')
    await expect(stakePeg).toHaveAttribute('data-stake-tooltip', 'Raise to 3')
    expect(await stakePeg.getAttribute('title')).toBeNull()
    await stakePeg.hover()
    await expect.poll(() => stakePeg.evaluate((element) => (
      window.getComputedStyle(element, '::after').content
    ))).toBe('"Raise to 3"')
    await expect.poll(() => stakePeg.evaluate((element) => (
      window.getComputedStyle(element, '::after').opacity
    ))).toBe('1')
    await capturePin(stakePeg, 'raise-hover')
    await stakePeg.click()

    await expect.poll(() => requestObserver.actionRequests.length).toBe(1)
    expect(requestObserver.actionRequests[0]).toMatchObject({ type: 'raise', to: 3 })
  } finally {
    requestObserver.dispose()
  }
})

test('Farol stake peg accepts instead of re-raising while Hero answers a villain raise', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  const matchId = 'stake-peg-accept-raise'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    pendingRaise: { raised_by: 1, to: 3, previous_value: 1 },
    legalActions: [
      { type: 'accept_raise' },
      { type: 'fold' },
      { type: 'raise', to: 6 },
    ],
  })
  const acceptedSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 3,
    currentPlayer: 0,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
      { type: 'raise', to: 6 },
    ],
  })

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: { accept_raise: acceptedSession },
  })
  await startMockedMatch(page)
  await waitForMotionOverlaysToSettle(page)

  const requestObserver = observeSessionActionRequests(page)

  try {
    const stakePeg = page.getByTestId('live-stake-indicator')
    await expect(stakePeg).toHaveAttribute('data-stake-tooltip', 'Accept raise')
    expect(await stakePeg.getAttribute('title')).toBeNull()
    await stakePeg.click()

    await expect.poll(() => requestObserver.actionRequests.length).toBe(1)
    expect(requestObserver.actionRequests[0]?.type).toBe('accept_raise')
  } finally {
    requestObserver.dispose()
  }
})

test('compact decision strip keeps the table peg shortcut for accepting a raise', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const matchId = 'compact-rail-table-peg-accept'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    pendingRaise: { raised_by: 1, to: 3, previous_value: 1 },
    legalActions: [
      { type: 'accept_raise' },
      { type: 'fold' },
      { type: 'raise', to: 6 },
    ],
  })
  const acceptedSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 3,
    currentPlayer: 0,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
      { type: 'raise', to: 6 },
    ],
  })

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: { accept_raise: acceptedSession },
  })
  await startMockedMatch(page)
  await waitForMotionOverlaysToSettle(page)

  const requestObserver = observeSessionActionRequests(page)

  try {
    const rail = page.locator('.td-rail')
    const choices = rail.getByTestId('decision-strip')
    await expect(choices.getByRole('button', { name: 'Accept' })).toBeEnabled()
    await expect(choices.getByRole('button', { name: 'Raise to 6' })).toBeEnabled()
    await expect(choices.getByRole('button', { name: 'Fold' })).toBeEnabled()
    await expect(rail.locator('.td-rail-slot')).toHaveCount(0)

    const layout = await page.evaluate(() => {
      const railElement = document.querySelector('.td-rail')
      if (!railElement) throw new Error('Missing compact Farol rail.')
      const railRect = railElement.getBoundingClientRect()
      return {
        viewportWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        railRight: railRect.right,
      }
    })

    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.viewportWidth + 1)
    expect(layout.railRight).toBeLessThanOrEqual(layout.viewportWidth + 1)

    const stakePeg = page.getByTestId('live-stake-indicator')
    await expect(stakePeg).toHaveAttribute('data-stake-tooltip', 'Accept raise')
    await stakePeg.click()
    await expect.poll(() => requestObserver.actionRequests.length).toBe(1)
    expect(requestObserver.actionRequests[0]?.type).toBe('accept_raise')
  } finally {
    requestObserver.dispose()
  }
})

for (const [choice, label, consequence] of [
  ['accept_raise', 'Accept', 'Play for 3'],
  ['raise', 'Raise to 6', 'They decide'],
  ['fold', 'Fold', 'They get 1'],
  ['accept_eleven', 'Play for 3', 'Decides the match'],
  ['fold_eleven', 'Fold', 'Next hand at 11–11'],
] as const) {
  test(`decision strip sends ${choice} directly on a small phone`, async ({ page }, info) => {
    const eleven = choice.endsWith('eleven')
    const matchId = 'decision-' + choice
    await page.setViewportSize({ width: 375, height: 667 })
    const initialSession = buildStakeFxScenarioSession({
      matchId,
      handValue: 1,
      currentPlayer: 0,
      score: eleven ? { '0': 11, '1': 10 } : { '0': 4, '1': 3 },
      pendingDecision: eleven ? { type: 'mao_de_onze', player: 0 } : null,
      pendingRaise: eleven ? null : { raised_by: 1, to: 3, previous_value: 1 },
      legalActions: eleven
        ? [{ type: 'accept_eleven' }, { type: 'fold_eleven' }]
        : [{ type: 'accept_raise' }, { type: 'fold' }, { type: 'raise', to: 6 }],
    })
    await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: {} })
    const release = Promise.withResolvers<void>()
    await page.route('**/actions', async route => {
      await release.promise
      await route.fallback()
    })
    await page.goto(`/en?match=${matchId}`)
    const strip = page.getByTestId('decision-strip')
    const action = strip.getByRole('button', { name: label, exact: true })
    await expect(action).toBeEnabled()
    await expect(action).toHaveAccessibleDescription(consequence)
    await expect(strip.getByRole('button')).toHaveCount(eleven ? 2 : 3)
    await page.evaluate(() => document.fonts.ready)
    if (choice.startsWith('accept')) {
      await info.attach('decision accessibility', { body: await strip.ariaSnapshot(), contentType: 'text/plain' })
      await page.screenshot({ path: info.outputPath(`${choice}-375.png`), animations: 'disabled' })
    }
    const request = page.waitForRequest('**/actions')
    const response = page.waitForResponse('**/actions')
    try {
      await action.click()
      expect((await request).postDataJSON().action).toEqual(choice === 'raise' ? { type: choice, to: 6 } : { type: choice })
      await expect(action).toBeDisabled()
      await expect(strip.locator('button:enabled')).toHaveCount(0)
    } finally {
      release.resolve()
    }
    expect((await response).ok()).toBe(true)
  })
}

test('decision strip at twelve warns of a match-losing fold and offers no further raise', async ({ page }) => {
  const initialSession = buildStakeFxScenarioSession({
    matchId: 'answer-twelve', handValue: 9, currentPlayer: 0,
    score: { '0': 4, '1': 3 },
    pendingRaise: { raised_by: 1, to: 12, previous_value: 9 },
    legalActions: [{ type: 'accept_raise' }, { type: 'fold' }],
  })
  await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: {} })
  await page.goto('/en?match=answer-twelve')
  const strip = page.getByTestId('decision-strip')
  await expect(strip.getByRole('button')).toHaveCount(2)
  await expect(strip.locator('kbd:visible')).toHaveCount(0)
  await page.keyboard.press('ArrowLeft')
  await expect(strip.locator('kbd:visible')).toHaveText(['Space'])
  await expect(strip.getByRole('button', { name: 'Accept 12' })).toHaveAccessibleDescription('Decides the match')
  await expect(strip.getByRole('button', { name: 'Fold' })).toHaveAccessibleDescription('They win the match')
})

test('study lens opens the exact deal from both table layouts and drops out offline', async ({ page, context }, info) => {
  const initialSession = buildStakeFxScenarioSession({
    matchId: 'study-exact', score: { 0: 11, 1: 11 }, handValue: 1, currentPlayer: 0,
    legalActions: [{ type: 'play_face_up', card_id: 'stake-fx-hero-1' }],
  })
  initialSession.state.current_hand.state.turnup.rank = '4'
  await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: {} })
  const file = '11x11-tc0-d0.json'
  const fixture = await readFile(new URL('../../src/guide/fixtures/study-guide-data.json.gz', import.meta.url))
  const chart = JSON.parse(gunzipSync(fixture).toString('utf8')).docs[file]
  await context.addInitScript(() => localStorage.setItem('truco-study-tour-v3', '1'))
  await context.route('**/study/manifest.json', route => route.fulfill({
    json: { format: 'study-manifest/v1', spots: [{ score: [11, 11], dealer: 0, tc: 0, file }], queued: [] },
  }))
  await context.route(`**/study/${file}`, route => route.fulfill({ json: chart }))
  await page.goto('/en?match=study-exact')
  const lens = page.getByTestId('live-game-study-hand-button')
  const hand = '11x11 v4 pe![a 7 4]'
  const target = '/en/lab/study?s=' + encodeURIComponent(hand)
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({ width, height })
    const rail = page.locator(width === 1280 ? '.td-rail' : '.ft-score-rail')
    await expect(rail.getByRole('link', { name: 'study this hand' })).toHaveAttribute('href', target)
    await expect(lens).toHaveCount(1)
    await expect(lens).toBeInViewport({ ratio: 1 })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: info.outputPath(`study-${width}.png`), animations: 'disabled' })
    const opened = context.waitForEvent('page')
    await lens.click()
    const tab = await opened
    await expect(tab).toHaveURL(target)
    await expect(tab.getByRole('toolbar', { name: 'Spot selector' })).toBeVisible()
    await expect(tab.getByLabel('Hand string', { exact: true })).toHaveValue(hand)
    await tab.setViewportSize({ width, height })
    await tab.screenshot({ path: info.outputPath(`lab-${width}.png`), animations: 'disabled' })
    await tab.close()
    await expect(page).toHaveURL('/en?match=study-exact')
  }
  await context.setOffline(true)
  await expect(lens).toHaveCount(0)
  await page.route('**/study/manifest.json', route => route.fulfill({ status: 503 }), { times: 1 })
  const unavailable = page.waitForResponse(response =>
    response.url().endsWith('/study/manifest.json') && response.status() === 503)
  await context.setOffline(false)
  await unavailable
  await expect(lens).toHaveCount(0)
  await context.setOffline(true)
  await expect(page.getByTestId('live-match-not-found')).toBeVisible()
  await context.setOffline(false)
  await expect(lens).toHaveAttribute('href', target)
})

test('study lens leaves no inert control for unavailable charts or a resolved raise', async ({ page }, info) => {
  const initialSession = buildStakeFxScenarioSession({
    matchId: 'study-unsupported', score: { 0: 10, 1: 10 }, handValue: 1, currentPlayer: 0,
    legalActions: [{ type: 'raise', to: 3 }, { type: 'concede_hand' }],
  })
  const raised = buildStakeFxScenarioSession({ matchId: initialSession.matchId,
    score: initialSession.state.score, handValue: 3, currentPlayer: 0, lastRaisedBy: 0 })
  await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: { raise: raised } })
  let tc = 0
  await page.route('**/study/manifest.json', route => route.fulfill({
    json: { spots: [{ score: [10, 10], dealer: 0, tc, file: 'test.json' }] },
  }))
  await page.goto('/en?match=study-unsupported')
  const rail = page.getByTestId('live-decision-panel')
  const lens = page.getByTestId('live-game-study-hand-button')
  await expect(rail.getByRole('button', { name: 'Truco' })).toBeEnabled()
  await expect(lens).toHaveCount(0)
  await expect(rail.getByRole('button', { name: 'Keyboard shortcuts' })).toHaveCount(0)
  await expect(rail.locator('.td-rail-sep')).toHaveCount(0)
  await rail.screenshot({ path: info.outputPath('unavailable.png'), animations: 'disabled' })
  tc = 7
  await page.reload()
  await expect(lens).toBeVisible()
  await rail.getByRole('button', { name: 'Truco' }).click()
  await expect(lens).toHaveCount(0)
  await expect(rail.locator('.td-rail-sep')).toHaveCount(0)
})

test('keyboard moves between the hand and action buttons before confirming a raise', async ({ page }) => {
  const initialSession = buildStakeFxScenarioSession({
    matchId: 'keyboard-rail', handValue: 1, currentPlayer: 0,
    legalActions: [{ type: 'raise', to: 3 }, { type: 'concede_hand' }, { type: 'play_face_up', card_id: 'stake-fx-hero-1' }],
  })
  await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: {} })
  await page.goto('/en?match=keyboard-rail')
  const rail = page.getByTestId('live-decision-panel')
  const raise = rail.locator('.td-rail-slot-legal')
  await expect(raise).toBeEnabled()
  await page.keyboard.press('s')
  await expect(raise).toBeFocused()
  await page.keyboard.press('d')
  await expect(rail.locator('.td-rail-fold')).toBeFocused()
  await page.keyboard.press('w')
  await expect(page.locator('.player-hand [data-selected]')).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  const request = page.waitForRequest('**/keyboard-rail/actions')
  await page.keyboard.press('Enter')
  expect((await request).postDataJSON().action).toEqual({ type: 'raise', to: 3 })
})

test('keyboard at eleven cycles between play and fold', async ({ page }) => {
  const initialSession = buildStakeFxScenarioSession({
    matchId: 'keyboard-eleven', currentPlayer: 0, handValue: 1,
    score: { '0': 11, '1': 10 }, pendingDecision: { type: 'mao_de_onze', player: 0 },
    legalActions: [{ type: 'accept_eleven' }, { type: 'fold_eleven' }],
  })
  await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: {} })
  await page.goto('/en?match=keyboard-eleven')
  const buttons = page.getByTestId('decision-strip').getByRole('button')
  await expect(buttons.first()).toBeEnabled()
  await page.keyboard.press('w')
  await expect(buttons.last()).toBeFocused()
  await page.keyboard.press('s')
  await expect(buttons.first()).toBeFocused()
  const request = page.waitForRequest('**/keyboard-eleven/actions')
  await page.keyboard.press('Space')
  expect((await request).postDataJSON().action.type).toBe('accept_eleven')
})

test('decision keys follow button order, current bindings and the shortcuts switch', async ({ page }, info) => {
  const initialSession = buildStakeFxScenarioSession({
    matchId: 'decision-keys', handValue: 1, currentPlayer: 0,
    pendingRaise: { raised_by: 1, to: 3, previous_value: 1 },
    legalActions: [{ type: 'accept_raise' }, { type: 'fold' }, { type: 'raise', to: 6 }],
  })
  await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: {} })
  await page.goto('/en?match=decision-keys')
  const rail = page.getByTestId('live-decision-panel')
  const strip = page.getByTestId('decision-strip')
  const help = rail.getByRole('button', { name: 'Keyboard shortcuts' })
  await expect(strip).toBeVisible()
  await expect(help).toHaveCount(0)
  await page.evaluate(() => document.fonts.ready)
  await rail.screenshot({ path: info.outputPath('keys-desktop.png'), animations: 'disabled' })
  await strip.screenshot({ path: info.outputPath('keys-desktop-strip.png'), animations: 'disabled' })
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  const guard = observeSessionActionRequests(page)
  await strip.getByRole('button', { name: 'Accept' }).focus()
  await page.keyboard.press('Shift+Space')
  const buttons = strip.getByRole('button')
  await expect(buttons.nth(0)).toHaveAccessibleName('Raise to 6')
  await expect(buttons.nth(1)).toHaveAccessibleName('Accept')
  await expect(buttons.nth(2)).toHaveAccessibleName('Fold')
  await page.keyboard.press('r')
  await page.keyboard.press('f')
  for (const [key, index] of [['s', 2], ['w', 1], ['a', 0], ['a', 2], ['d', 0]] as const) {
    await page.keyboard.press(key)
    await expect(buttons.nth(index)).toBeFocused()
    await expect(buttons.nth(index).locator('kbd:visible')).toHaveText('Space')
  }
  await rail.screenshot({ path: info.outputPath('keyboard-raise.png'), animations: 'disabled' })
  expect(guard.actionRequests).toHaveLength(0)
  guard.dispose()
  await info.attach('decisions', { body: await strip.ariaSnapshot(), contentType: 'text/plain' })
  for (const [index, action] of [[0, 'raise'], [1, 'accept_raise'], [2, 'fold']] as const) {
    if (index > 0) {
      await page.reload()
      await expect(buttons.nth(index)).toBeEnabled()
      if (index === 2) await page.keyboard.press('d')
    }
    const request = page.waitForRequest('**/decision-keys/actions')
    await page.keyboard.press(index === 2 ? 'Enter' : 'Space')
    expect((await request).postDataJSON().action.type).toBe(action)
  }

  await page.addInitScript(() => {
    window.localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({
      shortcuts: { raise_stake: 'R', accept_raise: 'Shift+P', decline_raise: '', toggle_shortcuts: 'H' },
    }))
  })
  await page.reload()
  await expect(buttons.nth(1)).toHaveAttribute('aria-keyshortcuts', 'Shift+P')
  await page.keyboard.press('h')
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(strip.locator('kbd:visible')).toHaveText(['R', 'Shift+P'])
  await expect(buttons.nth(2)).not.toHaveAttribute('aria-keyshortcuts')
  await expect(help).toHaveCount(0)
  await page.keyboard.press('h')
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await rail.screenshot({ path: info.outputPath('keys-remapped.png'), animations: 'disabled' })
  const remapped = page.waitForRequest('**/decision-keys/actions')
  await page.keyboard.press('Shift+KeyP')
  expect((await remapped).postDataJSON().action.type).toBe('accept_raise')
  await openSettingsDrawer(page)
  await openSettingsSection(page, 'shortcuts')
  await page.getByTestId('live-shortcuts-enabled-toggle').click()
  await closeSettingsDrawer(page)
  await expect(strip).toBeVisible()
  await expect(rail.locator('kbd')).toHaveCount(0)
  await page.keyboard.press('h')
  await expect(sheet).toBeHidden()
})

for (const locale of ['en', 'pt-BR', 'es']) {
  test(`decision strip keeps hands and all responses visible in ${locale}`, async ({ page }, info) => {
    const initialSession = buildStakeFxScenarioSession({
      matchId: 'answer-nine', handValue: 6, currentPlayer: 0, score: { '0': 4, '1': 6 },
      pendingRaise: { raised_by: 1, to: 9, previous_value: 6 },
      legalActions: [{ type: 'accept_raise' }, { type: 'raise', to: 12 }, { type: 'fold' }],
    })
    await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: {} })
    await page.goto(`/${locale}?match=answer-nine`)
    const strip = page.getByTestId('decision-strip')
    await expect(strip.getByRole('button')).toHaveCount(3)
    await page.evaluate(() => document.fonts.ready)
    for (const [width, height] of [[1280, 820], [390, 844], [320, 568]]) {
      await page.setViewportSize({ width, height })
      await expect(strip).toBeInViewport({ ratio: 1 })
      await expect.poll(() => strip.evaluate(el => {
        const rect = el.getBoundingClientRect()
        const cards = Array.from(document.querySelectorAll('.ft-hero-hand .card'))
        return cards.length === 3 && cards.every(c => c.getBoundingClientRect().bottom <= rect.top)
          && Array.from(el.querySelectorAll('button')).every(b => {
            const box = b.getBoundingClientRect()
            return box.width >= 44 && box.height >= 44 &&
              b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1 &&
              b.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
          })
      }), { message: `Usable decisions at ${width}px` }).toBe(true)
      await page.screenshot({ path: info.outputPath(`answer-${locale}-${width}.png`), animations: 'disabled' })
    }
  })
}

test('Farol stake peg is inert when Hero cannot raise and no raise is pending', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  const initialSession = buildStakeFxScenarioSession({
    matchId: 'stake-peg-inert',
    handValue: 1,
    currentPlayer: 0,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
    ],
  })

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: {},
  })
  await startMockedMatch(page)
  await waitForMotionOverlaysToSettle(page)

  const requestObserver = observeSessionActionRequests(page)

  try {
    const stakePeg = page.getByTestId('live-stake-indicator')
    expect(await stakePeg.getAttribute('data-stake-tooltip')).toBeNull()
    expect(await stakePeg.getAttribute('title')).toBeNull()
    await stakePeg.hover()
    await expect.poll(() => stakePeg.evaluate((element) => (
      window.getComputedStyle(element, '::after').content
    ))).toBe('none')
    await capturePin(stakePeg, 'inactive')
    await stakePeg.click()
    await page.waitForTimeout(250)
    expect(requestObserver.actionRequests).toHaveLength(0)
  } finally {
    requestObserver.dispose()
  }
})

test('hero play travels as one spinning Farol card back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  await mockActionSequenceMatch(page, {
    initialSession: buildHeroLeadReadySession(),
    actionSession: buildHeroLeadVillainResponseSession(),
    actionDelayMs: 300,
  })
  await startMockedMatch(page)
  await waitForHeroTurn(page)
  await waitForMotionOverlaysToSettle(page)
  await installHeroPlayOverlayProbe(page)

  await page.locator('.hand.player-hand .card').first().click()

  await page.waitForFunction(() => Boolean(
    (window as typeof window & {
      __heroPlayOverlayProbe?: {
        state: HeroPlayOverlayProbeState
      }
    }).__heroPlayOverlayProbe?.state.sawOverlay,
  ))
  await page.waitForFunction(() => Boolean(
    (window as typeof window & {
      __heroPlayOverlayProbe?: {
        state: HeroPlayOverlayProbeState
      }
    }).__heroPlayOverlayProbe?.state.overlayGoneAt,
  ))
  const overlayState = await readHeroPlayOverlayProbe(page)

  expect(overlayState?.sawOverlay).toBe(true)
  expect(overlayState?.hasFarolMotionClass).toBe(true)
  expect(overlayState?.cardBackCount).toBe(1)
  expect(overlayState?.cardBackBackgroundImage).toContain('linear-gradient')
  expect(overlayState?.maxWidth).toBeGreaterThan(80)
  expect(overlayState?.maxHeight).toBeGreaterThan(120)
  expect(overlayState?.maxAngleDelta).toBeGreaterThan(35)
  expect(overlayState?.minHeroHandCardsDuringOverlay).toBe(2)
  expect(overlayState?.maxHeroTableCardsDuringOverlay).toBe(0)

  await expect(page.getByTestId('hero-play-overlay')).toHaveCount(0)
  await expect(page.getByTestId('hero-table-slot').locator('.card:not(.placeholder)')).toHaveCount(1)
})

test('opponent table card stays visible when their last third-round card is already in state', async ({ page }) => {
  const mockedMatch = await mockOpponentThirdCardTableRender(page)
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await expect(page.locator('.hand.opponent-hand .card')).toHaveCount(1)
  mockedMatch.advanceToPlayedState()

  await page.goto('/?match=mock-opponent-third-card', { waitUntil: 'domcontentloaded' })

  await expect(page.locator('.hand.opponent-hand .card')).toHaveCount(0)
  await expect(activeOpponentTableSlot(page).locator('.card:not(.placeholder)')).toHaveCount(1)
  await expect(activeOpponentTableSlot(page)).toContainText('Q')
 })

test('opponent visible current-round card stays on table with one card left in hand', async ({ page }) => {
  await mockVisibleOpponentCurrentRoundMatch(page)
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await expect(page.locator('.hand.opponent-hand .card')).toHaveCount(1)
  await expect(activeOpponentTableSlot(page).locator('.card:not(.placeholder)')).toHaveCount(1)
  await expect(activeOpponentTableSlot(page)).toContainText('4')
})

test('topbar bot selection applies before match start', async ({ page }) => {
  await page.goto('/')
  await ensureLauncherReady(page)

  const launcherBotPickerTrigger = page.getByTestId('live-game-launcher-bot-trigger')
  await launcherBotPickerTrigger.click()
  await expect(page.getByTestId('live-game-launcher-bot-option-simple')).toBeVisible()
  await page.getByTestId('live-game-launcher-bot-option-random').click()
  await expect(launcherBotPickerTrigger).toContainText('Random')
  await expect(page.getByTestId('live-game-launcher-bot-menu')).toHaveCount(0)

  await page.getByTestId('live-game-launcher-start-button').click()
  await expectLiveMatchReady(page)

  const settingsDrawer = await openSettingsDrawer(page)
  await settingsDrawer.getByTestId('live-settings-section-match-toggle').click()
  const botPickerTrigger = settingsDrawer.getByTestId('live-game-bot-picker-trigger')
  await expect(botPickerTrigger).toContainText('Random')
  await expect(botPickerTrigger).toContainText('Chooses each move without a plan.')
})

test('settings drawer groups the relocated bot, playback, provider, and shortcut controls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  await mockStaticSession(page, buildWaitingTurnSession())
  await startMockedMatch(page)

  const drawer = await openSettingsDrawer(page)
  await expect(drawer).not.toContainText(/gameplay hints/i)
  const botPanel = drawer.getByTestId('live-game-settings-bot-panel')
  const languagePanel = drawer.getByTestId('live-game-settings-language-panel')
  const playbackPanel = page.getByTestId('live-game-settings-playback-panel')
  const shortcutsPanel = drawer.getByTestId('live-game-shortcuts-panel')
  const languageTrigger = drawer.getByTestId('language-picker-settings-trigger')
  await expect(languagePanel).toBeVisible()
  await expect(languageTrigger).toContainText('English')
  await expect(languagePanel.locator('.language-picker__options')).toHaveCount(0)
  await languageTrigger.click()
  const languageMenu = drawer.getByTestId('language-picker-settings-menu')
  await expect(languageMenu).toBeVisible()
  await expect(drawer.getByTestId('language-picker-option-pt-BR')).toContainText('Português (Brasil)')
  const languageMenuBox = await languageMenu.boundingBox()
  const drawerBox = await drawer.boundingBox()
  expect(languageMenuBox).not.toBeNull()
  expect(languageMenuBox!.y).toBeGreaterThanOrEqual(drawerBox!.y)
  expect(languageMenuBox!.y + languageMenuBox!.height).toBeLessThanOrEqual(drawerBox!.y + drawerBox!.height)
  await expect(languageMenu).toHaveCSS('position', 'absolute')
  await languageTrigger.click()
  await expect(languageMenu).toHaveCount(0)
  await expect(playbackPanel).toBeVisible()
  await expect(page.getByLabel('Sound Volume')).toBeVisible()
  await expect(shortcutsPanel).toHaveCount(0)
  await expect(drawer).not.toContainText('Debug')

  await expect(drawer.getByTestId('table-main-menu')).toBeInViewport()
  await expect(drawer.getByRole('link', { name: 'Scorebook' })).toBeInViewport()

  if (await botPanel.count() === 0) {
    await drawer.getByTestId('live-settings-section-match-toggle').click()
  }

  await expect(botPanel).toBeVisible()
  const settingsBotPickerTrigger = drawer.getByTestId('live-game-bot-picker-trigger')
  await expect(settingsBotPickerTrigger).toBeVisible()
  await expect(settingsBotPickerTrigger).toContainText('Heuristic')
  await expect(settingsBotPickerTrigger).not.toContainText('Balanced profile')

  await settingsBotPickerTrigger.click()
  await expect(page.getByTestId('live-game-bot-option-openai')).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Reload LLM Options' })).toHaveCount(0)
  await settingsBotPickerTrigger.click()

  await drawer.getByRole('button', { name: 'Settings', exact: true }).click()
  await drawer.getByTestId('live-settings-section-shortcuts-toggle').click()
  await expect(playbackPanel).toHaveCount(0)
  await expect(shortcutsPanel).toBeVisible()
  await expect(drawer.getByTestId('live-shortcuts-enabled-toggle')).toBeVisible()
})

test('deals French directly and lets settings and deck hold switch decks', async ({ page }) => {
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem('deck-picker-test-storage-cleared') === 'true') return
    window.localStorage.removeItem('truco-live-game-preferences-v1')
    window.localStorage.removeItem('truco-ui-settings-v1')
    window.sessionStorage.setItem('deck-picker-test-storage-cleared', 'true')
  })
  await mockStaticSession(page, buildHeroLeadReadySession())

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()
  await expectLiveMatchReady(page)

  await expect(page.getByTestId('first-run-deck-picker')).toHaveCount(0)
  await expect(page.locator('.hand.player-hand .fcard')).toHaveCount(3)

  const drawer = await openSettingsDrawer(page)
  await drawer.getByTestId('live-settings-section-deck-toggle').click()
  await expect(drawer.getByTestId('live-game-settings-deck-panel')).toBeVisible()
  await expect(drawer.getByTestId('deck-settings-french')).toHaveAttribute('aria-pressed', 'true')
  await drawer.getByTestId('deck-settings-spanish').click()
  await expect(page.locator('.hand.player-hand .spcard')).toHaveCount(3)
  await expect.poll(async () => page.evaluate(() => {
    const stored = window.localStorage.getItem('truco-live-game-preferences-v1')
    return stored ? JSON.parse(stored).deckSystem === 'spanish' : false
  })).toBe(true)
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()

  await page.reload()
  await expectLiveMatchReady(page)
  await expect(page.getByTestId('first-run-deck-picker')).toHaveCount(0)
  await expect(page.locator('.hand.player-hand .spcard')).toHaveCount(3)

  const deckSwitch = page.getByTestId('deck-longpress')
  const deckBox = await deckSwitch.boundingBox()
  if (!deckBox) throw new Error('Missing deck switch geometry.')

  const deckPeekTranslateY = async () => page.locator('.sg3-packet').evaluate((element) => {
    return parseFloat(getComputedStyle(element).translate.split(' ')[1]) || 0
  })

  await page.mouse.move(deckBox.x + deckBox.width / 2, deckBox.y + deckBox.height / 2)
  await expect.poll(deckPeekTranslateY).toBeGreaterThan(5)
  await page.mouse.down()
  await expect(page.locator('.sg2-press-ring')).toBeVisible()
  await page.mouse.move(24, 24)
  await page.waitForTimeout(620)
  await page.mouse.up()
  await expect(page.getByTestId('deck-switch-toast')).toContainText('French', { timeout: 3_000 })
  await expect(page.getByTestId('deck-switch-toast')).toHaveAttribute('data-previous-system', 'spanish')
  await expect(page.locator('.hand.player-hand .fcard')).toHaveCount(3)
  await expect(page.getByTestId('strength-guide-peek')).toBeVisible()
  await expect.poll(deckPeekTranslateY).toBeLessThan(2)
  await page.getByTestId('deck-switch-toast').getByRole('button', { name: 'undo' }).click()
  await expect(page.locator('.hand.player-hand .spcard')).toHaveCount(3)
})

test('strength guide keeps the full rank order and separates the four manilhas', async ({ page }, testInfo) => {
  const session = buildHeroLeadReadySession()
  session.state.current_hand!.state.turnup = { rank: 'A', suit: 'SPADES' }

  await mockStaticSession(page, session)
  await startMockedMatch(page)

  const peek = page.getByTestId('strength-guide-peek')
  await expect(peek).toBeVisible()
  await expect(page.getByTestId('strength-guide-panel')).toHaveCount(0)
  await expect(peek).toHaveAttribute('aria-expanded', 'false')
  await expect(peek.locator('.sg3-peek-fold')).toBeVisible()
  await testInfo.attach('strength-guide-v3-default-peek', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })

  await page.getByTestId('deck-longpress').click()
  const guide = page.getByTestId('strength-guide-panel')
  await expect(guide).toBeVisible()
  await expect(page.getByTestId('strength-guide-host')).toHaveAttribute('data-phase', 'open')
  await expect(peek).toBeHidden()
  await expect.poll(async () => guide.evaluate((element) => getComputedStyle(element).animationName)).toBe('none')
  const guideBox = await guide.boundingBox()
  if (!guideBox) throw new Error('Missing strength guide geometry.')
  expect(guideBox.x + guideBox.width / 2).toBeCloseTo(page.viewportSize()!.width / 2, 0)
  await expect(guide).toContainText('Card strength')
  await expect(guide).toContainText('turned A → manilha is 2')
  await expect(guide).toContainText('strongest')
  await expect(guide).toContainText('weakest')
  await expect(guide.locator('.sg3-mcard')).toHaveCount(4)
  await expect(guide.locator('.sg3-rcard.is-manilha')).toHaveText('2')
  await expect(guide.locator('.sg3-rcard-rank')).toHaveText(['4', '5', '6', '7', 'Q', 'J', 'K', 'A', '2', '3'])
  await expect(guide.locator('[data-held]')).toHaveCount(0)
  await expect(guide).not.toContainText('In your hand')
  await guide.screenshot({ path: testInfo.outputPath('guide.png') })
  const overflowingGuideElements = await guide.evaluate((element) => {
    const panel = element.getBoundingClientRect()
    const watched = Array.from(element.querySelectorAll(
      '.sg3-head-title, .sg3-head-sub, .sg3-rank-direction span, .sg3-rcard, .sg3-mcard',
    ))

    return watched
      .filter((child) => {
        const bounds = child.getBoundingClientRect()
        return bounds.left < panel.left - 1 || bounds.right > panel.right + 1
      })
      .map((child) => child.className)
  })
  expect(overflowingGuideElements).toEqual([])
  await testInfo.attach('strength-guide-v3-desktop', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })

  await guide.click({ position: { x: 20, y: 20 } })
  await expect(guide).toBeVisible()

  const guideHost = page.getByTestId('strength-guide-host')
  const guideHostBox = await guideHost.boundingBox()
  if (!guideHostBox) throw new Error('Missing strength guide host geometry.')
  await guideHost.click({ position: { x: 20, y: guideHostBox.height - 20 } })
  await expect(guide).toHaveCount(0)
  await page.getByTestId('deck-longpress').click()
  await expect(guide).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(guide).toHaveCount(0)
  await expect(peek).toBeVisible()
  await expect(peek).toHaveAttribute('aria-expanded', 'false')

  await page.keyboard.press('Tab')
  await expect(page.getByTestId('strength-guide-panel')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('strength-guide-panel')).toHaveCount(0)
  await expect(peek).toBeVisible()
  await testInfo.attach('strength-guide-v3-peek', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })

  await page.locator('.ft-deck-slot .deck-vira-card').click({ position: { x: 24, y: 42 } })
  await expect(page.getByTestId('strength-guide-panel')).toBeVisible()

  await page.getByTestId('strength-guide-panel').getByRole('button', { name: 'Close card strength guide' }).click()
  await expect(page.getByTestId('strength-guide-panel')).toHaveCount(0)

  await page.getByTestId('deck-longpress').click()
  await expect(page.getByTestId('strength-guide-panel')).toBeVisible()

  await page.getByTestId('strength-guide-panel').getByRole('button', { name: 'Close card strength guide' }).click()
  await expect(page.getByTestId('strength-guide-panel')).toHaveCount(0)

  await page.setViewportSize({ width: 430, height: 720 })
  await expect(page.getByTestId('strength-guide-panel')).toHaveCount(0)
  await expect(page.getByTestId('deck-longpress')).toBeVisible()
  await page.getByTestId('deck-longpress').click()
  await expect(page.getByTestId('strength-guide-overlay')).toBeVisible()
  await expect(page.getByTestId('strength-guide-panel')).toBeVisible()
  const mobileGuideBox = await page.getByTestId('strength-guide-panel').boundingBox()
  if (!mobileGuideBox) throw new Error('Missing mobile strength guide geometry.')
  expect(mobileGuideBox.x).toBeGreaterThanOrEqual(0)
  expect(mobileGuideBox.x + mobileGuideBox.width).toBeLessThanOrEqual(430)
  await page.getByTestId('strength-guide-overlay').click({ position: { x: 8, y: 8 } })
  await expect(page.getByTestId('strength-guide-panel')).toHaveCount(0)
})

for (const deckSystem of ['french', 'spanish']) {
  test(`strength guide promotes seven on the ${deckSystem} deck at every size`, async ({ page }, info) => {
    await page.addInitScript(deck => {
      localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({ deckSystem: deck }))
    }, deckSystem)
    const session = buildHeroLeadReadySession()
    session.state.current_hand!.state.turnup = { rank: '6', suit: 'SPADES' }
    await mockStaticSession(page, session)
    await startMockedMatch(page)
    await page.getByTestId('deck-longpress').click()
    const guide = page.getByTestId('strength-guide-panel')
    await expect(page.getByTestId('strength-guide-host')).toHaveAttribute('data-phase', 'open')
    await expect(guide.locator('.sg3-rcard.is-manilha')).toHaveText('7')
    await expect(guide.locator(deckSystem === 'spanish' ? '.sg3-mcard .spcard' : '.sg3-mcard .fcard')).toHaveCount(4)
    for (const [width, height] of [[1280, 820], [390, 844], [320, 568], [568, 320]]) {
      await page.setViewportSize({ width, height })
      await page.screenshot({ path: info.outputPath(`guide-${deckSystem}-${width}.png`), animations: 'disabled' })
      await expect(guide).toBeInViewport({ ratio: 0.99 })
      await expect(guide.locator('.sg3-mcard').last()).toBeInViewport({ ratio: 1 })
    }
  })
}

test('strength guide tab shortcut yields to an active user gameplay shortcut', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('truco-live-game-preferences-v1', JSON.stringify({
      shortcutsEnabled: true,
      shortcuts: {
        play_card_1: 'Tab',
        play_card_2: '2',
        play_card_3: '3',
        hide_card_1: 'A',
        hide_card_2: 'S',
        hide_card_3: 'D',
        raise_stake: 'Q',
        accept_raise: 'W',
        decline_raise: 'E',
        toggle_strength_guide: '',
      },
    }))
  })
  const session = buildHeroLeadReadySession()

  await mockStaticSession(page, session)
  const requestObserver = observeSessionActionRequests(page)

  try {
    await startMockedMatch(page)
    await page.getByTestId('deck-longpress').click()
    const guide = page.getByTestId('strength-guide-panel')
    await expect(guide).toBeVisible()

    await page.keyboard.press('Tab')

    await expectOnlyFaceUpPlayRequest(requestObserver.actionRequests, 'hero-1')
    await expect(guide).toBeVisible()
  } finally {
    requestObserver.dispose()
  }
})

test('settings drawer heuristic profile menu stays fully visible inside the expanded match section', async ({ page }) => {
  await page.setViewportSize({ width: 428, height: 430 })
  await mockStaticSession(page, buildWaitingTurnSession())
  await startMockedMatch(page)

  const drawer = await openSettingsDrawer(page)
  const botPanel = drawer.getByTestId('live-game-settings-bot-panel')
  if (await botPanel.count() === 0) {
    await drawer.getByTestId('live-settings-section-match-toggle').click()
  }

  const profileTrigger = drawer.getByTestId('live-game-bot-profile-trigger')
  await expect(profileTrigger).toBeVisible()
  await profileTrigger.click()
  await expect(drawer.getByTestId('live-game-bot-profile-menu')).toBeVisible()

  const geometry = await page.evaluate(() => {
    const drawer = document.querySelector('[data-testid="live-settings-drawer"]')
    const profileMenu = document.querySelector('[data-testid="live-game-bot-profile-menu"]')
    if (!(drawer instanceof HTMLElement) || !(profileMenu instanceof HTMLElement)) {
      throw new Error('Missing settings drawer menu geometry targets.')
    }

    const drawerRect = drawer.getBoundingClientRect()
    const menuRect = profileMenu.getBoundingClientRect()

    return {
      drawerBottom: drawerRect.bottom,
      drawerTop: drawerRect.top,
      menuBottom: menuRect.bottom,
      menuTop: menuRect.top,
    }
  })

  const geometryTolerance = 3
  expect(geometry.menuTop).toBeGreaterThanOrEqual(geometry.drawerTop - geometryTolerance)
  expect(geometry.menuBottom).toBeLessThanOrEqual(geometry.drawerBottom + geometryTolerance)
})

test('live arena does not expose coach or lab controls while the lab is unavailable', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  await mockStaticSession(page, buildWaitingTurnSession())
  await startMockedMatch(page)

  await expect(page.getByTestId('live-arena-coach-dock-trigger')).toHaveCount(0)
  await expect(page.getByTestId('live-arena-compact-coach-toggle')).toHaveCount(0)
  await expect(page.getByTestId('live-arena-coach-dock')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Analyze Spot' })).toHaveCount(0)
})

test('dragging to the table, another card or back to the start never plays or reorders', async ({ page }) => {
  await mockStaticSession(page, buildHeroLeadReadySession())
  await startMockedMatch(page)
  await waitForHeroTurn(page)
  const requests = observeSessionActionRequests(page)
  const cards = page.locator('.hand.player-hand .card')
  const first = cards.first()
  await expect(first).toHaveCSS('cursor', 'pointer')
  const ids = () => cards.evaluateAll(cards => cards.map(card => card.getAttribute('data-card-id')))
  const original = await ids()
  await dragCardToSlot(page, first, page.getByTestId('hero-table-slot'))
  await dragCardToSlot(page, first, page.getByTestId('hero-hand-slot-2'))
  const box = (await first.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 120, y - 100, { steps: 8 })
  await expect(page.locator('.hand.is-reorder-active, .card.is-draggable, .is-drop-target')).toHaveCount(0)
  await page.mouse.move(x, y, { steps: 8 })
  await page.mouse.up()
  expect(await ids()).toEqual(original)
  expect(requests.actionRequests).toHaveLength(0)
  await first.click()
  await expectOnlyFaceUpPlayRequest(requests.actionRequests)
  requests.dispose()
})

test.describe('compact touch interactions', () => {
  test.use({ hasTouch: true })

  test('face down marks the real hand, keeps Fold and cancels without playing', async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await mockHideCardMatch(page)
    await startMockedMatch(page)
    await waitForHeroTurn(page)
    const control = page.getByTestId('face-down-control')
    const requests = observeSessionActionRequests(page)
    try {
      await control.getByRole('button', { name: 'Face down' }).tap()
      const card = page.getByRole('button', { name: 'Play Q♠ face down' })
      await expect(card).toBeVisible()
      await expect(control.getByRole('group')).toHaveCount(0)
      await expect(page.getByTestId('hero-hand-row')).toHaveAttribute('data-face-down-mode', 'true')
      await expect(page.locator('.td-rail-fold')).toBeEnabled()
      for (const [width, height] of [[390, 844], [1280, 820], [844, 390], [320, 568]]) {
        await page.setViewportSize({ width, height })
        await expect(page.locator('.td-rail-fold')).toBeInViewport({ ratio: 1 })
        await expect(page.locator('.ft-hide-prompt')).toBeInViewport({ ratio: 1 })
        await page.screenshot({ path: info.outputPath(`hidden-${width}.png`), animations: 'disabled' })
      }
      await control.getByRole('button', { name: 'Cancel' }).tap()
      await expect(card).toHaveCount(0)
      expect(requests.actionRequests).toHaveLength(0)
      const face = page.locator('.player-hand .card').first()
      await expect(face).toHaveAccessibleName('Play Q♠')
      await face.tap({ position: { x: 52, y: 18 } })
      await expectOnlyFaceUpPlayRequest(requests.actionRequests, 'hero-hide-1')
    } finally { requests.dispose() }
  })

  test('face down works by touch on the real hand with a tap or a pull', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockHideCardMatch(page)
    await startMockedMatch(page)
    await waitForHeroTurn(page)
    const card = page.getByTestId('hero-hand-slot-0').locator('.card')
    const touch = await page.context().newCDPSession(page)
    const requests = observeSessionActionRequests(page)
    try {
      const { x, y, width, height } = (await card.boundingBox())!
      const point = { x: x + width / 2, y: y + height / 2 }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, y: point.y + 58 }] })
      await expect(card).toHaveClass(/is-hide-armed/)
      await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
      await expect(card).toHaveClass(/is-face-up/)
      expect(requests.actionRequests).toHaveLength(0)
      await page.getByTestId('face-down-control').getByRole('button').tap()
      await card.tap()
      await expectOnlyHiddenPlayRequest(requests.actionRequests)
      expect(requests.actionRequests[0]?.cardId).toBe('hero-hide-1')
    } finally {
      requests.dispose()
      await touch.detach()
    }
  })

  test('compact hero can tap a card to play it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await mockActionSequenceMatch(page, {
      initialSession: buildHeroLeadReadySession(),
      actionSession: buildHeroLeadVillainResponseSession(),
      actionDelayMs: 900,
    })
    await startMockedMatch(page)
    await waitForHeroTurn(page)

    const requestObserver = observeSessionActionRequests(page)

    try {
      const heroHandCards = page.locator('.hand.player-hand .card')
      const firstHeroCard = heroHandCards.first()
      const cardGeometry = await page.evaluate(() => {
        const rects = (selector: string) => (
          Array.from(document.querySelectorAll(selector)).map((element) => {
            const style = window.getComputedStyle(element)
            return {
              width: Number.parseFloat(style.width),
              height: Number.parseFloat(style.height),
            }
          })
        )

        return {
          hero: rects('.ft-hero-hand .hand.player-hand .card'),
          villain: rects('.ft-villain-hand .hand.opponent-hand .card'),
        }
      })

      expect(cardGeometry.hero).toHaveLength(3)
      expect(cardGeometry.villain).toHaveLength(3)
      for (const rect of cardGeometry.hero) {
        expect(rect.width).toBeLessThanOrEqual(77)
        expect(rect.height).toBeLessThanOrEqual(115)
      }
      for (const rect of cardGeometry.villain) {
        expect(rect.width).toBeLessThanOrEqual(55)
        expect(rect.height).toBeLessThanOrEqual(82)
      }
      await page.locator('.ft-root').screenshot({
        path: testInfo.outputPath('farol-compact-smaller-hand-cards.png'),
      })

      await expect(firstHeroCard).not.toHaveClass(/is-draggable/)
      await firstHeroCard.scrollIntoViewIfNeeded()
      await firstHeroCard.tap()

      await expectOnlyFaceUpPlayRequest(requestObserver.actionRequests)
      await expectPendingAnnouncement(page)
      await heroHandCards.first().tap()
      await page.screenshot({ path: testInfo.outputPath('compact-pending-move.png') })
      await expect(heroHandCards).toHaveCount(2)
      await expect(activeOpponentTableSlot(page).locator('.card:not(.placeholder)')).toBeVisible()
      expect(requestObserver.actionRequests).toHaveLength(1)
    } finally {
      requestObserver.dispose()
    }
  })

  test('a touch swipe cannot reorder cards or play a card', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await mockStaticSession(page, buildHeroLeadReadySession())
    await startMockedMatch(page)
    await waitForHeroTurn(page)
    const requests = observeSessionActionRequests(page)
    const cards = page.locator('.hand.player-hand .card')
    const first = cards.first()
    for (const target of [cards.last(), page.getByTestId('hero-table-slot')]) {
      const from = (await first.boundingBox())!
      const to = (await target.boundingBox())!
      const touch = await page.context().newCDPSession(page)
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x + from.width / 2, y: from.y + from.height / 2 }] })
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: to.x + to.width / 2, y: to.y + to.height / 2 }] })
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await touch.detach()
    }
    expect(await cards.evaluateAll(cards => cards.map(card => card.getAttribute('data-card-id')))).toEqual(['hero-1', 'hero-2', 'hero-3'])
    expect(requests.actionRequests).toHaveLength(0)
    requests.dispose()
  })

  test('compact upward card drag does not submit a face-down play', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await mockStaticSession(page, buildHeroLeadReadySession())
    await startMockedMatch(page)
    await waitForHeroTurn(page)

    const requestObserver = observeSessionActionRequests(page)

    try {
      const heroHand = page.locator('.hand.player-hand')
      const firstHeroCard = page.getByTestId('hero-hand-slot-0').locator('.card')
      const cardBox = await firstHeroCard.boundingBox()
      if (!cardBox) throw new Error('Missing compact face-down drag geometry.')

      await expect(firstHeroCard).not.toHaveClass(/is-draggable/)
      await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
      await page.mouse.down()
      await page.waitForTimeout(50)
      await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y - 48, { steps: 12 })
      await page.mouse.up()

      await expect.poll(() => requestObserver.actionRequests.length).toBe(0)
      await expect.poll(async () => heroHand.locator('.card').evaluateAll((cards) => (
        cards.map((card) => card.getAttribute('data-card-id'))
      ))).toEqual(['hero-1', 'hero-2', 'hero-3'])
    } finally {
      requestObserver.dispose()
    }
  })
})

test('dragging a hero card away leaves it in hand', async ({ page }) => {
  await page.goto('/')
  await ensureLauncherReady(page)
  // Keep the real hosted match, but give the player the opening lead.
  await page.getByTestId('live-game-launcher-dealer-trigger').click()
  await page.getByTestId('live-game-launcher-dealer-option-1').click()
  await page.getByRole('button', { name: 'Start Match' }).click()

  const heroHandCards = page.locator('.hand.player-hand .card')
  await expect(page.locator('.hand.player-hand .card.is-playable')).toHaveCount(3, { timeout: 12_000 })
  const cardIds = () => heroHandCards.evaluateAll(cards => cards.map(card => card.getAttribute('data-card-id')))
  const before = await cardIds()
  const requests = observeSessionActionRequests(page)
  const heroTableSlot = page.getByTestId('hero-table-slot')
  const firstHeroCard = heroHandCards.first()
  await firstHeroCard.scrollIntoViewIfNeeded()
  const firstCardBox = await firstHeroCard.boundingBox()
  if (!firstCardBox) throw new Error('Missing hero card box.')

  await dragBetweenLocators(
    page,
    firstHeroCard,
    firstCardBox.x - 140,
    firstCardBox.y + (firstCardBox.height / 2) + 44,
  )

  await expect(heroHandCards).toHaveCount(3)
  await expect(heroTableSlot.locator('.hero-slot-placeholder')).toHaveCount(1)
  expect(await cardIds()).toEqual(before)
  expect(requests.actionRequests).toHaveLength(0)
  requests.dispose()
})

test('inactive hero cards tone down while the empty hero slot stays neutral', async ({ page }) => {
  await mockWaitingTurnMatch(page)
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await expect(page.locator('.table-status')).toContainText('Their turn')

  const inactiveHeroCard = page.locator('.hand.player-hand .card').first()
  const heroTableSlot = page.getByTestId('hero-table-slot')
  const heroPlaceholder = heroTableSlot.locator('.hero-slot-placeholder')

  await expect(page.locator('.hand.player-hand .card')).toHaveCount(3)
  await expect(inactiveHeroCard).toHaveClass(/is-inactive/)
  await expect(inactiveHeroCard).not.toHaveClass(/is-draggable/)
  await expect(inactiveHeroCard).toHaveCSS('cursor', 'default')
  await expect(page.getByTestId('face-down-control')).toHaveCount(0)

  const restingShadow = await inactiveHeroCard.evaluate((element) => getComputedStyle(element).boxShadow)
  await inactiveHeroCard.hover()
  const hoveredShadow = await inactiveHeroCard.evaluate((element) => getComputedStyle(element).boxShadow)
  expect(hoveredShadow).toBe(restingShadow)

  await expect(heroTableSlot).not.toHaveClass(/is-target-slot/)
  await expect(heroTableSlot).not.toHaveClass(/is-drop-target/)
  await expect(heroPlaceholder).toHaveClass(/hero-slot-placeholder/)
})

test('face-down mode stages and unstages cards when play-on-hide is off', async ({ page }) => {
  await mockHideCardMatch(page)
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await waitForHeroTurn(page)

  await openSettingsDrawer(page)
  const immediateHideToggle = page.getByTestId('live-hide-card-plays-immediately-toggle')
  await immediateHideToggle.click()
  await expect(immediateHideToggle).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('live-settings-drawer')).toBeHidden()

  const heroCardShell = page.locator('.hand.player-hand .card-shell').first()
  const heroCard = heroCardShell.locator('.card')
  const secondHeroCardShell = page.locator('.hand.player-hand .card-shell').nth(1)
  const secondHeroCard = secondHeroCardShell.locator('.card')
  const heroTableSlot = page.getByTestId('hero-table-slot')

  const requestObserver = observeSessionActionRequests(page)

  try {
    await chooseHiddenCard(page, 0)

    await expect(heroCard).toHaveClass(/is-face-down/)
    await expect(page.locator('.hand.player-hand .card')).toHaveCount(3)
    await expect(heroTableSlot).not.toHaveClass(/is-target-slot/)
    await expect(heroTableSlot).not.toHaveClass(/is-drop-target/)
    await expect.poll(() => requestObserver.actionRequests.length).toBe(0)

    await chooseHiddenCard(page, 1)

    await expect(secondHeroCard).toHaveClass(/is-face-down/)
    await expect(heroCard).toHaveClass(/is-face-down/)
    await expect(page.locator('.hand.player-hand .card.is-face-down')).toHaveCount(2)
    await expect.poll(() => requestObserver.actionRequests.length).toBe(0)

    await chooseHiddenCard(page, 0)

    await expect(heroCard).toHaveClass(/is-face-up/)
    await expect(secondHeroCard).toHaveClass(/is-face-down/)
    await expect.poll(() => requestObserver.actionRequests.length).toBe(0)

    await chooseHiddenCard(page, 0)
    await expect(heroCard).toHaveClass(/is-face-down/)

    await heroCard.click()

    await expect(heroTableSlot.locator('.card.is-face-down')).toHaveCount(1)
    await expect(page.locator('.hand.player-hand .card')).toHaveCount(2)
    await expect(page.locator('.hand.player-hand .card.is-face-down')).toHaveCount(1)
    await expectOnlyHiddenPlayRequest(requestObserver.actionRequests)

    await page.reload()

    const reloadedHeroTraceCard = page.locator('.ft-hero-trace-card .card.hero-hidden.is-face-down').first()
    await expect(reloadedHeroTraceCard).toBeVisible({ timeout: 12_000 })
    await expect(reloadedHeroTraceCard.locator('.fcard-back')).toBeVisible()
    await expectOnlyHiddenPlayRequest(requestObserver.actionRequests)
  } finally {
    requestObserver.dispose()
  }
})

test('right-click hide defaults to an immediate hidden play instead of a face-up play', async ({ page }) => {
  await mockHideCardMatch(page)
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await waitForHeroTurn(page)

  const heroCardShell = page.locator('.hand.player-hand .card-shell').first()
  const heroCard = heroCardShell.locator('.card')
  const heroTableSlot = page.getByTestId('hero-table-slot')
  const requestObserver = observeSessionActionRequests(page)

  try {
    await heroCard.click({ button: 'right' })

    await expect(heroTableSlot.locator('.card.is-face-down')).toHaveCount(1)
    await expectOnlyHiddenPlayRequest(requestObserver.actionRequests)
    await expect(page.locator('.hand.player-hand .card')).toHaveCount(2)
  } finally {
    requestObserver.dispose()
  }
})

test('face-down mode applies to the card keys and Escape cancels it', async ({ page }) => {
  await mockHideCardMatch(page)
  await startMockedMatch(page)
  await waitForHeroTurn(page)
  const button = page.getByTestId('face-down-control').getByRole('button')
  const requests = observeSessionActionRequests(page)
  try {
    await button.click()
    await page.keyboard.press('Escape')
    await expect(button).toHaveAttribute('aria-pressed', 'false')
    await button.click()
    await page.keyboard.press('1')
    await expectOnlyHiddenPlayRequest(requests.actionRequests)
    expect(requests.actionRequests[0]?.cardId).toBe('hero-hide-1')
  } finally { requests.dispose() }
})

test('pulling a card down previews it, sliding back cancels and releasing commits once', async ({ page }) => {
  await mockHideCardMatch(page)
  await startMockedMatch(page)
  await waitForHeroTurn(page)
  const card = page.getByTestId('hero-hand-slot-0').locator('.card')
  const requests = observeSessionActionRequests(page)
  try {
    const { x, y, width, height } = (await card.boundingBox())!
    const move = (dy: number) => page.mouse.move(x + width / 2, y + height / 2 + dy, { steps: 6 })
    await move(0)
    await page.mouse.down()
    await move(56)
    await expect(card).toHaveClass(/is-hide-armed/)
    await move(0)
    await page.mouse.up()
    await expect(card).toHaveClass(/is-face-up/)
    expect(requests.actionRequests).toHaveLength(0)
    await page.mouse.down()
    await move(56)
    await page.mouse.up()
    await expectOnlyHiddenPlayRequest(requests.actionRequests)
    expect(requests.actionRequests[0]?.cardId).toBe('hero-hide-1')
  } finally { requests.dispose() }
})

test('play-on-hide defaults on and plays the actual card face down', async ({ page }) => {
  await mockHideCardMatch(page)
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await waitForHeroTurn(page)

  await openSettingsDrawer(page)
  const immediateHideToggle = page.getByTestId('live-hide-card-plays-immediately-toggle')
  await expect(immediateHideToggle).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('live-settings-drawer')).toBeHidden()

  const persistedImmediateHideState = await page.evaluate(() => {
    const stored = window.localStorage.getItem('truco-live-game-preferences-v1')
    return stored ? JSON.parse(stored).hideCardPlaysImmediately : null
  })

  expect(persistedImmediateHideState).toBe(true)

  const heroTableSlot = page.getByTestId('hero-table-slot')
  const requestObserver = observeSessionActionRequests(page)

  try {
    await chooseHiddenCard(page, 0)

    await expect(heroTableSlot.locator('.card.is-face-down')).toHaveCount(1)
    await expect(page.locator('.hand.player-hand .card')).toHaveCount(2)
    await expectOnlyHiddenPlayRequest(requestObserver.actionRequests)
  } finally {
    requestObserver.dispose()
  }
})

test('Farol scorepad stays stable when the dealer changes', async ({ page }) => {
  await mockStaticSession(page, buildWaitingTurnSession({ dealer: 0 }))
  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await expect(page.locator('.live-arena__board')).toBeVisible()
  await expect(page.getByTestId('farol-scorepad')).toBeVisible()
  const heroDealerScorepadBox = await page.getByTestId('farol-scorepad').boundingBox()
  const heroDealerHeroScoreBox = await page.getByTestId('score-row-hero').boundingBox()
  const heroDealerVillainScoreBox = await page.getByTestId('score-row-villain').boundingBox()
  if (!heroDealerScorepadBox || !heroDealerHeroScoreBox || !heroDealerVillainScoreBox) {
    throw new Error('Missing Farol scorepad geometry.')
  }

  await page.unroute('**/api/game/session')
  await page.unroute('**/api/game/session/mock-waiting-turn-match{,/resume}')
  await page.unroute('**/api/game/session/mock-waiting-turn-match/actions')
  await page.unroute('**/api/game/session/mock-waiting-turn-match/start-hand')
  await mockStaticSession(page, buildWaitingTurnSession({ dealer: 1 }))

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()
  await confirmHeuristicReplacement(page)

  await expect(page.locator('.live-arena__board')).toBeVisible()
  const villainDealerScorepadBox = await page.getByTestId('farol-scorepad').boundingBox()
  const villainDealerHeroScoreBox = await page.getByTestId('score-row-hero').boundingBox()
  const villainDealerVillainScoreBox = await page.getByTestId('score-row-villain').boundingBox()
  if (!villainDealerScorepadBox || !villainDealerHeroScoreBox || !villainDealerVillainScoreBox) {
    throw new Error('Missing Farol scorepad geometry after dealer swap.')
  }

  expect(Math.abs(heroDealerScorepadBox.width - villainDealerScorepadBox.width)).toBeLessThan(1)
  expect(Math.abs(heroDealerScorepadBox.height - villainDealerScorepadBox.height)).toBeLessThan(1)
  expect(Math.abs(heroDealerHeroScoreBox.height - villainDealerHeroScoreBox.height)).toBeLessThan(1)
  expect(Math.abs(heroDealerVillainScoreBox.height - villainDealerVillainScoreBox.height)).toBeLessThan(1)
})

test('responsive Farol arena geometry stays proportionate on a tall desktop viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1452, height: 1120 })
  await mockStaticSession(page, buildHideCardReadySession())
  await startMockedMatch(page)
  await expect(page.locator('.ft-deck-slot .deck-vira')).toHaveCount(1)
  await expect(page.locator('.ft-played-round-active .ft-played-empty').first()).toBeVisible()

  const geometry = await page.evaluate(() => {
    const board = document.querySelector('.live-arena__board')
    const table = document.querySelector('.ft-root')
    const played = document.querySelector('.ft-played')
    const activeRound = document.querySelector('.ft-played-round-active')
    const heroSlot = document.querySelector('.ft-played-round-active .current-player-card')
    const villainSlot = document.querySelector('.ft-played-round-active .current-opponent-card')
    const villainHand = document.querySelector('.ft-villain-hand .live-arena__player-hand-wrap')
    const heroHand = document.querySelector('.ft-hero-hand .live-arena__player-hand-wrap')
    const scorepad = document.querySelector('.ft-scorepad-slot .scorepad')
    const stake = document.querySelector('[data-testid="live-stake-indicator"]')
    const deck = document.querySelector('.ft-deck-slot')
    const rail = document.querySelector('.td-rail')

    if (!board || !table || !played || !activeRound || !heroSlot || !villainSlot || !villainHand || !heroHand || !scorepad || !stake || !deck || !rail) {
      throw new Error('Missing Farol arena geometry target.')
    }

    const toRect = (element: Element) => {
      const rect = element.getBoundingClientRect()
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      }
    }

    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      board: toRect(board),
      table: toRect(table),
      played: toRect(played),
      activeRound: toRect(activeRound),
      heroSlot: toRect(heroSlot),
      villainSlot: toRect(villainSlot),
      villainHand: toRect(villainHand),
      heroHand: toRect(heroHand),
      scorepad: toRect(scorepad),
      stake: toRect(stake),
      deck: toRect(deck),
      rail: toRect(rail),
    }
  })

  expect(geometry.table.width).toBeLessThanOrEqual(geometry.board.width + 1)
  expect(geometry.table.height / geometry.viewportHeight).toBeGreaterThan(0.55)
  expect(geometry.played.left).toBeGreaterThanOrEqual(geometry.table.left)
  expect(geometry.played.right).toBeLessThanOrEqual(geometry.table.right)
  expect(geometry.villainHand.left).toBeGreaterThanOrEqual(geometry.table.left)
  expect(geometry.villainHand.right).toBeLessThanOrEqual(geometry.table.right)
  expect(geometry.heroHand.left).toBeGreaterThanOrEqual(geometry.table.left)
  expect(geometry.heroHand.right).toBeLessThanOrEqual(geometry.table.right)
  expect(geometry.scorepad.left).toBeGreaterThanOrEqual(geometry.table.left)
  expect(geometry.scorepad.top).toBeGreaterThanOrEqual(geometry.table.top)
  expect(geometry.deck.top).toBeGreaterThanOrEqual(geometry.villainHand.bottom + 32)
  expect(geometry.rail.bottom).toBeLessThanOrEqual(geometry.table.bottom + 1)

  const tableCenterX = geometry.table.left + (geometry.table.width / 2)
  const heroSlotCenterX = geometry.heroSlot.left + (geometry.heroSlot.width / 2)
  const villainSlotCenterX = geometry.villainSlot.left + (geometry.villainSlot.width / 2)
  const stakeCenterX = geometry.stake.left + (geometry.stake.width / 2)

  expect(Math.abs(heroSlotCenterX - tableCenterX)).toBeLessThanOrEqual(180)
  expect(Math.abs(villainSlotCenterX - tableCenterX)).toBeLessThanOrEqual(180)
  expect(Math.abs(stakeCenterX - tableCenterX)).toBeLessThanOrEqual(2)
})

test('responsive Farol arena keeps active slots inside the tabletop on a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await mockStaticSession(page, buildHideCardReadySession())
  await startMockedMatch(page)

  const geometry = await page.evaluate(() => {
    const board = document.querySelector('.live-arena__board')
    const table = document.querySelector('.ft-root')
    const heroSlot = document.querySelector('.ft-played-round-active .current-player-card')
    const villainSlot = document.querySelector('.ft-played-round-active .current-opponent-card')
    const scoreRail = document.querySelector('[data-testid="farol-score-rail"]')
    const scorepad = document.querySelector('.ft-scorepad-slot .scorepad')
    const deck = document.querySelector('.ft-deck-slot')
    const heroHand = document.querySelector('.ft-hero-hand .live-arena__player-hand-wrap')

    if (!board || !table || !heroSlot || !villainSlot || !scoreRail || !deck || !heroHand) {
      throw new Error('Missing mobile Farol arena geometry target.')
    }

    const toRect = (element: Element) => {
      const rect = element.getBoundingClientRect()
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      }
    }

    return {
      board: toRect(board),
      table: toRect(table),
      heroSlot: toRect(heroSlot),
      villainSlot: toRect(villainSlot),
      scoreRail: toRect(scoreRail),
      deck: toRect(deck),
      heroHand: toRect(heroHand),
      scorepadVisible: scorepad != null && window.getComputedStyle(scorepad).display !== 'none',
    }
  })

  expect(geometry.scorepadVisible).toBe(false)
  expect(geometry.scoreRail.left).toBeGreaterThanOrEqual(geometry.board.left - 1)
  expect(geometry.scoreRail.right).toBeLessThanOrEqual(geometry.board.right + 1)
  expect(geometry.scoreRail.top).toBeGreaterThanOrEqual(geometry.board.top - 1)
  expect(geometry.villainSlot.left).toBeGreaterThanOrEqual(geometry.table.left)
  expect(geometry.villainSlot.right).toBeLessThanOrEqual(geometry.table.right)
  expect(geometry.heroSlot.left).toBeGreaterThanOrEqual(geometry.table.left)
  expect(geometry.heroSlot.right).toBeLessThanOrEqual(geometry.table.right)
  expect(geometry.heroSlot.bottom).toBeLessThanOrEqual(geometry.table.bottom)
  expect(geometry.deck.bottom).toBeLessThanOrEqual(geometry.heroHand.top - 8)
})

test('compact iPhone mini keeps third-round deck and table peg clear of played cards', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await mockStaticSession(page, buildOpponentThirdCardPlayedSession())
  await startMockedMatch(page)
  await expect(activeOpponentTableSlot(page).locator('.card')).toBeVisible()
  await expect(page.locator('.ft-played-slot .card')).toHaveCount(5)
  await waitForMotionOverlaysToSettle(page)
  await waitForFarolIntroToSettle(page)

  const geometry = await page.evaluate(() => {
    const rect = (element: Element | null) => {
      if (!element) return null
      const box = element.getBoundingClientRect()
      return {
        x: box.left,
        y: box.top,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        left: box.left,
        width: box.width,
        height: box.height,
      }
    }

    return {
      deck: rect(document.querySelector('.ft-deck-slot')),
      stake: rect(document.querySelector('[data-testid="live-stake-indicator"]')),
      heroHand: rect(document.querySelector('.ft-hero-hand .live-arena__player-hand-wrap')),
      villainHand: rect(document.querySelector('.ft-villain-hand .live-arena__player-hand-wrap')),
      playedCards: Array.from(document.querySelectorAll('.ft-played-slot .card')).map(rect),
    }
  })

  expect(geometry.deck).not.toBeNull()
  expect(geometry.stake).not.toBeNull()
  expect(geometry.heroHand).not.toBeNull()
  expect(geometry.villainHand).not.toBeNull()
  expect(geometry.playedCards.length).toBeGreaterThan(0)

  expect(geometry.deck!.left).toBeGreaterThanOrEqual(geometry.villainHand!.right - 6)

  for (const playedCard of geometry.playedCards) {
    expect(playedCard).not.toBeNull()
    expect(boxesOverlap(geometry.deck!, playedCard!)).toBe(false)
    expect(boxesOverlap(geometry.stake!, playedCard!)).toBe(false)
  }

  expect(geometry.stake!.bottom).toBeLessThanOrEqual(geometry.heroHand!.top - 8)

  for (const [width, height] of [[320, 568], [375, 667], [390, 640], [360, 730], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(async () => {
      const pegBox = await page.locator('.ft-stake .peg').boundingBox()
      const deckBox = await page.locator('.ft-deck-slot').boundingBox()
      const cards = await page.locator('.ft-played-slot .card, .ft-hero-hand .card').all()
      const cardBoxes = await Promise.all(cards.map(card => card.boundingBox()))
      return Boolean(pegBox && deckBox && cardBoxes.every(box => !box || (!boxesOverlap(pegBox, box) && !boxesOverlap(deckBox, box))))
    }).toBe(true)
    await page.screenshot({ animations: 'disabled', path: info.outputPath(`third-round-${height}.png`) })
  }
})

for (const target of [
  { name: 'iPhone SE', viewport: { width: 375, height: 667 } },
  { name: 'iPad Mini', viewport: { width: 768, height: 1024 } },
]) {
  test(`live arena avoids horizontal overflow on ${target.name}`, async ({ page }) => {
    await page.setViewportSize(target.viewport)
    await mockStaticSession(page, buildWaitingTurnSession())
    await startMockedMatch(page)

    const layout = await page.evaluate(() => {
      const select = (selector: string) => document.querySelector(selector)
      const toRect = (element: Element | null) => {
        if (!element) return null
        const style = window.getComputedStyle(element)
        if (style.display === 'none' || style.visibility === 'hidden') {
          return null
        }
        const rect = element.getBoundingClientRect()
        return {
          left: rect.left,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        }
      }

      return {
        viewportWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        scorepad: toRect(select('.ft-scorepad-slot .scorepad')),
        scoreRail: toRect(select('[data-testid="farol-score-rail"]')),
        villainHand: toRect(select('.ft-villain-hand .live-arena__player-hand-wrap')),
        heroHand: toRect(select('.ft-hero-hand .live-arena__player-hand-wrap')),
        decisionBar: toRect(select('.td-rail')),
      }
    })

    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.viewportWidth + 1)
    const scoreChrome = layout.scorepad ?? layout.scoreRail
    expect(scoreChrome).not.toBeNull()
    expect(layout.villainHand).not.toBeNull()
    expect(layout.heroHand).not.toBeNull()
    expect(layout.decisionBar).not.toBeNull()

    expect(scoreChrome!.right).toBeLessThanOrEqual(layout.viewportWidth + 1)
    expect(layout.villainHand!.right).toBeLessThanOrEqual(layout.viewportWidth + 1)
    expect(layout.heroHand!.right).toBeLessThanOrEqual(layout.viewportWidth + 1)
    expect(layout.decisionBar!.right).toBeLessThanOrEqual(layout.viewportWidth + 1)
  })
}

test('compact iPhone SE keeps Farol controls in bounds without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await mockStaticSession(page, buildWaitingTurnSession({ dealer: 0 }))
  await startMockedMatch(page)

  const layout = await page.evaluate(() => {
    const select = (selector: string) => document.querySelector(selector)
    const toRect = (element: Element | null) => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      }
    }

    return {
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
      table: toRect(select('.ft-root')),
      tableHeroSlot: toRect(select('.ft-played-round-active .current-player-card')),
      stake: toRect(select('[data-testid="live-stake-indicator"]')),
      decision: toRect(select('.td-rail')),
      villainHand: toRect(select('.ft-villain-hand .live-arena__player-hand-wrap')),
      heroHand: toRect(select('.ft-hero-hand .live-arena__player-hand-wrap')),
      deck: toRect(select('.ft-deck-slot')),
      scorepad: toRect(select('.ft-scorepad-slot .scorepad')),
      scoreRail: toRect(select('[data-testid="farol-score-rail"]')),
    }
  })

  expect(layout.table).not.toBeNull()
  expect(layout.tableHeroSlot).not.toBeNull()
  expect(layout.stake).not.toBeNull()
  expect(layout.decision).not.toBeNull()
  expect(layout.villainHand).not.toBeNull()
  expect(layout.heroHand).not.toBeNull()
  expect(layout.deck).not.toBeNull()
  const scoreChrome = layout.scorepad ?? layout.scoreRail
  expect(scoreChrome).not.toBeNull()

  expect(layout.villainHand!.top).toBeGreaterThanOrEqual(0)
  for (const rect of [scoreChrome, layout.villainHand, layout.heroHand, layout.stake, layout.decision]) {
    expect(rect!.left).toBeGreaterThanOrEqual(-1)
    expect(rect!.right).toBeLessThanOrEqual(layout.viewportWidth + 1)
  }
  expect(layout.decision!.bottom).toBeLessThanOrEqual(layout.table!.bottom + 1)
  expect(layout.tableHeroSlot!.bottom).toBeLessThanOrEqual(layout.table!.bottom)
  expect(layout.deck!.bottom).toBeLessThanOrEqual(layout.heroHand!.top - 8)
})

test('compact iPhone SE keeps hero played card clear and lifts the hand above the rail', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await mockStaticSession(page, buildHeroPlayedWithVisibleHandSession())
  await startMockedMatch(page)
  await waitForMotionOverlaysToSettle(page)
  await waitForFarolIntroToSettle(page)

  const geometry = await page.evaluate(() => {
    const q = (selector: string) => document.querySelector(selector)
    const rect = (element: Element | null) => {
      if (!element) return null
      const box = element.getBoundingClientRect()
      return {
        x: box.left,
        y: box.top,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        left: box.left,
        width: box.width,
        height: box.height,
      }
    }

    return {
      decisionRail: rect(q('.td-rail')),
      heroTableCard: rect(q('.ft-played-round-active .current-player-card .card')),
      heroHand: rect(q('.ft-hero-hand')),
      stake: rect(q('[data-testid="live-stake-indicator"]')),
      heroHandCards: Array.from(document.querySelectorAll('.ft-hero-hand .hand.player-hand .card')).map(rect),
      markerCenters: Array.from(document.querySelectorAll('.ft-played-round')).map((round) => {
        const marker = round.querySelector('.ft-played-marker')
        const pair = round.querySelector('.ft-played-pair')
        const markerRect = rect(marker)
        const pairRect = rect(pair)
        if (!markerRect || !pairRect) return null

        return {
          markerY: markerRect.top + (markerRect.height / 2),
          pairY: pairRect.top + (pairRect.height / 2),
        }
      }),
      stack: {
        heroHandZ: Number.parseInt(window.getComputedStyle(q('.ft-hero-hand')!).zIndex, 10),
        stakeZ: Number.parseInt(window.getComputedStyle(q('[data-testid="live-stake-indicator"]')!).zIndex, 10),
      },
    }
  })

  expect(geometry.decisionRail).not.toBeNull()
  expect(geometry.heroTableCard).not.toBeNull()
  expect(geometry.heroHand).not.toBeNull()
  expect(geometry.stake).not.toBeNull()
  expect(geometry.heroHandCards.length).toBeGreaterThan(0)

  const heroHandTop = Math.min(...geometry.heroHandCards.map((card) => card!.top))

  expect(geometry.heroTableCard!.bottom).toBeLessThanOrEqual(heroHandTop - 8)
  expect(geometry.stack.stakeZ).toBeGreaterThan(geometry.stack.heroHandZ)

  for (const heroHandCard of geometry.heroHandCards) {
    expect(boxesOverlap(geometry.heroTableCard!, heroHandCard!)).toBe(false)
    expect(heroHandCard!.bottom).toBeLessThanOrEqual(geometry.decisionRail!.top - 2)
  }

  for (const markerCenter of geometry.markerCenters) {
    expect(markerCenter).not.toBeNull()
    expect(Math.abs(markerCenter!.markerY - markerCenter!.pairY)).toBeLessThanOrEqual(2)
  }

  await page.locator('.ft-root').screenshot({
    path: testInfo.outputPath('farol-compact-played-cards-clear-hero-hand.png'),
  })
})

test('compact iPhone SE keeps villain played card close to the villain hand', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await mockVisibleOpponentCurrentRoundMatch(page)
  await startMockedMatch(page)
  await waitForMotionOverlaysToSettle(page)
  await waitForFarolIntroToSettle(page)
  const villainTableCard = activeOpponentTableSlot(page).locator('.card:not(.placeholder)')
  await expect(villainTableCard).toHaveCount(1)

  const geometry = await page.evaluate(() => {
    const q = (selector: string) => document.querySelector(selector)
    const rect = (element: Element | null) => {
      if (!element) return null
      const box = element.getBoundingClientRect()
      return {
        top: box.top,
        bottom: box.bottom,
      }
    }

    return {
      villainTableCard: rect(q('.ft-played-round-active .current-opponent-card .card:not(.placeholder)')),
      villainHand: rect(q('.ft-villain-hand .live-arena__player-hand-wrap')),
    }
  })

  expect(geometry.villainTableCard).not.toBeNull()
  expect(geometry.villainHand).not.toBeNull()

  const villainGap = geometry.villainTableCard!.top - geometry.villainHand!.bottom
  expect(villainGap).toBeGreaterThanOrEqual(8)
  expect(villainGap).toBeLessThanOrEqual(48)
})

test('compact iPhone SE keeps villain-led Farol slots and trace cards inside their round columns', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await mockVisibleOpponentCurrentRoundMatch(page)
  await startMockedMatch(page)

  const geometry = await page.evaluate(() => {
    const q = (selector: string) => document.querySelector(selector)
    const rect = (element: Element | null) => {
      if (!element) return null
      const box = element.getBoundingClientRect()
      return {
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        left: box.left,
        width: box.width,
        height: box.height,
      }
    }

    const firstRound = document.querySelector('.ft-played-round')
    const traceCards = firstRound?.querySelectorAll('.ft-played-slot .card')

    return {
      viewportHeight: window.innerHeight,
      scrollHeight: document.documentElement.scrollHeight,
      table: rect(q('.ft-root')),
      played: rect(q('.ft-played')),
      stage: rect(q('.ft-played-round-active .ft-played-pair')),
      villainSlot: rect(q('.ft-played-round-active .current-opponent-card')),
      heroSlot: rect(q('.ft-played-round-active .current-player-card')),
      firstRound: rect(firstRound),
      firstRoundTopCard: rect(traceCards?.[0] ?? null),
      firstRoundBottomCard: rect(traceCards?.[1] ?? null),
    }
  })

  expect(geometry.table).not.toBeNull()
  expect(geometry.played).not.toBeNull()
  expect(geometry.stage).not.toBeNull()
  expect(geometry.villainSlot).not.toBeNull()
  expect(geometry.heroSlot).not.toBeNull()
  expect(geometry.firstRound).not.toBeNull()
  expect(geometry.firstRoundTopCard).not.toBeNull()
  expect(geometry.firstRoundBottomCard).not.toBeNull()

  expect(geometry.villainSlot!.top).toBeGreaterThanOrEqual(geometry.table!.top)
  expect(geometry.villainSlot!.bottom).toBeLessThanOrEqual(geometry.table!.bottom)
  expect(geometry.heroSlot!.bottom).toBeLessThanOrEqual(geometry.table!.bottom)

  for (const card of [geometry.firstRoundTopCard, geometry.firstRoundBottomCard]) {
    expect(card!.left).toBeGreaterThanOrEqual(geometry.table!.left - 4)
    expect(card!.right).toBeLessThanOrEqual(geometry.table!.right + 4)
    expect(card!.top).toBeGreaterThanOrEqual(geometry.table!.top - 4)
    expect(card!.bottom).toBeLessThanOrEqual(geometry.table!.bottom + 4)
  }
})

test('Farol scorepad keeps two-digit scores inside their paper cells', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockStaticSession(page, buildWaitingTurnSession({
    dealer: 0,
    score: { '0': 10, '1': 10 },
  }))
  await startMockedMatch(page)

  const geometry = await page.evaluate(() => {
    const heroCell = document.querySelector('[data-testid="score-row-hero"]')
    const villainCell = document.querySelector('[data-testid="score-row-villain"]')
    const heroScore = heroCell?.querySelector('.score-number')
    const villainScore = villainCell?.querySelector('.score-number')

    if (!heroCell || !villainCell || !heroScore || !villainScore) {
      throw new Error('Missing Farol scorepad geometry target.')
    }

    const rect = (element: Element) => {
      const box = element.getBoundingClientRect()
      return {
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        left: box.left,
      }
    }
    return {
      heroCell: rect(heroCell),
      villainCell: rect(villainCell),
      heroScore: rect(heroScore),
      villainScore: rect(villainScore),
    }
  })

  expect(geometry.heroScore.left).toBeGreaterThanOrEqual(geometry.heroCell.left)
  expect(geometry.heroScore.right).toBeLessThanOrEqual(geometry.heroCell.right)
  expect(geometry.villainScore.left).toBeGreaterThanOrEqual(geometry.villainCell.left)
  expect(geometry.villainScore.right).toBeLessThanOrEqual(geometry.villainCell.right)
})

test('Farol scorepad renders paper tally scores by default', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockStaticSession(page, buildWaitingTurnSession({
    score: { '0': 4, '1': 3 },
  }))
  await startMockedMatch(page)

  const heroScoreNumber = page.getByTestId('score-row-hero').locator('.score-number')
  const villainScoreNumber = page.getByTestId('score-row-villain').locator('.score-number')

  await expect(heroScoreNumber).toHaveAttribute('data-score-display-style', 'farol')
  await expect(villainScoreNumber).toHaveAttribute('data-score-display-style', 'farol')
  await expect(heroScoreNumber).toHaveText('4')
  await expect(villainScoreNumber).toHaveText('3')
  await expect(page.getByTestId('score-row-hero').locator('.tally-stroke')).toHaveCount(4)
  await expect(page.getByTestId('score-row-villain').locator('.tally-stroke')).toHaveCount(3)
  await expect(page.locator('.score-brass-inlay, .score-digital-display')).toHaveCount(0)
})

test('Farol scorepad ignores retired score display variants', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockStaticSession(page, buildWaitingTurnSession({
    score: { '0': 9, '1': 0 },
  }))

  for (const style of ['track', 'medallion', 'bars', 'chips']) {
    await page.goto(LIVE_GAME_TEST_URL, { waitUntil: 'domcontentloaded' })
    await setStoredScoreDisplayStyle(page, style)
    await startMockedMatch(page, style !== 'track')

    const heroRow = page.getByTestId('score-row-hero')
    await expect(heroRow.locator('.score-number')).toHaveAttribute('data-score-display-style', 'farol')
    await expect(heroRow.locator('.tally-group')).toHaveCount(2)
    await expect(page.locator('.score-peg-track, .score-medallion, .score-matchsticks, .score-chip-stack')).toHaveCount(0)
  }
})

test('Farol scorepad mirrors each side with separate tally cells', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockStaticSession(page, buildWaitingTurnSession({
    score: { '0': 3, '1': 3 },
  }))
  await startMockedMatch(page)

  await expect(page.getByTestId('score-row-hero').locator('.tally-stroke')).toHaveCount(3)
  await expect(page.getByTestId('score-row-villain').locator('.tally-stroke')).toHaveCount(3)
  const cellGap = await page.evaluate(() => {
    const hero = document.querySelector('[data-testid="score-row-hero"]')
    const villain = document.querySelector('[data-testid="score-row-villain"]')
    if (!hero || !villain) throw new Error('Missing Farol scorepad cells.')
    return villain.getBoundingClientRect().left - hero.getBoundingClientRect().right
  })
  expect(cellGap).toBeGreaterThan(4)
})

test('stale match recovery returns to the standard launcher before creating a fresh match', async ({ page }) => {
  const staleMatchId = 'match-does-not-exist'
  const freshMatchId = 'fresh-match-1'
  const startRequests: Array<Record<string, unknown>> = []
  let activeSession: ReturnType<typeof buildWaitingTurnSession> | null = null

  await page.route('**/api/game/session**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())

    if (request.method() === 'POST' && url.pathname === '/api/game/session') {
      startRequests.push(request.postDataJSON() as Record<string, unknown>)

      const nextSession = cloneJson(buildWaitingTurnSession())
      nextSession.matchId = freshMatchId
      activeSession = nextSession

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(nextSession),
      })
      return
    }

    if (isSessionReadRequest(request, staleMatchId)) {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'UNEXPECTED_BACKEND_CODE',
          message: 'Missing match record.',
        }),
      })
      return
    }

    if (activeSession && isSessionReadRequest(request, activeSession.matchId)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(activeSession),
      })
      return
    }

    await route.continue()
  })

  await page.goto(`/?match=${staleMatchId}`)

  const failure = await expectSessionFailureCopy(page, 'No match by that name.')
  await expect(failure).toContainText('NOT FOUND')
  await expect(failure).toContainText('start fresh match')
  await expect(page).toHaveURL(new RegExp(`\\?match=${staleMatchId}$`))
  await expect(page.getByRole('button', { name: 'Clear Broken Match Link' })).toHaveCount(0)
  await expect(failure.getByRole('button', { name: /start fresh match/i })).toBeVisible()
  await expect(failure.getByRole('button', { name: /dismiss/i })).toHaveCount(0)
  await expect(failure.getByRole('button', { name: /paste link again/i })).toBeVisible()

  await failure.getByRole('button', { name: /start fresh match/i }).click()

  const launcher = page.getByTestId('live-game-launcher-screen')
  await expect(launcher).toBeVisible()
  await expect(launcher).toContainText('Truco')
  await expect(launcher).toContainText('Start match')
  await expect(launcher.getByTestId('live-game-launcher-start-button')).toContainText('Start')
  await expect(page.getByTestId('live-session-failure')).toHaveCount(0)
  await expect(page.getByTestId('live-game-new-match-confirmation')).toHaveCount(0)
  await expect.poll(() => new URL(page.url()).searchParams.get('match')).toBe(null)
  await expect(launcher.getByTestId('live-game-launcher-dealer-trigger')).toContainText('Random')
  await expect(launcher.getByTestId('live-game-launcher-bot-trigger')).toContainText('Heuristic')
  await expect.poll(() => startRequests.length).toBe(0)

  await launcher.getByTestId('live-game-launcher-dealer-trigger').click()
  await launcher.getByTestId('live-game-launcher-dealer-option-1').click()
  await launcher.getByTestId('live-game-launcher-bot-trigger').click()
  await expect(launcher.getByTestId('live-game-launcher-bot-option-simple')).toBeVisible()
  await launcher.getByTestId('live-game-launcher-bot-option-random').click()
  await launcher.getByTestId('live-game-launcher-start-button').click()

  await expect.poll(() => startRequests.length).toBe(1)
  expect(startRequests[0]).toMatchObject({
    botKind: 'random',
    startingDealer: 1,
  })
  await expect.poll(() => new URL(page.url()).searchParams.get('match')).toBe(freshMatchId)
})

for (const recoverFromTimeout of [false, true]) {
  test(`stale match recovery can rejoin the last saved match${recoverFromTimeout ? ' after a timeout' : ''}`, async ({ page }, testInfo) => {
    const staleMatchId = 'missing-rejoin-link'
    const recentMatchId = 'recent-local-match'
    const recentSession = cloneJson(buildWaitingTurnSession())
    recentSession.matchId = recentMatchId
    let recentLoadAttempts = 0

    await page.addInitScript(
      ({ matchId }) => {
        window.localStorage.setItem('truco-live-recent-match-v1', JSON.stringify({
          matchId,
          opponent: 'Heuristic · balanced',
          youScore: 12,
          themScore: 9,
          updatedAt: Date.now() - 3 * 60_000,
          botKind: 'heuristic',
          botProfile: 'balanced',
          botModel: null,
        }))
      },
      { matchId: recentMatchId },
    )

    await page.route('**/api/game/session**', async (route) => {
      const request = route.request()

      if (isSessionReadRequest(request, staleMatchId)) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'MATCH_NOT_FOUND',
            message: 'Missing match record.',
          }),
        })
        return
      }

      if (isSessionReadRequest(request, recentMatchId)) {
        recentLoadAttempts += 1
        if (recoverFromTimeout && recentLoadAttempts === 1) {
          await route.fulfill({ status: 504, json: { message: 'Temporary timeout' } })
          return
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(recentSession),
        })
        return
      }

      await route.continue()
    })

    await page.goto(`/?match=${staleMatchId}`)

    const failure = await expectSessionFailureCopy(page, 'No match by that name.')
    const saved = failure.getByRole('button', { name: /rejoin last match/i })
    await expect(saved).toContainText('Heuristic · Balanced')
    await expect(saved).toContainText('12 – 9')
    await expect(saved).toContainText('3 min ago')
    await expect(failure.getByRole('button', { name: /rejoin last match/i })).toBeVisible()

    await failure.getByRole('button', { name: /rejoin last match/i }).click()

    await expect.poll(() => new URL(page.url()).searchParams.get('match')).toBe(recentMatchId)
    await expectLiveMatchReady(page)
    expect(recentLoadAttempts).toBe(recoverFromTimeout ? 2 : 1)
    await page.reload()
    await expectLiveMatchReady(page)
    expect(recentLoadAttempts).toBe(recoverFromTimeout ? 3 : 2)
    await page.screenshot({ path: testInfo.outputPath('recovered-match.png') })
  })
}

test('expired matches still map from status when the backend code is unexpected', async ({ page }) => {
  await mockSessionLoadFailure(page, {
    matchId: 'expired-match',
    status: 410,
    code: 'TOTALLY_DIFFERENT_CODE',
    message: 'This session already expired.',
  })

  await page.goto('/?match=expired-match')

  const failure = await expectSessionFailureCopy(page, 'That match is over.')
  await expect(failure).toContainText('RETURNED')
  await expect(failure).toContainText('start fresh match')
  await expect(page).toHaveURL(/\?match=expired-match$/)
  await expect(page.getByRole('button', { name: 'Clear Broken Match Link' })).toHaveCount(0)
  await expect(failure.getByRole('button', { name: /start fresh match/i })).toBeVisible()
})

test('engine timeout failures use timeout recovery copy even without a backend code', async ({ page }) => {
  await mockSessionLoadFailure(page, {
    matchId: 'slow-match',
    status: 504,
    message: 'Gateway timeout from upstream.',
  })

  await page.goto('/?match=slow-match')

  await expectSessionFailureCopy(page, 'The live service timed out.')
  await expect(page.getByRole('button', { name: 'Retry loading match' })).toBeVisible()
  await expect(page).toHaveURL(/\?match=slow-match$/)
})

test('engine outages use unavailable recovery copy even with an unexpected backend code', async ({ page }) => {
  await mockSessionLoadFailure(page, {
    matchId: 'engine-down',
    status: 503,
    code: 'WEIRD_UPSTREAM_FAILURE',
    message: 'Upstream refused the request.',
  })

  await page.goto('/?match=engine-down')

  await expectSessionFailureCopy(page, 'The live service is out of reach.')
  await expect(page.getByRole('button', { name: 'Retry loading match' })).toBeVisible()
  await expect(page).toHaveURL(/\?match=engine-down$/)
})

test('villain accepting a hero raise shows the live-stakes transient state', async ({ page }) => {
  const matchId = 'stake-fx-villain-accept'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
      { type: 'raise', to: 3 },
    ],
  })
  const acceptedSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 3,
    currentPlayer: 1,
    lastRaisedBy: 0,
    legalActions: [],
  })

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: { raise: acceptedSession },
  })

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()
  const raiseButton = page.getByRole('button', { name: 'Truco' })
  await expect(raiseButton).toBeEnabled()
  await raiseButton.click({ force: true })

  await expect(page.getByTestId('live-stake-fx-callout')).toContainText('They accept')
  await expect(page.getByTestId('live-stake-fx-live-badge')).toContainText('+3 is live')
  await expect(page.getByTestId('live-decision-panel')).toContainText('Stake locked at +3')
  await expect(page.getByTestId('live-decision-fx-ribbon')).toContainText('They accept')
})

test('slow raise acknowledges immediately and blocks a repeated raise', async ({ page }, testInfo) => {
  const matchId = 'slow-raise-response'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    legalActions: [{ type: 'raise', to: 3 }],
  })
  const acceptedSession = buildStakeFxScenarioSession({ matchId, handValue: 3, currentPlayer: 1, lastRaisedBy: 0, legalActions: [] })
  await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: { raise: acceptedSession }, actionDelayMs: 900 })
  await startMockedMatch(page)
  const requests = observeSessionActionRequests(page)
  const peg = page.getByTestId('live-stake-indicator')
  await expect(peg).toHaveAttribute('aria-label', 'Raise to 3')
  await peg.click()
  await expect(peg).toHaveAttribute('data-stake-fx-actor', 'hero')
  await expectPendingAnnouncement(page)
  await peg.click({ force: true })
  await page.screenshot({ path: testInfo.outputPath('raise-pending.png') })
  await expect(page.getByTestId('live-stake-fx-callout')).toContainText('They accept')
  expect(requests.actionRequests).toEqual([{ type: 'raise', cardId: undefined, to: 3 }])
  requests.dispose()
})

test('villain folding to the stake peg raise waits for the hero raise beat before payoff', async ({ page }) => {
  const matchId = 'stake-fx-villain-fold-after-hero-raise'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
      { type: 'raise', to: 3 },
    ],
  })
  // A card on the table keeps the full decline and review sequence.
  const lead = { player: 1, visibility: 'up', card: { id: 'lead', rank: '7', suit: 'CLUBS' } }
  initialSession.state.current_hand.state.current_round.plays = [lead]
  initialSession.publicView.hand.current_round.plays = [lead]
  const foldedSession = cloneJson(initialSession)
  const foldedScore = { '0': 5, '1': 3 } as const
  foldedSession.state.score = foldedScore
  foldedSession.state.current_hand!.state.score = foldedScore
  foldedSession.state.current_hand!.state.next_player = null
  foldedSession.state.current_hand!.state.last_raised_by = 0
  foldedSession.state.current_hand!.hand_winner = 0
  foldedSession.publicView.score = foldedScore
  foldedSession.publicView.current_player = null
  foldedSession.publicView.hand_in_progress = false
  foldedSession.publicView.hand!.next_player = null
  foldedSession.publicView.hand!.hand_winner = 0
  foldedSession.publicView.hand!.score = foldedScore
  foldedSession.playerView.score = foldedScore
  foldedSession.playerView.current_player = null
  foldedSession.playerView.hand_in_progress = false
  foldedSession.playerView.hand!.public_state.next_player = null
  foldedSession.playerView.hand!.public_state.hand_winner = 0
  foldedSession.playerView.hand!.public_state.score = foldedScore
  foldedSession.legalActions = []

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: { raise: foldedSession },
  })

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await page.evaluate(() => {
    const globalWindow = window as typeof window & {
      __liveStakeFoldTimings?: {
        heroRaiseAt: number | null
        villainDeclineAt: number | null
        calloutGoneAt: number | null
        scoreChangedAt: number | null
        scorePointsAtVillainDecline: string | null
        scorePointsAtCalloutGone: string | null
        calloutAtVillainDecline: string | null
      }
    }
    const timings = {
      heroRaiseAt: null as number | null,
      villainDeclineAt: null as number | null,
      calloutGoneAt: null as number | null,
      scoreChangedAt: null as number | null,
      scorePointsAtVillainDecline: null as string | null,
      scorePointsAtCalloutGone: null as string | null,
      calloutAtVillainDecline: null as string | null,
    }
    globalWindow.__liveStakeFoldTimings = timings

    const tick = () => {
      const stake = document.querySelector('[data-testid="live-stake-indicator"]')
      const stakeActor = stake?.getAttribute('data-stake-fx-actor')
      const stakeAction = stake?.getAttribute('data-stake-fx-action')
      const scoreRow = document.querySelector('[data-testid="score-row-hero"]')
      const scorePoints = scoreRow?.getAttribute('data-score-points') ?? null
      const callout = document.querySelector('[data-testid="live-stake-fx-callout"]')

      if (timings.heroRaiseAt == null && stakeActor === 'hero' && stakeAction === 'raise') {
        timings.heroRaiseAt = performance.now()
      }
      if (timings.villainDeclineAt == null && stakeActor === 'villain' && stakeAction === 'decline') {
        timings.villainDeclineAt = performance.now()
        timings.scorePointsAtVillainDecline = scorePoints
        timings.calloutAtVillainDecline = document
          .querySelector('[data-testid="live-stake-fx-callout"]')
          ?.textContent ?? null
      }
      if (timings.villainDeclineAt != null && timings.calloutGoneAt == null && !callout) {
        timings.calloutGoneAt = performance.now()
        timings.scorePointsAtCalloutGone = scorePoints
      }
      if (timings.scoreChangedAt == null && scorePoints != null && scorePoints !== '4') {
        timings.scoreChangedAt = performance.now()
      }

      if (
        timings.heroRaiseAt == null ||
        timings.villainDeclineAt == null ||
        timings.calloutGoneAt == null ||
        timings.scoreChangedAt == null
      ) {
        window.requestAnimationFrame(tick)
      }
    }

    window.requestAnimationFrame(tick)
  })

  await page.getByRole('button', { name: 'Truco' }).click()

  const stakeIndicator = page.getByTestId('live-stake-indicator')
  await expect(stakeIndicator).toHaveAttribute('data-stake-fx-actor', 'hero')
  await expect(stakeIndicator).toHaveAttribute('data-stake-fx-action', 'raise')
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '4')

  await page.waitForFunction(() => {
    const globalWindow = window as typeof window & {
      __liveStakeFoldTimings?: {
        heroRaiseAt: number | null
        villainDeclineAt: number | null
        calloutGoneAt: number | null
        scoreChangedAt: number | null
      }
    }

    return Boolean(
      globalWindow.__liveStakeFoldTimings &&
      globalWindow.__liveStakeFoldTimings.heroRaiseAt != null &&
      globalWindow.__liveStakeFoldTimings.villainDeclineAt != null &&
      globalWindow.__liveStakeFoldTimings.calloutGoneAt != null &&
      globalWindow.__liveStakeFoldTimings.scoreChangedAt != null,
    )
  })

  const timings = await page.evaluate(() => {
    const globalWindow = window as typeof window & {
      __liveStakeFoldTimings?: {
        heroRaiseAt: number | null
        villainDeclineAt: number | null
        calloutGoneAt: number | null
        scoreChangedAt: number | null
        scorePointsAtVillainDecline: string | null
        scorePointsAtCalloutGone: string | null
        calloutAtVillainDecline: string | null
      }
    }

    return globalWindow.__liveStakeFoldTimings ?? null
  })

  expect((timings?.villainDeclineAt ?? 0) - (timings?.heroRaiseAt ?? 0)).toBeGreaterThanOrEqual(800)
  expect((timings?.calloutGoneAt ?? 0) - (timings?.villainDeclineAt ?? 0)).toBeGreaterThanOrEqual(1500)
  expect(timings?.scorePointsAtVillainDecline).toBe('4')
  expect(timings?.scorePointsAtCalloutGone).toBe('4')
  expect(timings?.calloutAtVillainDecline).toContain('They decline')
  expect(timings?.scoreChangedAt ?? 0).toBeGreaterThan(timings?.calloutGoneAt ?? 0)
})

test('villain re-raising a hero raise keeps a distinct escalation transient state', async ({ page }) => {
  const matchId = 'stake-fx-villain-reraise'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
      { type: 'raise', to: 3 },
    ],
  })
  const reraisedSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    lastRaisedBy: 0,
    pendingRaise: { raised_by: 1, to: 6, previous_value: 3 },
    legalActions: [
      { type: 'accept_raise' },
      { type: 'fold' },
      { type: 'raise', to: 9 },
    ],
  })

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: { raise: reraisedSession },
  })

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  await page.evaluate(() => {
    const globalWindow = window as typeof window & {
      __liveStakeReraiseTrace?: {
        seen: boolean
        liveBadgeCount: number | null
      }
    }

    const trace = {
      seen: false,
      liveBadgeCount: null as number | null,
    }
    globalWindow.__liveStakeReraiseTrace = trace

    const tick = () => {
      const stake = document.querySelector('[data-testid="live-stake-indicator"]')
      const decisionPanel = document.querySelector('[data-testid="live-decision-panel"]')
      const stakeAction = stake?.getAttribute('data-stake-fx-action')
      const decisionAction = decisionPanel?.getAttribute('data-stake-fx-action')

      if (stakeAction === 'reraise' && decisionAction === 'reraise') {
        trace.seen = true
        trace.liveBadgeCount = document.querySelectorAll('[data-testid="live-stake-fx-live-badge"]').length
        return
      }

      window.requestAnimationFrame(tick)
    }

    window.requestAnimationFrame(tick)
  })

  await page.getByRole('button', { name: 'Truco' }).click()

  await page.waitForFunction(() => {
    const globalWindow = window as typeof window & {
      __liveStakeReraiseTrace?: {
        seen: boolean
      }
    }

    return globalWindow.__liveStakeReraiseTrace?.seen === true
  })

  const trace = await page.evaluate(() => {
    const globalWindow = window as typeof window & {
      __liveStakeReraiseTrace?: {
        seen: boolean
        liveBadgeCount: number | null
      }
    }

    return globalWindow.__liveStakeReraiseTrace ?? null
  })
  expect(trace?.liveBadgeCount).toBe(0)
})

test('hero accepting a villain raise shows the same live-stakes transient state', async ({ page }) => {
  const matchId = 'stake-fx-hero-accept'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    pendingRaise: { raised_by: 1, to: 3, previous_value: 1 },
    legalActions: [
      { type: 'accept_raise' },
      { type: 'fold' },
      { type: 'raise', to: 6 },
      { type: 'concede_hand' },
    ],
  })
  const acceptedSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 3,
    currentPlayer: 0,
    lastRaisedBy: 1,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
      { type: 'raise', to: 6 },
    ],
  })

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: { accept_raise: acceptedSession },
  })

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()
  const decisionPanel = page.getByTestId('live-decision-panel')
  const stakeIndicator = page.getByTestId('live-stake-indicator')
  await expect(decisionPanel.getByRole('button', { name: 'Fold' })).toHaveCount(1)
  await expect(stakeIndicator).toHaveAttribute('data-stake-tooltip', 'Accept raise')
  await stakeIndicator.click()

  await expect(stakeIndicator).toHaveAttribute('data-stake-fx-action', 'accept')
  expect(await stakeIndicator.getAttribute('data-stake-tooltip')).toBeNull()
  await expect(decisionPanel.getByRole('button', { name: 'Raise to 6' })).toHaveCount(0)
  await expect(page.getByTestId('live-stake-fx-callout')).toContainText('You accept')
  await expect(page.getByTestId('live-stake-fx-live-badge')).toContainText('+3 is live')
  await expect(page.getByTestId('live-decision-panel')).toHaveAttribute('data-stake-fx-action', 'accept')
  await expect(page.getByTestId('live-decision-panel')).toContainText('Stake locked at +3')
  await expect(page.getByTestId('live-decision-fx-ribbon')).toContainText('You accept')
  await expect(stakeIndicator).toHaveAttribute('data-stake-tooltip', 'Raise to 6')
  await expect(decisionPanel.getByRole('button', { name: 'Raise to 6' })).toHaveCount(1)
})

test('Farol stake peg keeps stable dimensions while a raise animation is active', async ({ page }) => {
  const matchId = 'stake-fx-height-stability'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
      { type: 'raise', to: 3 },
    ],
  })
  const reraisedSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    lastRaisedBy: 0,
    pendingRaise: { raised_by: 1, to: 6, previous_value: 3 },
    legalActions: [
      { type: 'accept_raise' },
      { type: 'fold' },
      { type: 'raise', to: 9 },
    ],
  })

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: { raise: reraisedSession },
  })

  await startMockedMatch(page)

  const stakeIndicator = page.getByTestId('live-stake-indicator')
  const table = page.locator('.ft-root')
  await expect(stakeIndicator).toBeVisible()
  await expect(table).toBeVisible()

  const readStakeGeometry = async () => page.evaluate(() => {
    const stake = document.querySelector('[data-testid="live-stake-indicator"]')
    const peg = stake?.querySelector('.peg')
    const table = document.querySelector('.ft-root')
    const tablePlane = document.querySelector('.ft-table-plane')
    const heroHand = document.querySelector('.ft-hero-hand')
    const heroCard = document.querySelector('.ft-hero-hand .card-shell, .ft-hero-hand .card, .ft-hero-hand .fcard, .ft-hero-hand .spcard')
    const burst = document.querySelector('.ft-stake-burst')
    if (!stake || !peg || !table || !tablePlane || !heroHand) {
      throw new Error('Missing Farol stake geometry target.')
    }

    const toLayoutSize = (element: Element) => {
      if (!(element instanceof HTMLElement)) {
        throw new Error('Missing Farol stake layout target.')
      }
      return {
        height: element.offsetHeight,
        width: element.offsetWidth,
      }
    }

    const stakeSize = toLayoutSize(stake)
    const pegSize = toLayoutSize(peg)
    const stakeRect = stake.getBoundingClientRect()
    const burstRect = burst?.getBoundingClientRect()
    const callout = document.querySelector('[data-testid="live-stake-fx-callout"]')
    const toClientRect = (element: Element | null) => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      }
    }

    return {
      stake: stakeSize,
      peg: pegSize,
      table: toLayoutSize(table),
      rects: {
        callout: toClientRect(callout),
        heroHand: toClientRect(heroHand),
        heroCard: toClientRect(heroCard),
      },
      centers: {
        stakePegX: stakeRect.left + stakeRect.width / 2,
        stakePegY: stakeRect.top + pegSize.height / 2,
        burstX: burstRect ? burstRect.left + burstRect.width / 2 : null,
        burstY: burstRect ? burstRect.top + burstRect.height / 2 : null,
      },
      stack: {
        hasBurst: Boolean(burst),
        burstZ: burst ? Number.parseInt(window.getComputedStyle(burst).zIndex, 10) : null,
        heroHandZ: Number.parseInt(window.getComputedStyle(heroHand).zIndex, 10),
        heroCardZ: heroCard ? Number.parseInt(window.getComputedStyle(heroCard).zIndex, 10) || 0 : 0,
        tablePlaneZ: Number.parseInt(window.getComputedStyle(tablePlane).zIndex, 10),
      },
    }
  })

  const beforeRaise = await readStakeGeometry()

  await page.getByRole('button', { name: 'Truco' }).click()
  await expect(page.getByTestId('live-stake-indicator')).toHaveAttribute('data-stake-fx-action', 'raise')
  await expect(page.getByTestId('live-stake-fx-callout')).toContainText('You raise to +3')
  await expect(page.locator('.ft-stake-burst')).toHaveCount(1)
  const duringRaise = await readStakeGeometry()
  await page.waitForTimeout(120)
  await page.locator('.live-arena__board').screenshot({
    path: '/tmp/truco-live-stake-fx-layering.png',
  })

  expect(Math.abs(duringRaise.peg.height - beforeRaise.peg.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(duringRaise.table.height - beforeRaise.table.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(duringRaise.peg.width - beforeRaise.peg.width)).toBeLessThanOrEqual(1)
  expect(duringRaise.stack.hasBurst).toBe(true)
  expect(duringRaise.centers.burstX).not.toBeNull()
  expect(duringRaise.centers.burstY).not.toBeNull()
  expect(Math.abs((duringRaise.centers.burstX ?? 0) - duringRaise.centers.stakePegX)).toBeLessThanOrEqual(3)
  expect(Math.abs((duringRaise.centers.burstY ?? 0) - duringRaise.centers.stakePegY)).toBeLessThanOrEqual(1)
  expect(duringRaise.rects.callout).not.toBeNull()
  expect(duringRaise.rects.heroHand).not.toBeNull()
  if (!duringRaise.rects.callout || !duringRaise.rects.heroHand) {
    throw new Error('Missing stake FX callout or Hero hand geometry.')
  }
  expect(boxesOverlap(duringRaise.rects.callout, duringRaise.rects.heroHand)).toBe(false)
  expect(duringRaise.stack.tablePlaneZ).toBeLessThan(duringRaise.stack.heroHandZ)
  expect(duringRaise.stack.burstZ).toBeGreaterThan(duringRaise.stack.heroHandZ + duringRaise.stack.heroCardZ)
})

test('hero eleven-hand decision replaces the standard raise controls', async ({ page }) => {
  const matchId = 'hero-eleven-hand-decision'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 1,
    currentPlayer: 0,
    score: { '0': 11, '1': 8 },
    pendingDecision: { type: 'mao_de_onze', player: 0 },
    legalActions: [
      { type: 'accept_eleven' },
      { type: 'concede_hand' },
      { type: 'fold_eleven' },
    ],
  })
  const acceptedSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 3,
    currentPlayer: 0,
    score: { '0': 11, '1': 8 },
    pendingDecision: null,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
      { type: 'concede_hand' },
    ],
  })

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: { accept_eleven: acceptedSession },
  })

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  const decisionPanel = page.getByTestId('live-decision-panel')
  await expect(decisionPanel).toContainText('Eleven-hand decision')
  await expect(decisionPanel.getByRole('button', { name: 'Play For 3' })).toHaveCount(1)
  await expect(decisionPanel.getByRole('button', { name: 'Fold' })).toHaveCount(1)
  await expect(decisionPanel.getByRole('button', { name: 'Accept' })).toHaveCount(0)
  await expect(decisionPanel.getByRole('button', { name: 'Raise' })).toHaveCount(0)
  await expect(page.locator('.live-arena__board')).toHaveClass(/is-response-focus/)
  await expect(page.locator('.ft-root')).toHaveAttribute('data-eleven-focus', 'hero')
  await expect(page.getByTestId('farol-scorepad')).toHaveAttribute('data-eleven-focus', 'hero')
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-eleven-active', 'true')
  await expect(page.getByTestId('score-row-villain')).toHaveAttribute('data-eleven-muted', 'true')

  const stakeIndicator = page.getByTestId('live-stake-indicator')
  await expect(stakeIndicator).toHaveAttribute('aria-label', 'Play for 3')
  await expect(stakeIndicator).toHaveClass(/is-actionable/)
  await expect(stakeIndicator.locator('.ft-stake-caption-group')).toHaveCount(0)
  await expect(stakeIndicator).toHaveCSS('filter', 'none')
  await capturePin(stakeIndicator, 'eleven-rest')
  await stakeIndicator.hover()
  await expectPinTooltip(stakeIndicator, 'Play for 3')
  await capturePin(stakeIndicator, 'eleven-hover')
  await stakeIndicator.click()
  await expect(stakeIndicator).toHaveAttribute('data-stake-fx-action', 'accept')
  await expect(decisionPanel).not.toContainText('Eleven-hand decision')
})

test('eleven versus eleven shows duel focus without an eleven decision', async ({ page }) => {
  const matchId = 'eleven-duel-focus'
  const initialSession = buildStakeFxScenarioSession({
    matchId,
    handValue: 3,
    currentPlayer: 0,
    score: { '0': 11, '1': 11 },
    pendingDecision: null,
    legalActions: [
      { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-2' },
      { type: 'play_face_up', card_id: 'stake-fx-hero-3' },
      { type: 'concede_hand' },
    ],
  })

  await mockStakeFxScenario(page, {
    initialSession,
    nextSessionsByAction: {},
  })

  await page.goto('/')
  await ensureLauncherReady(page)
  await page.getByRole('button', { name: 'Start Match' }).click()

  const decisionPanel = page.getByTestId('live-decision-panel')
  await expect(decisionPanel).not.toContainText('Eleven-hand decision')
  await expect(decisionPanel.getByRole('button', { name: 'Play For 3' })).toHaveCount(0)
  await expect(page.locator('.live-arena__board')).not.toHaveClass(/is-response-focus/)
  await expect(page.locator('.ft-root')).toHaveAttribute('data-eleven-focus', 'duel')
  await expect(page.getByTestId('farol-scorepad')).toHaveAttribute('data-eleven-focus', 'duel')
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-eleven-active', 'true')
  await expect(page.getByTestId('score-row-villain')).toHaveAttribute('data-eleven-active', 'true')
})

for (const action of ['fold_eleven', 'concede_hand'] as const) {
  test(`empty table deals immediately after ${action} and draws each tally separately`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const eleven = action === 'fold_eleven'
    const matchId = `empty-table-${action}`
    const score = { '0': eleven ? 11 : 4, '1': 3 }
    const handValue = eleven ? 1 : 3
    const initialSession = buildStakeFxScenarioSession({
      matchId, score, handValue, currentPlayer: 0,
      pendingDecision: eleven ? { type: 'mao_de_onze', player: 0 } : null,
      legalActions: [
        eleven ? { type: 'accept_eleven' } : { type: 'play_face_up', card_id: 'stake-fx-hero-1' },
        { type: action },
      ],
    })
    const finalScore = { ...score, '1': score['1'] + handValue }
    const finished = buildStakeFxScenarioSession({ matchId, score: finalScore, handValue, currentPlayer: null })
    finished.publicView.hand_in_progress = finished.playerView.hand_in_progress = false
    finished.state.current_hand.hand_winner = finished.publicView.hand.hand_winner = 1
    await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: { [action]: finished } })
    const next = buildWaitingTurnSession({ dealer: 1, score: finalScore })
    next.matchId = matchId
    await page.route(`**/api/game/session/${matchId}/start-hand`, route => route.fulfill({ json: next }))
    await startMockedMatch(page)
    const row = page.getByTestId('score-row-villain')
    await expect(row.locator('.tally-stroke')).toHaveCount(3)
    const frames = row.evaluate((element, target) => new Promise<number[]>((resolve) => {
      const counts: number[] = []
      function sample() {
        const count = element.querySelectorAll('.tally-stroke, .tally-cross').length
        if (counts.at(-1) !== count) counts.push(count)
        if (count === target) resolve(counts)
        else requestAnimationFrame(sample)
      }
      sample()
    }), finalScore['1'])
    const response = page.waitForResponse(r => r.url().endsWith('/actions'))
    const deal = page.waitForRequest(r => r.url().endsWith('/start-hand'))
    await page.getByTestId('live-decision-panel').getByRole('button', { name: 'Fold' }).click()
    const result = await response
    expect(result.request().postDataJSON().action.type).toBe(action)
    expect((await deal).timing().startTime - result.request().timing().startTime).toBeLessThan(500)
    expect(await frames).toEqual(eleven ? [3, 4] : [3, 4, 5, 6])
    await expect(row).toHaveAttribute('data-score-points', String(finalScore['1']))
    await page.screenshot({ path: testInfo.outputPath('next-deal.png') })
  })
}

for (const opponentLeads of [true, false]) {
  test(`settled opponent four stays in place through the two and six (${opponentLeads ? 'lead' : 'reply'})`, async ({ page }, testInfo) => {
    const initial = opponentLeads ? buildBotLeadAfterDealSession() : buildHeroLeadReadySession()
    initial.playerView.hand.hand[2].rank = '2'
    const four = { id: 'p1c0', rank: '4', suit: 'CLUBS' }
    const two = { id: 'p1c1', rank: '2', suit: 'CLUBS' }
    const six = { id: 'p1c2', rank: '6', suit: 'DIAMONDS' }
    const [jack, heart] = initial.playerView.hand.hand
    Object.assign(jack, { rank: 'J', suit: 'DIAMONDS' })
    Object.assign(heart, { rank: 'J', suit: 'HEARTS' })
    const play = (player: number, card: typeof four) => ({ player, card, visibility: 'up' })
    const first = opponentLeads
      ? { leader: 1, winner: 0, plays: [play(1, four), play(0, jack)] }
      : { leader: 0, winner: 0, plays: [play(0, jack), play(1, four)] }
    const second = { leader: 0, winner: 1, plays: [play(0, heart), play(1, two)] }
    const snapshots = [initial, cloneJson(initial), cloneJson(initial)]
    snapshots.forEach((session, index) => {
      const current_round = [
        opponentLeads ? { leader: 1, plays: [play(1, four)] } : { leader: 0, plays: [] },
        { leader: 0, plays: [] },
        { leader: 1, plays: [play(1, six)] },
      ][index]
      for (const hand of [session.state.current_hand.state, session.publicView.hand, session.playerView.hand.public_state]) {
        Object.assign(hand, { current_round, completed_rounds: [first, second].slice(0, index) })
      }
      session.playerView.hand.hand.splice(0, index)
      session.legalActions.splice(0, index)
    })
    await mockActionSequenceMatch(page, { initialSession: initial, actionSession: snapshots[1] })
    let step = 0
    await page.route('**/api/game/session/*/actions', async route => {
      if (!opponentLeads) await page.waitForTimeout(350)
      await route.fulfill({ json: snapshots[++step] })
    })
    await startMockedMatch(page)
    await waitForHeroTurn(page)
    if (!opponentLeads) await page.locator('.hand.player-hand .card[data-card-id="hero-1"]').click()
    const card = page.locator('.ft-played .card[data-card-id="p1c0"]')
    await expect(card).toBeVisible()
    await expect(card.locator('.card-flip')).toHaveCSS('will-change', 'auto')
    await card.evaluate(el => {
      const table = el.closest('.ft-played')!
      const face = el.querySelector('.card-flip__face--front')!
      const position = () => {
        const box = face.getBoundingClientRect()
        const origin = table.getBoundingClientRect()
        return { x: box.left - origin.left, y: box.top - origin.top }
      }
      const start = position()
      const errors = new Set<string>()
      const startLeft = el.getBoundingClientRect().left
      let frame = 0
      const sample = () => {
        const { x, y } = position()
        if (!face.isConnected || !face.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
          errors.add('Four disappeared')
        }
        if (el.getAttribute('data-card-id') !== 'p1c0') errors.add('Four replaced')
        if (Math.abs(el.getBoundingClientRect().left - startLeft) > 1 || Math.abs(x - start.x) > 1 || Math.abs(y - start.y) > 1) errors.add('Four moved')
        frame = requestAnimationFrame(sample)
      }
      Object.assign(window, { stopCardWatch: () => {
        cancelAnimationFrame(frame)
        return [...errors]
      } })
      sample()
    })
    if (opponentLeads) await page.locator('.hand.player-hand .card[data-card-id="hero-1"]').click()
    await expect(page.locator('.ft-opponent-trace-card [data-card-id="p1c0"]')).toBeVisible()
    await expect(page.locator('.table-status')).toContainText('Your turn')
    await page.locator('.hand.player-hand .card[data-card-id="hero-2"]').click()
    await expect(page.locator('.current-opponent-card [data-card-id="p1c2"]')).toBeVisible()
    await expect(page.locator('.ft-opponent-trace-card [data-card-id="p1c1"]')).toBeVisible()
    const errors = await page.evaluate(() => (window as Window & { stopCardWatch?: () => string[] }).stopCardWatch!())
    expect(errors).toEqual([])
    await page.locator('.live-arena__board').screenshot({ path: testInfo.outputPath('settled.png') })
  })
}

test('The Solution records a finished 10–10 challenge once and keeps it separate from full games', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const opening = buildWaitingTurnSession({ score: { '0': 10, '1': 10 } })
  opening.botKind = 'solver'
  const result = buildFinishedMatchSession({ winner: 0, heroScore: 12, villainScore: 10 })
  result.botKind = 'solver'
  result.matchId = opening.matchId
  await page.addInitScript(() => {
    localStorage.setItem('truco-live-match-setup-v1', JSON.stringify({ selectedBotKind: 'solver' }))
  })
  await page.route('**/api/game/session/solver-bot', route => route.fulfill({ json: { enabled: true, profiles: 225 } }))
  await page.route('**/api/game/session', route => route.fulfill({ json: opening }))
  await page.route(`**/api/game/session/${opening.matchId}{,/resume}`, route => route.fulfill({ json: result }))
  await page.goto('/en')
  await page.getByTestId('live-game-launcher-start-button').click()
  await expect(page).toHaveURL(new RegExp(opening.matchId))
  await page.reload()
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '12')
  await page.reload()
  await expect(page.getByTestId('score-row-hero')).toHaveAttribute('data-score-points', '12')
  await page.getByTestId('match-complete-overlay').getByRole('link', { name: 'Scorebook' }).click()
  await expect(page).toHaveURL('/en/history#match=' + opening.matchId)
  const replay = page.getByRole('dialog', { name: 'Replay' })
  await expect(replay).toContainText('Vega')
  await expect(replay.locator('[data-hand="hero"] [role="img"]')).toHaveCount(0)
  await expect(page.getByRole('slider')).toBeInViewport()
  await page.getByRole('button', { name: /Next/ }).click()
  await expect(replay).toContainText('Step 2 / 2')
  await expect(replay).toContainText('No cards recorded for this step')
  await page.screenshot({ path: info.outputPath('result-replay.png') })
  await page.getByRole('button', { name: 'Close replay' }).click()
  await expect(page).toHaveURL('/en/history')
  await expect(page.getByRole('slider')).toHaveCount(0)
  await expect(page.locator('article')).toHaveCount(1)
  await expect(page.locator('article h2')).toHaveText('Vega')
  await page.getByRole('button', { name: 'Statistics' }).click()
  await expect(page.getByRole('combobox')).toHaveValue('all')
  await expect(page.getByText('Play a match to start your record.')).toBeVisible()
  await expect(page.getByRole('img')).toHaveCount(0)
  await page.getByRole('button', { name: 'Rivals' }).click()
  await expect(page.locator('h3')).toHaveText(['Nico', 'Dante', 'Vega', 'Augusto', 'Clara'])
  const solution = page.getByRole('button', { name: /Vega/ })
  await expect(solution).toContainText('100%')
  await expect(solution).toContainText('10–10 challenge')
  await expect(solution.locator('img')).toHaveAttribute('src', '/portraits/solver.png')
  await page.screenshot({ path: info.outputPath('rivals-phone.png'), fullPage: true })
  await page.setViewportSize({ width: 1120, height: 800 })
  await page.screenshot({ path: info.outputPath('rivals.png'), fullPage: true })
  await solution.click()
  await expect(page.getByRole('combobox')).toHaveValue('solver')
  await expect(page.locator('article h2')).toHaveText('Vega')
  await page.getByRole('button', { name: 'Statistics' }).click()
  await expect(page.getByText('1 win', { exact: true })).toBeVisible()
  await expect(page.getByRole('img')).toHaveCount(0)
})

for (const winner of [0, 1] as const) {
  const effect = winner === 0 ? 'cracked' : 'glint'
  test(`final point plays the ${effect} portrait cue once before the result opens`, async ({ page }, info) => {
    // Observe the decoded samples that actually start. Both files are prefetched.
    await page.addInitScript(() => {
      const names = new WeakMap<ArrayBuffer | AudioBuffer, string>()
      const read = Response.prototype.arrayBuffer
      Response.prototype.arrayBuffer = async function () {
        const bytes = await read.call(this)
        if (this.url.includes('/audio/farol/match-')) names.set(bytes, this.url.split('/').pop()!)
        return bytes
      }
      const decode = AudioContext.prototype.decodeAudioData
      AudioContext.prototype.decodeAudioData = async function (data, ...args) {
        const buffer = await decode.call(this, data, ...args)
        const name = names.get(data)
        if (name) names.set(buffer, name)
        return buffer
      }
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (...args) {
        start.apply(this, args)
        const name = this.buffer && names.get(this.buffer)
        if (name) performance.mark(name, { detail: document.querySelector('.ft-portrait')?.getAttribute('data-result') })
      }
    })
    if (winner === 0) await page.setViewportSize({ width: 390, height: 844 })
    const session = buildFinishedMatchSession({ winner, heroScore: winner ? 7 : 12, villainScore: winner ? 12 : 7 })
    await mockStaticSession(page, { ...session, botKind: 'zeca' })
    await startMockedMatch(page)
    const portrait = page.locator('.ft-portrait')
    const result = page.getByTestId('match-complete-overlay')
    const cues = () => page.evaluate(() => performance.getEntriesByType('mark')
      .filter(entry => entry.name.startsWith('match-') && entry.name.endsWith('.wav'))
      .map(entry => [entry.name, (entry as PerformanceMark).detail]))
    const expected = [[winner ? 'match-glint.wav' : 'match-crack.wav', effect]]
    await expect(portrait).toHaveAttribute('data-result', effect)
    await expect.poll(cues).toEqual(expected)
    await expect(result).toHaveCount(0)
    await expect(portrait.locator(winner ? '.op-glint' : '.op-fracture')).toBeAttached()
    await expect(result).toBeVisible()
    await expect(result.locator('.match-result-portrait')).toHaveAttribute('data-result', effect)
    await page.screenshot({ path: info.outputPath(`portrait-${effect}.png`) })
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'View result' }).click()
    await expect(result.getByRole('button', { name: 'Rematch' })).toBeFocused()
    expect(await cues()).toEqual(expected)
  })
}

test('finished match shows the opponent from the completed deal', async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const session = buildFinishedMatchSession({ winner: 0, heroScore: 12, villainScore: 8 })
  await mockStaticSession(page, { ...session, botKind: 'helena' })
  await startMockedMatch(page)
  const overlay = page.getByTestId('match-complete-overlay')
  await expect(overlay.locator('.mmc-tally')).toContainText('Helena')
  await expect(overlay.locator('.op-fracture')).toBeVisible()
  await expect(overlay.locator('img')).toHaveAttribute('src', '/portraits/helena.png')
  for (const [width, height] of [[390, 844], [1280, 820]]) {
    await page.setViewportSize({ width, height })
    await expect(overlay.getByRole('link', { name: 'Scorebook' })).toBeInViewport()
    await expect(overlay.locator('kbd:visible')).toHaveCount(width === 390 ? 0 : 6)
    await page.screenshot({ animations: 'disabled', path: info.outputPath(`result-${width}.png`) })
  }
  await overlay.getByRole('button', { name: /main menu/i }).click()
  await expect(page.getByTestId('live-game-launcher-screen')).toBeVisible()
  await expect(page.getByTestId('launcher-resume')).toHaveCount(0)
})

test('short windows keep the response, player cards and stake in reach', async ({ page }, info) => {
  const initialSession = buildStakeFxScenarioSession({
    matchId: 'short-table', handValue: 1, currentPlayer: 0,
    pendingRaise: { raised_by: 1, to: 3, previous_value: 1 },
    legalActions: [{ type: 'accept_raise' }, { type: 'fold' }, { type: 'raise', to: 6 }],
  })
  initialSession.botKind = 'zeca'
  await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: {} })
  await page.goto('/en?match=short-table')
  await expect(page.getByTestId('decision-strip')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  const strip = page.getByTestId('decision-strip')
  await expect(strip).toBeVisible()
  for (const [width, height] of [[1280, 720], [1366, 768], [844, 390], [740, 360], [568, 320], [430, 900], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await expect(strip).toBeInViewport({ ratio: 1 })
    await expect.poll(() => strip.evaluate(el =>
      window.innerHeight - el.getBoundingClientRect().bottom,
    )).toBeGreaterThanOrEqual(9)
    await expect(page.locator('.td-rail kbd:visible')).toHaveText(width >= 1280 ? ['Space'] : [])
    if (width === 390) await strip.screenshot({ path: info.outputPath('keys-phone-strip.png'), animations: 'disabled' })
    await expect(page.locator('.ft-portrait[data-persona="zeca"]:visible').first()).toBeInViewport()
    const peg = page.getByTestId('live-stake-indicator')
    await expect(peg).toHaveAccessibleName('Accept raise')
    await expect(peg.locator('.peg-num')).toHaveText('3')
    await expect(peg.locator('.ft-stake-caption-group')).toHaveCount(0)
    await expect(peg).toBeInViewport({ ratio: 1 })
    for (const card of await page.locator('.player-hand .card').all()) {
      await expect(card).toBeInViewport({ ratio: 1 })
      await expect.poll(async () => (await card.boundingBox())!.y + (await card.boundingBox())!.height)
        .toBeLessThan((await strip.boundingBox())!.y)
    }
    await page.screenshot({ path: info.outputPath(`response-${width}.png`), animations: 'disabled' })
  }
})

test('revisiting a finished table offers a way home and no quit warning', async ({ page }, info) => {
  const session = buildFinishedMatchSession({ winner: 1, heroScore: 11, villainScore: 12 })
  await mockStaticSession(page, { ...session, botKind: 'zeca' })
  await startMockedMatch(page)
  const result = page.getByTestId('match-complete-overlay')
  await expect(result).toBeVisible()
  await result.click({ position: { x: 4, y: 4 } })
  await expect(result).toHaveCount(0)
  await expect(page.locator('.scorepad-match-point-chip')).toHaveCount(0)
  await openSettingsDrawer(page)
  await page.getByTestId('live-game-new-match-button').click()
  const setup = page.getByTestId('live-game-new-match-confirmation')
  await expect(setup).toBeVisible()
  await page.screenshot({ path: info.outputPath('after-match-setup.png') })
  await expect(setup).not.toContainText(/quit match|in progress|keep playing/i, { timeout: 1000 })
  await expect(setup.getByRole('button', { name: 'Start match' })).toBeVisible()
  await setup.getByRole('button', { name: 'Cancel' }).click()
  const rail = page.getByTestId('live-decision-panel')
  for (const [width, height] of [[1280, 800], [320, 568], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await expect(rail.getByRole('button', { name: 'Main menu' })).toBeInViewport({ ratio: 1 })
    await expect(rail.getByRole('button', { name: 'View result' })).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: info.outputPath(`revisit-${width}.png`), animations: 'disabled' })
  }
  await rail.getByRole('button', { name: 'View result' }).click()
  await expect(result).toContainText('You lost')
  await page.keyboard.press('Escape')
  await rail.getByRole('button', { name: 'Main menu' }).click()
  await expect(page.getByTestId('live-game-launcher-screen')).toBeVisible()
  await expect(page.getByTestId('launcher-resume')).toHaveCount(0)
})

test('shortcut sheet follows keyboard assignments and blocks play underneath', async ({ page }, info) => {
  const session = buildHeroLeadReadySession()
  await mockStaticSession(page, session)
  await startMockedMatch(page)
  await waitForMotionOverlaysToSettle(page)
  const observer = observeSessionActionRequests(page)
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  try {
    await page.getByTestId('live-decision-panel').screenshot({ path: info.outputPath('keys-play.png') })
    await page.keyboard.press('Shift+Slash')
    await expect(sheet).toBeVisible()
    await expect(sheet.locator('kbd')).toHaveText([
      'A', '←', 'D', '→', 'W', '↑', 'S', '↓', 'Space', 'Enter', 'Shift+Space',
      '1', '2', '3', 'Shift+1', 'Shift+2', 'Shift+3', 'Tab', '?', 'Esc',
    ])
    await page.keyboard.press('1')
    await page.keyboard.press('r')
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('strength-guide-panel')).toBeHidden()
    await expect(sheet).toBeVisible()
    await info.attach('keys', { body: await sheet.ariaSnapshot(), contentType: 'text/plain' })
    await page.screenshot({ path: info.outputPath('shortcuts.png') })
    await page.keyboard.press('?')
    await expect(sheet).toBeHidden()
    expect(observer.actionRequests).toHaveLength(0)
    await openSettingsDrawer(page)
    await openSettingsSection(page, 'shortcuts')
    await page.getByTestId('live-shortcut-play_card_1').click()
    await page.keyboard.press('z')
    await page.getByTestId('live-shortcut-toggle_shortcuts').click()
    await page.keyboard.press('h')
    await closeSettingsDrawer(page)
    await page.keyboard.press('?')
    await expect(sheet).toBeHidden()
    await page.keyboard.press('h')
    await expect(sheet.locator('table kbd').first()).toHaveText('Z')
    await expect(sheet.locator('kbd').nth(18)).toHaveText('H')
    await page.setViewportSize({ width: 320, height: 568 })
    await page.screenshot({ path: info.outputPath('keys-phone.png') })
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await page.keyboard.press('h')
    await sheet.getByRole('button', { name: /close/i }).click()
    await expect(sheet).toBeHidden()
    expect(observer.actionRequests).toHaveLength(0)
  } finally {
    observer.dispose()
  }
})

test('pulling the stake back cancels safely, then releasing it down folds once', async ({ page }, info) => {
  const initialSession = buildStakeFxScenarioSession({
    matchId: 'stake-pull', handValue: 1, currentPlayer: 0,
    pendingRaise: { raised_by: 1, to: 3, previous_value: 1 },
    legalActions: [{ type: 'accept_raise' }, { type: 'fold' }, { type: 'raise', to: 6 }],
  })
  initialSession.botKind = 'zeca'
  await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: {} })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/en?match=stake-pull')
  const peg = page.getByTestId('live-stake-indicator')
  await expect(peg.locator('.ft-stake-caption-group')).toHaveCount(0)
  await expect(peg).toHaveAccessibleName('Accept raise')
  await waitForMotionOverlaysToSettle(page)
  await page.screenshot({ path: info.outputPath('stake-rest.png') })
  await capturePin(peg, 'answer-rest')
  await peg.hover()
  await expectPinTooltip(peg, 'Accept raise')
  await capturePin(peg, 'answer-hover')
  const observer = observeSessionActionRequests(page)
  const rect = await peg.boundingBox()
  if (!rect) throw new Error('Missing stake')
  const x = rect.x + rect.width / 2
  const y = rect.y + rect.height / 2
  try {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + 25, { steps: 4 })
    await expect(peg).toContainText('Pull to fold')
    await expect.poll(() => peg.evaluate(el => getComputedStyle(el, '::after').display)).toBe('none')
    await capturePin(peg, 'pull')
    await page.mouse.move(x, y + 56, { steps: 8 })
    await capturePin(peg, 'armed')
    await expect(peg).toContainText('Release to fold')
    await page.screenshot({ path: info.outputPath('stake-pull.png') })
    await page.mouse.move(x, y, { steps: 8 })
    await expect(peg).toContainText('Release to cancel')
    await capturePin(peg, 'cancel')
    await page.mouse.up()
    await expect(peg.locator('.ft-stake-caption-group')).toHaveCount(0)
    await page.mouse.down()
    await page.mouse.move(x, y + 25, { steps: 4 })
    await page.mouse.up()
    await expect(peg.locator('.ft-stake-caption-group')).toHaveCount(0)
    expect(observer.actionRequests).toHaveLength(0)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + 58, { steps: 7 })
    await expect(peg).toContainText('Release to fold')
    await page.mouse.up()
    await expect.poll(() => observer.actionRequests.map(a => a.type)).toEqual(['fold'])
  } finally {
    observer.dispose()
  }
})

for (const method of ['touch', 'right-click'] as const) {
  test(`stake folds an eleven hand with ${method}`, async ({ page }) => {
    const initialSession = buildStakeFxScenarioSession({
      matchId: 'stake-eleven', currentPlayer: 0, handValue: 1,
      score: { '0': 11, '1': 10 }, pendingDecision: { type: 'mao_de_onze', player: 0 },
      legalActions: [{ type: 'accept_eleven' }, { type: 'fold_eleven' }],
    })
    await mockStakeFxScenario(page, { initialSession, nextSessionsByAction: {} })
    await page.goto('/en?match=stake-eleven')
    const peg = page.getByTestId('live-stake-indicator')
    await expect(peg.locator('.ft-stake-caption-group')).toHaveCount(0)
    await expect(peg).toHaveAccessibleName('Play for 3')
    const request = page.waitForRequest('**/actions')
    if (method === 'touch') {
      const rect = await peg.boundingBox()
      if (!rect) throw new Error('Missing stake')
      const cdp = await page.context().newCDPSession(page)
      const touch = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...touch, y: touch.y + 54 }] })
      await expect(peg).toContainText('Release to fold')
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await cdp.detach()
    } else {
      await peg.hover()
      await expectPinTooltip(peg, 'Play for 3')
      await expect(peg.locator('.ft-stake-caption-group')).toHaveCount(0)
      await peg.click({ button: 'right' })
    }
    expect((await request).postDataJSON().action).toEqual({ type: 'fold_eleven' })
  })
}

for (const key of ['Enter', 'Space', 'Shift+Space']) {
  test(`selected card responds to ${key} once and previews without committing`, async ({ page }, info) => {
    await mockHideCardMatch(page)
    await startMockedMatch(page)
    await waitForHeroTurn(page)
    const requests = observeSessionActionRequests(page)
    const selected = page.locator('.player-hand [data-selected]')
    try {
      await page.keyboard.press('d')
      await expect(selected).toHaveAttribute('data-hand-card', 'hero-hide-3')
      await page.keyboard.press('ArrowLeft')
      await expect(selected).toHaveAttribute('data-hand-card', 'hero-hide-2')
      await page.keyboard.press('a')
      await expect(selected).toHaveAttribute('data-hand-card', 'hero-hide-1')
      await page.keyboard.down('Shift')
      await expect(selected.locator('.card')).toHaveClass(/is-face-down/)
      if (key === 'Space') await page.screenshot({ path: info.outputPath('preview.png'), animations: 'disabled' })
      await page.keyboard.up('Shift')
      await expect(selected.locator('.card')).toHaveClass(/is-face-up/)
      if (key === 'Space') await page.screenshot({ path: info.outputPath('selection.png'), animations: 'disabled' })
      expect(requests.actionRequests).toHaveLength(0)
      await page.getByTestId('hero-hand-slot-2').locator('.card').focus()
      await page.keyboard.press(key)
      if (key === 'Shift+Space') await expectOnlyHiddenPlayRequest(requests.actionRequests)
      else await expectOnlyFaceUpPlayRequest(requests.actionRequests, 'hero-hide-1')
      expect(requests.actionRequests[0]?.cardId).toBe('hero-hide-1')
    } finally { requests.dispose() }
  })
}

test('keyboard wrap marks only the selected card beside a glowing ace', async ({ page }, info) => {
  const session = buildHeroLeadReadySession()
  session.playerView.hand.hand = [
    { id: 'hero-1', rank: '5', suit: 'SPADES' },
    { id: 'hero-2', rank: '5', suit: 'DIAMONDS' },
    { id: 'hero-3', rank: 'A', suit: 'CLUBS' },
  ]
  await mockStaticSession(page, session)
  await startMockedMatch(page)
  await waitForHeroTurn(page)
  const hand = page.getByTestId('hero-hand-row')
  const slots = hand.locator('[data-hand-card]')
  await expect(slots.last().locator('.fcard-manilha')).toBeVisible()
  await slots.last().hover()
  await slots.last().locator('.card').focus()
  for (const [key, index] of [['a', 1], ['a', 0], ['a', 2], ['ArrowRight', 0]] as const) {
    await page.keyboard.press(key)
    await expect(slots.nth(index)).toHaveAttribute('data-selected', 'true')
    const markers = await hand.locator('.card').evaluateAll(cards =>
      cards.map(card => getComputedStyle(card, '::after').content !== 'none'))
    expect(markers).toEqual([0, 1, 2].map(slot => slot === index))
    if (index === 1) continue
    await expect(slots.last().locator('.card')).toHaveCSS('outline-style', 'none')
    const middle = (await slots.nth(1).boundingBox())!
    await page.screenshot({ path: info.outputPath('wrap-' + index + '.png'), animations: 'disabled',
      clip: { x: middle.x + middle.width / 2 - 230, y: middle.y - 42, width: 460, height: middle.height + 80 } })
  }
  await slots.first().hover()
  await expect(hand.locator('[data-selected]')).toHaveCount(0)
})

test('keyboard selection yields to the pointer and Classic survives reload', async ({ page }, info) => {
  await mockHideCardMatch(page)
  await startMockedMatch(page)
  await waitForHeroTurn(page)
  await page.keyboard.press('ArrowRight')
  const selected = page.locator('.player-hand [data-selected]')
  await expect(selected).toHaveCount(1)
  await page.getByTestId('hero-hand-slot-0').hover()
  await expect(selected).toHaveCount(0)
  await page.keyboard.press('d')
  await expect(selected).toHaveAttribute('data-hand-card', 'hero-hide-2')
  await page.keyboard.press('Escape')
  await expect(selected).toHaveCount(0)
  await page.keyboard.press('Escape')
  await openSettingsSection(page, 'shortcuts')
  await page.screenshot({ path: info.outputPath('layouts.png'), animations: 'disabled' })
  await page.getByRole('button', { name: 'Classic', exact: true }).click()
  await expect(page.getByTestId('live-shortcut-accept_raise')).toHaveText('W')
  await closeSettingsDrawer(page)
  await page.reload()
  await waitForHeroTurn(page)
  await page.keyboard.press('?')
  await expect(page.locator('.key-sheet kbd')).toHaveText(['1', '2', '3', 'A', 'S', 'D', 'Q', 'W', 'E', 'Tab', '?', 'Esc'])
})
