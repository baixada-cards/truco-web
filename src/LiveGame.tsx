'use client'

import { canPlayLocally, isLocalMatch } from './lib/offline-session.ts'
import { useSearchParams } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, LayoutGroup } from 'framer-motion'

import {
  advanceBotTurns,
  applySessionAction,
  createBotSession,
  createStartRequestId,
  fetchLlmProviderCatalogs,
  fetchSolverBotStatus,
  fetchSession,
  resumeSession,
  startNextHand,
  SessionRequestError,
  type BotKind,
  type BotProfile,
  type CreateBotSessionOptions,
  type LlmProviderCatalog,
  type PlayerSessionView,
  type PublicPlay,
  type SessionAction,
  type SessionCard,
  type StateCompletedRound,
  type StatePlay,
  type SessionPayload,
} from './lib/session-api'
import { debugLog } from './lib/debug-log-client.ts'
import { handEntry, handHref } from './lib/hand-history'
import { HandHistory } from './components/live/HandHistory'
import { unlockPractice } from './lib/live-match-slot'
import {
  findLlmProviderCatalog,
  isLocalOpponent,
  isPersona,
  isRival,
  opponentOptions,
  type ArcadeRival,
  getLlmSelectionIssue,
  isLlmBotKind,
  resolvePreferredLlmModel,
  type DealerChoice,
  type Seat,
} from './lib/live-bot-selection'
import {
  buildDefaultLiveSoundSettings,
  persistLiveSoundSettings,
  readLiveSoundSettings,
  sanitizeLiveSoundSettings,
  type LiveSoundSettings,
} from './lib/live-sound-settings'
import {
  buildDefaultLiveGamePreferences,
  persistLiveGamePreferences,
  readLiveGamePreferences,
  sanitizeLiveGamePreferences,
  type LiveGamePreferences,
} from './lib/live-game-preferences'
import {
  persistLiveMatchSetupPreferences,
  readLiveMatchSetupPreferences,
} from './lib/live-match-setup-preferences'
import {
  type DeckSystem,
} from './lib/deck-system'
import {
  assignLiveShortcut,
  type LiveShortcutAction,
} from './lib/live-keyboard-shortcuts'
import {
  areLiveDevControlsEnabled,
  buildLiveDevDebugSnapshot,
  deriveLiveDevScoreEditState,
} from './lib/live-dev-controls'
import { useLiveDevActions } from './lib/use-live-dev-actions'
import { useLiveDevControls } from './lib/use-live-dev-controls'
import { readCompactLiveViewport, useLivePanelLayout } from './lib/use-live-panel-layout'
import { useLiveShortcuts } from './lib/use-live-shortcuts'
import { type HandEndPayoff, type DisplayScore } from './lib/use-live-animations'
import type { GatherDealerSide } from './lib/live-engine-events'
import { type SessionFailureState } from './lib/use-live-game-session'
import { useLiveEngineState } from './lib/use-live-engine-state'
import { suitGlyph, type CardDisplay } from './lib/live-card-utils'
import {
  resolveScorePadElevenRingSide,
  type ScorePadElevenFocusMode,
  type ScorePadSide,
} from './lib/score-pad-eleven-markers'
import {
  deriveStableHandCardSlots,
  deriveVisibleOpponentHandSlots,
  handSlotIndexFromCardId,
  type StableHandSlotState,
} from './lib/live-hand-slots'
import { FarolActionRail } from './components/farol/FarolActionRail'
import { LiveDevPanel } from './components/live/LiveDevPanel'
import {
  LiveLauncherOverlay,
  LiveMatchCompleteOverlay,
  LiveNewMatchConfirmDialog,
} from './components/live/LiveMatchOverlays'
import { LiveSettingsDrawer } from './components/live/LiveSettingsDrawer'
import { ShortcutSheet } from './components/live/ShortcutSheet'
import { FarolTable } from './components/farol/FarolTable'
import { DeckCard } from './components/farol/DeckCard'
import { LiveHeroHand, LiveVillainHand } from './components/live/LiveHand'
import { StrengthGuidePanel, type GuidePhase } from './components/live/StrengthGuide'
import { slamZap, visibleZap } from './lib/live-zap'
import { nextManilhaRank } from './components/farol/farol-card-utils'
import { LiveMatchNotFound, type MatchNotFoundReason } from './components/live/LiveMatchNotFound'
import { LiveSessionFailureNote } from './components/live/LiveSessionFailureNote'
import { useRouter } from './i18n/navigation'

import './components/live/LiveArena.css'
import { EditPractice } from './components/live/PracticeSetup'
import { NextMistake } from './components/live/PracticeMistakes'
import { ReplayBack } from './ReplayBack'
import { fromLab, type Setup } from './lib/vega/setup'
import { STUDY_LAB_LINKS_ENABLED } from './lib/study-enabled'
import { localVega } from './lib/vega/assets'
import { OffPath, LearnFeedback, LearnReview, PracticeSlip } from './components/live/LearnFeedback'
import coachStyles from './components/live/LearnFeedback.module.css'
import type { Drill } from './lib/practice-drill'
import { useLearn } from './lib/use-learn.ts'
import {
  buildLiveSessionPath,
  extractLiveMatchId,
} from './lib/live-session-links'
import {
  normalizeLiveSessionErrorCode,
  shouldClearBrokenMatchQuery,
  toLiveSessionFailure,
} from './lib/live-session-failures'
import {
  RECENT_LIVE_MATCH_STORAGE_KEY, PRACTICE_STORAGE_KEY, savedMatch,
  readRecentLiveMatch,
  type RecentLiveMatch,
} from './lib/live-recent-match'
import {
  deriveOptimisticStakeFx,
  deriveStakeFxFromSessionDiff,
  isSameStakeFx,
  shouldDelayStakeFxUntilAfterNewHandDeal,
  shouldDelayStakeFxUntilAfterRoundPreview,
  soundCueForDelayedOpeningStakeFx,
  soundCueForStakeFx,
  type SessionSnapshotSource,
  type StakeFx,
} from './lib/live-stake-fx'
import {
  type ScoreSide,
} from './lib/live-score-celebration'
import {
  resolveScoreSoundPoints,
  scoreSoundSettleMsForPayoff,
  scoreSoundPointsForPayoff,
} from './lib/live-score-sound'
import { resolveElevenTensionSoundCue } from './lib/eleven-tension-fx'
import {
  buildStoredReviewRounds,
  readStoredLastHandReview,
  writeStoredLastHandReview,
  clearStoredLastHandReview,
  type StoredLastHandReview,
  type StoredReviewSummary,
} from './lib/live-hand-review'
import { minimumRaiseResponseReadMs } from './lib/live-lamp-fx'
import {
  DEFAULT_SOUND_THEME_ID,
  getTableSoundTheme,
  useTableSoundFx,
  type SoundCue,
  type SoundThemeId,
} from './lib/table-sound-fx'
import {
  buildDefaultStrengthGuideDiscovery,
  isStrengthGuideAvailable,
  isStrengthGuidePeekStowed,
  markStrengthGuideOpened,
  persistStrengthGuideDiscovery,
  readStrengthGuideDiscovery,
  needsStrengthGuideIntro,
  type StrengthGuideDiscovery,
} from './lib/strength-guide'
import { decisionChoices } from './lib/live-decision'

type PendingNewMatchRequest = {
  fromMenu?: RecentLiveMatch
  learn?: boolean
  practiceOpening?: string
  drill?: Drill
  dealerChoice: DealerChoice
}

type StartMatchAttempt = Omit<CreateBotSessionOptions, 'signal'> & { requestId: string; learn?: boolean }
const STUDY_MANIFEST_URL = process.env.NEXT_PUBLIC_STUDY_MANIFEST_URL || '/study/manifest.json'
const RAISE_LADDER = [1, 3, 6, 9, 12] as const
const STAKE_LEVELS = RAISE_LADDER
const LAYOUT_MOVE_DURATION_S = 0.15
// Each pair still takes 300 ms, with a breath between pairs.
// Launch on the paired beat, independently of how long a card stays airborne.
const DEAL_ANIM_DURATION_MS = 330
const DEAL_WITHIN_PAIR_MS = 91
const DEAL_BETWEEN_PAIRS_MS = 151
const HERO_DEAL_FLIP_DELAY_MS = 80
const OPPONENT_PLAY_OVERLAY_MS = 300
const OPENING_VILLAIN_ACTION_DELAY_MS = 650
const BOT_ELEVEN_DECISION_AFTER_DEAL_MS = 300
const HERO_RESPONSE_FOLLOW_DELAY_MS = 90
const HERO_PLAY_MOTION_MS = 240
const PENDING_ACTION_FEEDBACK_MS = 300
const MIN_CARD_PENDING_FEEDBACK_MS = 120
const STAKE_RESPONSE_FOLLOW_DELAY_MS = 600
const STAKE_RESPONSE_REVEAL_GAP_MS = 160
const STAKE_RESPONSE_PAYOFF_GAP_MS = 300
const ACCEPT_RESPONSE_FOLLOW_DELAY_MS = 600
const OPTIMISTIC_STAKE_RESPONSE_MAX_AGE_MS = 2400
const DEV_ELEVEN_FOCUS_MS = 1600
const POST_ROUND_STAKE_REVEAL_GAP_MS = 140
const BETWEEN_HAND_GATHER_MS = 500
const MATCH_RESULT_SOUND_DELAY_MS = 180
const MATCH_COMPLETE_OVERLAY_DELAY_MS = 2000
const DEV_MATCH_COMPLETE_SCREEN_HOLD_MS = 7200
const NEXT_HAND_DELAY_MS = 1200
const STAKE_FX_MS = 420
const STAKE_FX_BADGE_MS = 880
const ACCEPT_STAKE_FX_MS = 560
const ACCEPT_STAKE_FX_BADGE_MS = 1040
const VILLAIN_DECLINE_STAKE_FX_MS = 760
const VILLAIN_DECLINE_STAKE_FX_BADGE_MS = 1800
const START_MATCH_TIMEOUT_MS = 10000
const MATCH_LOAD_TIMEOUT_MS = 11000
const MATCH_ACTION_TIMEOUT_MS = 11000
const NEXT_HAND_TIMEOUT_MS = 12000
const SESSION_RECOVERY_TIMEOUT_MS = 12000
const PROVIDER_CATALOG_TIMEOUT_MS = 8000
const SOLVER_STATUS_TIMEOUT_MS = 60_000
const SESSION_TIMEOUT_RECOVERY_RETRY_DELAY_MS = 900
const SESSION_TIMEOUT_RECOVERY_ATTEMPTS = 3
const FAST_MODE_NEXT_HAND_DELAY_MS = 120
const ROUND_RESULT_PREVIEW_MS = 200
const FAST_MODE_ROUND_RESULT_PREVIEW_MS = 140
const HAND_END_GLOW_MS = 120
const FAST_MODE_HAND_END_GLOW_MS = 90
const HAND_END_TRANSFER_MS = 360
const FAST_MODE_HAND_END_TRANSFER_MS = 180
const HAND_END_LAND_MS = 120
const FAST_MODE_HAND_END_LAND_MS = 70
const HAND_END_SCORE_SETTLE_MS = 80
const FAST_MODE_HAND_END_SCORE_SETTLE_MS = 30
const SCORE_PULSE_MS = 520
const FAST_MODE_SCORE_PULSE_MS = 180
const NEXT_HAND_AFTER_PAYOFF_DELAY_MS = 0
const FAST_MODE_NEXT_HAND_AFTER_PAYOFF_DELAY_MS = 40
const FAROL_INTRO_PLAYABLE_HOLD_MS = 2000
const FAROL_INTRO_SETTLE_MS = 1600
type FarolIntroPhase = 'tilted' | 'settling' | null
type DealTarget = 'player' | 'opponent'

type QueuedSoundCue = {
  cue: Exclude<SoundCue, 'ui_click'>
  actor?: 'hero' | 'villain'
  scorePoints?: number
  stake?: number
  delayMs?: number
}
type OpponentPlaySoundCue = Extract<SoundCue, 'card_play' | 'card_hide'>
type OptimisticStakeSound = {
  action: 'raise' | 'reraise'
  stake: number
  fromStake: number
  playedAtMs: number
}
type HeroFaceDownPlaySoundOverride = 'card_play' | 'suppress'
function MotionCardBackGraphic({ deckSystem }: { deckSystem: DeckSystem }) {
  return (
    <DeckCard
      system={deckSystem}
      rank={1}
      suit="oros"
      size="lg"
      faceDown={true}
      style={{ width: '100%', height: '100%' }}
    />
  )
}

const EMPTY_SESSION_CARDS: SessionCard[] = []

type StakeFxTimingTarget = Pick<StakeFx, 'action'> & Partial<Pick<StakeFx, 'actor'>>

function removeStagedFaceDownCardId(cardIds: Set<string>, cardId: string) {
  if (!cardIds.has(cardId)) return cardIds

  const nextCardIds = new Set(cardIds)
  nextCardIds.delete(cardId)
  return nextCardIds
}

function toggleStagedFaceDownCardId(cardIds: Set<string>, cardId: string) {
  const nextCardIds = new Set(cardIds)
  if (nextCardIds.has(cardId)) {
    nextCardIds.delete(cardId)
  } else {
    nextCardIds.add(cardId)
  }
  return nextCardIds
}

function filterStagedFaceDownCardIds(cardIds: Set<string>, hand: readonly SessionCard[] | null | undefined) {
  if (cardIds.size === 0) return cardIds
  if (!hand?.length) return new Set<string>()

  const handCardIds = new Set(hand.map((card) => card.id))
  const nextCardIds = new Set<string>()
  let changed = false

  cardIds.forEach((cardId) => {
    if (handCardIds.has(cardId)) {
      nextCardIds.add(cardId)
    } else {
      changed = true
    }
  })

  return changed ? nextCardIds : cardIds
}

function isVillainDeclineStakeFx(stakeFx: StakeFxTimingTarget | null) {
  return stakeFx?.actor === 'villain' && stakeFx.action === 'decline'
}

function stakeFxOverlayDurationMs(stakeFx: StakeFxTimingTarget | null) {
  if (isVillainDeclineStakeFx(stakeFx)) return VILLAIN_DECLINE_STAKE_FX_MS
  return stakeFx?.action === 'accept' ? ACCEPT_STAKE_FX_MS : STAKE_FX_MS
}

function stakeFxBadgeDurationMs(stakeFx: StakeFxTimingTarget | null) {
  if (isVillainDeclineStakeFx(stakeFx)) return VILLAIN_DECLINE_STAKE_FX_BADGE_MS
  return stakeFx?.action === 'accept' ? ACCEPT_STAKE_FX_BADGE_MS : STAKE_FX_BADGE_MS
}

function stakeFxVisibleDurationMs(stakeFx: StakeFxTimingTarget | null) {
  return Math.max(stakeFxOverlayDurationMs(stakeFx), stakeFxBadgeDurationMs(stakeFx))
}

type FixedMotionPoint = {
  x: number
  y: number
}

type DealAnimation = {
  step: number
  from: FixedMotionPoint
  to: FixedMotionPoint
  width: number
  height: number
  borderRadius: number
  rotateFrom: number
  rotateTo: number
}

type OverlayAnimation = {
  cardId: string
  from: FixedMotionPoint
  to: FixedMotionPoint
  width: number
  height: number
  borderRadius: number
  rotateFrom: number
  rotateTo: number
  toWidth?: number
  toHeight?: number
  toBorderRadius?: number
}

type ResolvedRoundPreview = {
  heroCard: CardDisplay | null
  villainCard: CardDisplay | null
  winner: Seat | null
}

const DEAL_ORDER: Array<{ target: DealTarget; index: number }> = [
  { target: 'player', index: 0 },
  { target: 'opponent', index: 0 },
  { target: 'player', index: 1 },
  { target: 'opponent', index: 1 },
  { target: 'player', index: 2 },
  { target: 'opponent', index: 2 },
]

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

function getMotionElementRect(element: Element | null): DOMRect | null {
  if (!element) return null
  const cardElement = element.querySelector?.('.card, .card-ref') as HTMLElement | null
  return (cardElement ?? element).getBoundingClientRect()
}

function getMotionElementBorderRadius(element: Element | null) {
  if (!element) return 8
  const cardElement = (element.querySelector?.('.card, .card-ref') as HTMLElement | null) ?? (
    element instanceof HTMLElement ? element : null
  )
  if (!cardElement) return 8
  const resolved = Number.parseFloat(window.getComputedStyle(cardElement).borderTopLeftRadius)
  return Number.isFinite(resolved) ? resolved : 8
}

function getMotionElementSize(element: Element | null) {
  if (!element) return null
  const cardElement = (element.querySelector?.('.card, .card-ref') as HTMLElement | null) ?? (
    element instanceof HTMLElement ? element : null
  )
  if (!cardElement) return null

  const style = window.getComputedStyle(cardElement)
  const width = Number.parseFloat(style.width)
  const height = Number.parseFloat(style.height)
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    return { width, height }
  }

  const rect = cardElement.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  return { width: rect.width, height: rect.height }
}

function getMotionElementRotationDeg(element: Element | null) {
  if (!(element instanceof HTMLElement)) return 0
  const transform = window.getComputedStyle(element).transform
  if (!transform || transform === 'none') return 0

  const matrix = new DOMMatrixReadOnly(transform)
  const resolved = Math.atan2(matrix.b, matrix.a) * (180 / Math.PI)
  return Number.isFinite(resolved) ? resolved : 0
}

function nextFrame() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

function nowMs() {
  return typeof window !== 'undefined' && 'performance' in window
    ? window.performance.now()
    : Date.now()
}

function isRaiseStakeAction(action: Pick<StakeFx, 'action'>['action']): action is OptimisticStakeSound['action'] {
  return action === 'raise' || action === 'reraise'
}

function resolveOptimisticStakeResponseDelayMs(
  optimisticStakeSound: OptimisticStakeSound | null,
  nextStakeFx: Pick<StakeFx, 'actor' | 'action' | 'stake'> | null,
  source: SessionSnapshotSource,
  fastModeEnabled = false,
) {
  if (source !== 'action' || fastModeEnabled || !optimisticStakeSound || nextStakeFx?.actor !== 'villain') {
    return 0
  }

  const ageMs = nowMs() - optimisticStakeSound.playedAtMs
  if (ageMs < 0 || ageMs > OPTIMISTIC_STAKE_RESPONSE_MAX_AGE_MS) {
    return 0
  }

  const minimumRaiseReadMs = minimumRaiseResponseReadMs({
    action: optimisticStakeSound.action,
    stake: optimisticStakeSound.stake,
    baseVisibleMs: stakeFxVisibleDurationMs(optimisticStakeSound),
    gapMs: STAKE_RESPONSE_REVEAL_GAP_MS,
    followDelayMs: STAKE_RESPONSE_FOLLOW_DELAY_MS,
    fastModeEnabled,
  })

  return Math.max(0, minimumRaiseReadMs - ageMs)
}

function scoreDeltaForSeat(
  previousSession: SessionPayload | null,
  nextSession: SessionPayload,
  seat: Seat,
) {
  if (!previousSession) return 0
  const key = `${seat}` as keyof SessionPayload['publicView']['score']
  return nextSession.publicView.score[key] - previousSession.publicView.score[key]
}

function deriveSkippedOptimisticRaiseResponseFx(
  optimisticStakeSound: OptimisticStakeSound | null,
  previousSession: SessionPayload | null,
  nextSession: SessionPayload,
  confirmedStakeFx: Omit<StakeFx, 'runId'> | null,
  source: SessionSnapshotSource,
): Omit<StakeFx, 'runId'> | null {
  if (
    source !== 'action' ||
    !optimisticStakeSound ||
    confirmedStakeFx ||
    !previousSession ||
    scoreDeltaForSeat(previousSession, nextSession, nextSession.humanPlayer) <= 0
  ) {
    return null
  }

  return {
    actor: 'villain',
    action: 'decline',
    stake: optimisticStakeSound.stake,
    fromStake: optimisticStakeSound.fromStake,
  }
}

function optimisticStakeSoundFromActiveFx(stakeFx: StakeFx | null): OptimisticStakeSound | null {
  if (!stakeFx || stakeFx.actor !== 'hero' || !isRaiseStakeAction(stakeFx.action)) {
    return null
  }

  return {
    action: stakeFx.action,
    stake: stakeFx.stake,
    fromStake: stakeFx.fromStake,
    playedAtMs: nowMs(),
  }
}

function optimisticStakeSoundFromAction(
  previousSession: SessionPayload | null,
  action: SessionAction | null,
): OptimisticStakeSound | null {
  if (!previousSession || !action) return null

  const stakeFx = deriveOptimisticStakeFx(previousSession, action)
  if (!stakeFx || stakeFx.actor !== 'hero' || !isRaiseStakeAction(stakeFx.action)) {
    return null
  }

  return {
    action: stakeFx.action,
    stake: stakeFx.stake,
    fromStake: stakeFx.fromStake,
    playedAtMs: nowMs(),
  }
}

function endedOnEmptyTable(session: SessionPayload) {
  const hand = session.state.current_hand?.state
  return !session.publicView.hand_in_progress && session.publicView.winner == null &&
    !hand?.completed_rounds.length && !hand?.current_round.plays.length
}

function isFreshHandSnapshot(session: SessionPayload | null) {
  if (!session?.publicView.hand_in_progress || !session.state.current_hand || !session.playerView.hand) {
    return false
  }

  const handState = session.state.current_hand.state
  return handState.completed_rounds.length === 0 && handState.current_round.plays.length === 0
}

function didStartNewHand(
  previousSession: SessionPayload | null,
  nextSession: SessionPayload,
  source: SessionSnapshotSource,
) {
  if (source === 'load') return false
  if (!nextSession.publicView.hand_in_progress || !nextSession.state.current_hand || !nextSession.playerView.hand) {
    return false
  }
  if (source === 'create' || source === 'next-hand') return true
  if (!isFreshHandSnapshot(nextSession)) return false
  const nextCurrentHand = nextSession.state.current_hand
  const nextPlayerHand = nextSession.playerView.hand
  if (!nextCurrentHand || !nextPlayerHand) return false
  if (!previousSession) return true
  if (!previousSession.publicView.hand_in_progress || !previousSession.state.current_hand || !previousSession.playerView.hand) {
    return true
  }

  const previousHand = previousSession.state.current_hand.state
  const nextHand = nextCurrentHand.state

  if (previousHand.completed_rounds.length > 0 || previousHand.current_round.plays.length > 0) {
    return true
  }

  if (previousSession.playerView.hand.hand.length !== nextPlayerHand.hand.length) {
    return true
  }

  if (previousHand.dealer !== nextHand.dealer) return true
  if (previousHand.turnup.rank !== nextHand.turnup.rank || previousHand.turnup.suit !== nextHand.turnup.suit) {
    return true
  }

  return previousSession.playerView.hand.hand.some(
    (card, index) => card.id !== nextPlayerHand.hand[index]?.id,
  )
}

function hasPendingBotElevenDecision(session: SessionPayload | null) {
  const pendingDecision = session?.playerView.hand?.public_state.pending_decision ?? null
  return pendingDecision?.type === 'mao_de_onze' && pendingDecision.player === session?.botPlayer
}

function flattenHandPlays(session: SessionPayload | null) {
  const handState = session?.state.current_hand?.state
  if (!handState) return []

  return [
    ...handState.completed_rounds.flatMap((round) => round.plays),
    ...handState.current_round.plays,
  ]
}

function didScoreChange(previousSession: SessionPayload | null, nextSession: SessionPayload) {
  if (!previousSession) return false

  return (
    previousSession.publicView.score['0'] !== nextSession.publicView.score['0'] ||
    previousSession.publicView.score['1'] !== nextSession.publicView.score['1']
  )
}

function scoreChangePoints(previousSession: SessionPayload | null, nextSession: SessionPayload) {
  if (!previousSession) return 0

  return Math.max(
    0,
    nextSession.publicView.score['0'] - previousSession.publicView.score['0'],
    nextSession.publicView.score['1'] - previousSession.publicView.score['1'],
  )
}

function scoreChangeWinner(previousSession: SessionPayload | null, nextSession: SessionPayload): ScoreSide | null {
  if (!previousSession) return null

  const keys = heroVillainScoreKeys(nextSession.humanPlayer)
  const heroDelta = nextSession.publicView.score[keys.hero] - previousSession.publicView.score[keys.hero]
  const villainDelta = nextSession.publicView.score[keys.villain] - previousSession.publicView.score[keys.villain]
  if (heroDelta > 0) return 'hero'
  if (villainDelta > 0) return 'villain'
  return null
}

function safePositivePointCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0
}

function handValueForScoreSound(
  previousSession: SessionPayload | null,
  nextSession: SessionPayload,
) {
  return [
    previousSession?.state.current_hand?.state.hand_value,
    previousSession?.publicView.hand?.hand_value,
    previousSession?.playerView.hand?.public_state.hand_value,
    nextSession.state.current_hand?.state.hand_value,
    nextSession.publicView.hand?.hand_value,
    nextSession.playerView.hand?.public_state.hand_value,
  ].reduce<number>((best, candidate) => Math.max(best, safePositivePointCount(candidate)), 0)
}

function scoreSoundPointsForSessionChange(
  previousSession: SessionPayload | null,
  nextSession: SessionPayload,
  scorePoints: number = scoreChangePoints(previousSession, nextSession),
) {
  if (scorePoints <= 0) return 0

  const winner = scoreChangeWinner(previousSession, nextSession)
  const displayPreviousScore = sessionDisplayScore(previousSession)
  const displayNextScore = sessionDisplayScore(nextSession)
  const handValue = handValueForScoreSound(previousSession, nextSession)

  return resolveScoreSoundPoints({
    scorePoints,
    handValue,
    previousScore: displayPreviousScore,
    nextScore: displayNextScore,
    winner,
  })
}


function sessionDisplayScore(session: SessionPayload | null): DisplayScore {
  if (!session) return { hero: 0, villain: 0 }

  const keys = heroVillainScoreKeys(session.humanPlayer)
  return {
    hero: session.publicView.score[keys.hero],
    villain: session.publicView.score[keys.villain],
  }
}

function heroVillainScoreKeys(humanPlayer: Seat) {
  return humanPlayer === 0
    ? { hero: '0' as const, villain: '1' as const }
    : { hero: '1' as const, villain: '0' as const }
}

function stakeActionLabel(
  action: SessionAction | null,
  labels: {
    acceptRaise: string
    playFor3: string
    raiseTo: (stake: number) => string
  },
) {
  if (!action) return null
  if (action.type === 'accept_raise') return labels.acceptRaise
  if (action.type === 'accept_eleven') return labels.playFor3
  if (action.type === 'raise') return labels.raiseTo(action.to)
  return null
}

function scoreSideForSeat(seat: Seat | null | undefined, humanPlayer: Seat): ScoreSide | null {
  if (seat == null) return null
  return seat === humanPlayer ? 'hero' : 'villain'
}

function dealerSideForSession(session: SessionPayload | null): GatherDealerSide {
  if (!session) return 'hero'
  const dealer = session.publicView.next_dealer ?? session.state.next_dealer
  return dealer === session.humanPlayer ? 'hero' : 'villain'
}

function dealerMarkSideForSession(session: SessionPayload | null): 'hero' | 'villain' | null {
  const dealer = session?.state.current_hand?.state.dealer
  if (!session || dealer == null) return null
  return dealer === session.humanPlayer ? 'hero' : 'villain'
}

function deriveHandEndPayoff(
  previousSession: SessionPayload | null,
  nextSession: SessionPayload,
): HandEndPayoff | null {
  if (!previousSession || !didScoreChange(previousSession, nextSession)) return null

  const keys = heroVillainScoreKeys(nextSession.humanPlayer)
  const heroDelta = nextSession.publicView.score[keys.hero] - previousSession.publicView.score[keys.hero]
  const villainDelta = nextSession.publicView.score[keys.villain] - previousSession.publicView.score[keys.villain]
  const winner = heroDelta > 0
    ? 'hero'
    : villainDelta > 0
      ? 'villain'
      : scoreSideForSeat(
          nextSession.state.current_hand?.hand_winner
          ?? nextSession.playerView.hand?.public_state.hand_winner
          ?? null,
          nextSession.humanPlayer,
        )
  const points = winner === 'hero'
    ? heroDelta
    : winner === 'villain'
      ? villainDelta
      : Math.max(heroDelta, villainDelta)

  if (!winner || points <= 0) return null

  const previousScore = sessionDisplayScore(previousSession)
  const nextScore = sessionDisplayScore(nextSession)

  return {
    winner,
    points,
    scoreSoundPoints: scoreSoundPointsForSessionChange(previousSession, nextSession, points),
    completedRoundCount: nextSession.state.current_hand?.state.completed_rounds.length
      ?? previousSession.state.current_hand?.state.completed_rounds.length
      ?? 0,
    previousScore,
    nextScore,
  }
}

function cardDisplayFromStatePlay(play: StatePlay | null): CardDisplay | null {
  if (!play) return null
  if (play.visibility === 'down') {
    return { id: play.card.id, rank: '?', suit: '?', hidden: true }
  }
  return { id: play.card.id, rank: play.card.rank, suit: play.card.suit }
}

function cardSoundCueForDisplay(card: CardDisplay | null): OpponentPlaySoundCue {
  return card?.hidden ? 'card_hide' : 'card_play'
}

function cardDisplayFromPublicPlay(play: PublicPlay | null): CardDisplay | null {
  if (!play) return null
  if (play.visibility === 'down') {
    return { id: `play-${play.player}-down`, rank: '?', suit: '?', hidden: true }
  }
  if (!play.card) return null
  return { id: `play-${play.player}-up`, rank: play.card.rank, suit: play.card.suit }
}

function currentRoundCardForSeat(
  session: SessionPayload | null,
  player: Seat | null | undefined,
): CardDisplay | null {
  if (!session || player == null) return null

  const statePlay = session.state.current_hand?.state.current_round.plays
    ? statePlayForSeat(session.state.current_hand.state.current_round.plays, player)
    : null
  if (statePlay) {
    return cardDisplayFromStatePlay(statePlay)
  }

  return cardDisplayFromPublicPlay(playForSeat(session.playerView, player))
}

function deriveResolvedRoundPreview(
  previousSession: SessionPayload | null,
  nextSession: SessionPayload,
): ResolvedRoundPreview | null {
  const previousRounds = previousSession?.state.current_hand?.state.completed_rounds.length ?? 0
  const nextRounds = nextSession.state.current_hand?.state.completed_rounds.length ?? 0
  if (!previousSession || nextRounds <= previousRounds) return null

  const latestRound = nextSession.state.current_hand?.state.completed_rounds.at(-1)
  if (!latestRound) return null

  return {
    heroCard: cardDisplayFromStatePlay(completedRoundForSeat(latestRound, nextSession.humanPlayer)),
    villainCard: cardDisplayFromStatePlay(completedRoundForSeat(latestRound, nextSession.botPlayer)),
    winner: latestRound.winner ?? null,
  }
}

function deriveSessionSoundCues(
  previousSession: SessionPayload | null,
  nextSession: SessionPayload,
  source: SessionSnapshotSource,
): QueuedSoundCue[] {
  if (didStartNewHand(previousSession, nextSession, source)) {
    return []
  }

  const cues: QueuedSoundCue[] = []
  const nextHandState = nextSession.state.current_hand?.state ?? null

  if (!nextHandState) {
    const scorePoints = scoreChangePoints(previousSession, nextSession)
    const scoreSoundPoints = scoreSoundPointsForSessionChange(previousSession, nextSession, scorePoints)
    if (scoreSoundPoints > 0) {
      cues.push({ cue: 'score', scorePoints: scoreSoundPoints })
    }

    return cues
  }

  const previousPlays = flattenHandPlays(previousSession)
  const nextPlays = flattenHandPlays(nextSession)
  if (nextPlays.length > previousPlays.length) {
    for (const play of nextPlays.slice(previousPlays.length)) {
      cues.push({
        cue: play.visibility === 'down' ? 'card_hide' : 'card_play',
        actor: play.player === nextSession.humanPlayer
          ? 'hero'
          : play.player === nextSession.botPlayer
            ? 'villain'
            : undefined,
      })
    }
  }

  const nextStakeFx = deriveStakeFxFromSessionDiff(previousSession, nextSession, source)
  if (nextStakeFx) {
    cues.push({
      cue: soundCueForStakeFx(nextStakeFx),
      stake: nextStakeFx.stake,
    })
  }

  const scorePoints = scoreChangePoints(previousSession, nextSession)
  const scoreSoundPoints = scoreSoundPointsForSessionChange(previousSession, nextSession, scorePoints)
  if (scoreSoundPoints > 0) {
    cues.push({ cue: 'score', scorePoints: scoreSoundPoints })
  }

  return cues
}

function cardLabel(card: { rank: string; suit: string }) {
  return `${card.rank}${suitGlyph(card.suit)}`
}

function playerSubjectLabel(player: number | null | undefined, humanPlayer: Seat) {
  if (player == null) return 'Tie'
  return player === humanPlayer ? 'You' : 'They'
}

function readScorepadCanUsePaper() {
  if (typeof window === 'undefined') return true
  return window.innerWidth >= 960 && window.innerHeight >= 610
}

function buildHandSummary(previous: SessionPayload, next: SessionPayload): StoredReviewSummary | null {
  const keys = heroVillainScoreKeys(next.humanPlayer)
  const seat0Delta = next.publicView.score['0'] - previous.publicView.score['0']
  const seat1Delta = next.publicView.score['1'] - previous.publicView.score['1']
  const points = Math.max(seat0Delta, seat1Delta)

  if (points <= 0) return null

  const winner = seat0Delta > 0 ? 0 : seat1Delta > 0 ? 1 : null
  const previousRounds = buildStoredReviewRounds(
    previous.state.current_hand?.state.completed_rounds,
    {
      currentRound: previous.state.current_hand?.state.current_round,
      turnup: previous.state.current_hand?.state.turnup ?? null,
      humanPlayer: next.humanPlayer,
    },
  )
  const nextRounds = buildStoredReviewRounds(
    next.state.current_hand?.state.completed_rounds,
    {
      currentRound: next.state.current_hand?.state.current_round,
      turnup: next.state.current_hand?.state.turnup ?? null,
      humanPlayer: next.humanPlayer,
    },
  )
  const rounds = nextRounds.length > previousRounds.length
    ? nextRounds
    : previousRounds
  const pendingRaise = previous.playerView.hand?.public_state.pending_raise
  const pendingDecision = previous.playerView.hand?.public_state.pending_decision

  let reason = 'Hand played to completion.'
  if (pendingRaise) {
    reason = pendingRaise.raised_by === winner
      ? `${playerSubjectLabel(winner, next.humanPlayer)} took the pot when the raise was declined.`
      : 'The hand stayed live after a raise and then resolved on the table.'
  } else if (pendingDecision) {
    reason = winner == null
      ? 'The hand ended on the eleven-hand decision.'
      : `${playerSubjectLabel(winner, next.humanPlayer)} collected the hand on the eleven-hand decision.`
  } else if (winner != null) {
    reason = `${playerSubjectLabel(winner, next.humanPlayer)} won the rounds needed to secure the hand.`
  }

  return {
    winner,
    points,
    scoreBefore: {
      hero: previous.publicView.score[keys.hero],
      villain: previous.publicView.score[keys.villain],
    },
    score: {
      hero: next.publicView.score[keys.hero],
      villain: next.publicView.score[keys.villain],
    },
    rounds,
    handValue: previous.playerView.hand?.public_state.hand_value ?? previous.publicView.hand?.hand_value ?? 1,
    turnup: previous.state.current_hand?.state.turnup
      ? cardLabel(previous.state.current_hand.state.turnup)
      : null,
    dealer: previous.state.current_hand?.state.dealer ?? null,
    reason,
  }
}

function countRemainingCards(view: PlayerSessionView, player: Seat) {
  if (!view.hand) return 0
  if (player === view.player) return view.hand.hand.length
  const playedThisRound = view.hand.public_state.current_round.plays.filter(
    (play) => play.player === player,
  ).length
  return Math.max(0, 3 - view.hand.public_state.completed_rounds.length - playedThisRound)
}

function currentHandSlotKey(session: SessionPayload | null) {
  const hand = session?.state.current_hand?.state
  if (!session || !hand) return null

  // Deliberately excludes hand.score: the engine mutates it inside the current
  // hand state when the hand ends, and a key change mid-display would reset the
  // player's hand slots.
  // The dealer alternates every hand, so consecutive hands always differ.
  return [
    session.matchId,
    hand.dealer,
    hand.turnup.rank,
    hand.turnup.suit,
  ].join(':')
}

function playedCardIdsForSeat(session: SessionPayload | null, player: Seat | null | undefined) {
  if (player == null) return []
  return flattenHandPlays(session)
    .filter((play) => play.player === player)
    .map((play) => play.card.id)
}

function playForSeat(view: PlayerSessionView, player: Seat): PublicPlay | null {
  return (
    view.hand?.public_state.current_round.plays.find((play) => play.player === player) ?? null
  )
}

function statePlayForSeat(plays: StatePlay[], player: Seat) {
  return plays.find((play) => play.player === player) ?? null
}

function completedRoundForSeat(round: StateCompletedRound, player: Seat) {
  return round.plays.find((play) => play.player === player) ?? null
}

function legalActionForCard(
  actions: SessionAction[],
  cardId: string,
  type: 'play_face_up' | 'play_face_down',
) {
  return actions.find(
    (action) =>
      action.type === type && 'card_id' in action && action.card_id === cardId,
  )
}

function groupedActions(actions: SessionAction[]) {
  return {
    raise: actions.find((a) => a.type === 'raise') as
      | Extract<SessionAction, { type: 'raise' }>
      | undefined,
    acceptRaise: actions.find((a) => a.type === 'accept_raise'),
    fold: actions.find((a) => a.type === 'fold'),
    acceptEleven: actions.find((a) => a.type === 'accept_eleven'),
    concedeHand: actions.find((a) => a.type === 'concede_hand'),
    foldEleven: actions.find((a) => a.type === 'fold_eleven'),
  }
}

function withClientTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
  abortController?: AbortController,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      // Abort the underlying request so a slow server can't commit the action
      // after we've already reported a timeout and recovered from a snapshot.
      abortController?.abort()
      reject(new SessionRequestError(message, 'CLIENT_TIMEOUT', 504))
    }, ms)
    promise.then(
      (value) => { window.clearTimeout(timeoutId); resolve(value) },
      (error) => { window.clearTimeout(timeoutId); reject(error) },
    )
  })
}

function isEngineTimeoutError(error: unknown) {
  if (!(error instanceof SessionRequestError)) return false
  return normalizeLiveSessionErrorCode(error.code, error.status) === 'ENGINE_TIMEOUT'
}

function getInitialBrowserOnline() {
  if (typeof navigator === 'undefined') return true
  return navigator.onLine
}

function matchNotFoundReasonForFailure(
  failure: SessionFailureState | null,
  isBrowserOnline: boolean,
  recent: RecentLiveMatch | null,
): MatchNotFoundReason | null {
  if (!failure || failure.startFailure) return null
  if (!isBrowserOnline && failure.retryMatchId && !isLocalMatch(failure.retryMatchId) && failure.code === 'ENGINE_UNAVAILABLE') return 'offline'
  if (recent?.checkpoint && recent.matchId === failure.retryMatchId && shouldClearBrokenMatchQuery(failure.code)) return 'saved'
  if (failure.code === 'MATCH_EXPIRED') return 'expired'
  if (failure.code === 'MATCH_NOT_FOUND' || failure.code === 'MATCH_FORBIDDEN') return 'notfound'
  return null
}

export default function LiveGame() {
  const tCommon = useTranslations('Common')
  const tBot = useTranslations('Bot')
  const tConnection = useTranslations('Live.connection')
  const tStatus = useTranslations('Live.status')
  const tActions = useTranslations('Live.actions')
  const tStakeFx = useTranslations('Live.stakeFx')
  const tNewMatch = useTranslations('Live.newMatch')
  const tRecent = useTranslations('Live.recent')
  const tStudy = useTranslations('Live.handLog')
  const locale = useLocale()
  const router = useRouter()
  const searchParams = useSearchParams()
  const showDevControls = areLiveDevControlsEnabled()
  const [arcadeRival, setArcadeRival] = useState<ArcadeRival>('simple')
  const [selectedBotKind, setSelectedBotKind] = useState<BotKind>('heuristic')
  const [selectedBotProfile, setSelectedBotProfile] = useState<BotProfile>('balanced')
  const [selectedBotModel, setSelectedBotModel] = useState('')
  // Bring-your-own-key: deliberately in-memory only — never persisted to
  // localStorage (unlike the other match-setup prefs) and sent only on match
  // creation.
  const [selectedApiKey, setSelectedApiKey] = useState('')
  const [recentPlay, setRecentPlay] = useState<RecentLiveMatch | null>(null)
  const [recentPractice, setRecentPractice] = useState<RecentLiveMatch | null>(null)
  function refreshMatches() {
    setRecentPlay(readRecentLiveMatch())
    setRecentPractice(readRecentLiveMatch(true))
  }
  const [isBrowserOnline, setIsBrowserOnline] = useState(true)
  const [offlineShellState, setOfflineShellState] = useState('installing')
  const {
    overlayMenuOpen,
    setOverlayMenuOpen,
    setOverlayMenuRef,
    closeOverlayMenus,
    activeUtilitySurface,
    setActiveUtilitySurface,
    toggleSettingsDrawer,
    launcherTransitioningOut,
    setLauncherTransitioningOut,
    compactViewport,
  } = useLivePanelLayout()
  const closeUtilitySurface = useCallback(() => {
    closeOverlayMenus()
    setActiveUtilitySurface(null)
  }, [closeOverlayMenus, setActiveUtilitySurface])
  const [activeDrill, setActiveDrill] = useState<Drill>()
  const practiceOpeningRef = useRef<string | undefined>(undefined)
  const [newMatchDealerChoice, setNewMatchDealerChoice] = useState<DealerChoice>('random')
  const [pendingNewMatchRequest, setPendingNewMatchRequest] = useState<PendingNewMatchRequest | null>(null)
  const startAttemptRef = useRef<StartMatchAttempt | null>(null)
  const [llmProviders, setLlmProviders] = useState<LlmProviderCatalog[]>([])
  const [solverAvailability, setSolverAvailability] = useState<'loading' | 'available' | 'unavailable'>('loading')
  const solverAvailable = solverAvailability === 'available'
  const [gamePreferences, setGamePreferences] = useState<LiveGamePreferences>(() => buildDefaultLiveGamePreferences())
  const [soundSettings, setSoundSettings] = useState<LiveSoundSettings>(() => buildDefaultLiveSoundSettings())
  const [strengthGuideDiscovery, setStrengthGuideDiscovery] = useState<StrengthGuideDiscovery>(() => buildDefaultStrengthGuideDiscovery())
  const [guidePhase, setGuidePhase] = useState<GuidePhase>('closed')
  const [introMatchId, setIntroMatchId] = useState<string | null>(null)
  const strengthGuideOpen = guidePhase !== 'closed'
  const openStrengthGuide = useCallback(() => setGuidePhase('opening'), [])
  const closeStrengthGuide = useCallback(() => {
    setGuidePhase(current => current === 'closed' ? current : 'closing')
  }, [])
  const finishGuideMotion = useCallback(() => {
    if (guidePhase === 'closing') {
      setStrengthGuideDiscovery(markStrengthGuideOpened)
      setGuidePhase('closed')
    } else {
      setGuidePhase('open')
    }
  }, [guidePhase])
  const toggleStrengthGuide = strengthGuideOpen ? closeStrengthGuide : openStrengthGuide
  const deckSystem = gamePreferences.deckSystem
  const fastModeEnabled = gamePreferences.fastMode
  const withFastMode = useCallback(
    (normalMs: number, fastMs = 0) => (fastModeEnabled ? fastMs : normalMs),
    [fastModeEnabled],
  )
  const layoutMoveDurationS = fastModeEnabled ? 0 : LAYOUT_MOVE_DURATION_S
  const dealAnimDurationMs = withFastMode(DEAL_ANIM_DURATION_MS)
  const dealAnimDurationS = dealAnimDurationMs / 1000
  const heroDealFlipDelayMs = withFastMode(HERO_DEAL_FLIP_DELAY_MS)
  const opponentPlayOverlayMs = withFastMode(OPPONENT_PLAY_OVERLAY_MS)
  const openingVillainActionDelayMs = withFastMode(OPENING_VILLAIN_ACTION_DELAY_MS)
  const botElevenDecisionAfterDealMs = withFastMode(BOT_ELEVEN_DECISION_AFTER_DEAL_MS)
  const matchResultSoundDelayMs = withFastMode(MATCH_RESULT_SOUND_DELAY_MS)
  const nextHandDelayMs = withFastMode(NEXT_HAND_DELAY_MS, FAST_MODE_NEXT_HAND_DELAY_MS)
  const roundResultPreviewMs = withFastMode(
    ROUND_RESULT_PREVIEW_MS,
    FAST_MODE_ROUND_RESULT_PREVIEW_MS,
  )
  const heroPlayMotionSettleMs = withFastMode(HERO_PLAY_MOTION_MS)
  const heroResponseFollowDelayMs = withFastMode(HERO_RESPONSE_FOLLOW_DELAY_MS)
  const postRoundStakeRevealGapMs = withFastMode(POST_ROUND_STAKE_REVEAL_GAP_MS)
  const acceptResponseFollowDelayMs = withFastMode(ACCEPT_RESPONSE_FOLLOW_DELAY_MS)
  const handEndGlowMs = withFastMode(HAND_END_GLOW_MS, FAST_MODE_HAND_END_GLOW_MS)
  const handEndTransferMs = withFastMode(HAND_END_TRANSFER_MS, FAST_MODE_HAND_END_TRANSFER_MS)
  const handEndLandMs = withFastMode(HAND_END_LAND_MS, FAST_MODE_HAND_END_LAND_MS)
  const handEndScoreSettleMs = withFastMode(HAND_END_SCORE_SETTLE_MS, FAST_MODE_HAND_END_SCORE_SETTLE_MS)
  const scorePulseMs = withFastMode(SCORE_PULSE_MS, FAST_MODE_SCORE_PULSE_MS)
  const betweenHandGatherMs = withFastMode(BETWEEN_HAND_GATHER_MS)
  const nextHandAfterPayoffDelayMs = withFastMode(
    NEXT_HAND_AFTER_PAYOFF_DELAY_MS,
    FAST_MODE_NEXT_HAND_AFTER_PAYOFF_DELAY_MS,
  )
  const {
    session,
    bootMatchId,
    setBootMatchId,
    setLastHandReview,
    isPending,
    isAutoStartingHand,
    pendingAction,
    sessionFailure,
    setSessionFailure,
    dispatchEngineEvent,
    didBootRef,
    actionLockRef,
    previousSessionRef,
    lastHandEndPayoffRef,
    stakeCurrentRef,
    scoreRowRefs,
    scoreNumberRefs,
    displayScore,
    scorePulseState,
    handEndFx,
    activeHandEndPayoff,
    isHandEndSequenceRunning,
    betweenHandsGather,
    handEndFxRunIdRef,
    roundRefs,
    clearScorePulseTimeout,
    resetHandEndPayoffState,
    startBetweenHandsGather,
    clearBetweenHandsDeck,
    setIsHandEndSequenceRunning,
    runHandEndPayoffSequence,
  } = useLiveEngineState(searchParams.get('match'), {
    scorePulseMs,
    handEndGlowMs,
    handEndTransferMs,
    handEndLandMs,
    handEndScoreSettleMs,
  })
  const tLearn = useTranslations('Live.roster')
  const coach = useTranslations('Live.coach')
  const [reviewing, setReviewing] = useState(false)
  const { active: learning, departure, start: startLearning, review, retry: retryPractice, decisions, nextHand: clearDecisions } = useLearn(session, STUDY_MANIFEST_URL)
  const lastSlip = useRef(0)
  const drill = !learning ? undefined : recentPractice && recentPractice.matchId === session?.matchId
    ? recentPractice.drill : activeDrill
  const drillEnded = Boolean(drill && !session?.publicView.hand_in_progress)
  const lastDecision = learning ? decisions.at(-1) : undefined
  const handGraded = Boolean(lastDecision && !session?.publicView.hand_in_progress)
  const [editingSpot,setEditingSpot]=useState<Setup>()
  const [handsOpen, setHandsOpen] = useState(false)
  // Whether the engine service has solver policy artifacts mounted; gates the
  // solved-strategy opponent option in the launcher.
  useEffect(() => {
    if (!isBrowserOnline || !getInitialBrowserOnline()) return
    if (localVega) { setSolverAvailability('available'); return }
    setSolverAvailability('loading')
    let cancelled = false
    const controller = new AbortController()
    withClientTimeout(
      fetchSolverBotStatus({ signal: controller.signal }),
      SOLVER_STATUS_TIMEOUT_MS,
      'Checking solver availability took too long.',
      controller,
    )
      .then((status) => { if (!cancelled) setSolverAvailability(status.enabled ? 'available' : 'unavailable') })
      .catch(() => { if (!cancelled) setSolverAvailability('unavailable') })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [isBrowserOnline])
  // Deep link from the study lab: ?bot=solver preselects the solved-strategy
  // opponent once its artifacts are confirmed available. Applied once.
  const solverDeepLinkAppliedRef = useRef(false)
  useEffect(() => {
    if (solverDeepLinkAppliedRef.current) return
    if (searchParams.get('bot') !== 'solver' || !solverAvailable) return
    solverDeepLinkAppliedRef.current = true
    setSelectedBotKind('solver')
  }, [searchParams, solverAvailable])
  const currentHand = useMemo(() => session && handEntry(session), [session])
  const studyHref = STUDY_LAB_LINKS_ENABLED && isBrowserOnline && currentHand ? handHref(locale, currentHand) : null
  const [isLoadingProviders, setIsLoadingProviders] = useState(false)
  const [isDealingCards, setIsDealingCards] = useState(false)
  const [heroDealSlotsVisible, setHeroDealSlotsVisible] = useState([true, true, true])
  const [heroDealSlotsFaceDown, setHeroDealSlotsFaceDown] = useState([false, false, false])
  const [opponentDealSlotsVisible, setOpponentDealSlotsVisible] = useState([true, true, true])
  const [dealAnimations, setDealAnimations] = useState<DealAnimation[]>([])
  const [heroPlayOverlay, setHeroPlayOverlay] = useState<OverlayAnimation | null>(null)
  const [heroPlayOverlayReadyCardId, setHeroPlayOverlayReadyCardId] = useState<string | null>(null)
  const [opponentPlayOverlay, setOpponentPlayOverlay] = useState<(OverlayAnimation & { onLand: () => void }) | null>(null)
  const [pendingVillainRevealCardId, setPendingVillainRevealCardId] = useState<string | null>(null)
  const [pendingVillainRevealCount, setPendingVillainRevealCount] = useState(1)
  const [opponentRevealInFlight, setOpponentRevealInFlight] = useState(false)
  const [heroPlayMotionActive, setHeroPlayMotionActive] = useState(false)
  const [showPendingActionFeedback, setShowPendingActionFeedback] = useState(false)
  const [stakeFx, setStakeFx] = useState<StakeFx | null>(null)
  const [readyMatchCompleteResultKey, setReadyMatchCompleteResultKey] = useState<string | null>(null)
  const [visibleMatchWinner, setVisibleMatchWinner] = useState<Seat | null>(null)
  const [chooseOpponent, setChooseOpponent] = useState(false)
  const [dismissedMatchResultKey, setDismissedMatchResultKey] = useState<string | null>(null)
  const soundedResult = useRef<string | null>(null)
  const [usePostPayoffNextHandDelay, setUsePostPayoffNextHandDelay] = useState(false)
  const [stagedFaceDownCardIds, setStagedFaceDownCardIds] = useState<Set<string>>(() => new Set<string>())
  const pendingZap = useRef<StatePlay | undefined>(undefined)
  const pendingTie = useRef<ResolvedRoundPreview | null>(null)
  const [resolvedRoundPreview, setResolvedRoundPreview] = useState<ResolvedRoundPreview | null>(null)
  const [latchedVillainTableCard, setLatchedVillainTableCard] = useState<CardDisplay | null>(null)
  const [turnupFaceDown, setTurnupFaceDown] = useState(false)
  const [providerLoadIssue, setProviderLoadIssue] = useState<string | null>(null)
  const [didHydrateStoredUiSettings, setDidHydrateStoredUiSettings] = useState(false)
  const [farolIntroPhase, setFarolIntroPhase] = useState<FarolIntroPhase>(null)
  const [scorepadCanUsePaper, setScorepadCanUsePaper] = useState(readScorepadCanUsePaper)
  const [scorepadRolled, setScorepadRolled] = useState(false)
  const [stakeResponseRevealBlocked, setStakeResponseRevealBlocked] = useState(false)
  const [openingVillainActionBlocked, setOpeningVillainActionBlocked] = useState(false)
  const [devElevenFocusMode, setDevElevenFocusMode] = useState<ScorePadElevenFocusMode | null>(null)
  const farolIntroMatchIdRef = useRef<string | null>(null)
  const farolIntroSawDealRef = useRef(false)
  const farolIntroHoldTimeoutRef = useRef<number | null>(null)
  const farolIntroSettleTimeoutRef = useRef<number | null>(null)
  const {
    devPanelOpen,
    setDevPanelOpen,
    devPanelPosition,
    setDevPanelPosition,
    resetDevPanelPosition,
    isDraggingDevPanel,
    devPanelRef,
    devSectionOpenState,
    setDevSectionOpenState,
    clearDevPanelDrag,
    devAuditionThemeId,
    setDevAuditionThemeId,
    devAuditionCue,
    setDevAuditionCue,
    devClipboardMessage,
    devDealerChoice,
    setDevDealerChoice,
    devNextViraRank,
    setDevNextViraRank,
    devScoreHero,
    setDevScoreHero,
    devScoreVillain,
    setDevScoreVillain,
    devStakeResponseAction,
    setDevStakeResponseAction,
    devVillainCards,
    setDevVillainCards,
    devVillainCardsStale,
    setDevVillainCardsStale,
    devAnimStakeFrom,
    setDevAnimStakeFrom,
    devLampSwingLeadMs,
    setDevLampSwingLeadMs,
    devAnimScorePoints,
    setDevAnimScorePoints,
    devAnimScoreWinner,
    setDevAnimScoreWinner,
    devStakeFxActor,
    setDevStakeFxActor,
    devMatchCompletePreview,
    setDevMatchCompletePreview,
    devMatchCompletePreviewTimeoutRef,
    devMatchCompletePreviewRunIdRef,
    handleDevPanelPointerDown,
    clearDevClipboardTimeout,
    flashDevClipboardMessage,
    clearDevMatchCompletePreviewTimeout,
    clearDevMatchCompletePreview,
  } = useLiveDevControls(session?.matchId ?? bootMatchId)
  const playerSlotRefs = useRef<(HTMLDivElement | null)[]>([])
  const opponentSlotRefs = useRef<(HTMLDivElement | null)[]>([])
  const heroHandSlotStateRef = useRef<StableHandSlotState | null>(null)
  const heroHandSlotIndexByCardIdRef = useRef<Map<string, number>>(new Map())
  const dealRunIdRef = useRef(0)
  const heroPlayOverlayRunIdRef = useRef(0)
  const heroPlayOverlayTimeoutRef = useRef<number | null>(null)
  const opponentPlayRunIdRef = useRef(0)
  const pendingVillainRevealNextRef = useRef<{ cardId: string; count: number } | null>(null)
  const applySessionSnapshotRef = useRef<((nextSession: SessionPayload, source: SessionSnapshotSource) => void) | null>(null)
  const resumeDeferredBotElevenDecisionRef = useRef<((matchId: string) => void) | null>(null)
  const heroFlipTimeoutsRef = useRef<number[]>([])
  const queuedSoundTimeoutsRef = useRef<number[]>([])
  const botElevenDecisionTimeoutRef = useRef<number | null>(null)
  const openingVillainActionDelayTimeoutRef = useRef<number | null>(null)
  const matchResultOverlayTimeoutRef = useRef<number | null>(null)
  const roundResultPreviewTimeoutRef = useRef<number | null>(null)
  const heroPlayMotionTimeoutRef = useRef<number | null>(null)
  const heroPlayRevealReadyAtRef = useRef<number | null>(null)
  const queuedOpponentRevealAfterHeroPlayRef = useRef<{ sourceIndex: number; cardId: string; soundCue: OpponentPlaySoundCue; onLand?: () => void } | null>(null)
  const queuedOpponentRevealTimeoutRef = useRef<number | null>(null)
  const turnupRef = useRef<HTMLDivElement | null>(null)
  const currentOpponentCardRef = useRef<HTMLDivElement | null>(null)
  const currentPlayerCardRef = useRef<HTMLDivElement | null>(null)
  const heroPlayMotionElementRef = useRef<HTMLElement | null>(null)
  const stakeFxRunIdRef = useRef(0)
  const stakeFxStartTimeoutRef = useRef<number | null>(null)
  const stakeFxClearTimeoutRef = useRef<number | null>(null)
  const stakeFxRef = useRef<StakeFx | null>(null)
  const optimisticStakeSoundRef = useRef<OptimisticStakeSound | null>(null)
  const pendingStakeResponseFxRef = useRef<Omit<StakeFx, 'runId'> | null>(null)
  const heroFaceDownPlaySoundOverrideRef = useRef<HeroFaceDownPlaySoundOverride | null>(null)
  const stakeResponseRevealTimeoutRef = useRef<number | null>(null)
  const devElevenFocusTimeoutRef = useRef<number | null>(null)
  const soundSliderStartVolumeRef = useRef<number | null>(null)
  const previousElevenTensionScoreRef = useRef<DisplayScore | null>(null)
  const elevenEntrySoundMatchIdRef = useRef<string | null>(null)
  const elevenDuelSoundMatchIdRef = useRef<string | null>(null)
  const previousElevenFocusSoundRef = useRef<string | null>(null)

  useEffect(() => {
    const refresh = refreshMatches
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === RECENT_LIVE_MATCH_STORAGE_KEY || event.key === PRACTICE_STORAGE_KEY) refresh()
    }
    refresh()
    window.addEventListener('storage', sync)
    window.addEventListener('pageshow', refresh)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('pageshow', refresh)
    }
  }, [])

  useEffect(() => {
    const updateScorepadPaperAvailability = () => {
      setScorepadCanUsePaper(readScorepadCanUsePaper())
    }

    updateScorepadPaperAvailability()
    window.addEventListener('resize', updateScorepadPaperAvailability)

    return () => {
      window.removeEventListener('resize', updateScorepadPaperAvailability)
    }
  }, [])

  useEffect(() => {
    const updateOnlineState = () => {
      const online = getInitialBrowserOnline()
      setIsBrowserOnline(online)
    }

    updateOnlineState()
    window.addEventListener('online', updateOnlineState)
    window.addEventListener('offline', updateOnlineState)

    return () => {
      window.removeEventListener('online', updateOnlineState)
      window.removeEventListener('offline', updateOnlineState)
    }
  }, [])

  useEffect(() => {
    if (!canPlayLocally()) {
      setOfflineShellState('hosted')
      return
    }
    const root = document.documentElement
    const update = () => setOfflineShellState(root.dataset.offlineShell ?? 'installing')
    update()
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ['data-offline-shell'] })
    return () => observer.disconnect()
  }, [])

  const activeMatchId = session?.matchId ?? bootMatchId
  const recentLiveMatch = recentPractice && recentPractice.matchId === (sessionFailure?.retryMatchId ?? activeMatchId)
    ? recentPractice : recentPlay ?? recentPractice
  const remoteMatchOffline = !isBrowserOnline && Boolean(activeMatchId && !isLocalMatch(activeMatchId))
  const matchNotFoundReason = remoteMatchOffline ? 'offline' : matchNotFoundReasonForFailure(sessionFailure, isBrowserOnline, recentLiveMatch)
  const matchNotFoundLink = buildLiveSessionPath(sessionFailure?.retryMatchId ?? bootMatchId ?? 'unknown')
  const formatRecentWhen = (updatedAt: number, now = Date.now()) => {
    const elapsedMs = Math.max(0, now - updatedAt)
    const elapsedMinutes = Math.floor(elapsedMs / 60_000)

    if (elapsedMinutes < 1) return tRecent('justNow')
    if (elapsedMinutes < 60) return tRecent('minutesAgo', { count: elapsedMinutes })

    const elapsedHours = Math.floor(elapsedMinutes / 60)
    if (elapsedHours < 24) return tRecent('hoursAgo', { count: elapsedHours })

    const elapsedDays = Math.floor(elapsedHours / 24)
    return tRecent('daysAgo', { count: elapsedDays })
  }
  const recentOpponentLabel = (recent: RecentLiveMatch) => {
    const kindLabel = tBot(`kind.${recent.botKind}.label`)
    if (recent.botModel) return `${kindLabel} · ${recent.botModel}`
    if (recent.botKind === 'heuristic') {
      const profile = recent.botProfile ?? 'balanced'
      return `${kindLabel} · ${tBot(`profile.${profile}.label`)}`
    }
    if (recent.botProfile && !isRival(recent.botKind)) {
      return `${kindLabel} · ${tBot(`profile.${recent.botProfile}.label`)}`
    }
    return kindLabel
  }
  const matchNotFoundRecent = recentLiveMatch && (matchNotFoundReason === 'saved' || recentLiveMatch.matchId !== (sessionFailure?.retryMatchId ?? activeMatchId)) &&
    (isBrowserOnline || isLocalMatch(recentLiveMatch.matchId))
    ? {
        opponent: recentOpponentLabel(recentLiveMatch),
        youScore: recentLiveMatch.youScore,
        themScore: recentLiveMatch.themScore,
        when: formatRecentWhen(recentLiveMatch.updatedAt),
        matchId: recentLiveMatch.matchId,
      }
    : null
  const matchWinner = session?.publicView.winner ?? null
  const matchResultKey = session && !drill && matchWinner != null ? `${session.matchId}:${matchWinner}` : null
  const isResolvedRoundPreviewActive = resolvedRoundPreview != null
  const isMatchCompletePresentationReady = matchResultKey != null && readyMatchCompleteResultKey === matchResultKey
  const sessionPendingMatchCompleteState = (() => {
    if (!session || matchResultKey == null || matchWinner == null) return null
    if (
      dismissedMatchResultKey === matchResultKey ||
      !isMatchCompletePresentationReady ||
      visibleMatchWinner != null
    ) {
      return null
    }

    const winnerSide = scoreSideForSeat(matchWinner, session.humanPlayer)
    if (!winnerSide) return null

    return {
      tone: matchWinner === session.humanPlayer ? 'victory' as const : 'defeat' as const,
      winnerSide,
    }
  })()
  const pendingMatchCompleteState = devMatchCompletePreview ?? sessionPendingMatchCompleteState
  const devMatchCompleteScreenWinner: Seat | null = (() => {
    if (!session || !devMatchCompletePreview?.showScreen) return null
    return devMatchCompletePreview.tone === 'victory'
      ? session.humanPlayer
      : session.humanPlayer === 0 ? 1 : 0
  })()
  const displayedMatchCompleteWinner = visibleMatchWinner ?? devMatchCompleteScreenWinner
  const isDevMatchCompleteScreen = visibleMatchWinner == null && devMatchCompleteScreenWinner != null
  const { playPaper, playSound, previewSound, previewThemeReel, primeSound } = useTableSoundFx({
    enabled: didHydrateStoredUiSettings && soundSettings.soundEnabled,
    volume: soundSettings.soundVolume,
    themeId: soundSettings.soundTheme,
    fastMode: fastModeEnabled,
  })
  const playPayoffScoreSound = useCallback((payoff: HandEndPayoff) => {
    playSound('score', { scorePoints: scoreSoundPointsForPayoff(payoff) })
  }, [playSound])
  const playPayoffScoreSoundAndGather = useCallback((
    payoff: HandEndPayoff,
    dealerSession: SessionPayload | null,
  ) => {
    playPayoffScoreSound(payoff)
    if (!fastModeEnabled && dealerSession?.publicView.winner == null) playSound('hand_transition')
    startBetweenHandsGather(dealerSideForSession(dealerSession), betweenHandGatherMs)
  }, [betweenHandGatherMs, fastModeEnabled, playPayoffScoreSound, playSound, startBetweenHandsGather])
  const scoreAndGatherSettleMsForPayoff = useCallback((payoff: HandEndPayoff) => (
    Math.max(scoreSoundSettleMsForPayoff(payoff), betweenHandGatherMs)
  ), [betweenHandGatherMs])
  const beginSoundSliderGesture = () => {
    soundSliderStartVolumeRef.current =
      soundSettings.soundVolume > 0
        ? soundSettings.soundVolume
        : soundSettings.soundLastAudibleVolume
  }
  const endSoundSliderGesture = () => {
    soundSliderStartVolumeRef.current = null
  }
  const selectedProvider = findLlmProviderCatalog(llmProviders, selectedBotKind)
  const llmSelectionIssue = getLlmSelectionIssue({
    selectedBotKind,
    selectedBotModel,
    providers: llmProviders,
    isLoadingProviders,
    providerLoadIssue,
  })
  const solverSelectionIssue = selectedBotKind === 'solver' && !solverAvailable
    ? tBot(solverAvailability === 'loading' ? 'provider.solverChecking' : 'provider.solverUnavailable')
    : null
  const localSelection = selectedBotKind !== 'solver' && isLocalOpponent(selectedBotKind) && offlineShellState !== 'hosted'
  const offlineSelectionIssue = !isBrowserOnline && !localSelection
    ? tConnection(offlineShellState === 'hosted' ? 'browserUnsupported' : 'onlineOnly') : null
  const matchStartBlocked = Boolean(offlineSelectionIssue || llmSelectionIssue || solverSelectionIssue)
  const matchStartDisabled = isPending || isAutoStartingHand || isDealingCards || matchStartBlocked
  const localConnectionCopy = tConnection(offlineShellState === 'ready'
    ? isBrowserOnline ? 'localReady' : 'offlineReady'
    : offlineShellState === 'unavailable' ? 'localUnavailable' : 'localPreparing')
  const providerStatusCopy = offlineSelectionIssue ?? solverSelectionIssue ?? (isLlmBotKind(selectedBotKind)
    ? isLoadingProviders
      ? tBot('provider.loadingModels')
      : llmSelectionIssue ??
        selectedProvider?.note ??
        tBot('model.chooseConfigured')
    : localSelection
      ? localConnectionCopy
      : tConnection('onlineReady'))
  const showBotProviderStatus = true
  const selectedProviderLoadIssue = isLlmBotKind(selectedBotKind) && isBrowserOnline ? providerLoadIssue : null

  const handleBotKindChange = useCallback((nextKind: BotKind) => {
    setSelectedBotKind(nextKind)
    if (!isLlmBotKind(nextKind)) {
      setSelectedBotModel('')
    }
  }, [])

  const selectNewMatchDealerChoice = useCallback((dealerChoice: DealerChoice) => {
    setNewMatchDealerChoice(dealerChoice)
    setPendingNewMatchRequest((current) => (
      current
        ? {
            ...current,
            dealerChoice,
          }
        : current
    ))
  }, [])

  const updateGamePreferences = useCallback((updater: (previous: LiveGamePreferences) => LiveGamePreferences) => {
    setGamePreferences((previous) => sanitizeLiveGamePreferences(updater(previous)))
  }, [])

  const setPreferredDeckSystem = useCallback((nextDeckSystem: DeckSystem) => {
    updateGamePreferences((previous) => ({
      ...previous,
      deckSystem: nextDeckSystem,
    }))
  }, [updateGamePreferences])

  const assignShortcut = useCallback((action: LiveShortcutAction, key: string | null) => {
    updateGamePreferences((previous) => ({
      ...previous,
      shortcuts: assignLiveShortcut(previous.shortcuts, action, key),
    }))
  }, [updateGamePreferences])

  const updateSoundSettings = useCallback((updater: (previous: LiveSoundSettings) => LiveSoundSettings) => {
    setSoundSettings((previous) => sanitizeLiveSoundSettings(updater(previous)))
  }, [])

  const switchBackToHeuristic = useCallback(() => {
    setSelectedBotKind(opponentOptions()[0])
    setSelectedBotProfile('balanced')
    setSelectedBotModel('')
  }, [])

  const refreshProviderCatalogs = useCallback(async () => {
    if (!getInitialBrowserOnline()) return
    setIsLoadingProviders(true)
    try {
      const providerAbort = new AbortController()
      const providers = await withClientTimeout(
        fetchLlmProviderCatalogs({ signal: providerAbort.signal }),
        PROVIDER_CATALOG_TIMEOUT_MS,
        tBot('provider.catalogTimeout'),
        providerAbort,
      )
      setLlmProviders(providers)
      setProviderLoadIssue(null)
    } catch (nextError) {
      setLlmProviders([])
      setProviderLoadIssue(
        nextError instanceof Error
          ? nextError.message
          : tBot('provider.catalogLoadFailed'),
      )
    } finally {
      setIsLoadingProviders(false)
    }
  }, [tBot])

  const clearHeroFlipTimeouts = useCallback(() => {
    for (const timeoutId of heroFlipTimeoutsRef.current) {
      window.clearTimeout(timeoutId)
    }
    heroFlipTimeoutsRef.current = []
  }, [])

  const clearQueuedSoundTimeouts = useCallback(() => {
    for (const timeoutId of queuedSoundTimeoutsRef.current) {
      window.clearTimeout(timeoutId)
    }
    queuedSoundTimeoutsRef.current = []
  }, [])

  const clearBotElevenDecisionTimeout = useCallback(() => {
    if (botElevenDecisionTimeoutRef.current != null) {
      window.clearTimeout(botElevenDecisionTimeoutRef.current)
      botElevenDecisionTimeoutRef.current = null
    }
  }, [])

  const clearStakeFxTimeout = useCallback(() => {
    if (stakeFxStartTimeoutRef.current != null) {
      window.clearTimeout(stakeFxStartTimeoutRef.current)
      stakeFxStartTimeoutRef.current = null
    }
    if (stakeFxClearTimeoutRef.current != null) {
      window.clearTimeout(stakeFxClearTimeoutRef.current)
      stakeFxClearTimeoutRef.current = null
    }
  }, [])

  const clearStakeResponseRevealTimeout = useCallback(() => {
    if (stakeResponseRevealTimeoutRef.current != null) {
      window.clearTimeout(stakeResponseRevealTimeoutRef.current)
      stakeResponseRevealTimeoutRef.current = null
    }
  }, [])

  const clearOpeningVillainActionDelayTimeout = useCallback(() => {
    if (openingVillainActionDelayTimeoutRef.current != null) {
      window.clearTimeout(openingVillainActionDelayTimeoutRef.current)
      openingVillainActionDelayTimeoutRef.current = null
    }
    setOpeningVillainActionBlocked(false)
  }, [])

  const clearDevElevenFocusTimeout = useCallback(() => {
    if (devElevenFocusTimeoutRef.current != null) {
      window.clearTimeout(devElevenFocusTimeoutRef.current)
      devElevenFocusTimeoutRef.current = null
    }
  }, [])

  const clearDevElevenFocus = useCallback(() => {
    clearDevElevenFocusTimeout()
    setDevElevenFocusMode(null)
  }, [clearDevElevenFocusTimeout])

  const scheduleStakeResponseReveal = useCallback((delayMs: number) => {
    clearStakeResponseRevealTimeout()

    if (delayMs <= 0) {
      setStakeResponseRevealBlocked(false)
      return
    }

    setStakeResponseRevealBlocked(true)
    stakeResponseRevealTimeoutRef.current = window.setTimeout(() => {
      stakeResponseRevealTimeoutRef.current = null
      setStakeResponseRevealBlocked(false)
    }, delayMs)
  }, [clearStakeResponseRevealTimeout])

  const clearRoundResultPreviewTimeout = useCallback(() => {
    if (roundResultPreviewTimeoutRef.current != null) {
      window.clearTimeout(roundResultPreviewTimeoutRef.current)
      roundResultPreviewTimeoutRef.current = null
    }
  }, [])


  const clearHeroPlayMotionTimeout = useCallback(() => {
    if (heroPlayMotionTimeoutRef.current != null) {
      window.clearTimeout(heroPlayMotionTimeoutRef.current)
      heroPlayMotionTimeoutRef.current = null
    }
  }, [])

  const clearHeroPlayOverlay = useCallback(() => {
    heroPlayOverlayRunIdRef.current += 1
    if (heroPlayOverlayTimeoutRef.current != null) {
      window.clearTimeout(heroPlayOverlayTimeoutRef.current)
      heroPlayOverlayTimeoutRef.current = null
    }
    setHeroPlayOverlay(null)
    setHeroPlayOverlayReadyCardId(null)
  }, [])

  const clearQueuedOpponentRevealTimeout = useCallback(() => {
    if (queuedOpponentRevealTimeoutRef.current != null) {
      window.clearTimeout(queuedOpponentRevealTimeoutRef.current)
      queuedOpponentRevealTimeoutRef.current = null
    }
  }, [])

  const clearMatchResultOverlayTimeout = useCallback(() => {
    if (matchResultOverlayTimeoutRef.current != null) {
      window.clearTimeout(matchResultOverlayTimeoutRef.current)
      matchResultOverlayTimeoutRef.current = null
    }
  }, [])

  const scheduleOpeningVillainActionAfterDeal = useCallback((callback: () => void, kind: BotKind | null) => {
    if (openingVillainActionDelayTimeoutRef.current != null) {
      window.clearTimeout(openingVillainActionDelayTimeoutRef.current)
      openingVillainActionDelayTimeoutRef.current = null
    }

    if (openingVillainActionDelayMs <= 0) {
      setOpeningVillainActionBlocked(false)
      callback()
      return
    }

    // Give each player a cadence independent of hand strength or chosen action.
    // Fast Mode has already returned above.
    const pace = { simple: 350, bento: 320, zeca: 160, lucia: 480, helena: 385 }
    const delay = isPersona(kind) ? pace[kind] + Math.random() * 140 : openingVillainActionDelayMs
    setOpeningVillainActionBlocked(true)
    openingVillainActionDelayTimeoutRef.current = window.setTimeout(() => {
      openingVillainActionDelayTimeoutRef.current = null
      callback()
    }, delay)
  }, [openingVillainActionDelayMs])

  const scheduleBotElevenDecisionAfterDeal = useCallback((matchId: string) => {
    clearBotElevenDecisionTimeout()

    botElevenDecisionTimeoutRef.current = window.setTimeout(() => {
      botElevenDecisionTimeoutRef.current = null
      resumeDeferredBotElevenDecisionRef.current?.(matchId)
    }, Math.max(0, botElevenDecisionAfterDealMs))
  }, [botElevenDecisionAfterDealMs, clearBotElevenDecisionTimeout])


  const resolveHeroPlayRevealDelayMs = useCallback((fallbackDelayMs = 0) => {
    const resolvedFallbackDelayMs = Math.max(0, fallbackDelayMs)
    const readyAt = heroPlayRevealReadyAtRef.current
    if (readyAt == null) {
      return resolvedFallbackDelayMs
    }

    return Math.max(0, readyAt - nowMs())
  }, [])

  const triggerHeroPlayMotion = useCallback(() => {
    clearHeroPlayMotionTimeout()
    heroPlayRevealReadyAtRef.current = nowMs() + heroPlayMotionSettleMs + heroResponseFollowDelayMs
    if (heroPlayMotionSettleMs === 0) return
    heroPlayMotionElementRef.current =
      currentPlayerCardRef.current ??
      (document.querySelector('[data-testid="hero-table-slot"]') as HTMLElement | null)
    heroPlayMotionElementRef.current?.setAttribute('data-motion-state', 'animating')
    setHeroPlayMotionActive(true)
    heroPlayMotionTimeoutRef.current = window.setTimeout(() => {
      heroPlayMotionElementRef.current?.setAttribute('data-motion-state', 'idle')
      heroPlayMotionElementRef.current = null
      setHeroPlayMotionActive(false)
      heroPlayMotionTimeoutRef.current = null
    }, heroPlayMotionSettleMs)
  }, [clearHeroPlayMotionTimeout, heroPlayMotionSettleMs, heroResponseFollowDelayMs])

  const startHeroPlayOverlay = useCallback((cardId: string) => {
    const fallbackSourceIndex = session?.playerView.hand?.hand.findIndex((card) => card.id === cardId) ?? -1
    const mappedSourceIndex = heroHandSlotIndexByCardIdRef.current.get(cardId)
      ?? (session ? handSlotIndexFromCardId(cardId, session.humanPlayer) : null)
    const sourceIndex = mappedSourceIndex ?? fallbackSourceIndex
    const sourceEl = sourceIndex >= 0 ? playerSlotRefs.current[sourceIndex] : null
    const targetEl = currentPlayerCardRef.current
    const sourceRect = getMotionElementRect(sourceEl)
    const targetRect = getMotionElementRect(targetEl)
    const sourceSize = getMotionElementSize(sourceEl)
    const targetSize = getMotionElementSize(targetEl)

    if (!sourceEl || !targetEl || !sourceRect || !targetRect || !sourceSize || !targetSize) {
      debugLog('startHeroPlayOverlay.bail.noGeometry', {
        cardId,
        sourceIndex,
        hasSourceEl: Boolean(sourceEl),
        hasTargetEl: Boolean(targetEl),
        hasSourceRect: Boolean(sourceRect),
        hasTargetRect: Boolean(targetRect),
        hasSourceSize: Boolean(sourceSize),
        hasTargetSize: Boolean(targetSize),
      })
      clearHeroPlayOverlay()
      return false
    }

    heroPlayOverlayRunIdRef.current += 1
    const runId = heroPlayOverlayRunIdRef.current
    if (heroPlayOverlayTimeoutRef.current != null) {
      window.clearTimeout(heroPlayOverlayTimeoutRef.current)
      heroPlayOverlayTimeoutRef.current = null
    }

    setHeroPlayOverlayReadyCardId(heroPlayMotionSettleMs === 0 ? cardId : null)
    setHeroPlayOverlay({
      cardId,
      from: {
        x: sourceRect.left + sourceRect.width / 2,
        y: sourceRect.top + sourceRect.height / 2,
      },
      to: {
        x: targetRect.left + targetRect.width / 2,
        y: targetRect.top + targetRect.height / 2,
      },
      width: sourceSize.width,
      height: sourceSize.height,
      borderRadius: getMotionElementBorderRadius(sourceEl),
      rotateFrom: getMotionElementRotationDeg(sourceEl),
      rotateTo: getMotionElementRotationDeg(targetEl) - 360,
      toWidth: targetSize.width,
      toHeight: targetSize.height,
      toBorderRadius: getMotionElementBorderRadius(targetEl),
    })

    if (heroPlayMotionSettleMs > 0) {
      heroPlayOverlayTimeoutRef.current = window.setTimeout(() => {
        if (heroPlayOverlayRunIdRef.current !== runId) return
        setHeroPlayOverlayReadyCardId(cardId)
        heroPlayOverlayTimeoutRef.current = null
      }, heroPlayMotionSettleMs)
    }
    return true
  }, [clearHeroPlayOverlay, heroPlayMotionSettleMs, session])

  const clearQueuedOpponentRevealAfterHeroPlay = useCallback(() => {
    clearQueuedOpponentRevealTimeout()
    queuedOpponentRevealAfterHeroPlayRef.current = null
  }, [clearQueuedOpponentRevealTimeout])

  const clearOpponentPlayAnimation = useCallback(() => {
    opponentPlayRunIdRef.current += 1
    pendingVillainRevealNextRef.current = null
    clearQueuedOpponentRevealAfterHeroPlay()
    setOpponentPlayOverlay(null)
    setPendingVillainRevealCardId(null)
    setPendingVillainRevealCount(1)
    setOpponentRevealInFlight(false)
  }, [clearQueuedOpponentRevealAfterHeroPlay])


  const clearResolvedRoundPreview = useCallback(() => {
    clearRoundResultPreviewTimeout()
    setResolvedRoundPreview(null)
  }, [clearRoundResultPreviewTimeout])

  const queueTransitionSoundCues = useCallback((cues: QueuedSoundCue[]) => {
    clearQueuedSoundTimeouts()

    for (const sound of cues) {
      const soundOptions = sound.stake == null && sound.scorePoints == null
        ? undefined
        : { stake: sound.stake, scorePoints: sound.scorePoints }

      if ((sound.delayMs ?? 0) <= 0) {
        playSound(sound.cue, soundOptions)
        continue
      }

      const timeoutId = window.setTimeout(() => {
        playSound(sound.cue, soundOptions)
        queuedSoundTimeoutsRef.current = queuedSoundTimeoutsRef.current.filter((candidate) => candidate !== timeoutId)
      }, sound.delayMs)

      queuedSoundTimeoutsRef.current.push(timeoutId)
    }
  }, [clearQueuedSoundTimeouts, playSound])

  const triggerStakeFx = useCallback((
    nextStakeFx: Omit<StakeFx, 'runId'> | null,
    options?: { delayMs?: number; preserveCurrentUntilDelay?: boolean },
  ) => {
    clearStakeFxTimeout()

    if (!nextStakeFx || fastModeEnabled) {
      stakeFxRef.current = null
      setStakeFx(null)
      return
    }

    const delayMs = Math.max(0, options?.delayMs ?? 0)
    const currentStakeFx = stakeFxRef.current
    const shouldReuseStakeFx = delayMs === 0 && isSameStakeFx(currentStakeFx, nextStakeFx)
    const runId = shouldReuseStakeFx && currentStakeFx
      ? currentStakeFx.runId
      : ++stakeFxRunIdRef.current
    const resolvedStakeFx = { ...nextStakeFx, runId }

    const showStakeFx = () => {
      stakeFxRef.current = resolvedStakeFx
      setStakeFx(resolvedStakeFx)
      stakeFxClearTimeoutRef.current = window.setTimeout(() => {
        setStakeFx((current) => {
          if (current?.runId !== runId) return current
          stakeFxRef.current = null
          return null
        })
        stakeFxClearTimeoutRef.current = null
      }, Math.max(stakeFxOverlayDurationMs(resolvedStakeFx), stakeFxBadgeDurationMs(resolvedStakeFx)))
    }

    if (delayMs > 0) {
      if (!options?.preserveCurrentUntilDelay) {
        stakeFxRef.current = null
        setStakeFx(null)
      }
      stakeFxStartTimeoutRef.current = window.setTimeout(() => {
        stakeFxStartTimeoutRef.current = null
        showStakeFx()
      }, delayMs)
      return
    }

    showStakeFx()
  }, [clearStakeFxTimeout, fastModeEnabled])

  const syncDealVisibilityFromSession = useCallback((
    nextSession: SessionPayload | null,
    options?: { opponentCountOverride?: number },
  ) => {
    const heroCount = nextSession?.playerView.hand?.hand.length ?? 0
    const opponentCount = nextSession
      ? options?.opponentCountOverride ?? countRemainingCards(nextSession.playerView, nextSession.botPlayer)
      : 0
    setHeroDealSlotsVisible([0, 1, 2].map((index) => index < heroCount))
    setHeroDealSlotsFaceDown([false, false, false])
    setOpponentDealSlotsVisible([0, 1, 2].map((index) => index < opponentCount))
    setTurnupFaceDown(false)
  }, [])

  const revealDealtSlot = useCallback((target: DealTarget, index: number) => {
    if (target === 'player') {
      setHeroDealSlotsVisible((previous) => previous.map((visible, slotIndex) => (
        slotIndex === index ? true : visible
      )))
      setHeroDealSlotsFaceDown((previous) => previous.map((faceDown, slotIndex) => (
        slotIndex === index ? true : faceDown
      )))

      const timeoutId = window.setTimeout(() => {
        setHeroDealSlotsFaceDown((previous) => previous.map((faceDown, slotIndex) => (
          slotIndex === index ? false : faceDown
        )))
      }, heroDealFlipDelayMs)
      heroFlipTimeoutsRef.current.push(timeoutId)
      return
    }

    setOpponentDealSlotsVisible((previous) => previous.map((visible, slotIndex) => (
      slotIndex === index ? true : visible
    )))
  }, [heroDealFlipDelayMs])

  const computeDealAnimation = useCallback((step: number) => {
    const deckEl = turnupRef.current
    const deal = DEAL_ORDER[step]
    const slotEl = deal?.target === 'player'
      ? playerSlotRefs.current[deal.index]
      : opponentSlotRefs.current[deal.index]

    if (!deckEl || !slotEl) return null

    const deckRect = getMotionElementRect(deckEl)
    const slotRect = getMotionElementRect(slotEl)

    if (!deckRect || !slotRect) return null

    return {
      step,
      from: {
        x: deckRect.left + deckRect.width / 2,
        y: deckRect.top + deckRect.height / 2,
      },
      to: {
        x: slotRect.left + slotRect.width / 2,
        y: slotRect.top + slotRect.height / 2,
      },
      width: slotRect.width,
      height: slotRect.height,
      borderRadius: getMotionElementBorderRadius(slotEl),
      rotateFrom: getMotionElementRotationDeg(deckEl),
      rotateTo: getMotionElementRotationDeg(slotEl),
    }
  }, [])

  const startDealSequence = useCallback((
    nextSession: SessionPayload,
    options?: { onComplete?: () => void; opponentCountOverride?: number },
  ) => {
    clearHeroFlipTimeouts()
    dealRunIdRef.current += 1

    const opponentCount = options?.opponentCountOverride
      ?? countRemainingCards(nextSession.playerView, nextSession.botPlayer)

    if (fastModeEnabled) {
      clearBetweenHandsDeck()
      setDealAnimations([])
      setIsDealingCards(false)
      syncDealVisibilityFromSession(nextSession, { opponentCountOverride: opponentCount })
      options?.onComplete?.()
      return
    }

    const runId = dealRunIdRef.current
    const heroCount = nextSession.playerView.hand?.hand.length ?? 0

    const dealSequenceStart = debugLog('startDealSequence.begin', {
      matchId: nextSession.matchId,
      runId,
      heroCount,
      opponentCount,
    })

    setIsDealingCards(true)
    setTurnupFaceDown(true)
    setDealAnimations([])
    setHeroDealSlotsVisible([false, false, false])
    setHeroDealSlotsFaceDown([false, false, false])
    setOpponentDealSlotsVisible([false, false, false])

    const runSequence = async () => {
      clearBetweenHandsDeck()
      await nextFrame()
      await nextFrame()

      const landings: Promise<void>[] = []
      for (let step = 0; step < DEAL_ORDER.length; step += 1) {
        if (dealRunIdRef.current !== runId) return

        const deal = DEAL_ORDER[step]
        if ((deal.target === 'player' && deal.index >= heroCount) || (deal.target === 'opponent' && deal.index >= opponentCount)) {
          continue
        }

        let animation = computeDealAnimation(step)
        if (!animation) {
          await sleep(40)
          if (dealRunIdRef.current !== runId) return
          animation = computeDealAnimation(step)
        }

        const flight = animation
        if (flight) setDealAnimations(previous => [...previous, flight])
        playSound('deal')
        landings.push(sleep(dealAnimDurationMs).then(() => {
          if (dealRunIdRef.current !== runId) return
          setDealAnimations(previous => previous.filter(card => card.step !== step))
          revealDealtSlot(deal.target, deal.index)
        }))
        await sleep(deal.target === 'player' ? DEAL_WITHIN_PAIR_MS : DEAL_BETWEEN_PAIRS_MS)
      }

      await Promise.all(landings)
      if (dealRunIdRef.current !== runId) return

      setIsDealingCards(false)
      setTurnupFaceDown(false)
      debugLog('startDealSequence.complete', {
        matchId: nextSession.matchId,
        runId,
        elapsedMs: Date.now() - dealSequenceStart,
      })
      options?.onComplete?.()
    }

    void runSequence()
  }, [
    clearHeroFlipTimeouts,
    clearBetweenHandsDeck,
    computeDealAnimation,
    dealAnimDurationMs,
    fastModeEnabled,
    playSound,
    revealDealtSlot,
    syncDealVisibilityFromSession,
  ])

  const finishOpponentReveal = useCallback((cardId: string) => {
    setOpponentPlayOverlay(null)
    const next = pendingVillainRevealNextRef.current
    if (next) {
      pendingVillainRevealNextRef.current = null
      setPendingVillainRevealCardId((current) => (current === cardId ? next.cardId : current))
      setPendingVillainRevealCount(next.count)
    } else {
      setPendingVillainRevealCardId((current) => (current === cardId ? null : current))
      setPendingVillainRevealCount(1)
    }
    setOpponentRevealInFlight(false)
    setOpeningVillainActionBlocked(false)
  }, [])

  const startOpponentPlayOverlay = useCallback((
    sourceIndex: number,
    cardId: string,
    options?: { delayMs?: number; soundCue?: OpponentPlaySoundCue; onLand?: () => void },
  ) => {
    const delayMs = options?.delayMs ?? 0
    const soundCue = options?.soundCue ?? 'card_play'

    const runId = ++opponentPlayRunIdRef.current
    const onLand = () => {
      if (opponentPlayRunIdRef.current !== runId) return
      finishOpponentReveal(cardId)
      options?.onLand?.()
    }
    if (opponentPlayOverlayMs <= 0) {
      playSound(soundCue)
      onLand()
      return
    }

    setPendingVillainRevealCardId(cardId)

    const runOverlay = async () => {
      debugLog('startOpponentPlayOverlay.runOverlay.enter', { sourceIndex, cardId, delayMs, runId })
      if (delayMs > 0) {
        await sleep(delayMs)
      }

      if (opponentPlayRunIdRef.current !== runId) return
      await nextFrame()
      await nextFrame()
      if (opponentPlayRunIdRef.current !== runId) return

      playSound(soundCue)

      const sourceEl = opponentSlotRefs.current[sourceIndex]
      const targetEl = currentOpponentCardRef.current
      if (!sourceEl || !targetEl) {
        debugLog('startOpponentPlayOverlay.runOverlay.bail.noEl', { sourceIndex, cardId, hasSourceEl: Boolean(sourceEl), hasTargetEl: Boolean(targetEl) })
        onLand()
        return
      }

      const sourceRect = getMotionElementRect(sourceEl)
      const targetRect = getMotionElementRect(targetEl)

      if (!sourceRect || !targetRect) {
        debugLog('startOpponentPlayOverlay.runOverlay.bail.noRect', { sourceIndex, cardId, hasSourceRect: Boolean(sourceRect), hasTargetRect: Boolean(targetRect) })
        onLand()
        return
      }

      debugLog('startOpponentPlayOverlay.runOverlay.animating', { sourceIndex, cardId, sourceRect: { x: sourceRect.x, y: sourceRect.y, w: sourceRect.width, h: sourceRect.height }, targetRect: { x: targetRect.x, y: targetRect.y } })
      setOpeningVillainActionBlocked(false)
      setOpponentRevealInFlight(true)
      setOpponentPlayOverlay({
        cardId,
        onLand,
        from: {
          x: sourceRect.left + sourceRect.width / 2,
          y: sourceRect.top + sourceRect.height / 2,
        },
        to: {
          x: targetRect.left + targetRect.width / 2,
          y: targetRect.top + targetRect.height / 2,
        },
        width: sourceRect.width,
        height: sourceRect.height,
        borderRadius: getMotionElementBorderRadius(sourceEl),
        rotateFrom: getMotionElementRotationDeg(sourceEl),
        rotateTo: getMotionElementRotationDeg(targetEl),
      })
    }

    void runOverlay()
  }, [finishOpponentReveal, opponentPlayOverlayMs, playSound])

  const startQueuedOpponentRevealAfterHeroPlay = useCallback((delayMs: number) => {
    clearQueuedOpponentRevealTimeout()
    const pendingReveal = queuedOpponentRevealAfterHeroPlayRef.current
    if (!pendingReveal) return
    queuedOpponentRevealTimeoutRef.current = window.setTimeout(() => {
      const currentPendingReveal = queuedOpponentRevealAfterHeroPlayRef.current
      if (
        !currentPendingReveal ||
        currentPendingReveal.sourceIndex !== pendingReveal.sourceIndex ||
        currentPendingReveal.cardId !== pendingReveal.cardId
      ) {
        return
      }

      queuedOpponentRevealAfterHeroPlayRef.current = null
      queuedOpponentRevealTimeoutRef.current = null
      heroPlayMotionElementRef.current?.setAttribute('data-motion-state', 'idle')
      heroPlayMotionElementRef.current = null
      setHeroPlayMotionActive(false)
      startOpponentPlayOverlay(currentPendingReveal.sourceIndex, currentPendingReveal.cardId, {
        soundCue: currentPendingReveal.soundCue,
        onLand: currentPendingReveal.onLand,
      })
    }, delayMs)
  }, [clearQueuedOpponentRevealTimeout, startOpponentPlayOverlay])

  const queueOpponentRevealAfterHeroPlay = useCallback((
    sourceIndex: number, cardId: string, soundCue: OpponentPlaySoundCue, delayMs: number, onLand?: () => void,
  ) => {
    queuedOpponentRevealAfterHeroPlayRef.current = { sourceIndex, cardId, soundCue, onLand }
    startQueuedOpponentRevealAfterHeroPlay(delayMs)
  }, [startQueuedOpponentRevealAfterHeroPlay])

  const handleHeroTableCardLayoutStart = useCallback(() => {
    // The optimistic card overlay already animated this play. Do not reset its
    // timeline when the authoritative table card replaces it.
    if (heroPlayRevealReadyAtRef.current != null) return
    setHeroPlayMotionActive(true)
    debugLog('heroLayout.start', {
      hasQueuedReveal: Boolean(queuedOpponentRevealAfterHeroPlayRef.current),
      queuedCardId: queuedOpponentRevealAfterHeroPlayRef.current?.cardId ?? null,
    })
  }, [])

  const handleHeroTableCardLayoutComplete = useCallback(() => {
    if (heroPlayRevealReadyAtRef.current != null) return
    clearHeroPlayMotionTimeout()
    heroPlayMotionElementRef.current?.setAttribute('data-motion-state', 'idle')
    heroPlayMotionElementRef.current = null
    setHeroPlayMotionActive(false)
    debugLog('heroLayout.complete', {
      hasQueuedReveal: Boolean(queuedOpponentRevealAfterHeroPlayRef.current),
      queuedCardId: queuedOpponentRevealAfterHeroPlayRef.current?.cardId ?? null,
    })
  }, [clearHeroPlayMotionTimeout])

  const applySessionSnapshot = useCallback((nextSession: SessionPayload, source: SessionSnapshotSource) => {
    const previousSession = previousSessionRef.current ?? (source === 'action' ? session : null)
    const switchedMatches = previousSession?.matchId != null && previousSession.matchId !== nextSession.matchId
    if (switchedMatches) {
      lastHandEndPayoffRef.current = null
    }
    clearBotElevenDecisionTimeout()
    clearOpeningVillainActionDelayTimeout()
    if (source !== 'next-hand') {
      clearBetweenHandsDeck()
    }
    const shouldDealNewHand = didStartNewHand(previousSession, nextSession, source)
    debugLog('applySessionSnapshot.start', {
      matchId: nextSession.matchId,
      source,
      shouldDealNewHand,
      switchedMatches,
      completedRoundCount: nextSession.state.current_hand?.state.completed_rounds.length ?? 0,
      handInProgress: nextSession.publicView.hand_in_progress,
    })
    refreshMatches()
    // With no plays to review, let the score and sound advance alongside the deal.
    const handEndPayoff = endedOnEmptyTable(nextSession)
      ? null
      : deriveHandEndPayoff(previousSession, nextSession)
    const resolvedRoundTransition = deriveResolvedRoundPreview(previousSession, nextSession)
    pendingTie.current = source === 'action' && resolvedRoundTransition?.winner === null
      ? resolvedRoundTransition
      : null
    const lastHandSummary = previousSession ? buildHandSummary(previousSession, nextSession) : null
    const nextMatchResultKey = nextSession.publicView.winner != null
      ? `${nextSession.matchId}:${nextSession.publicView.winner}`
      : null
    const nextOpponentCards = countRemainingCards(nextSession.playerView, nextSession.botPlayer)
    const previousHeroPlay = previousSession?.state.current_hand?.state.current_round.plays
      ? statePlayForSeat(previousSession.state.current_hand.state.current_round.plays, previousSession.humanPlayer)
      : null
    const nextHeroPlay = nextSession.state.current_hand?.state.current_round.plays
      ? statePlayForSeat(nextSession.state.current_hand.state.current_round.plays, nextSession.humanPlayer)
      : null
    const pendingPlayerAction = pendingAction?.kind === 'player-action' ? pendingAction.action : null
    const optimisticStakeResponseAnchor =
      optimisticStakeSoundRef.current ??
      optimisticStakeSoundFromActiveFx(stakeFxRef.current) ??
      optimisticStakeSoundFromAction(previousSession, pendingPlayerAction)
    const confirmedStakeFx = deriveStakeFxFromSessionDiff(previousSession, nextSession, source)
    const forcedStakeResponseFx = source === 'action' ? pendingStakeResponseFxRef.current : null
    const skippedStakeResponseFx = deriveSkippedOptimisticRaiseResponseFx(
      optimisticStakeResponseAnchor,
      previousSession,
      nextSession,
      confirmedStakeFx,
      source,
    )
    const nextStakeFx = forcedStakeResponseFx ?? skippedStakeResponseFx ?? confirmedStakeFx
    // A single response can contain both the reply and the next lead.
    // Hold the impact until the corresponding face is actually on the table.
    pendingZap.current = source !== 'load' && !fastModeEnabled
      ? visibleZap(flattenHandPlays(nextSession).slice(shouldDealNewHand ? 0 : flattenHandPlays(previousSession).length),
        nextSession.state.current_hand?.state.turnup?.rank)
      : undefined
    const rawSoundCues = deriveSessionSoundCues(previousSession, nextSession, source)
    const heroFaceDownPlaySoundOverride = source === 'action'
      ? heroFaceDownPlaySoundOverrideRef.current
      : null
    const soundCues = heroFaceDownPlaySoundOverride
      ? rawSoundCues.flatMap((sound) => {
          if (sound.actor !== 'hero' || sound.cue !== 'card_hide') return [sound]
          return heroFaceDownPlaySoundOverride === 'suppress'
            ? []
            : [{ ...sound, cue: heroFaceDownPlaySoundOverride }]
        })
      : rawSoundCues
    if (source === 'action') {
      heroFaceDownPlaySoundOverrideRef.current = null
    }
    const previousVillainTableCard = currentRoundCardForSeat(previousSession, previousSession?.botPlayer)
    const nextVillainTableCard = currentRoundCardForSeat(nextSession, nextSession.botPlayer)
    // Public views may reuse the same placeholder ID across rounds. A lead
    // in a new round is always a new play, even when its ID repeats.
    const shouldStageOpponentReveal = source !== 'load' &&
      !handEndPayoff &&
      Boolean(nextVillainTableCard) &&
      (Boolean(resolvedRoundTransition) || !previousVillainTableCard || shouldDealNewHand)
    const stagedOpponentCardsBeforeReveal = shouldStageOpponentReveal
      ? Math.min(3, nextOpponentCards + 1)
      : null
    const fallbackOpponentRevealSourceIndex = Math.max(0, Math.min(2, nextOpponentCards))
    const opponentSlotIndexForCard = (cardId: string, fallbackIndex = fallbackOpponentRevealSourceIndex) => (
      handSlotIndexFromCardId(cardId, nextSession.botPlayer) ?? fallbackIndex
    )
    const opponentRevealSourceIndex = nextVillainTableCard
      ? opponentSlotIndexForCard(nextVillainTableCard.id)
      : fallbackOpponentRevealSourceIndex
    const resolvedOpponentRevealSourceIndex = resolvedRoundTransition?.villainCard
      ? opponentSlotIndexForCard(resolvedRoundTransition.villainCard.id)
      : fallbackOpponentRevealSourceIndex
    const heroJustPlayed = !previousHeroPlay && Boolean(nextHeroPlay)
    const latestCompletedRound = nextSession.state.current_hand?.state.completed_rounds.at(-1) ?? null
    // When hero plays first and bot responds synchronously, the round is already in completed_rounds
    // by the time we fetch state — so nextHeroPlay is null but hero still led the round.
    const heroLedJustCompletedRound = !previousHeroPlay &&
      Boolean(resolvedRoundTransition) &&
      latestCompletedRound?.leader === nextSession.humanPlayer &&
      Boolean(resolvedRoundTransition?.villainCard)
    const resolvedVillainCardNeedsReveal = Boolean(
      resolvedRoundTransition?.villainCard &&
      !previousVillainTableCard,
    )
    debugLog('applySessionSnapshot.roundTransitionDecision', {
      source,
      resolvedRoundTransition: Boolean(resolvedRoundTransition),
      heroLedJustCompletedRound,
      previousHeroPlayId: previousHeroPlay?.card.id ?? null,
      nextHeroPlayId: nextHeroPlay?.card.id ?? null,
      humanPlayer: nextSession.humanPlayer,
      latestCompletedRoundLeader: latestCompletedRound?.leader ?? null,
      villainCardId: resolvedRoundTransition?.villainCard?.id ?? null,
      nextVillainTableCardId: nextVillainTableCard?.id ?? null,
      shouldStageOpponentReveal,
      resolvedVillainCardNeedsReveal,
      completedRoundsCount: nextSession.state.current_hand?.state.completed_rounds.length ?? 0,
    })
    const shouldDelayStakeFx = shouldDelayStakeFxUntilAfterRoundPreview(
      previousSession,
      nextSession,
      nextStakeFx,
    )
    const heroPlayedIntoVillainRaise = heroJustPlayed &&
      nextStakeFx?.actor === 'villain' &&
      (nextStakeFx.action === 'raise' || nextStakeFx.action === 'reraise')
    // The server may answer before or after the locally committed card has
    // reached the table. All dependent presentation uses the remaining time.
    const heroReplyDelayMs = resolveHeroPlayRevealDelayMs(layoutMoveDurationS * 1000 + heroResponseFollowDelayMs)
    if (source === 'action' && heroPlayRevealReadyAtRef.current != null && heroReplyDelayMs <= heroResponseFollowDelayMs) {
      // The card has already landed while the server was working. Replace the
      // local overlay in the same render as the authoritative card, before a
      // following villain reveal can paint.
      clearHeroPlayOverlay()
    }
    const heroPlayStakeFxDelayMs = heroPlayedIntoVillainRaise
      ? heroReplyDelayMs
      : 0
    const heroLedRoundRaiseDelayMs = heroLedJustCompletedRound && resolvedRoundTransition?.villainCard
      ? heroReplyDelayMs
        + opponentPlayOverlayMs
        + roundResultPreviewMs
        + postRoundStakeRevealGapMs
      : 0
    const roundPreviewStakeFxDelayMs = shouldDelayStakeFx
      ? Math.max(roundResultPreviewMs, heroLedRoundRaiseDelayMs)
      : 0
    const optimisticStakeResponseDelayMs = resolveOptimisticStakeResponseDelayMs(
      optimisticStakeResponseAnchor,
      nextStakeFx,
      source,
      fastModeEnabled,
    )
    const stakeFxDelayMs = Math.max(
      roundPreviewStakeFxDelayMs,
      heroPlayStakeFxDelayMs,
      optimisticStakeResponseDelayMs,
    )
    const shouldDelayOpeningStakeFxUntilAfterDeal = shouldDelayStakeFxUntilAfterNewHandDeal(
      shouldDealNewHand,
      nextSession,
      nextStakeFx,
    )
    // Resume a deferred bot mão-de-onze decision on ANY snapshot that still
    // shows it pending — not just freshly dealt hands. Otherwise a page reload
    // (source 'load') or a timeout recovery would clear the resume timer and
    // leave the table frozen with no legal actions.
    const shouldResumeDeferredBotElevenDecision = hasPendingBotElevenDecision(nextSession)
    const shouldDeferStakeResponseReveal = stakeFxDelayMs > 0 &&
      nextStakeFx?.actor === 'villain' &&
      (nextStakeFx.action === 'raise' || nextStakeFx.action === 'reraise')
    const opponentPlayAfterAcceptDelayMs = nextStakeFx?.actor === 'hero' &&
      nextStakeFx.action === 'accept'
      ? acceptResponseFollowDelayMs
      : nextStakeFx?.actor === 'villain' &&
        nextStakeFx.action === 'accept' &&
        optimisticStakeResponseDelayMs > 0
        ? optimisticStakeResponseDelayMs + acceptResponseFollowDelayMs
        : 0
    const syntheticStakeResponseFx = forcedStakeResponseFx ?? skippedStakeResponseFx
    const stakeResponseSoundCues: QueuedSoundCue[] = syntheticStakeResponseFx
      ? [
          ...soundCues,
          {
            cue: 'decline',
            stake: syntheticStakeResponseFx.stake,
          },
        ]
      : soundCues
    const delayedSoundCues = stakeResponseSoundCues
      .filter((sound) => {
        if (
          source === 'action' &&
          optimisticStakeResponseAnchor &&
          nextStakeFx?.actor === 'hero' &&
          isRaiseStakeAction(nextStakeFx.action) &&
          sound.cue === 'raise' &&
          sound.stake === nextStakeFx.stake
        ) {
          return false
        }

        return sound.actor !== 'villain' ||
          (sound.cue !== 'card_play' && sound.cue !== 'card_hide')
      })
      .map((sound) => {
        if (
          stakeFxDelayMs <= 0 ||
          !nextStakeFx ||
          sound.stake !== nextStakeFx.stake ||
          (
            (sound.cue !== 'raise' || !isRaiseStakeAction(nextStakeFx.action)) &&
            (sound.cue !== 'accept' || nextStakeFx.action !== 'accept') &&
            (sound.cue !== 'decline' || nextStakeFx.action !== 'decline')
          )
        ) {
          return sound
        }

        return {
          ...sound,
          delayMs: (sound.delayMs ?? 0) + stakeFxDelayMs,
        }
      })
    const stakeResponsePayoffDelayMs = handEndPayoff && nextStakeFx && !fastModeEnabled
      ? stakeFxDelayMs + stakeFxVisibleDurationMs(nextStakeFx) + STAKE_RESPONSE_PAYOFF_GAP_MS
      : 0
    debugLog('applySessionSnapshot.stakeFxDecision', {
      source,
      confirmedStakeFx,
      forcedStakeResponseFx,
      skippedStakeResponseFx,
      nextStakeFx,
      optimisticStakeSound: optimisticStakeResponseAnchor,
      optimisticStakeResponseDelayMs,
      stakeFxDelayMs,
      stakeResponsePayoffDelayMs,
      hasHandEndPayoff: Boolean(handEndPayoff),
    })
    const payoffAwareSoundCues = handEndPayoff
      ? delayedSoundCues.filter((sound) => sound.cue !== 'score')
      : delayedSoundCues

    if (
      source !== 'action' ||
      !nextStakeFx ||
      nextStakeFx.actor === 'villain' ||
      !isRaiseStakeAction(nextStakeFx.action)
    ) {
      optimisticStakeSoundRef.current = null
    }
    if (source !== 'action') {
      pendingStakeResponseFxRef.current = null
    }

    const looksLikeFreshMatch =
      nextSession.publicView.score['0'] === 0 &&
      nextSession.publicView.score['1'] === 0 &&
      nextSession.publicView.winner == null &&
      nextSession.publicView.hand_in_progress &&
      (nextSession.state.current_hand?.state.completed_rounds.length ?? 0) === 0

    let nextLastHandReview: StoredLastHandReview | null | undefined

    if (lastHandSummary) {
      const review = {
        state: nextSession.state,
        summary: lastHandSummary,
      } satisfies StoredLastHandReview
      nextLastHandReview = review
      writeStoredLastHandReview(nextSession.matchId, review)
    } else if (source === 'create' || looksLikeFreshMatch) {
      clearStoredLastHandReview(nextSession.matchId)
      nextLastHandReview = null
    } else if (!previousSession || switchedMatches) {
      nextLastHandReview = readStoredLastHandReview(nextSession.matchId)
    }

    const nextScoreKeys = heroVillainScoreKeys(nextSession.humanPlayer)
    if (!previousSession || switchedMatches || source === 'create' || source === 'load') {
      setDevScoreHero(nextSession.state.score[nextScoreKeys.hero])
      setDevScoreVillain(nextSession.state.score[nextScoreKeys.villain])
    }

    if (!previousSession || switchedMatches) {
      setDevVillainCards(null)
      setDevVillainCardsStale(false)
    } else if (shouldDealNewHand && devVillainCards) {
      setDevVillainCardsStale(true)
    }

    clearRoundResultPreviewTimeout()
    if (shouldDelayOpeningStakeFxUntilAfterDeal) {
      clearStakeResponseRevealTimeout()
      setStakeResponseRevealBlocked(true)
    } else {
      scheduleStakeResponseReveal(shouldDeferStakeResponseReveal ? stakeFxDelayMs : 0)
    }
    setStagedFaceDownCardIds((current) => {
      if (source !== 'action' || switchedMatches || shouldDealNewHand || !nextSession.publicView.hand_in_progress) {
        return current.size === 0 ? current : new Set<string>()
      }

      return filterStagedFaceDownCardIds(current, nextSession.playerView.hand?.hand)
    })
    const nextDisplayScore = handEndPayoff ? handEndPayoff.previousScore : sessionDisplayScore(nextSession)
    if (source === 'action') {
      dispatchEngineEvent({
        type: 'action-applied',
        result: {
          snapshot: nextSession,
          source,
          pendingAction,
        },
        payoff: handEndPayoff,
        displayScore: nextDisplayScore,
        lastHandReview: nextLastHandReview,
      })
    } else {
      dispatchEngineEvent({
        type: 'session-loaded',
        snapshot: nextSession,
        source,
        payoff: handEndPayoff,
        displayScore: nextDisplayScore,
        lastHandReview: nextLastHandReview,
      })
    }
    setLatchedVillainTableCard(nextVillainTableCard)
    previousSessionRef.current = nextSession
    setUsePostPayoffNextHandDelay(Boolean(handEndPayoff))
    if (shouldDelayOpeningStakeFxUntilAfterDeal) {
      triggerStakeFx(null)
    } else {
      triggerStakeFx(nextStakeFx, {
        delayMs: stakeFxDelayMs,
        preserveCurrentUntilDelay: optimisticStakeResponseDelayMs > 0,
      })
    }
    if (source === 'action') {
      pendingStakeResponseFxRef.current = null
    }
    queueTransitionSoundCues(payoffAwareSoundCues.map((sound) => ({
      ...sound,
      delayMs: sound.delayMs == null
        ? undefined
        : sound.cue === 'score' || sound.cue === 'match_win' || sound.cue === 'match_lose'
          ? Math.min(sound.delayMs, matchResultSoundDelayMs)
          : sound.delayMs,
    })))

    const revealOpeningStakeFxAfterDeal = () => {
      if (!shouldDelayOpeningStakeFxUntilAfterDeal) return
      const delayedStakeSound = soundCueForDelayedOpeningStakeFx(
        shouldDelayOpeningStakeFxUntilAfterDeal,
        nextStakeFx,
      )
      setStakeResponseRevealBlocked(false)
      triggerStakeFx(nextStakeFx)
      setOpeningVillainActionBlocked(false)
      if (delayedStakeSound) {
        playSound(delayedStakeSound.cue, { stake: delayedStakeSound.stake })
      }
    }

    const delayOpeningVillainActionAfterDeal = (callback: () => void) => {
      if (!shouldDelayOpeningStakeFxUntilAfterDeal && !(shouldStageOpponentReveal && nextVillainTableCard)) {
        callback()
        return
      }

      scheduleOpeningVillainActionAfterDeal(callback, nextSession.botKind)
    }

    const resumeDeferredBotElevenDecisionAfterDeal = () => {
      if (!shouldResumeDeferredBotElevenDecision) return
      scheduleBotElevenDecisionAfterDeal(nextSession.matchId)
    }

    if (shouldDealNewHand) {
      clearResolvedRoundPreview()
      resetHandEndPayoffState(sessionDisplayScore(nextSession))
      setUsePostPayoffNextHandDelay(false)
      clearOpponentPlayAnimation()
      if (openingVillainActionDelayMs > 0 && (
        shouldDelayOpeningStakeFxUntilAfterDeal ||
        (shouldStageOpponentReveal && nextVillainTableCard)
      )) {
        setOpeningVillainActionBlocked(true)
      }
      if (shouldStageOpponentReveal && nextVillainTableCard) {
        setPendingVillainRevealCardId(nextVillainTableCard.id)
        setOpponentRevealInFlight(false)
        startDealSequence(nextSession, {
          opponentCountOverride: stagedOpponentCardsBeforeReveal ?? undefined,
          onComplete: () => {
            delayOpeningVillainActionAfterDeal(() => {
              revealOpeningStakeFxAfterDeal()
              startOpponentPlayOverlay(opponentRevealSourceIndex, nextVillainTableCard.id, {
                delayMs: opponentPlayAfterAcceptDelayMs,
                soundCue: cardSoundCueForDisplay(nextVillainTableCard),
              })
              resumeDeferredBotElevenDecisionAfterDeal()
            })
          },
        })
        return
      }

      startDealSequence(nextSession, {
        onComplete: () => {
          delayOpeningVillainActionAfterDeal(() => {
            revealOpeningStakeFxAfterDeal()
            resumeDeferredBotElevenDecisionAfterDeal()
          })
        },
      })
      return
    }

    clearHeroFlipTimeouts()
    dealRunIdRef.current += 1
    setDealAnimations([])
    setIsDealingCards(false)
    syncDealVisibilityFromSession(nextSession)

    // Non-deal snapshots (page reload, timeout recovery) can still carry a
    // deferred bot mão-de-onze decision; without this the table freezes.
    resumeDeferredBotElevenDecisionAfterDeal()

    if (resolvedRoundTransition) {
      setResolvedRoundPreview(resolvedRoundTransition)
    } else {
      setResolvedRoundPreview(null)
    }

    if (handEndPayoff) {
      lastHandEndPayoffRef.current = handEndPayoff
      clearOpponentPlayAnimation()
      setReadyMatchCompleteResultKey(null)

      const startHandEndPayoffSequence = (delayMs = 0) => {
        const runId = ++handEndFxRunIdRef.current
        const startSequence = async () => {
          if (handEndFxRunIdRef.current !== runId) return
          await runHandEndPayoffSequence(handEndPayoff, runId, {
            onScoreLand: (payoff) => playPayoffScoreSoundAndGather(payoff, nextSession),
            scoreSettleMs: scoreAndGatherSettleMsForPayoff,
          })
          if (handEndFxRunIdRef.current !== runId) return
          if (nextMatchResultKey != null) {
            setReadyMatchCompleteResultKey(nextMatchResultKey)
          }
        }

        if (delayMs > 0) {
          setIsHandEndSequenceRunning(true)
          window.setTimeout(startSequence, delayMs)
        } else {
          startSequence()
        }

        return runId
      }

      const clearResolvedRoundPreviewAfter = (runId: number, delayMs: number) => {
        roundResultPreviewTimeoutRef.current = window.setTimeout(() => {
          roundResultPreviewTimeoutRef.current = null
          if (handEndFxRunIdRef.current !== runId) return
          setResolvedRoundPreview(null)
        }, delayMs)
      }

      if (resolvedRoundTransition) {
        if ((heroLedJustCompletedRound || resolvedVillainCardNeedsReveal) && resolvedRoundTransition.villainCard) {
          const card = resolvedRoundTransition.villainCard
          const earliestPayoff = nowMs() + stakeResponsePayoffDelayMs
          setIsHandEndSequenceRunning(true)
          setPendingVillainRevealCardId(card.id)
          setOpponentRevealInFlight(false)
          const onLand = () => {
            const remaining = Math.max(0, earliestPayoff - nowMs())
            const runId = startHandEndPayoffSequence(remaining)
            clearResolvedRoundPreviewAfter(runId, remaining + roundResultPreviewMs)
          }
          if (heroLedJustCompletedRound) {
            queueOpponentRevealAfterHeroPlay(
              resolvedOpponentRevealSourceIndex, card.id, cardSoundCueForDisplay(card), heroReplyDelayMs, onLand,
            )
          } else {
            startOpponentPlayOverlay(resolvedOpponentRevealSourceIndex, card.id, {
              delayMs: opponentPlayAfterAcceptDelayMs,
              soundCue: cardSoundCueForDisplay(card),
              onLand,
            })
          }
        } else {
          const scoreAndMatchFxDelayMs = Math.max(
            stakeResponsePayoffDelayMs,
            layoutMoveDurationS * 1000,
          )
          const runId = startHandEndPayoffSequence(scoreAndMatchFxDelayMs)
          clearResolvedRoundPreviewAfter(runId, scoreAndMatchFxDelayMs + roundResultPreviewMs)
        }
      } else {
        startHandEndPayoffSequence(stakeResponsePayoffDelayMs)
      }
      return
    }

    resetHandEndPayoffState(sessionDisplayScore(nextSession))
    setUsePostPayoffNextHandDelay(false)
    setReadyMatchCompleteResultKey(nextMatchResultKey)

    if (resolvedRoundTransition) {
      clearOpponentPlayAnimation()
      // Start the preview on landing. A predicted flight deadline can expire
      // before the first overlay finishes, cancelling it and locking input.
      const previewAfterLanding = (lead?: CardDisplay | null, remainingFlightMs = 0) => {
        roundResultPreviewTimeoutRef.current = window.setTimeout(() => {
          roundResultPreviewTimeoutRef.current = null
          setResolvedRoundPreview(null)
          if (lead) {
            startOpponentPlayOverlay(opponentRevealSourceIndex, lead.id, {
              delayMs: opponentPlayAfterAcceptDelayMs,
              soundCue: cardSoundCueForDisplay(lead),
            })
          }
        }, remainingFlightMs + roundResultPreviewMs)
      }
      const lead = shouldStageOpponentReveal ? nextVillainTableCard : null
      if (resolvedVillainCardNeedsReveal && resolvedRoundTransition.villainCard) {
        // A raise can interrupt the round after our card has landed. The
        // response and the next lead still need separate flights on acceptance.
        const response = resolvedRoundTransition.villainCard
        setPendingVillainRevealCardId(response.id)
        setOpponentRevealInFlight(false)
        if (lead) {
          setPendingVillainRevealCount(2)
          pendingVillainRevealNextRef.current = { cardId: lead.id, count: 1 }
        }
        const sourceIndex = lead
          ? opponentSlotIndexForCard(response.id, Math.min(2, nextOpponentCards + 1))
          : resolvedOpponentRevealSourceIndex
        const soundCue = cardSoundCueForDisplay(response)
        const onLand = () => previewAfterLanding(lead)
        if (heroLedJustCompletedRound) {
          queueOpponentRevealAfterHeroPlay(sourceIndex, response.id, soundCue, heroReplyDelayMs, onLand)
        } else {
          startOpponentPlayOverlay(sourceIndex, response.id, {
            delayMs: opponentPlayAfterAcceptDelayMs, soundCue, onLand,
          })
        }
        return
      }
      if (lead) {
        setPendingVillainRevealCardId(lead.id)
        setOpponentRevealInFlight(false)
      }
      previewAfterLanding(lead, Math.max(0, heroReplyDelayMs - heroResponseFollowDelayMs))
      return
    }

    if (shouldStageOpponentReveal && nextVillainTableCard) {
      setOpponentRevealInFlight(false)
      if (heroJustPlayed) {
        setPendingVillainRevealCardId(nextVillainTableCard.id)
        queueOpponentRevealAfterHeroPlay(
          opponentRevealSourceIndex,
          nextVillainTableCard.id,
          cardSoundCueForDisplay(nextVillainTableCard),
          heroReplyDelayMs,
        )
        return
      }

      startOpponentPlayOverlay(opponentRevealSourceIndex, nextVillainTableCard.id, {
        delayMs: opponentPlayAfterAcceptDelayMs,
        soundCue: cardSoundCueForDisplay(nextVillainTableCard),
      })
      return
    }

    clearOpponentPlayAnimation()
  }, [
    clearOpponentPlayAnimation,
    clearHeroFlipTimeouts,
    clearHeroPlayOverlay,
    clearBetweenHandsDeck,
    clearBotElevenDecisionTimeout,
    clearOpeningVillainActionDelayTimeout,
    clearResolvedRoundPreview,
    clearRoundResultPreviewTimeout,
    clearStakeResponseRevealTimeout,
    dispatchEngineEvent,
    heroResponseFollowDelayMs,
    postRoundStakeRevealGapMs,
    acceptResponseFollowDelayMs,
    resolveHeroPlayRevealDelayMs,
    layoutMoveDurationS,
    matchResultSoundDelayMs,
    openingVillainActionDelayMs,
    opponentPlayOverlayMs,
    queueTransitionSoundCues,
    queueOpponentRevealAfterHeroPlay,
    pendingAction,
    playSound,
    playPayoffScoreSoundAndGather,
    handEndFxRunIdRef,
    resetHandEndPayoffState,
    roundResultPreviewMs,
    runHandEndPayoffSequence,
    scoreAndGatherSettleMsForPayoff,
    scheduleBotElevenDecisionAfterDeal,
    scheduleOpeningVillainActionAfterDeal,
    scheduleStakeResponseReveal,
    setIsHandEndSequenceRunning,
    startDealSequence,
    startOpponentPlayOverlay,
    syncDealVisibilityFromSession,
    fastModeEnabled,
    devVillainCards,
    setDevScoreHero,
    setDevScoreVillain,
    setDevVillainCards,
    setDevVillainCardsStale,
    session,
    triggerStakeFx,
    lastHandEndPayoffRef,
    previousSessionRef,
  ])

  const playerView = session?.playerView ?? null
  applySessionSnapshotRef.current = applySessionSnapshot

  const grouped = session ? groupedActions(session.legalActions) : null
  const turnup = session?.state.current_hand?.state.turnup ?? null
  const pendingRaise = playerView?.hand?.public_state.pending_raise ?? null
  const pendingDecision = playerView?.hand?.public_state.pending_decision ?? null
  const displayedPendingRaise = (isResolvedRoundPreviewActive || stakeResponseRevealBlocked)
    ? null
    : pendingRaise
  const firstGuide = introMatchId != null && introMatchId === session?.matchId && needsStrengthGuideIntro(strengthGuideDiscovery)
  const canAct =
    !firstGuide &&
    !remoteMatchOffline &&
    sessionFailure?.code !== 'MATCH_CHANGED' &&
    session?.publicView.hand_in_progress &&
    session.publicView.current_player === session.humanPlayer &&
    !isPending &&
    !isAutoStartingHand &&
    !isDealingCards &&
    !isResolvedRoundPreviewActive &&
    !stakeResponseRevealBlocked &&
    !openingVillainActionBlocked &&
    !pendingVillainRevealCardId
  const humanRaiseDecisionPending = displayedPendingRaise?.raised_by === session?.botPlayer
  const botRaiseDecisionPending = displayedPendingRaise?.raised_by === session?.humanPlayer
  const humanElevenDecisionPending = pendingDecision?.player === session?.humanPlayer
  const botElevenDecisionPending = pendingDecision?.player === session?.botPlayer
  const isResolvingTurn = isPending ||
    isAutoStartingHand ||
    isDealingCards ||
    isResolvedRoundPreviewActive ||
    stakeResponseRevealBlocked ||
    openingVillainActionBlocked ||
    Boolean(pendingVillainRevealCardId)

  const pendingGameplayAction = pendingAction?.kind === 'player-action' ||
    pendingAction?.kind === 'continue-match' || pendingAction?.kind === 'refresh-match'
  const pendingCardPlay = pendingAction?.kind === 'player-action' &&
    (pendingAction.action.type === 'play_face_up' || pendingAction.action.type === 'play_face_down')
  useEffect(() => {
    setShowPendingActionFeedback(false)
    if (!pendingGameplayAction) return
    const timeout = window.setTimeout(() => {
      setShowPendingActionFeedback(true)
    }, pendingCardPlay ? Math.max(heroPlayMotionSettleMs, MIN_CARD_PENDING_FEEDBACK_MS) : PENDING_ACTION_FEEDBACK_MS)
    return () => window.clearTimeout(timeout)
  }, [pendingAction, pendingCardPlay, pendingGameplayAction, heroPlayMotionSettleMs])
  const pendingActionStatus = pendingGameplayAction && showPendingActionFeedback
    ? tStatus(pendingAction?.kind === 'continue-match' ? 'dealPending' : 'movePending')
    : null

  const heroScore = displayScore.hero
  const villainScore = displayScore.villain
  const matchCompleteOverlayHeroScore = isDevMatchCompleteScreen
    ? devMatchCompleteScreenWinner === (session?.humanPlayer ?? 0) ? 12 : Math.min(heroScore, 11)
    : heroScore
  const matchCompleteOverlayVillainScore = isDevMatchCompleteScreen
    ? devMatchCompleteScreenWinner !== (session?.humanPlayer ?? 0) ? 12 : Math.min(villainScore, 11)
    : villainScore
  const scorepadElevenRingSide = resolveScorePadElevenRingSide(
    { hero: heroScore, villain: villainScore },
    lastHandEndPayoffRef.current,
  )
  const maoDeOnzeSide: ScorePadSide | null = pendingDecision?.type === 'mao_de_onze' && session
    ? pendingDecision.player === session.humanPlayer
      ? 'hero'
      : pendingDecision.player === session.botPlayer
        ? 'villain'
        : null
    : null
  const elevenFocusMode: ScorePadElevenFocusMode | null =
    devElevenFocusMode ?? maoDeOnzeSide ?? (heroScore === 11 && villainScore === 11 ? 'duel' : null)
  const currentStake = playerView?.hand?.public_state.hand_value ?? 1

  useEffect(() => {
    const nextScore = { hero: heroScore, villain: villainScore }
    const previousScore = previousElevenTensionScoreRef.current
    previousElevenTensionScoreRef.current = nextScore

    if (!previousScore) return

    const cue = resolveElevenTensionSoundCue(previousScore, nextScore)
    const soundMatchId = session?.matchId ?? 'local'

    if (cue === 'eleven_entry' && elevenEntrySoundMatchIdRef.current !== soundMatchId) {
      elevenEntrySoundMatchIdRef.current = soundMatchId
      playSound('eleven_entry')
      return
    }

    if (cue === 'eleven_duel' && elevenDuelSoundMatchIdRef.current !== soundMatchId) {
      elevenDuelSoundMatchIdRef.current = soundMatchId
      playSound('eleven_duel')
    }
  }, [heroScore, playSound, session?.matchId, villainScore])

  useEffect(() => {
    const focusSide = elevenFocusMode === 'hero' || elevenFocusMode === 'villain'
      ? elevenFocusMode
      : null
    const focusKey = focusSide ? `${session?.matchId ?? 'local'}:${focusSide}` : null

    if (!focusKey) {
      previousElevenFocusSoundRef.current = null
      return
    }

    if (previousElevenFocusSoundRef.current === focusKey) return

    previousElevenFocusSoundRef.current = focusKey
    playSound('eleven_focus')
  }, [elevenFocusMode, playSound, session?.matchId])

  const devScoreEditState = deriveLiveDevScoreEditState(session)
  const heroScoreLocked = devScoreEditState.heroLocked
  const villainScoreLocked = devScoreEditState.villainLocked
  const selectedStakeResponse = (() => {
    switch (devStakeResponseAction) {
      case 'accept_raise':
        return { type: 'accept_raise' } satisfies SessionAction
      case 'fold':
        return { type: 'fold' } satisfies SessionAction
    }
  })()
  const pendingBotOverride = session?.pendingBotOverride ?? null
  const pendingStakeOverride = pendingBotOverride && (
    pendingBotOverride.type === 'accept_raise' ||
    pendingBotOverride.type === 'fold'
  )
    ? pendingBotOverride
    : null
  const pendingForceRaiseOverride = pendingBotOverride && (
    pendingBotOverride.type === 'next_legal_raise' ||
    pendingBotOverride.type === 'raise'
  )
    ? pendingBotOverride
    : null
  const pendingVillainCardOverride = pendingBotOverride && (
    pendingBotOverride.type === 'play_face_up' ||
    pendingBotOverride.type === 'play_face_down'
  )
    ? pendingBotOverride
    : null
  const matchEndActionsDisabled = isPending || isAutoStartingHand || isDealingCards
  const showLauncherOverlay = didHydrateStoredUiSettings && !session && !isPending && !sessionFailure && !remoteMatchOffline && !launcherTransitioningOut
  const displayedStake = activeHandEndPayoff?.points ?? displayedPendingRaise?.to ?? currentStake
  const autoStartDelayMs = session && endedOnEmptyTable(session)
    ? 0
    : usePostPayoffNextHandDelay ? nextHandAfterPayoffDelayMs : nextHandDelayMs
  const scoreSideLabelText = (side: ScoreSide) => (
    side === 'hero' ? tCommon('you') : opponentName ?? tCommon('them')
  )
  const scoreSideSubjectText = (side: ScoreSide) => (
    side === 'hero' ? tCommon('you') : tCommon('they')
  )
  const playerWinsText = (player: number | null | undefined, humanPlayer: Seat) => {
    if (player == null) return tCommon('tie')
    return player === humanPlayer ? tStatus('matchWon') : tStatus('matchLost')
  }
  const opponent = session && isRival(session.botKind) ? session.botKind : null
  const opponentName = opponent ? tBot(`kind.${opponent}.label`) : undefined
  const namedResponse = opponentName && stakeFx?.actor === 'villain'
    ? tStakeFx(`opponent.${stakeFx.action}`, { name: opponentName, stake: stakeFx.stake })
    : null
  const stakeFxActorText = stakeFx
    ? scoreSideSubjectText(stakeFx.actor)
    : ''
  const stakeFxCallout = stakeFx
    ? namedResponse ?? tStakeFx(`callout.${stakeFx.action}`, { actor: stakeFxActorText, stake: stakeFx.stake })
    : null
  const stakeFxLiveBadge = stakeFx?.action === 'accept'
    ? tStakeFx('liveBadge', { stake: stakeFx.stake })
    : null
  const decisionFxLabel = stakeFx
    ? namedResponse ?? tStakeFx(`label.${stakeFx.action}`, { actor: stakeFxActorText })
    : null
  const stakeAcceptTransitionActive = stakeFx?.action === 'accept'

  const scoreCelebrationFor = (side: ScoreSide) => {
    if (handEndFx?.winner === side) return handEndFx.phase === 'land' ? 'impact' : handEndFx.phase
    if (scorePulseState?.player === side) return 'settle'
    if (isHandEndSequenceRunning && activeHandEndPayoff?.winner === side) return 'charge'
    return null
  }
  const scoreCelebration = {
    hero: scoreCelebrationFor('hero'),
    villain: scoreCelebrationFor('villain'),
  }
  const stagedFaceDownCardCount = stagedFaceDownCardIds.size
  const hasStagedFaceDownCards = stagedFaceDownCardCount > 0

  const decisionSummary = (() => {
    if (isHandEndSequenceRunning && activeHandEndPayoff) {
      return tStatus('scoreDelta', {
        side: scoreSideLabelText(activeHandEndPayoff.winner),
        points: activeHandEndPayoff.points,
      })
    }
    if (stakeFx?.action === 'accept') return tStatus('stakeLocked', { stake: stakeFx.stake })
    if (stakeFx?.action === 'reraise') return tStatus(
      stakeFx.actor === 'hero' ? 'heroReraised' : 'villainReraised',
      { stake: stakeFx.stake },
    )
    if (stakeFx?.action === 'raise') return tStatus(
      stakeFx.actor === 'hero' ? 'heroRaised' : 'villainRaised',
      { stake: stakeFx.stake },
    )
    if (stakeFx?.action === 'decline') return tStatus(stakeFx.actor === 'hero' ? 'heroFolded' : 'villainFolded')
    if (!session) return tStatus('noHand')
    if (isDealingCards) return tStatus('dealingShort')
    if (isResolvedRoundPreviewActive) return tStatus('roundSettled')
    if (!session.publicView.hand_in_progress) return tStatus('noHand')
    if (hasStagedFaceDownCards) return tStatus('hiddenReady', { count: stagedFaceDownCardCount })
    if (humanElevenDecisionPending) return tStatus('elevenDecision')
    if (botElevenDecisionPending) return tStatus('theyDeciding')
    if (humanRaiseDecisionPending) return tStatus('theyRaisedTo', { stake: pendingRaise?.to ?? 0 })
    if (botRaiseDecisionPending) return tStatus('raiseSent', { stake: pendingRaise?.to ?? 0 })
    if (canAct) return hasStagedFaceDownCards ? tStatus('tapHidden') : tStatus('playCard')
    if (isResolvingTurn) return tStatus('resolving')
    return tStatus('theyThinking')
  })()

  const tableStatusText = (() => {
    if (!session) return null
    if (matchWinner != null) return playerWinsText(matchWinner, session.humanPlayer)
    if (isHandEndSequenceRunning && activeHandEndPayoff) {
      return tStatus('sideTakesPoints', {
        side: scoreSideSubjectText(activeHandEndPayoff.winner),
        points: activeHandEndPayoff.points,
      })
    }
    if (isDealingCards) return tStatus('dealing')
    if (isPending) return tStatus('resolvingProgress')
    if (isResolvedRoundPreviewActive) return tStatus('roundSettled')
    if (!session.publicView.hand_in_progress) return tStatus('betweenHands')
    if (stakeFxCallout) return stakeFxLiveBadge ? `${stakeFxCallout} - ${stakeFxLiveBadge}` : stakeFxCallout
    if (hasStagedFaceDownCards) return tStatus('faceDownReady', { count: stagedFaceDownCardCount })
    if (humanElevenDecisionPending) return tStatus('elevenDecisionChoose')
    if (botElevenDecisionPending) return tStatus('theyDecidingProgress')
    if (humanRaiseDecisionPending) return tStatus('theyRaisedTo', { stake: pendingRaise?.to ?? 0 })
    if (botRaiseDecisionPending) return tStatus('theyDecidingProgress')
    if (canAct) return tStatus('yourTurn')
    if (isResolvingTurn) return tStatus('resolvingProgress')
    return tStatus('theirTurn')
  })()

  const heroIsResponder = humanRaiseDecisionPending
  const responseFocusActive = heroIsResponder || humanElevenDecisionPending
  const compactViewportActive = compactViewport || readCompactLiveViewport()
  const hasPlayerView = Boolean(playerView)
  const compactPlayMode = compactViewportActive && Boolean(session && playerView)
  const scorepadRailVisible = !scorepadCanUsePaper || scorepadRolled
  const dealerMarkSide = dealerMarkSideForSession(session)
  const dealerMarkHandKey = currentHandSlotKey(session)
  const settingsDrawerOpen = activeUtilitySurface === 'settings'
  const offer = humanElevenDecisionPending ? 'eleven' : humanRaiseDecisionPending ? displayedPendingRaise : null
  const responses = offer && session ? decisionChoices(offer, sessionDisplayScore(session), session.legalActions) : null

  const boardClasses = [
    'live-arena__board',
    responseFocusActive ? 'is-response-focus' : '',
    pendingMatchCompleteState ? 'is-match-complete-pending' : '',
    pendingMatchCompleteState ? `is-match-complete-${pendingMatchCompleteState.tone}` : '',
  ].filter(Boolean).join(' ')
  const motionCardBackClassName = [
    'farol-motion-card-back',
    `is-deck-${deckSystem}`,
  ].join(' ')

  const clearFarolIntroTimers = useCallback(() => {
    if (farolIntroHoldTimeoutRef.current !== null) {
      window.clearTimeout(farolIntroHoldTimeoutRef.current)
      farolIntroHoldTimeoutRef.current = null
    }
    if (farolIntroSettleTimeoutRef.current !== null) {
      window.clearTimeout(farolIntroSettleTimeoutRef.current)
      farolIntroSettleTimeoutRef.current = null
    }
  }, [])

  useEffect(() => {
    const matchId = session?.matchId ?? null
    const shouldCancelIntro =
      !matchId ||
      !hasPlayerView ||
      compactViewportActive ||
      fastModeEnabled ||
      (farolIntroPhase && farolIntroMatchIdRef.current !== matchId)

    if (!shouldCancelIntro) return

    clearFarolIntroTimers()
    farolIntroMatchIdRef.current = null
    farolIntroSawDealRef.current = false
    setFarolIntroPhase(null)
  }, [
    clearFarolIntroTimers,
    compactViewportActive,
    farolIntroPhase,
    fastModeEnabled,
    hasPlayerView,
    session?.matchId,
  ])

  useEffect(() => {
    if (farolIntroPhase !== 'tilted') return

    if (isDealingCards) {
      farolIntroSawDealRef.current = true
      if (farolIntroHoldTimeoutRef.current !== null) {
        window.clearTimeout(farolIntroHoldTimeoutRef.current)
        farolIntroHoldTimeoutRef.current = null
      }
      return
    }

    if (!farolIntroSawDealRef.current || farolIntroHoldTimeoutRef.current !== null) return

    farolIntroHoldTimeoutRef.current = window.setTimeout(() => {
      farolIntroHoldTimeoutRef.current = null
      setFarolIntroPhase('settling')
    }, FAROL_INTRO_PLAYABLE_HOLD_MS)
  }, [farolIntroPhase, isDealingCards])

  useEffect(() => {
    if (farolIntroPhase !== 'settling') return

    if (farolIntroSettleTimeoutRef.current !== null) {
      window.clearTimeout(farolIntroSettleTimeoutRef.current)
    }
    farolIntroSettleTimeoutRef.current = window.setTimeout(() => {
      farolIntroSettleTimeoutRef.current = null
      setFarolIntroPhase(null)
    }, FAROL_INTRO_SETTLE_MS)
  }, [farolIntroPhase])

  useEffect(() => () => {
    clearFarolIntroTimers()
  }, [clearFarolIntroTimers])

  const stakePegAction: SessionAction | null = (() => {
    if (!session?.publicView.hand_in_progress) return null
    if (
      isPending ||
      isAutoStartingHand ||
      isDealingCards ||
      isResolvedRoundPreviewActive ||
      stakeAcceptTransitionActive
    ) return null
    if (humanElevenDecisionPending) return grouped?.acceptEleven ?? null
    if (humanRaiseDecisionPending) return grouped?.acceptRaise ?? null
    if (displayedPendingRaise) return null
    if (!canAct) return null
    return grouped?.raise ?? null
  })()
  const stakePegRefuseAction: SessionAction | null = (() => {
    if (!session?.publicView.hand_in_progress) return null
    if (
      isPending ||
      isAutoStartingHand ||
      isDealingCards ||
      isResolvedRoundPreviewActive ||
      stakeAcceptTransitionActive
    ) return null
    if (humanElevenDecisionPending) return grouped?.foldEleven ?? null
    if (!humanRaiseDecisionPending) return null
    return grouped?.fold ?? null
  })()
  const stakePegActionLabel = stakeActionLabel(stakePegAction, {
    acceptRaise: tActions('acceptRaise'),
    playFor3: tActions('playFor3'),
    raiseTo: (stake) => tActions('raiseTo', { stake }),
  })
  const stakePegRefuseActionLabel = stakePegRefuseAction ? tActions('foldTitle') : null
  const availableGroupedActions = stakeAcceptTransitionActive && grouped
    ? { ...grouped, raise: undefined }
    : grouped

  const currentSoundTheme = getTableSoundTheme(soundSettings.soundTheme)
  const devDebugSnapshot = buildLiveDevDebugSnapshot(session)
  const devControlsBusy = isPending || isAutoStartingHand || isDealingCards
  const canReplayGameStartAnimation = Boolean(
    session &&
    hasPlayerView &&
    !compactViewportActive &&
    !fastModeEnabled &&
    !devControlsBusy &&
    !isHandEndSequenceRunning,
  )
  const canReplayLastPayoffFx = Boolean(lastHandEndPayoffRef.current) && !devControlsBusy && !isHandEndSequenceRunning
  const pendingNewMatchSubtitle = tNewMatch('subtitle')
  const pendingNewMatchTitle = tNewMatch(pendingNewMatchRequest?.fromMenu ? 'replace' : 'title')
  const pendingNewMatchCopy = tNewMatch('copy')
  const pendingNewMatchCancelLabel = tNewMatch(pendingNewMatchRequest?.fromMenu ? 'cancelStart' : 'cancel')
  const pendingNewMatchConfirmLabel = pendingNewMatchRequest?.fromMenu
    ? pendingNewMatchRequest.learn ? tLearn('practice') : tLearn('playName', { name: tBot(`kind.${selectedBotKind}.label`) })
    : tNewMatch('confirm')
  const setupAfterResult = !pendingNewMatchRequest?.fromMenu && matchWinner != null
  const pendingNewMatchLiveStatus = pendingNewMatchRequest?.fromMenu ?? (pendingNewMatchRequest && session && !setupAfterResult
    ? {
        youScore: heroScore,
        themScore: villainScore,
        botKind: session.botKind,
        botProfile: session.botProfile,
        botModel: session.botModel,
      }
    : null)

  const syncSessionUrl = useCallback((matchId: string) => {
    setBootMatchId(matchId)
    if (isLocalMatch(matchId)) {
      const nextUrl = new URL(window.location.href)
      nextUrl.searchParams.set('match', matchId)
      nextUrl.searchParams.delete('bot')
      window.history.replaceState(null, '', nextUrl)
    } else {
      router.replace({ pathname: '/', query: { match: matchId } }, { scroll: false })
    }
  }, [router, setBootMatchId])

  const clearSessionUrl = useCallback(() => {
    setBootMatchId(null)
    const nextUrl = new URL(window.location.href)
    nextUrl.searchParams.delete('match')
    nextUrl.searchParams.delete('bot')
    window.history.replaceState(window.history.state, '', nextUrl)
  }, [setBootMatchId])

  const resetToLauncher = useCallback((options: { clearUrl?: boolean } = {}) => {
    actionLockRef.current = false
    clearHeroFlipTimeouts()
    clearHeroPlayOverlay()
    clearHeroPlayMotionTimeout()
    heroPlayRevealReadyAtRef.current = null
    clearBotElevenDecisionTimeout()
    clearOpeningVillainActionDelayTimeout()
    clearQueuedSoundTimeouts()
    clearStakeFxTimeout()
    clearStakeResponseRevealTimeout()
    clearBetweenHandsDeck()
    clearDevElevenFocus()
    clearResolvedRoundPreview()
    previousSessionRef.current = null
    lastHandEndPayoffRef.current = null
    dealRunIdRef.current += 1
    opponentPlayRunIdRef.current += 1
    clearQueuedOpponentRevealAfterHeroPlay()
    stakeFxRef.current = null
    handEndFxRunIdRef.current += 1
    clearScorePulseTimeout()
    dispatchEngineEvent({ type: 'reset', displayScore: { hero: 0, villain: 0 } })
    setLatchedVillainTableCard(null)
    setDealAnimations([])
    setOpponentPlayOverlay(null)
    setPendingVillainRevealCardId(null)
    setOpponentRevealInFlight(false)
    setStakeFx(null)
    setStakeResponseRevealBlocked(false)
    setOpeningVillainActionBlocked(false)
    setIsDealingCards(false)
    setStagedFaceDownCardIds(new Set<string>())
    setUsePostPayoffNextHandDelay(false)
    setPendingNewMatchRequest(null)
    setActiveUtilitySurface(null)
    setOverlayMenuOpen(null)
    setLauncherTransitioningOut(false)
    setChooseOpponent(false)
    setDevScoreHero(0)
    setDevScoreVillain(0)
    setDevVillainCards(null)
    setDevVillainCardsStale(false)

    if (options.clearUrl) {
      clearSessionUrl()
    }
  }, [clearBetweenHandsDeck, clearBotElevenDecisionTimeout, clearDevElevenFocus, clearHeroFlipTimeouts, clearHeroPlayOverlay, clearHeroPlayMotionTimeout, clearOpeningVillainActionDelayTimeout, clearQueuedOpponentRevealAfterHeroPlay, clearQueuedSoundTimeouts, clearResolvedRoundPreview, clearScorePulseTimeout, clearSessionUrl, clearStakeFxTimeout, clearStakeResponseRevealTimeout, dispatchEngineEvent, handEndFxRunIdRef, setActiveUtilitySurface, setDevScoreHero, setDevScoreVillain, setDevVillainCards, setDevVillainCardsStale, setLauncherTransitioningOut, setOverlayMenuOpen, actionLockRef, lastHandEndPayoffRef, previousSessionRef])

  const mainMenu = useCallback(() => {
    resetToLauncher({ clearUrl: true })
    refreshMatches()
  }, [resetToLauncher])

  const presentSessionFailure = useCallback((
    error: unknown,
    options: {
      retryAction: SessionFailureState['retryAction']
      retryMatchId?: string | null
      resetSession?: boolean
      clearUrl?: boolean
    },
  ) => {
    const failure = toLiveSessionFailure(error)
    const localMatchChanged = failure.code === 'MATCH_CHANGED' &&
      options.retryAction !== 'start-match' && isLocalMatch(options.retryMatchId)
    const shouldResetSession = options.resetSession ?? shouldClearBrokenMatchQuery(failure.code)
    const shouldClearUrl = options.clearUrl ?? shouldClearBrokenMatchQuery(failure.code)

    if (shouldResetSession) {
      resetToLauncher({ clearUrl: shouldClearUrl })
    }

    dispatchEngineEvent({
      type: 'session-failed',
      failure: {
        ...failure,
        startFailure: options.retryAction === 'start-match',
        retryAction: localMatchChanged ? 'refresh-match' : shouldClearBrokenMatchQuery(failure.code) || failure.code === 'MATCH_CHANGED' ? null : options.retryAction,
        retryMatchId: options.retryMatchId ?? null,
      },
    })

    return failure
  }, [dispatchEngineEvent, resetToLauncher])

  const recoverTimedOutMatch = useCallback(async (matchId: string, options: {
    syncUrl?: boolean
    previousIdleSession?: SessionPayload
  } = {}) => {
    for (let attempt = 0; attempt < SESSION_TIMEOUT_RECOVERY_ATTEMPTS; attempt += 1) {
      if (attempt > 0) {
        await sleep(SESSION_TIMEOUT_RECOVERY_RETRY_DELAY_MS)
      }

      try {
        const recoveryAbort = new AbortController()
        const recoveredSession = await withClientTimeout(
          fetchSession(matchId, { signal: recoveryAbort.signal }),
          SESSION_RECOVERY_TIMEOUT_MS,
          'Refreshing the live session took too long.',
          recoveryAbort,
        )
        if (
          options.previousIdleSession &&
          !recoveredSession.publicView.hand_in_progress &&
          recoveredSession.publicView.winner == null &&
          !didScoreChange(options.previousIdleSession, recoveredSession)
        ) {
          // A refresh may succeed before the timed-out deal has taken effect.
          // Wait for actual progress within the same bounded recovery budget.
          continue
        }
        applySessionSnapshot(recoveredSession, 'load')
        if (options.syncUrl) syncSessionUrl(recoveredSession.matchId)
        setSessionFailure(null)
        return true
      } catch (recoveryError) {
        if (!isEngineTimeoutError(recoveryError)) {
          break
        }
      }
    }

    return false
  }, [applySessionSnapshot, setSessionFailure, syncSessionUrl])

  const resumeDeferredBotElevenDecision = useCallback(async (matchId: string) => {
    if (!isLocalMatch(matchId) && !getInitialBrowserOnline()) return
    const currentSession = previousSessionRef.current
    if (
      !currentSession ||
      currentSession.matchId !== matchId ||
      !hasPendingBotElevenDecision(currentSession)
    ) {
      return
    }

    if (actionLockRef.current) {
      // Another request is in flight; retry after it settles instead of
      // orphaning the bot's decision (which would freeze the table).
      scheduleBotElevenDecisionAfterDeal(matchId)
      return
    }

    actionLockRef.current = true
    dispatchEngineEvent({
      type: 'action-pending',
      action: { kind: 'refresh-match', matchId },
    })

    try {
      const botTurnAbort = new AbortController()
      const nextSession = await withClientTimeout(
        advanceBotTurns(matchId, { signal: botTurnAbort.signal }),
        MATCH_ACTION_TIMEOUT_MS,
        'Applying the villain decision took too long.',
        botTurnAbort,
      )
      applySessionSnapshotRef.current?.(nextSession, 'action')
    } catch (nextError) {
      if (isEngineTimeoutError(nextError) && await recoverTimedOutMatch(matchId)) {
        return
      }
      presentSessionFailure(nextError, {
        retryAction: 'refresh-match',
        retryMatchId: matchId,
      })
    } finally {
      actionLockRef.current = false
      dispatchEngineEvent({ type: 'action-settled', actionKind: 'refresh-match' })
    }
  }, [
    actionLockRef,
    dispatchEngineEvent,
    presentSessionFailure,
    previousSessionRef,
    recoverTimedOutMatch,
    scheduleBotElevenDecisionAfterDeal,
  ])

  resumeDeferredBotElevenDecisionRef.current = resumeDeferredBotElevenDecision

  const wasRemoteMatchOffline = useRef(false)
  useEffect(() => {
    const reconnected = wasRemoteMatchOffline.current && !remoteMatchOffline
    wasRemoteMatchOffline.current = remoteMatchOffline
    if (reconnected && session && !isLocalMatch(session.matchId) && !sessionFailure && hasPendingBotElevenDecision(session)) {
      void resumeDeferredBotElevenDecision(session.matchId)
    }
  }, [remoteMatchOffline, resumeDeferredBotElevenDecision, session, sessionFailure])

  const submitStartMatch = useCallback(async (attempt: StartMatchAttempt) => {
    if (actionLockRef.current) return
    primeSound()
    actionLockRef.current = true
    startAttemptRef.current = attempt
    closeOverlayMenus()
    dispatchEngineEvent({ type: 'action-pending', action: { kind: 'start-match' } })
    setPendingNewMatchRequest(null)
    try {
      const startMatchAbort = new AbortController()
      const nextSession = await withClientTimeout(
        createBotSession({ ...attempt, signal: startMatchAbort.signal }),
        START_MATCH_TIMEOUT_MS,
        'Starting the match took too long.',
        startMatchAbort,
      )
      previousSessionRef.current = null
      lastHandEndPayoffRef.current = null
      setLastHandReview(null)
      clearBetweenHandsDeck()
      resetHandEndPayoffState({ hero: 0, villain: 0 })
      clearResolvedRoundPreview()
      setStagedFaceDownCardIds(new Set<string>())
      setUsePostPayoffNextHandDelay(false)
      setActiveDrill(attempt.drill)
      practiceOpeningRef.current = attempt.practiceOpening
      startLearning(attempt.learn ? nextSession.matchId : null)
      setIntroMatchId(nextSession.matchId)
      applySessionSnapshot(nextSession, 'create')
      syncSessionUrl(nextSession.matchId)
      startAttemptRef.current = null
    } catch (nextError) {
      if (matchResultKey) {
        setVisibleMatchWinner(null)
        setDismissedMatchResultKey(matchResultKey)
      }
      presentSessionFailure(nextError, {
        retryAction: 'start-match',
        resetSession: !session,
        clearUrl: !session,
      })
    } finally {
      actionLockRef.current = false
      dispatchEngineEvent({ type: 'action-settled', actionKind: 'start-match' })
    }
  }, [
    startLearning,
    applySessionSnapshot,
    clearBetweenHandsDeck,
    clearResolvedRoundPreview,
    closeOverlayMenus,
    dispatchEngineEvent,
    lastHandEndPayoffRef,
    matchResultKey,
    presentSessionFailure,
    previousSessionRef,
    primeSound,
    resetHandEndPayoffState,
    session,
    syncSessionUrl,
    actionLockRef,
    setLastHandReview,
  ])

  const startNewGame = useCallback(async (dealerChoice: DealerChoice = 'random', replaceMatchId?: string, learn = learning && selectedBotKind === 'solver', opening = practiceOpeningRef.current, nextDrill?: Drill) => {
    if (actionLockRef.current || (learn ? !isBrowserOnline || !solverAvailable : matchStartBlocked)) return
    const kind = learn ? 'solver' : selectedBotKind
    await submitStartMatch({
      learn,
      practiceOpening: learn ? opening : undefined,
      drill: learn ? nextDrill : undefined,
      requestId: createStartRequestId(),
      replaceMatchId,
      humanPlayer: 0,
      startingDealer: nextDrill ? nextDrill.dealer : dealerChoice === 'random' ? undefined : dealerChoice,
      botKind: kind,
      botProfile: selectedBotProfile,
      botModel: isLlmBotKind(kind) ? selectedBotModel || undefined : undefined,
      apiKey: isLlmBotKind(kind) ? selectedApiKey.trim() || undefined : undefined,
    })
  }, [actionLockRef, isBrowserOnline, solverAvailable, matchStartBlocked, selectedApiKey, selectedBotKind, selectedBotModel, selectedBotProfile, learning, submitStartMatch])

  const requestStartNewGame = useCallback((
    dealerChoice: DealerChoice = newMatchDealerChoice,
    options: { confirm?: boolean } = {},
  ) => {
    if (dealerChoice !== newMatchDealerChoice) {
      setNewMatchDealerChoice(dealerChoice)
    }
    closeOverlayMenus()
    const shouldOpenRecoverySetup =
      !session &&
      sessionFailure != null &&
      !sessionFailure.startFailure && shouldClearBrokenMatchQuery(sessionFailure.code)
    if (shouldOpenRecoverySetup) {
      resetToLauncher({ clearUrl: true })
      return
    }
    const shouldConfirmReset = (options.confirm ?? true) && Boolean(activeMatchId)
    if (shouldConfirmReset) {
      setPendingNewMatchRequest({ dealerChoice })
      return
    }

    void startNewGame(dealerChoice)
  }, [activeMatchId, closeOverlayMenus, newMatchDealerChoice, resetToLauncher, session, sessionFailure, startNewGame])

  const startFreshFromMatchNotFound = useCallback(() => {
    if (matchNotFoundReason === 'offline') {
      resetToLauncher({ clearUrl: true })
      return
    }
    if (recentLiveMatch) {
      setSelectedBotKind(opponentOptions().includes(recentLiveMatch.botKind) ? recentLiveMatch.botKind : opponentOptions()[0])
      setSelectedBotProfile(recentLiveMatch.botProfile ?? 'balanced')
      setSelectedBotModel(recentLiveMatch.botModel ?? '')
    }

    requestStartNewGame(newMatchDealerChoice)
  }, [matchNotFoundReason, newMatchDealerChoice, recentLiveMatch, requestStartNewGame, resetToLauncher])

  const startLauncherMatch = useCallback(async (learn = false, practiceOpening?: string, drill?: Drill) => {
    if (launcherTransitioningOut || matchStartDisabled) return
    closeOverlayMenus()
    const dealerChoice = learn ? drill?.dealer ?? (newMatchDealerChoice === 0 ? 0 : 1)
      : opponentOptions().includes('bento') ? 'random' : newMatchDealerChoice
    const saved = readRecentLiveMatch(learn)
    if (saved) {
      setPendingNewMatchRequest({ dealerChoice, fromMenu: saved, learn, practiceOpening, drill })
      return
    }
    setLauncherTransitioningOut(true)
    await nextFrame()
    await nextFrame()
    await startNewGame(dealerChoice, undefined, learn, practiceOpening, drill)
  }, [closeOverlayMenus, launcherTransitioningOut, matchStartDisabled, newMatchDealerChoice, setLauncherTransitioningOut, startNewGame])

  const cancelPendingNewMatch = useCallback(() => {
    closeOverlayMenus()
    setPendingNewMatchRequest(null)
  }, [closeOverlayMenus])

  const confirmPendingNewMatch = useCallback(() => {
    if (!pendingNewMatchRequest) return
    closeOverlayMenus()
    setPendingNewMatchRequest(null)
    const replaceMatchId = pendingNewMatchRequest.fromMenu?.matchId ??
      (session?.publicView.winner == null ? session?.matchId : undefined)
    void startNewGame(pendingNewMatchRequest.dealerChoice, replaceMatchId, pendingNewMatchRequest.learn, pendingNewMatchRequest.practiceOpening, pendingNewMatchRequest.drill)
  }, [closeOverlayMenus, pendingNewMatchRequest, session, startNewGame])

  useEffect(() => {
    if (!pendingNewMatchRequest) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPendingNewMatchRequest(null)
      }
    }

    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [pendingNewMatchRequest])

  const dismissMatchCompleteOverlay = useCallback(() => {
    if (!matchResultKey) return
    clearMatchResultOverlayTimeout()
    setVisibleMatchWinner(null)
    setDismissedMatchResultKey(matchResultKey)
  }, [clearMatchResultOverlayTimeout, matchResultKey])

  // A canceled change can leave a different opponent selected in the picker.
  const rematchKind = session?.botKind ?? selectedBotKind
  const rematchBlocked = (!isBrowserOnline && !(rematchKind !== 'solver' && isLocalOpponent(rematchKind) && offlineShellState !== 'hosted'))
    || (rematchKind === 'solver' && !solverAvailable)
    || (isLlmBotKind(rematchKind) && rematchKind === selectedBotKind && Boolean(llmSelectionIssue))
  const requestRematch = (dealer: DealerChoice) => {
    if (rematchBlocked) return
    void submitStartMatch({
      requestId: createStartRequestId(),
      learn: learning && rematchKind === 'solver',
      practiceOpening: learning && rematchKind === 'solver' ? practiceOpeningRef.current : undefined,
      humanPlayer: 0,
      startingDealer: dealer === 'random' ? undefined : dealer,
      botKind: rematchKind,
      botProfile: session?.botProfile ?? undefined,
      botModel: session?.botModel ?? undefined,
      apiKey: isLlmBotKind(rematchKind) && rematchKind === selectedBotKind ? selectedApiKey.trim() || undefined : undefined,
    })
  }

  const requestChangeOpponentFromMatchResult = useCallback((dealerChoice: DealerChoice) => {
    dismissMatchCompleteOverlay()
    if (opponentOptions().includes('bento')) {
      mainMenu()
      setNewMatchDealerChoice(dealerChoice)
      setSelectedBotKind(arcadeRival)
      setChooseOpponent(true)
    } else {
      requestStartNewGame(dealerChoice, { confirm: true })
    }
  }, [arcadeRival, dismissMatchCompleteOverlay, mainMenu, requestStartNewGame])

  const dismissDevMatchCompleteScreen = useCallback(() => {
    clearDevMatchCompletePreview()
  }, [clearDevMatchCompletePreview])

  useEffect(() => {
    if (!matchResultKey || matchWinner == null) {
      clearMatchResultOverlayTimeout()
      setVisibleMatchWinner(null)
      setDismissedMatchResultKey(null)
      return
    }

    if (dismissedMatchResultKey === matchResultKey || !isMatchCompletePresentationReady) {
      clearMatchResultOverlayTimeout()
      setVisibleMatchWinner(null)
      return
    }

    if (visibleMatchWinner === matchWinner) {
      clearMatchResultOverlayTimeout()
      return
    }

    clearMatchResultOverlayTimeout()
    matchResultOverlayTimeoutRef.current = window.setTimeout(() => {
      matchResultOverlayTimeoutRef.current = null
      setVisibleMatchWinner(matchWinner)
    }, withFastMode(MATCH_COMPLETE_OVERLAY_DELAY_MS))

    return () => {
      clearMatchResultOverlayTimeout()
    }
  }, [
    clearMatchResultOverlayTimeout,
    dismissedMatchResultKey,
    isMatchCompletePresentationReady,
    matchResultKey,
    matchWinner,
    visibleMatchWinner,
    withFastMode,
  ])

  useEffect(() => {
    // Start with the portrait on the final point. Opening the score sheet again stays silent.
    if (!isMatchCompletePresentationReady || !session || matchWinner == null || matchResultKey === soundedResult.current) return
    soundedResult.current = matchResultKey
    playSound(matchWinner === session.humanPlayer ? 'match_win' : 'match_lose')
  }, [isMatchCompletePresentationReady, matchWinner, session, playSound, matchResultKey])

  useEffect(() => {
    if (!compactViewportActive || !session || !playerView) {
      return
    }
    setActiveUtilitySurface(null)
  }, [compactViewportActive, playerView, session, setActiveUtilitySurface])

  useEffect(() => {
    if (!pendingNewMatchRequest) return
    closeOverlayMenus()
    setActiveUtilitySurface(null)
  }, [closeOverlayMenus, pendingNewMatchRequest, setActiveUtilitySurface])

  const loadExistingGame = useCallback(async (matchId: string, resume = true) => {
    if (actionLockRef.current) return
    if (!isLocalMatch(matchId) && !getInitialBrowserOnline()) {
      presentSessionFailure(new SessionRequestError('Offline', 'ENGINE_UNAVAILABLE', 503), {
        retryAction: 'load-match', retryMatchId: matchId, clearUrl: false,
      })
      return
    }
    actionLockRef.current = true
    dispatchEngineEvent({ type: 'action-pending', action: { kind: 'load-match', matchId } })
    clearBetweenHandsDeck()
    resetHandEndPayoffState()
    clearResolvedRoundPreview()
    setStagedFaceDownCardIds(new Set<string>())
    setUsePostPayoffNextHandDelay(false)
    setPendingNewMatchRequest(null)
    try {
      const loadAbort = new AbortController()
      const nextSession = await withClientTimeout(
        (resume ? resumeSession : fetchSession)(matchId, { signal: loadAbort.signal }),
        MATCH_LOAD_TIMEOUT_MS,
        'Loading that match took too long.',
        loadAbort,
      )
      if (nextSession.botKind) {
        setSelectedBotKind(nextSession.botKind)
        setSelectedBotProfile(nextSession.botProfile ?? 'balanced')
        setSelectedBotModel(nextSession.botModel ?? '')
      }
      const saved = savedMatch(nextSession.matchId)
      setActiveDrill(saved?.matchId === nextSession.matchId ? saved.drill : undefined)
      practiceOpeningRef.current = saved?.matchId === nextSession.matchId ? saved.practiceOpening : undefined
      startLearning(saved?.learn && saved.matchId === nextSession.matchId ? saved.matchId : null)
      applySessionSnapshot(nextSession, 'load')
      syncSessionUrl(nextSession.matchId)
    } catch (nextError) {
      if (isEngineTimeoutError(nextError) && await recoverTimedOutMatch(matchId, { syncUrl: true })) {
        return
      }
      presentSessionFailure(nextError, {
        retryAction: 'load-match',
        retryMatchId: matchId,
        clearUrl: false,
      })
    } finally {
      actionLockRef.current = false
      dispatchEngineEvent({ type: 'action-settled', actionKind: 'load-match' })
    }
  }, [applySessionSnapshot, clearBetweenHandsDeck, clearResolvedRoundPreview, dispatchEngineEvent, presentSessionFailure, recoverTimedOutMatch, resetHandEndPayoffState, syncSessionUrl, actionLockRef, startLearning])

  const rejoinRecentLocalMatch = useCallback((matchId: string) => {
    setSessionFailure(null)
    void loadExistingGame(matchId)
  }, [loadExistingGame, setSessionFailure])

  const loadPastedMatchLink = useCallback((link: string) => {
    const matchId = extractLiveMatchId(link)
    if (!matchId) return false

    setSessionFailure(null)
    void loadExistingGame(matchId)
    return true
  }, [loadExistingGame, setSessionFailure])

  const continueMatch = useCallback(async () => {
    if (!session || actionLockRef.current || (!isLocalMatch(session.matchId) && !getInitialBrowserOnline())) return
    actionLockRef.current = true
    clearResolvedRoundPreview()
    setStagedFaceDownCardIds(new Set<string>())
    setUsePostPayoffNextHandDelay(false)
    dispatchEngineEvent({
      type: 'action-pending',
      action: { kind: 'continue-match', matchId: session.matchId },
    })
    try {
      const nextHandAbort = new AbortController()
      const nextSession = await withClientTimeout(
        startNextHand(session.matchId, {
          deferBotEleven: true,
          // Dev-only vira forcing (engine-gated); 'random' leaves the deal alone.
          viraRank: showDevControls && devNextViraRank !== 'random' ? devNextViraRank : undefined,
          signal: nextHandAbort.signal,
        }),
        NEXT_HAND_TIMEOUT_MS,
        'Dealing the next hand took too long.',
        nextHandAbort,
      )
      clearDecisions()
      applySessionSnapshot(nextSession, 'next-hand')
    } catch (nextError) {
      if (isEngineTimeoutError(nextError) && await recoverTimedOutMatch(session.matchId, { previousIdleSession: session })) {
        return
      }
      presentSessionFailure(nextError, {
        retryAction: 'continue-match',
        retryMatchId: session.matchId,
      })
    } finally {
      actionLockRef.current = false
      dispatchEngineEvent({ type: 'action-settled', actionKind: 'continue-match' })
    }
  }, [applySessionSnapshot, clearDecisions, clearResolvedRoundPreview, devNextViraRank, dispatchEngineEvent, presentSessionFailure, recoverTimedOutMatch, session, showDevControls, actionLockRef])

  useEffect(() => {
    if (isBrowserOnline && opponentOptions().some(isLlmBotKind)) void refreshProviderCatalogs()
  }, [isBrowserOnline, refreshProviderCatalogs])

  useEffect(() => {
    if (!selectedProvider) return

    const nextModel = resolvePreferredLlmModel(selectedProvider, selectedBotModel)
    if (nextModel !== selectedBotModel) {
      setSelectedBotModel(nextModel)
    }
  }, [selectedBotModel, selectedProvider])

  useEffect(() => {
    if (didBootRef.current) return
    didBootRef.current = true
    if (!bootMatchId) return
    startTransition(() => {
      void (async () => {
        try {
          await loadExistingGame(bootMatchId)
          return
        } catch {
          return
        }
      })()
    })
  }, [bootMatchId, loadExistingGame, didBootRef])

  useEffect(() => {
    const nextBootMatchId = searchParams.get('match')
    setBootMatchId((current) => (current === nextBootMatchId ? current : nextBootMatchId))
  }, [searchParams, setBootMatchId])

  useEffect(() => {
    setGamePreferences(readLiveGamePreferences())
    setSoundSettings(readLiveSoundSettings())
    const matchSetupPreferences = readLiveMatchSetupPreferences()
    const roster = opponentOptions()
    const saved = matchSetupPreferences.selectedBotKind
    setArcadeRival(matchSetupPreferences.arcadeRival)
    setSelectedBotKind(roster.includes(saved) ? saved : roster[0])
    setSelectedBotProfile(matchSetupPreferences.selectedBotProfile)
    setSelectedBotModel(roster.includes(saved) && isLlmBotKind(saved) ? matchSetupPreferences.selectedBotModel : '')
    setNewMatchDealerChoice(matchSetupPreferences.newMatchDealerChoice)
    setStrengthGuideDiscovery(readStrengthGuideDiscovery())
    setDidHydrateStoredUiSettings(true)
  }, [])

  useEffect(() => {
    if (!didHydrateStoredUiSettings) return
    setDevAuditionThemeId((current) => (
      current === DEFAULT_SOUND_THEME_ID
        ? soundSettings.soundTheme
        : current
    ))
  }, [didHydrateStoredUiSettings, setDevAuditionThemeId, soundSettings.soundTheme])

  useEffect(() => {
    if (!didHydrateStoredUiSettings) return
    persistLiveGamePreferences(gamePreferences)
  }, [didHydrateStoredUiSettings, gamePreferences])

  useEffect(() => {
    if (!didHydrateStoredUiSettings) return
    persistLiveSoundSettings(soundSettings)
  }, [didHydrateStoredUiSettings, soundSettings])

  useEffect(() => {
    if (!didHydrateStoredUiSettings) return
    persistLiveMatchSetupPreferences({
      arcadeRival,
      selectedBotKind,
      selectedBotProfile,
      selectedBotModel,
      newMatchDealerChoice,
    })
  }, [
    arcadeRival,
    didHydrateStoredUiSettings,
    newMatchDealerChoice,
    selectedBotKind,
    selectedBotModel,
    selectedBotProfile,
  ])

  useEffect(() => {
    if (!didHydrateStoredUiSettings) return
    persistStrengthGuideDiscovery(strengthGuideDiscovery)
  }, [didHydrateStoredUiSettings, strengthGuideDiscovery])

  useEffect(() => {
    if (!didHydrateStoredUiSettings) return
    // A resumed game belongs to a returning player, even on another browser.
    if (session && session.matchId !== introMatchId) setStrengthGuideDiscovery(markStrengthGuideOpened)
  }, [didHydrateStoredUiSettings, session, introMatchId])

  useEffect(() => {
    if (!session || remoteMatchOffline || sessionFailure || pendingNewMatchRequest || isPending || isAutoStartingHand || isHandEndSequenceRunning || isResolvedRoundPreviewActive) return undefined
    if (editingSpot || handsOpen || drillEnded || handGraded || session.publicView.winner != null || session.publicView.hand_in_progress) return undefined

    const timeoutId = window.setTimeout(() => {
      void continueMatch()
    }, autoStartDelayMs)

    return () => { window.clearTimeout(timeoutId) }
  }, [editingSpot, handsOpen, drillEnded, handGraded, autoStartDelayMs, continueMatch, isAutoStartingHand, isHandEndSequenceRunning, isPending, isResolvedRoundPreviewActive, pendingNewMatchRequest, remoteMatchOffline, session, sessionFailure])

  useEffect(() => {
    return () => {
      clearDevMatchCompletePreviewTimeout()
      devMatchCompletePreviewRunIdRef.current += 1
      clearBotElevenDecisionTimeout()
      clearHeroFlipTimeouts()
      clearHeroPlayOverlay()
      clearHeroPlayMotionTimeout()
      clearMatchResultOverlayTimeout()
      clearOpeningVillainActionDelayTimeout()
      clearQueuedOpponentRevealAfterHeroPlay()
      clearQueuedSoundTimeouts()
      clearStakeFxTimeout()
      clearStakeResponseRevealTimeout()
      clearDevElevenFocusTimeout()
      clearRoundResultPreviewTimeout()
      clearScorePulseTimeout()
      clearDevClipboardTimeout()
      handEndFxRunIdRef.current += 1
      dealRunIdRef.current += 1
      heroPlayOverlayRunIdRef.current += 1
      opponentPlayRunIdRef.current += 1
    }
  }, [clearBotElevenDecisionTimeout, clearDevClipboardTimeout, clearDevElevenFocusTimeout, clearDevMatchCompletePreviewTimeout, clearHeroFlipTimeouts, clearHeroPlayOverlay, clearHeroPlayMotionTimeout, clearMatchResultOverlayTimeout, clearOpeningVillainActionDelayTimeout, clearQueuedOpponentRevealAfterHeroPlay, clearQueuedSoundTimeouts, clearRoundResultPreviewTimeout, clearScorePulseTimeout, clearStakeFxTimeout, clearStakeResponseRevealTimeout, devMatchCompletePreviewRunIdRef, handEndFxRunIdRef])

  const reloadCurrentMatch = useCallback(() => {
    if (!session) return
    void loadExistingGame(session.matchId)
  }, [loadExistingGame, session])

  const copyCurrentMatchId = useCallback(async () => {
    if (!session) return

    if (!window.navigator.clipboard?.writeText) {
      flashDevClipboardMessage('Clipboard unavailable here')
      return
    }

    try {
      await window.navigator.clipboard.writeText(session.matchId)
      flashDevClipboardMessage('Match ID copied')
    } catch {
      flashDevClipboardMessage('Copy failed')
    }
  }, [flashDevClipboardMessage, session])

  const replayLastPayoffFx = useCallback(() => {
    const payoff = lastHandEndPayoffRef.current
    if (!payoff || isPending || isAutoStartingHand || isDealingCards || isHandEndSequenceRunning) {
      return
    }

    clearBetweenHandsDeck()
    resetHandEndPayoffState(payoff.previousScore)
    setUsePostPayoffNextHandDelay(false)
    const runId = ++handEndFxRunIdRef.current
    void runHandEndPayoffSequence(payoff, runId, {
      onScoreLand: (landedPayoff) => playPayoffScoreSoundAndGather(landedPayoff, session),
      scoreSettleMs: scoreAndGatherSettleMsForPayoff,
    })
  }, [
    handEndFxRunIdRef,
    clearBetweenHandsDeck,
    isAutoStartingHand,
    isDealingCards,
    isHandEndSequenceRunning,
    isPending,
    playPayoffScoreSoundAndGather,
    resetHandEndPayoffState,
    runHandEndPayoffSequence,
    scoreAndGatherSettleMsForPayoff,
    session,
    lastHandEndPayoffRef,
  ])

  const previewDevCue = useCallback((themeId: SoundThemeId, cue: SoundCue) => {
    const stake = cue === 'raise' || cue === 'accept' || cue === 'decline' ? 6 : undefined
    primeSound()
    previewSound(cue, stake == null ? { themeId } : { themeId, stake })
  }, [previewSound, primeSound])

  const playCurrentThemeReel = useCallback(() => {
    primeSound()
    previewThemeReel(soundSettings.soundTheme)
  }, [previewThemeReel, primeSound, soundSettings.soundTheme])

  const playAuditionThemeReel = useCallback(() => {
    primeSound()
    previewThemeReel(devAuditionThemeId)
  }, [devAuditionThemeId, previewThemeReel, primeSound])

  const triggerDevCardsToDeck = useCallback(() => {
    setHeroDealSlotsVisible([false, false, false])
    setHeroDealSlotsFaceDown([false, false, false])
    setOpponentDealSlotsVisible([false, false, false])
  }, [])

  const triggerDevDealAnimation = useCallback(() => {
    if (!session || isDealingCards) return
    primeSound()
    startDealSequence(session)
  }, [isDealingCards, primeSound, session, startDealSequence])

  const replayGameStartAnimation = useCallback(() => {
    if (!session || !canReplayGameStartAnimation) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    clearFarolIntroTimers()
    farolIntroMatchIdRef.current = session.matchId
    farolIntroSawDealRef.current = false
    setFarolIntroPhase('tilted')
    primeSound()
    startDealSequence(session)
  }, [
    canReplayGameStartAnimation,
    clearFarolIntroTimers,
    primeSound,
    session,
    startDealSequence,
  ])

  const triggerDevStakeFx = useCallback((
    action: 'raise' | 'reraise' | 'accept' | 'decline',
    actor: 'hero' | 'villain' = 'villain',
  ) => {
    const fromIdx = (STAKE_LEVELS as readonly number[]).indexOf(devAnimStakeFrom)
    const nextStake = fromIdx >= 0 && fromIdx < STAKE_LEVELS.length - 1
      ? STAKE_LEVELS[fromIdx + 1]!
      : devAnimStakeFrom
    const effectiveStake = action === 'decline' ? devAnimStakeFrom : nextStake
    primeSound()
    triggerStakeFx({ actor, action, stake: effectiveStake, fromStake: devAnimStakeFrom })
    playSound(
      action === 'accept' ? 'accept' : action === 'decline' ? 'decline' : 'raise',
      { stake: effectiveStake },
    )
  }, [devAnimStakeFrom, playSound, primeSound, triggerStakeFx])

  const triggerDevElevenDecisionFx = useCallback((mode: ScorePadElevenFocusMode) => {
    clearDevElevenFocusTimeout()
    primeSound()
    playSound('score', { scorePoints: 3 })
    setDevElevenFocusMode(mode)
    devElevenFocusTimeoutRef.current = window.setTimeout(() => {
      setDevElevenFocusMode(null)
      devElevenFocusTimeoutRef.current = null
    }, DEV_ELEVEN_FOCUS_MS)
  }, [clearDevElevenFocusTimeout, playSound, primeSound])

  const triggerDevElevenStakeFx = useCallback((action: 'accept' | 'decline') => {
    const stake = 3
    primeSound()
    triggerStakeFx({ actor: 'hero', action, stake, fromStake: 1 })
    playSound(action === 'accept' ? 'accept' : 'decline', { stake })
  }, [playSound, primeSound, triggerStakeFx])

  const triggerDevScoreFx = useCallback(() => {
    clearBetweenHandsDeck()
    resetHandEndPayoffState(displayScore)
    const runId = ++handEndFxRunIdRef.current
    const payoff: HandEndPayoff = {
      winner: devAnimScoreWinner,
      points: devAnimScorePoints,
      completedRoundCount: 3,
      previousScore: displayScore,
      nextScore: {
        hero: displayScore.hero + (devAnimScoreWinner === 'hero' ? devAnimScorePoints : 0),
        villain: displayScore.villain + (devAnimScoreWinner === 'villain' ? devAnimScorePoints : 0),
      },
    }
    primeSound()
    void runHandEndPayoffSequence(payoff, runId, {
      onScoreLand: (landedPayoff) => playPayoffScoreSoundAndGather(landedPayoff, session),
      scoreSettleMs: scoreAndGatherSettleMsForPayoff,
    })
  }, [clearBetweenHandsDeck, devAnimScorePoints, devAnimScoreWinner, displayScore, handEndFxRunIdRef, playPayoffScoreSoundAndGather, primeSound, resetHandEndPayoffState, runHandEndPayoffSequence, scoreAndGatherSettleMsForPayoff, session])

  const triggerDevMatchCompletePreview = useCallback((tone: 'victory' | 'defeat') => {
    if (!session) return

    const winnerSide: ScoreSide = tone === 'victory' ? 'hero' : 'villain'
    const runId = ++devMatchCompletePreviewRunIdRef.current
    clearDevMatchCompletePreviewTimeout()
    setDevMatchCompletePreview(null)

    void (async () => {
      await nextFrame()
      await nextFrame()
      if (devMatchCompletePreviewRunIdRef.current !== runId) return

      setDevMatchCompletePreview({ tone, winnerSide, showScreen: true })
      devMatchCompletePreviewTimeoutRef.current = window.setTimeout(() => {
        if (devMatchCompletePreviewRunIdRef.current !== runId) return
        devMatchCompletePreviewTimeoutRef.current = null
        setDevMatchCompletePreview(null)
      }, DEV_MATCH_COMPLETE_SCREEN_HOLD_MS)
    })()
  }, [clearDevMatchCompletePreviewTimeout, devMatchCompletePreviewRunIdRef, devMatchCompletePreviewTimeoutRef, session, setDevMatchCompletePreview])

  const {
    applyDevScore,
    applyDevBotOverride,
    refreshDevVillainCards,
  } = useLiveDevActions({
    session,
    actionLockRef,
    dispatchEngineEvent,
    clearResolvedRoundPreview,
    devScoreHero,
    devScoreVillain,
    devScoreEditState,
    setDevVillainCards,
    setDevVillainCardsStale,
    applySessionSnapshot,
    presentSessionFailure,
    recoverTimedOutMatch,
    withClientTimeout,
    isEngineTimeoutError,
    matchActionTimeoutMs: MATCH_ACTION_TIMEOUT_MS,
    matchLoadTimeoutMs: MATCH_LOAD_TIMEOUT_MS,
  })

  const act = useCallback(async (action: SessionAction) => {
    if (!session || actionLockRef.current || previousSessionRef.current !== session || (!isLocalMatch(session.matchId) && !getInitialBrowserOnline())) return
    if (action.type !== 'play_face_up' && action.type !== 'play_face_down') {
      heroPlayRevealReadyAtRef.current = null
    }
    primeSound()
    const optimisticStakeFx = deriveOptimisticStakeFx(session, action)
    actionLockRef.current = true
    dispatchEngineEvent({
      type: 'action-pending',
      action: { kind: 'player-action', matchId: session.matchId, action },
    })
    clearResolvedRoundPreview()
    if (action.type === 'concede_hand') {
      playSound('soft_fold')
    }
    if (optimisticStakeFx) {
      triggerStakeFx(optimisticStakeFx)
      if (isRaiseStakeAction(optimisticStakeFx.action)) {
        playSound('raise', { stake: optimisticStakeFx.stake })
        optimisticStakeSoundRef.current = {
          action: optimisticStakeFx.action,
          stake: optimisticStakeFx.stake,
          fromStake: optimisticStakeFx.fromStake,
          playedAtMs: nowMs(),
        }
      } else {
        optimisticStakeSoundRef.current = null
      }
    } else {
      optimisticStakeSoundRef.current = null
    }
    const actStart = debugLog('act.dispatch', {
      matchId: session.matchId,
      actionType: action.type,
    })
    try {
      const actionAbort = new AbortController()
      const nextSession = await withClientTimeout(
        applySessionAction(session.matchId, action, { signal: actionAbort.signal }),
        MATCH_ACTION_TIMEOUT_MS,
        'Applying that action took too long.',
        actionAbort,
      )
      review(action, nextSession)
      const responseAt = debugLog('act.response', {
        matchId: session.matchId,
        actionType: action.type,
        roundtripMs: Date.now() - actStart,
      })
      if (
        optimisticStakeFx &&
        isRaiseStakeAction(optimisticStakeFx.action) &&
        !deriveStakeFxFromSessionDiff(session, nextSession, 'action') &&
        (
          scoreDeltaForSeat(session, nextSession, session.humanPlayer) > 0 ||
          !nextSession.publicView.hand_in_progress
        )
      ) {
        pendingStakeResponseFxRef.current = {
          actor: 'villain',
          action: 'decline',
          stake: optimisticStakeFx.stake,
          fromStake: optimisticStakeFx.fromStake,
        }
      }
      const delayedStakeResponseFx = pendingStakeResponseFxRef.current
      if (delayedStakeResponseFx && optimisticStakeFx && isRaiseStakeAction(optimisticStakeFx.action) && !fastModeEnabled && !endedOnEmptyTable(nextSession)) {
        const stakeResponseAnchor = optimisticStakeSoundRef.current ?? {
          action: optimisticStakeFx.action,
          stake: optimisticStakeFx.stake,
          fromStake: optimisticStakeFx.fromStake,
          playedAtMs: nowMs(),
        }
        const stakeResponseDelayMs = resolveOptimisticStakeResponseDelayMs(
          stakeResponseAnchor,
          delayedStakeResponseFx,
          'action',
          fastModeEnabled,
        )
        if (stakeResponseDelayMs > 0) {
          await sleep(stakeResponseDelayMs)
        }
      }
      applySessionSnapshot(nextSession, 'action')
      debugLog('act.snapshot.applied', {
        matchId: session.matchId,
        actionType: action.type,
        snapshotApplyMs: Date.now() - responseAt,
      })
    } catch (nextError) {
      if (action.type === 'play_face_down') {
        heroFaceDownPlaySoundOverrideRef.current = null
      }
      clearHeroPlayMotionTimeout()
      heroPlayRevealReadyAtRef.current = null
      clearHeroPlayOverlay()
      setHeroPlayMotionActive(false)
      if (optimisticStakeFx) {
        triggerStakeFx(null)
      }
      optimisticStakeSoundRef.current = null
      pendingStakeResponseFxRef.current = null
      if (isEngineTimeoutError(nextError) && await recoverTimedOutMatch(session.matchId)) {
        return
      }
      presentSessionFailure(nextError, {
        retryAction: 'refresh-match',
        retryMatchId: session.matchId,
      })
    } finally {
      actionLockRef.current = false
      dispatchEngineEvent({ type: 'action-settled', actionKind: 'player-action' })
    }
  }, [
    review,
    applySessionSnapshot,
    clearHeroPlayOverlay,
    clearHeroPlayMotionTimeout,
    clearResolvedRoundPreview,
    dispatchEngineEvent,
    presentSessionFailure,
    playSound,
    primeSound,
    recoverTimedOutMatch,
    session,
    triggerStakeFx,
    fastModeEnabled,
    actionLockRef,
    previousSessionRef,
  ])

  const retrySessionFailure = useCallback(() => {
    if (!sessionFailure) return

    if (sessionFailure.retryAction === 'start-match') {
      if (sessionFailure.retryAt != null && sessionFailure.retryAt > Date.now()) return
      if (startAttemptRef.current) void submitStartMatch(startAttemptRef.current)
      return
    }

    setSessionFailure(null)

    if (
      (sessionFailure.retryAction === 'load-match' || sessionFailure.retryAction === 'refresh-match') &&
      sessionFailure.retryMatchId
    ) {
      void loadExistingGame(sessionFailure.retryMatchId, sessionFailure.retryAction === 'load-match')
      return
    }

    if (sessionFailure.retryAction === 'continue-match') {
      void continueMatch()
    }
  }, [continueMatch, loadExistingGame, sessionFailure, setSessionFailure, submitStartMatch])

  const replaceCapacityMatch = useCallback((matchId: string) => {
    if (!startAttemptRef.current || actionLockRef.current) return
    void submitStartMatch({ ...startAttemptRef.current, requestId: createStartRequestId(), replaceMatchId: matchId })
  }, [actionLockRef, submitStartMatch])

  const dismissSessionFailure = useCallback(() => {
    if (sessionFailure?.code === 'MATCH_CHANGED' && sessionFailure.retryAction === 'refresh-match') {
      retrySessionFailure()
      return
    }
    startAttemptRef.current = null
    setSessionFailure(null)
  }, [retrySessionFailure, sessionFailure, setSessionFailure])

  const startWithPersonalKey = useCallback(() => {
    if (sessionFailure?.startFailure && startAttemptRef.current) {
      void submitStartMatch({ ...startAttemptRef.current, requestId: createStartRequestId(), apiKey: selectedApiKey.trim() })
      return
    }
    requestStartNewGame(newMatchDealerChoice, { confirm: false })
  }, [newMatchDealerChoice, requestStartNewGame, selectedApiKey, sessionFailure, submitStartMatch])

  const handleStakePegAction = useCallback(() => {
    if (!stakePegAction) return
    void act(stakePegAction)
  }, [act, stakePegAction])

  const handleStakePegRefuse = useCallback(() => {
    if (!stakePegRefuseAction) return
    void act(stakePegRefuseAction)
  }, [act, stakePegRefuseAction])

  const rawHeroHand = playerView?.hand?.hand ?? EMPTY_SESSION_CARDS
  const heroHandSlotKey = currentHandSlotKey(session)
  const heroHandSlotPlayer = session?.humanPlayer ?? playerView?.player ?? 0
  const heroHandSlotLayout = deriveStableHandCardSlots({
    cards: rawHeroHand,
    player: heroHandSlotPlayer,
    previous: heroHandSlotStateRef.current,
    handKey: heroHandSlotKey,
  })
  heroHandSlotStateRef.current = heroHandSlotLayout.state
  heroHandSlotIndexByCardIdRef.current = new Map(
    heroHandSlotLayout.cardsBySlot.flatMap((card, index) => (
      card ? [[card.id, index] as const] : []
    )),
  )

  const heroCards: (SessionCard | null)[] = heroHandSlotLayout.cardsBySlot

  const visibleHeroCards = heroCards.map((card, index) => (
    isDealingCards && !heroDealSlotsVisible[index] ? null : card
  ))

  const opponentCardCount = playerView
    ? countRemainingCards(playerView, session!.botPlayer)
    : 0
  const fallbackVisibleOpponentCardCount = isDealingCards
    ? opponentDealSlotsVisible.filter(Boolean).length
    : pendingVillainRevealCardId
      ? Math.min(3, opponentCardCount + Math.max(0, pendingVillainRevealCount - (opponentRevealInFlight ? 1 : 0)))
      : opponentCardCount
  const pendingVisibleOpponentCardIds = (() => {
    if (!pendingVillainRevealCardId) return []

    const pendingIds: string[] = []
    if (!opponentRevealInFlight) {
      pendingIds.push(pendingVillainRevealCardId)
    }
    if (pendingVillainRevealCount > 1 && pendingVillainRevealNextRef.current?.cardId) {
      pendingIds.push(pendingVillainRevealNextRef.current.cardId)
    }
    return pendingIds
  })()
  const visibleOpponentSlots = isDealingCards
    ? opponentDealSlotsVisible
    : deriveVisibleOpponentHandSlots({
        player: session?.botPlayer ?? 1,
        playedCardIds: playedCardIdsForSeat(session, session?.botPlayer),
        pendingVisibleCardIds: pendingVisibleOpponentCardIds,
        fallbackVisibleCount: fallbackVisibleOpponentCardCount,
      })

  const heroStatePlay = session?.state.current_hand?.state.current_round.plays
    ? statePlayForSeat(session.state.current_hand.state.current_round.plays, session.humanPlayer)
    : null

  const completedRounds = session?.state.current_hand?.state.completed_rounds ?? []

  const turnupCard: CardDisplay | null = turnup
    ? { id: 'turnup', rank: turnup.rank, suit: turnup.suit }
    : null
  const heroManilhaRank = turnupCard && !turnupFaceDown ? nextManilhaRank(turnupCard.rank) : null
  const strengthGuideAvailability = {
    turnup: turnupCard,
    turnupFaceDown,
    handEndSequenceRunning: isHandEndSequenceRunning,
    betweenHandsPhase: betweenHandsGather.phase,
  } as const
  const strengthGuideAvailable = isStrengthGuideAvailable(strengthGuideAvailability)
  const strengthGuidePeekStowed = isStrengthGuidePeekStowed(strengthGuideAvailability)
  const strengthGuidePanelTurnup = turnupCard && !turnupFaceDown ? turnupCard : null
  const strengthGuideShellClassName = [
    'live-arena__strength-shell',
    strengthGuideOpen && strengthGuideAvailable ? 'is-open' : '',
    strengthGuidePeekStowed ? 'is-stowed' : '',
  ].filter(Boolean).join(' ')

  useEffect(() => {
    if (!firstGuide || strengthGuideOpen || !strengthGuideAvailable || isDealingCards ||
        showLauncherOverlay || settingsDrawerOpen || pendingNewMatchRequest || sessionFailure) return
    const timer = window.setTimeout(openStrengthGuide, 780)
    return () => window.clearTimeout(timer)
  }, [firstGuide, strengthGuideOpen, strengthGuideAvailable, isDealingCards, showLauncherOverlay,
    settingsDrawerOpen, pendingNewMatchRequest, sessionFailure, openStrengthGuide])

  useEffect(() => {
    if (!strengthGuideAvailable && strengthGuideOpen) {
      setGuidePhase('closed')
    }
  }, [strengthGuideAvailable, strengthGuideOpen])

  useEffect(() => {
    if (!strengthGuideOpen || !strengthGuideAvailable) return undefined

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeStrengthGuide()
      }
    }

    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [closeStrengthGuide, strengthGuideAvailable, strengthGuideOpen])

  function toHeroCardDisplay(play: StatePlay | null): CardDisplay | null {
    return cardDisplayFromStatePlay(play)
  }

  const currentHeroTableCard = toHeroCardDisplay(heroStatePlay)
  const currentVillainTableCard = currentRoundCardForSeat(session, session?.botPlayer)
  const displayedHeroTableCard = resolvedRoundPreview?.heroCard ?? currentHeroTableCard
  const displayedVillainTableCard = resolvedRoundPreview?.villainCard ?? currentVillainTableCard ?? latchedVillainTableCard
  const shouldHideVillainTableCardForOverlay = Boolean(
    pendingVillainRevealCardId &&
    displayedVillainTableCard &&
    displayedVillainTableCard.id === pendingVillainRevealCardId,
  )
  const shouldHideHeroTableCardForOverlay = Boolean(
    heroPlayOverlay &&
    displayedHeroTableCard,
  )
  const displayedCompletedRounds = resolvedRoundPreview
    ? completedRounds.slice(0, Math.max(0, completedRounds.length - 1))
    : completedRounds
  useEffect(() => {
    const zap = pendingZap.current
    if (!zap || !session || fastModeEnabled) return
    const hero = zap.player === session.humanPlayer
    const card = hero ? displayedHeroTableCard : displayedVillainTableCard
    const slot = hero ? currentPlayerCardRef.current : currentOpponentCardRef.current
    if (!slot || !card || card.hidden || card.id !== zap.card.id ||
        card.rank !== zap.card.rank || card.suit !== zap.card.suit) return
    if (hero ? shouldHideHeroTableCardForOverlay : shouldHideVillainTableCardForOverlay) return
    pendingZap.current = undefined
    slamZap(slot)
    playSound('zap')
  }, [session, fastModeEnabled, displayedHeroTableCard, displayedVillainTableCard,
    shouldHideHeroTableCardForOverlay, shouldHideVillainTableCardForOverlay, playSound])

  useEffect(() => {
    if (!resolvedRoundPreview || pendingTie.current !== resolvedRoundPreview || fastModeEnabled ||
        shouldHideHeroTableCardForOverlay || shouldHideVillainTableCardForOverlay) return
    const { heroCard, villainCard } = resolvedRoundPreview
    if (!heroCard || !villainCard || heroCard.hidden || villainCard.hidden) return
    const hero = currentPlayerCardRef.current
    const opponent = currentOpponentCardRef.current
    if (!hero || !opponent) return

    pendingTie.current = null
    playSound('tie')
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // The slots stay in this column when the preview becomes a completed trick.
    for (const slot of [hero, opponent]) {
      slot.animate({
        filter: ['none', 'brightness(1.18)', 'none', 'brightness(1.12)', 'none'],
        translate: ['0 0', '0 -3px', '0 0', '0 -1px', '0 0'],
      }, { id: 'tied-trick', delay: 45, duration: 390, easing: 'ease-in-out' })
    }
  }, [resolvedRoundPreview, fastModeEnabled, shouldHideHeroTableCardForOverlay,
    shouldHideVillainTableCardForOverlay, playSound])

  const heroCardsInteractive =
    Boolean(canAct) &&
    !isPending &&
    !isAutoStartingHand &&
    !isDealingCards &&
    !currentHeroTableCard
  const heroCardAffordances = heroCards.map((card) => {
    if (!card || !session) return null

    const isStagedFaceDown = stagedFaceDownCardIds.has(card.id)

    const canPlayFaceUp = heroCardsInteractive &&
      !isStagedFaceDown &&
      Boolean(legalActionForCard(session.legalActions, card.id, 'play_face_up'))
    const canPlayFaceDown = heroCardsInteractive && Boolean(legalActionForCard(session.legalActions, card.id, 'play_face_down'))

    return {
      isStagedFaceDown,
      canPlayFaceUp,
      canPlayFaceDown,
      handAffordance: (canPlayFaceUp || canPlayFaceDown) ? 'playable' as const : 'inactive' as const,
    }
  })
  const heroShortcutSlots = heroCards.map((card, index) => ({
    cardId: card?.id ?? null,
    isStagedFaceDown: Boolean(heroCardAffordances[index]?.isStagedFaceDown),
    // W explicitly chooses the face, including when a pointer staged a back.
    canPlayFaceUp: Boolean(card && session && heroCardsInteractive &&
      legalActionForCard(session.legalActions, card.id, 'play_face_up')),
    canPlayFaceDown: Boolean(heroCardAffordances[index]?.canPlayFaceDown),
  }))

  // Arm only this decision. A new snapshot must never inherit a hidden play.
  const [hideForSession, setHideForSession] = useState<typeof session>(null)
  const canHide = heroCardAffordances.some(card => card?.canPlayFaceDown) &&
    !responses && !stakeAcceptTransitionActive
  const faceDownMode = canHide && hideForSession != null && hideForSession === session
  useEffect(() => {
    if (!hideForSession) return
    if (!faceDownMode || settingsDrawerOpen || strengthGuideOpen || pendingNewMatchRequest) {
      setHideForSession(null)
      return
    }
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHideForSession(null)
    }
    document.addEventListener('keydown', cancel)
    return () => document.removeEventListener('keydown', cancel)
  }, [hideForSession, faceDownMode, settingsDrawerOpen, strengthGuideOpen, pendingNewMatchRequest])

  const submitHeroCardAction = useCallback(
    (
      cardId: string,
      type: 'play_face_up' | 'play_face_down',
      options?: { faceDownSound?: HeroFaceDownPlaySoundOverride },
    ) => {
      if (!session) {
        debugLog('submitHeroCardAction.rejected', { cardId, type, rejectReason: 'no-session' })
        return false
      }
      const rejectReason =
        actionLockRef.current || previousSessionRef.current !== session ? 'action-in-flight'
        : !canAct ? 'cannot-act'
        : isPending ? 'is-pending'
        : isAutoStartingHand ? 'auto-starting-hand'
        : isDealingCards ? 'is-dealing-cards'
        : null
      if (rejectReason) {
        debugLog('submitHeroCardAction.rejected', { cardId, type, rejectReason })
        return false
      }
      const action = legalActionForCard(session.legalActions, cardId, type)
      if (!action) {
        debugLog('submitHeroCardAction.illegalAction', { cardId, type })
        return false
      }
      const hand = session.state.current_hand?.state
      const completedRoundCount = hand?.completed_rounds.length ?? 0
      const currentRoundPlays = hand?.current_round.plays ?? []
      const currentRoundLeader = hand?.current_round.leader ?? null
      const heroIsLeadingCurrentRound = currentRoundLeader === session.humanPlayer
      const heroPlayedThisRound = currentRoundPlays.some((play) => play.player === session.humanPlayer)
      debugLog('submitHeroCardAction.accepted', {
        cardId,
        type,
        matchId: session.matchId,
        humanPlayer: session.humanPlayer,
        botKind: session.botKind,
        completedRoundCount,
        roundNumber: completedRoundCount + 1,
        heroIsFirstInRound: heroIsLeadingCurrentRound && !heroPlayedThisRound && currentRoundPlays.length === 0,
        heroIsLeadingCurrentRound,
        currentRoundPlayCount: currentRoundPlays.length,
        handValue: hand?.hand_value ?? null,
        isDealingCards,
      })
      if (type === 'play_face_down') {
        heroFaceDownPlaySoundOverrideRef.current = options?.faceDownSound
          ?? (stagedFaceDownCardIds.has(cardId) ? 'card_play' : null)
      }
      setStagedFaceDownCardIds((current) => removeStagedFaceDownCardId(current, cardId))
      if (startHeroPlayOverlay(cardId)) {
        triggerHeroPlayMotion()
      } else {
        heroPlayRevealReadyAtRef.current = null
      }
      void act(action)
      return true
    },
    [act, actionLockRef, canAct, isAutoStartingHand, isDealingCards, isPending, previousSessionRef, session, stagedFaceDownCardIds, startHeroPlayOverlay, triggerHeroPlayMotion],
  )

  const toggleStagedFaceDownCard = useCallback((cardId: string) => {
    if (!session || !canAct || isPending || isAutoStartingHand || isDealingCards) return
    if (!legalActionForCard(session.legalActions, cardId, 'play_face_down')) return
    setStagedFaceDownCardIds((current) => toggleStagedFaceDownCardId(current, cardId))
  }, [canAct, isAutoStartingHand, isDealingCards, isPending, session])

  const playStagedHideSound = useCallback(() => {
    primeSound()
    playSound('card_hide')
  }, [playSound, primeSound])

  const handleHideCardChoice = useCallback((cardId: string) => {
    setHideForSession(null)
    if (gamePreferences.hideCardPlaysImmediately) {
      const didSubmit = submitHeroCardAction(cardId, 'play_face_down', { faceDownSound: 'suppress' })
      if (didSubmit) {
        playStagedHideSound()
      }
      return
    }

    playStagedHideSound()
    toggleStagedFaceDownCard(cardId)
  }, [gamePreferences.hideCardPlaysImmediately, playStagedHideSound, submitHeroCardAction, toggleStagedFaceDownCard])

  const selectHeroCard = faceDownMode ? handleHideCardChoice : submitHeroCardAction

  const {
    keyboardActive, railRef, selection, previewDown,
    shortcutCaptureAction, setShortcutCaptureAction, shortcutSheetOpen, closeShortcutSheet,
  } = useLiveShortcuts({
    handKey: heroHandSlotKey,
    guideOpen: strengthGuideOpen,
    faceDownMode,
    openSettings: toggleSettingsDrawer,
    shortcutsEnabled: gamePreferences.shortcutsEnabled,
    shortcuts: gamePreferences.shortcuts,
    hideCardPlaysImmediately: gamePreferences.hideCardPlaysImmediately,
    canAct: Boolean(canAct),
    heroIsResponder,
    humanElevenDecisionPending,
    isPending: isPending || firstGuide,
    isAutoStartingHand,
    isDealingCards,
    heroCardSlots: heroShortcutSlots,
    groupedActions: availableGroupedActions,
    settingsDrawerOpen,
    strengthGuideAvailable,
    gameShortcutsBlocked: Boolean(
      Boolean(editingSpot) || reviewing || handsOpen ||
      !session ||
      sessionFailure ||
      pendingNewMatchRequest ||
      matchWinner != null ||
      displayedMatchCompleteWinner != null ||
      settingsDrawerOpen ||
      showLauncherOverlay,
    ),
    act,
    assignShortcut,
    handleHideCardChoice,
    submitHeroCardAction,
    toggleStrengthGuide,
    closeStrengthGuide,
  })

  useEffect(() => {
    if (!heroPlayOverlay) return
    if (!isPending && displayedHeroTableCard?.id !== heroPlayOverlay.cardId) {
      clearHeroPlayOverlay()
      return
    }
    if (heroPlayOverlayReadyCardId === heroPlayOverlay.cardId && displayedHeroTableCard?.id === heroPlayOverlay.cardId) {
      clearHeroPlayOverlay()
    }
  }, [clearHeroPlayOverlay, displayedHeroTableCard, heroPlayOverlay, heroPlayOverlayReadyCardId, isPending])

  const readingBlocked = isPending || isAutoStartingHand || isDealingCards || isHandEndSequenceRunning ||
    isResolvedRoundPreviewActive || opponentRevealInFlight || Boolean(opponentPlayOverlay || pendingVillainRevealCardId)
  const studyButton = STUDY_LAB_LINKS_ENABLED ? {
    label: tStudy('hands'), open: () => setHandsOpen(true), disabled: readingBlocked,
  } : null
  const unlock = session && drill && matchWinner == null && !readingBlocked ? async () => {
    try {
      await unlockPractice(session.matchId)
      refreshMatches()
      setActiveDrill(undefined)
      setHandsOpen(false)
      closeUtilitySurface()
    } catch (error) {
      setHandsOpen(false)
      closeUtilitySurface()
      presentSessionFailure(error, { retryAction: 'refresh-match', retryMatchId: session.matchId })
    }
  } : undefined
  const editSpot = (before?:number) => {
    const here = currentHand && fromLab(currentHand.text)
    const setup = here ?? {score:practiceOpeningRef.current??'10x10',repeat:true,
      drill:drill??{dealer:1 as const,vira:'4',range:'? ? ?'}}
    if (before!==undefined && setup.drill.history) {
      setup.drill.history=setup.drill.history.split(' ').filter(a=>a!=='/').slice(0,before).join(' ')
    } else if (drill) setup.drill={...drill, mistakes: undefined}
    setHandsOpen(false)
    setEditingSpot(setup)
  }
  const showPractice = (lastDecision || drillEnded) && !settingsDrawerOpen && !strengthGuideOpen && !showLauncherOverlay &&
    !sessionFailure && !pendingNewMatchRequest && displayedMatchCompleteWinner == null

  return (
    <LayoutGroup>
      <div
        className={`app-shell is-live-match ${fastModeEnabled ? 'is-fast-mode' : ''}${pendingNewMatchRequest ? ' is-new-match-confirming' : ''}`}
        data-testid="live-game-shell"
        data-compact-play={compactPlayMode ? 'true' : 'false'}
      >
        {showPractice && (drillEnded || (handGraded && session?.publicView.winner == null)) && !isHandEndSequenceRunning &&
          !isResolvedRoundPreviewActive && !isPending && !isAutoStartingHand && (
            <div className={coachStyles.end}>
              {handGraded && <button type="button" onClick={() => setReviewing(true)}>{coach('review')}</button>}
              {drill && session ? <button type="button" disabled={remoteMatchOffline}
                onClick={() => void submitStartMatch({
                  requestId: createStartRequestId(),
                  replaceMatchId: session.publicView.winner == null ? session.matchId : undefined,
                  humanPlayer: 0, botKind: 'solver', learn: true, startingDealer: drill.dealer,
                  practiceOpening: practiceOpeningRef.current, drill, previousDeal: session.matchId,
                })}>{coach('repeat')} →</button> :
                <button type="button" disabled={remoteMatchOffline} onClick={() => void continueMatch()}>
                  {coach('next')} →
                </button>}
              {drill && session && <NextMistake score={practiceOpeningRef.current} drill={drill}
                disabled={!isBrowserOnline || !solverAvailable}
                start={({ score, drill: next }) => void startNewGame(next.dealer,
                  matchWinner == null ? session.matchId : undefined, true, score, next)} />}
            </div>
          )}
        {editingSpot && <EditPractice initial={editingSpot} close={()=>setEditingSpot(undefined)}
          apply={({score,drill,repeat})=>{
            setEditingSpot(undefined)
            setPendingNewMatchRequest({dealerChoice:drill.dealer,learn:true,practiceOpening:score,drill:repeat?drill:undefined})
          }}/>}
        {departure && session?.observation && session.publicView.hand_in_progress && !readingBlocked && currentHand &&
          <OffPath exit={departure} vira={currentHand.vira} tc={session.observation.tc} revisit={()=>editSpot(departure.at)}/>}
        {handsOpen && session && <HandHistory edit={localVega && learning?()=>editSpot():undefined} session={session} online={isBrowserOnline} unlock={unlock}
          close={() => setHandsOpen(false)} />}
        {reviewing && handGraded && (
          <LearnReview decisions={decisions} retry={retryPractice} manifestUrl={STUDY_MANIFEST_URL} close={() => setReviewing(false)} />
        )}
        {showDevControls && (
          <LiveDevPanel
            devControls={{
              devPanelRef,
              devPanelOpen,
              setDevPanelOpen,
              devPanelPosition,
              setDevPanelPosition,
              resetDevPanelPosition,
              isDraggingDevPanel,
              handleDevPanelPointerDown,
              devSectionOpenState,
              setDevSectionOpenState,
              devClipboardMessage,
              devDealerChoice,
              setDevDealerChoice,
              devNextViraRank,
              setDevNextViraRank,
              devScoreHero,
              setDevScoreHero,
              devScoreVillain,
              setDevScoreVillain,
              devStakeResponseAction,
              setDevStakeResponseAction,
              devVillainCards,
              setDevVillainCards,
              devVillainCardsStale,
              setDevVillainCardsStale,
              devAnimStakeFrom,
              setDevAnimStakeFrom,
              devLampSwingLeadMs,
              setDevLampSwingLeadMs,
              devAnimScorePoints,
              setDevAnimScorePoints,
              devAnimScoreWinner,
              setDevAnimScoreWinner,
              devStakeFxActor,
              setDevStakeFxActor,
              devAuditionThemeId,
              setDevAuditionThemeId,
              devAuditionCue,
              setDevAuditionCue,
              devMatchCompletePreview,
              setDevMatchCompletePreview,
              devMatchCompletePreviewTimeoutRef,
              devMatchCompletePreviewRunIdRef,
              clearDevPanelDrag,
              clearDevClipboardTimeout,
              flashDevClipboardMessage,
              clearDevMatchCompletePreviewTimeout,
              clearDevMatchCompletePreview,
            }}
            session={session}
            matchStartDisabled={matchStartDisabled}
            isDealingCards={isDealingCards}
            settingsDrawerOpen={settingsDrawerOpen}
            compactViewportActive={compactViewportActive}
            devControlsBusy={devControlsBusy}
            devDebugSnapshot={devDebugSnapshot}
            devScoreEditState={devScoreEditState}
            heroScoreLocked={heroScoreLocked}
            villainScoreLocked={villainScoreLocked}
            selectedStakeResponse={selectedStakeResponse}
            pendingStakeOverride={pendingStakeOverride}
            pendingVillainCardOverride={pendingVillainCardOverride}
            pendingForceRaiseOverride={pendingForceRaiseOverride}
            canReplayGameStartAnimation={canReplayGameStartAnimation}
            canReplayLastPayoffFx={canReplayLastPayoffFx}
            currentSoundTheme={currentSoundTheme}
            startNewGame={startNewGame}
            reloadCurrentMatch={reloadCurrentMatch}
            copyCurrentMatchId={copyCurrentMatchId}
            triggerDevCardsToDeck={triggerDevCardsToDeck}
            triggerDevDealAnimation={triggerDevDealAnimation}
            replayGameStartAnimation={replayGameStartAnimation}
            replayLastPayoffFx={replayLastPayoffFx}
            triggerDevStakeFx={triggerDevStakeFx}
            triggerDevElevenDecisionFx={triggerDevElevenDecisionFx}
            triggerDevElevenStakeFx={triggerDevElevenStakeFx}
            triggerDevScoreFx={triggerDevScoreFx}
            triggerDevMatchCompletePreview={triggerDevMatchCompletePreview}
            playCurrentThemeReel={playCurrentThemeReel}
            playAuditionThemeReel={playAuditionThemeReel}
            previewDevCue={previewDevCue}
            applyDevScore={applyDevScore}
            applyDevBotOverride={applyDevBotOverride}
            refreshDevVillainCards={refreshDevVillainCards}
          />
        )}

        <div className="live-arena">
        {session && playerView && (
          <>
            <div
              className="table-status"
              style={{ position: 'absolute', left: '-9999px', width: '1px', height: '1px', overflow: 'hidden', pointerEvents: 'none' }}
              aria-hidden="true"
            >
              {tableStatusText}
            </div>
          </>
        )}

        {matchNotFoundReason && (sessionFailure || remoteMatchOffline) && (
          <LiveMatchNotFound
            reason={matchNotFoundReason}
            link={matchNotFoundLink}
            recent={matchNotFoundRecent}
            isStartDisabled={matchNotFoundReason === 'offline' ? isPending : matchStartDisabled}
            isRetryDisabled={isPending || !isBrowserOnline}
            onStartFresh={startFreshFromMatchNotFound}
            onRejoinLocal={rejoinRecentLocalMatch}
            onPasteLink={loadPastedMatchLink}
            onRetry={retrySessionFailure}
          />
        )}

        {sessionFailure && !matchNotFoundReason && (
          <LiveSessionFailureNote
            mainMenu={mainMenu}
            failure={sessionFailure}
            hasSession={Boolean(session)}
            isStartDisabled={sessionFailure.startFailure && startAttemptRef.current ? isPending || isAutoStartingHand || isDealingCards : matchStartDisabled}
            onRetry={retrySessionFailure}
            onStartFresh={() => { requestStartNewGame() }}
            onDismiss={dismissSessionFailure}
            onResumeMatch={rejoinRecentLocalMatch}
            onReplaceMatch={replaceCapacityMatch}
            apiKeyValue={selectedApiKey}
            onApiKeyChange={setSelectedApiKey}
            onUseApiKey={startWithPersonalKey}
          />
        )}

        {session && playerView && (
          <div
            className={boardClasses}
            data-match-complete-pending={pendingMatchCompleteState?.tone}
            data-match-complete-winner-side={pendingMatchCompleteState?.winnerSide}
          >
            <div className={strengthGuideShellClassName}>
              <div className="live-arena__strength-table">
                <FarolTable
                  heroScore={heroScore}
                  villainScore={villainScore}
                  dealerSide={dealerMarkSide}
                  dealerHandKey={dealerMarkHandKey}
                  elevenRingSide={scorepadElevenRingSide}
                  maoDeOnzeSide={maoDeOnzeSide}
                  elevenFocusMode={elevenFocusMode}
                  displayedStake={displayedStake}
                  stakeOffered={!!displayedPendingRaise && !activeHandEndPayoff}
                  stakeFx={stakeFx}
                  stakeFxCallout={stakeFxCallout}
                  stakeFxLiveBadge={stakeFxLiveBadge}
                  stakeCalloutStyle="wash"
                  deckSwitchAnimation="dissolve"
                  deckSystem={deckSystem}
                  stakeActionLabel={stakePegActionLabel}
                  stakeRefuseActionLabel={stakePegRefuseActionLabel}
                  humanPlayer={session.humanPlayer}
                  botPlayer={session.botPlayer}
                  betweenHandsGather={betweenHandsGather}
                  turnupCard={turnupCard}
                  turnupFaceDown={turnupFaceDown}
                  turnupRef={turnupRef}
                  displayedCompletedRounds={displayedCompletedRounds}
                  roundRefs={roundRefs}
                  displayedVillainTableCard={displayedVillainTableCard}
                  displayedHeroTableCard={displayedHeroTableCard}
                  shouldHideVillainTableCardForOverlay={shouldHideVillainTableCardForOverlay}
                  shouldHideHeroTableCardForOverlay={shouldHideHeroTableCardForOverlay}
                  currentOpponentCardRef={currentOpponentCardRef}
                  currentPlayerCardRef={currentPlayerCardRef}
                  stakeCurrentRef={stakeCurrentRef}
                  scoreRowRefs={scoreRowRefs}
                  scoreNumberRefs={scoreNumberRefs}
                  scoreCelebration={scoreCelebration}
                  onSettingsClick={toggleSettingsDrawer}
                  onMainMenu={isPending || isAutoStartingHand ? undefined : mainMenu}
                  returnLink={learning && searchParams.has('review') ? <ReplayBack className="ft-return-menu ft-replay-back" /> : undefined}
                  settingsOpen={settingsDrawerOpen}
                  faceDownMode={faceDownMode}
                  playOnHide={gamePreferences.hideCardPlaysImmediately}
                  settingsAlert={Boolean(matchStartBlocked || selectedProviderLoadIssue)}
                  opponentName={opponentName}
                  opponent={opponent}
                  portraitResult={isMatchCompletePresentationReady
                    ? matchWinner === session.humanPlayer ? 'cracked' : 'glint'
                    : undefined}
                  connectionStatus={!isBrowserOnline && isLocalMatch(session.matchId) ? tConnection('offlineBadge') : null}
                  studyButton={studyButton}
                  devControlsButton={showDevControls && compactViewportActive ? {
                    isOpen: devPanelOpen,
                    onClick: () => { setDevPanelOpen((open) => !open) },
                  } : null}
                  practice={learning}
                  practiceSlip={showPractice && lastDecision && <PracticeSlip key={lastDecision.id} item={lastDecision} seen={lastSlip} />}
                  practiceSheet={showPractice && lastDecision && <LearnFeedback decisions={decisions} rail={scorepadRailVisible} />}
                  scorepadCanUsePaper={scorepadCanUsePaper}
                  scorepadRailVisible={scorepadRailVisible}
                  scorepadRolled={scorepadRolled}
                  onRollScorepad={() => { setScorepadRolled(true) }}
                  onUnrollScorepad={() => { setScorepadRolled(false) }}
                  heroPlayMotionActive={heroPlayMotionActive}
                  pendingActionStatus={pendingActionStatus}
                  fastModeEnabled={fastModeEnabled}
                  lampSwingLeadMs={devLampSwingLeadMs}
                  introPhase={farolIntroPhase}
                  layoutMoveDurationS={layoutMoveDurationS}
                  onStakeAction={stakePegAction ? handleStakePegAction : null}
                  onStakeRefuse={stakePegRefuseAction ? handleStakePegRefuse : null}
                  onDeckSwitch={setPreferredDeckSystem}
                  onDeckClick={openStrengthGuide}
                  onHeroTableCardLayoutStart={handleHeroTableCardLayoutStart}
                  onHeroTableCardLayoutComplete={handleHeroTableCardLayoutComplete}
                  villainHandSlot={
                    <LiveVillainHand
                      opponentName={opponentName ?? tCommon('them')}
                      visibleOpponentSlots={visibleOpponentSlots}
                      opponentSlotRefs={opponentSlotRefs}
                      deckSystem={deckSystem}
                    />
                  }
                  heroHandSlot={
                    <LiveHeroHand
                      selection={selection}
                      previewDown={previewDown}
                      visibleHeroCards={visibleHeroCards}
                      heroDealSlotsFaceDown={heroDealSlotsFaceDown}
                      heroCardAffordances={heroCardAffordances}
                      heroCardHiddenForPlayMotionId={heroPlayOverlay?.cardId ?? null}
                      deckSystem={deckSystem}
                      compactViewportActive={compactViewportActive}
                      layoutMoveDurationS={layoutMoveDurationS}
                      manilhaRank={heroManilhaRank}
                      playerSlotRefs={playerSlotRefs}
                      faceDownMode={faceDownMode}
                      playOnHide={gamePreferences.hideCardPlaysImmediately}
                      submitHeroCardAction={selectHeroCard}
                      handleHideCardChoice={handleHideCardChoice}
                    />
                  }
                  decisionRailSlot={
                    <FarolActionRail
                      railRef={railRef}
                      keyboardActive={keyboardActive}
                      finished={matchResultKey != null && dismissedMatchResultKey === matchResultKey ? {
                        mainMenu,
                        viewResult: () => {
                          setDismissedMatchResultKey(null)
                          setVisibleMatchWinner(matchWinner)
                        },
                      } : null}
                      faceDownMode={faceDownMode}
                      onToggleFaceDown={canHide ? () => setHideForSession(faceDownMode ? null : session) : null}
                      responses={responses}
                      shortcuts={gamePreferences.shortcutsEnabled ? gamePreferences.shortcuts : null}
                      disabled={!canAct || stakeAcceptTransitionActive}
                      displayedStake={displayedStake}
                      raiseAction={availableGroupedActions?.raise}
                      concedeHandAction={grouped?.concedeHand}
                      isPending={isPending}
                      onAct={(action) => { void act(action) }}
                      stakeFx={stakeFx}
                      decisionSummary={decisionSummary}
                      decisionFxLabel={decisionFxLabel}
                    />
                  }
                />
              </div>
              <StrengthGuidePanel
                phase={strengthGuideAvailable ? guidePhase : 'closed'}
                first={firstGuide}
                onFinish={finishGuideMotion}
                playPaper={playPaper}
                turnup={strengthGuidePanelTurnup}
                deckSystem={deckSystem}
                peekPortalRef={turnupRef}
                peekDisabled={!strengthGuideAvailable}
                onOpen={openStrengthGuide}
                onClose={closeStrengthGuide}
              />
            </div>

          </div>
        )}
        </div>

        {shortcutSheetOpen && (
          <ShortcutSheet
            shortcuts={gamePreferences.shortcuts}
            immediate={gamePreferences.hideCardPlaysImmediately}
            onClose={closeShortcutSheet}
          />
        )}
        {settingsDrawerOpen && (
          <LiveSettingsDrawer
            mainMenu={mainMenu}
            closeUtilitySurface={closeUtilitySurface}
            requestStartNewGame={requestStartNewGame}
            newMatchDealerChoice={newMatchDealerChoice}
            showBotProviderStatus={showBotProviderStatus}
            matchStartBlocked={matchStartBlocked}
            providerLoadIssue={selectedProviderLoadIssue}
            isBrowserOnline={isBrowserOnline}
            providerStatusCopy={providerStatusCopy}
            fastModeEnabled={fastModeEnabled}
            gamePreferences={gamePreferences}
            updateGamePreferences={updateGamePreferences}
            compactViewportActive={compactViewportActive}
            soundSettings={soundSettings}
            updateSoundSettings={updateSoundSettings}
            beginSoundSliderGesture={beginSoundSliderGesture}
            endSoundSliderGesture={endSoundSliderGesture}
            soundSliderStartVolumeRef={soundSliderStartVolumeRef}
            primeSound={primeSound}
            selectedBotKind={selectedBotKind}
            selectedBotProfile={selectedBotProfile}
            selectedBotModel={selectedBotModel}
            llmProviders={llmProviders}
            solverAvailable={solverAvailable}
            isLoadingProviders={isLoadingProviders}
            selectedProvider={selectedProvider}
            onBotKindChange={handleBotKindChange}
            onBotProfileChange={setSelectedBotProfile}
            onBotModelChange={setSelectedBotModel}
            apiKeyValue={selectedApiKey}
            onApiKeyChange={setSelectedApiKey}
            overlayMenuOpen={overlayMenuOpen}
            setOverlayMenuOpen={setOverlayMenuOpen}
            setOverlayMenuRef={setOverlayMenuRef}
            refreshProviderCatalogs={refreshProviderCatalogs}
            isPending={isPending}
            isAutoStartingHand={isAutoStartingHand}
            switchBackToHeuristic={switchBackToHeuristic}
            shortcutCaptureAction={shortcutCaptureAction}
            setShortcutCaptureAction={setShortcutCaptureAction}
            studyHref={readingBlocked ? null : studyHref}
            unlock={unlock}
          />
        )}

        {isDealingCards && dealAnimations.map(dealAnim => (
          <motion.div
            key={`deal-${dealAnim.step}`}
            className={motionCardBackClassName}
            data-testid="deal-overlay-card"
            initial={{
              top: dealAnim.from.y,
              left: dealAnim.from.x,
              width: dealAnim.width,
              height: dealAnim.height,
              borderRadius: dealAnim.borderRadius,
              rotate: dealAnim.rotateFrom,
              zIndex: 1000,
            }}
            animate={{
              top: dealAnim.to.y,
              left: dealAnim.to.x,
              rotate: dealAnim.rotateTo,
            }}
            transition={{
              duration: dealAnimDurationS,
              ease: [0.2, 0.8, 0.2, 1],
            }}
            style={{
              position: 'fixed',
              pointerEvents: 'none',
              transformOrigin: 'center center',
              x: '-50%',
              y: '-50%',
            }}
          >
            <MotionCardBackGraphic deckSystem={deckSystem} />
          </motion.div>
        ))}

        {heroPlayOverlay && (
          <motion.div
            key={`hero-play-${heroPlayOverlay.cardId}-${heroPlayOverlay.from.x}-${heroPlayOverlay.from.y}`}
            className={motionCardBackClassName}
            data-testid="hero-play-overlay"
            initial={{
              top: heroPlayOverlay.from.y,
              left: heroPlayOverlay.from.x,
              width: heroPlayOverlay.width,
              height: heroPlayOverlay.height,
              borderRadius: heroPlayOverlay.borderRadius,
              rotate: heroPlayOverlay.rotateFrom,
              zIndex: 1000,
            }}
            animate={{
              top: heroPlayOverlay.to.y,
              left: heroPlayOverlay.to.x,
              width: heroPlayOverlay.toWidth ?? heroPlayOverlay.width,
              height: heroPlayOverlay.toHeight ?? heroPlayOverlay.height,
              borderRadius: heroPlayOverlay.toBorderRadius ?? heroPlayOverlay.borderRadius,
              rotate: heroPlayOverlay.rotateTo,
            }}
            transition={{
              duration: heroPlayMotionSettleMs / 1000,
              ease: [0.2, 0.8, 0.2, 1],
            }}
            style={{
              position: 'fixed',
              pointerEvents: 'none',
              transformOrigin: 'center center',
              x: '-50%',
              y: '-50%',
            }}
          >
            <MotionCardBackGraphic deckSystem={deckSystem} />
          </motion.div>
        )}

        {opponentPlayOverlay && (
          <motion.div
            key={`opponent-play-${opponentPlayOverlay.cardId}-${opponentPlayOverlay.from.x}-${opponentPlayOverlay.from.y}`}
            className={motionCardBackClassName}
            data-testid="opponent-play-overlay"
            onAnimationComplete={opponentPlayOverlay.onLand}
            initial={{
              top: opponentPlayOverlay.from.y,
              left: opponentPlayOverlay.from.x,
              width: opponentPlayOverlay.width,
              height: opponentPlayOverlay.height,
              borderRadius: opponentPlayOverlay.borderRadius,
              rotate: opponentPlayOverlay.rotateFrom,
              zIndex: 1000,
            }}
            animate={{
              top: opponentPlayOverlay.to.y,
              left: opponentPlayOverlay.to.x,
              width: opponentPlayOverlay.toWidth ?? opponentPlayOverlay.width,
              height: opponentPlayOverlay.toHeight ?? opponentPlayOverlay.height,
              borderRadius: opponentPlayOverlay.toBorderRadius ?? opponentPlayOverlay.borderRadius,
              rotate: opponentPlayOverlay.rotateTo,
            }}
            transition={{
              duration: opponentPlayOverlayMs / 1000,
              ease: [0.2, 0.8, 0.2, 1],
            }}
            style={{
              position: 'fixed',
              pointerEvents: 'none',
              transformOrigin: 'center center',
              x: '-50%',
              y: '-50%',
            }}
          >
            <MotionCardBackGraphic deckSystem={deckSystem} />
          </motion.div>
        )}

        {showLauncherOverlay && (
          <LiveLauncherOverlay
            arcadeRival={arcadeRival}
            rememberRival={setArcadeRival}
            chooseOpponent={chooseOpponent}
            confirming={Boolean(pendingNewMatchRequest)}
            recent={recentPlay} practiceSave={recentPractice}
            onResume={rejoinRecentLocalMatch}
            showStudyLabLink={STUDY_LAB_LINKS_ENABLED}
            selectedBotKind={selectedBotKind}
            selectedBotProfile={selectedBotProfile}
            selectedBotModel={selectedBotModel}
            llmProviders={llmProviders}
            solverAvailable={solverAvailable}
            isLoadingProviders={isLoadingProviders}
            selectedProvider={selectedProvider}
            showBotProviderStatus={showBotProviderStatus}
            providerStatusCopy={providerStatusCopy}
            matchStartBlocked={matchStartBlocked}
            providerLoadIssue={selectedProviderLoadIssue}
            isBrowserOnline={isBrowserOnline}
            handleBotKindChange={handleBotKindChange}
            setSelectedBotProfile={setSelectedBotProfile}
            setSelectedBotModel={setSelectedBotModel}
            dealerChoice={pendingNewMatchRequest?.dealerChoice ?? newMatchDealerChoice}
            selectNewMatchDealerChoice={selectNewMatchDealerChoice}
            overlayMenuOpen={overlayMenuOpen}
            setOverlayMenuOpen={setOverlayMenuOpen}
            setOverlayMenuRef={setOverlayMenuRef}
            matchStartDisabled={matchStartDisabled}
            startLauncherMatch={startLauncherMatch}
          />
        )}

        {displayedMatchCompleteWinner != null && !(reviewing && handGraded) && (
          <LiveMatchCompleteOverlay
            practice={learning}
            matchId={!drill && !isDevMatchCompleteScreen && session && (isLocalMatch(session.matchId) || session.botKind === 'solver')
              ? session.matchId : undefined}
            botKind={session?.botKind ?? null}
            reviewHand={handGraded ? (
              <button type="button" onClick={() => setReviewing(true)}>
                {coach('review')}
              </button>
            ) : null}
            visibleMatchWinner={displayedMatchCompleteWinner}
            humanPlayer={session?.humanPlayer ?? 0}
            heroScore={matchCompleteOverlayHeroScore}
            villainScore={matchCompleteOverlayVillainScore}
            mainMenu={mainMenu}
            matchEndActionsDisabled={isDevMatchCompleteScreen ? false : matchEndActionsDisabled}
            matchStartBlocked={isDevMatchCompleteScreen ? false : rematchBlocked}
            requestRematch={isDevMatchCompleteScreen ? dismissDevMatchCompleteScreen : requestRematch}
            requestChangeOpponent={isDevMatchCompleteScreen
              ? dismissDevMatchCompleteScreen
              : requestChangeOpponentFromMatchResult}
            dismissMatchCompleteOverlay={isDevMatchCompleteScreen
              ? dismissDevMatchCompleteScreen
              : dismissMatchCompleteOverlay}
          />
        )}
      </div>

      {pendingNewMatchRequest && (
        <LiveNewMatchConfirmDialog
          selectedBotKind={selectedBotKind}
          selectedBotProfile={selectedBotProfile}
          selectedBotModel={selectedBotModel}
          llmProviders={llmProviders}
          solverAvailable={solverAvailable}
          isLoadingProviders={isLoadingProviders}
          selectedProvider={selectedProvider}
          showBotProviderStatus={showBotProviderStatus}
          providerStatusCopy={providerStatusCopy}
          matchStartBlocked={matchStartBlocked}
          providerLoadIssue={selectedProviderLoadIssue}
          isBrowserOnline={isBrowserOnline}
          handleBotKindChange={handleBotKindChange}
          setSelectedBotProfile={setSelectedBotProfile}
          setSelectedBotModel={setSelectedBotModel}
          dealerChoice={pendingNewMatchRequest?.dealerChoice ?? newMatchDealerChoice}
          selectNewMatchDealerChoice={selectNewMatchDealerChoice}
          overlayMenuOpen={overlayMenuOpen}
          setOverlayMenuOpen={setOverlayMenuOpen}
          setOverlayMenuRef={setOverlayMenuRef}
          fromMenu={Boolean(pendingNewMatchRequest.fromMenu)}
          setupAfterResult={setupAfterResult}
          pendingNewMatchSubtitle={pendingNewMatchSubtitle}
          pendingNewMatchTitle={pendingNewMatchTitle}
          pendingNewMatchCopy={pendingNewMatchCopy}
          pendingNewMatchCancelLabel={pendingNewMatchCancelLabel}
          pendingNewMatchConfirmLabel={pendingNewMatchConfirmLabel}
          liveMatchStatus={pendingNewMatchLiveStatus}
          matchStartDisabled={matchStartDisabled}
          cancelPendingNewMatch={cancelPendingNewMatch}
          confirmPendingNewMatch={confirmPendingNewMatch}
        />
      )}

    </LayoutGroup>
  )
}
