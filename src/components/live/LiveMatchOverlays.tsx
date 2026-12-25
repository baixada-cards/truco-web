'use client'

import { useLayoutEffect, useRef, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from 'react'
import { menuDirection } from '../../lib/game-navigation'
import { useLocale, useTranslations } from 'next-intl'
import type { BotKind, BotProfile, LlmProviderCatalog } from '../../lib/session-api'
import type { ArcadeRival, DealerChoice, Seat } from '../../lib/live-bot-selection'
import type { OverlayMenuId } from '../../lib/use-live-panel-layout'
import {
  opponentOptions,
  BOT_PROFILE_OPTIONS,
  NEW_MATCH_DEALER_OPTIONS,
  findLlmProviderCatalog,
  isLlmBotKind,
  isLocalOpponent,
  resolvePreferredLlmModel,
} from '../../lib/live-bot-selection'
import OpponentRoster, { ResumeButton, type ResumeProps } from './OpponentRoster'
import { isRival } from '../../lib/live-bot-selection'
import { LanguagePicker } from './LanguagePicker'
import { OpponentPortrait } from '../farol/OpponentPortrait'

import './LiveMatchOverlays.css'

// ---------------------------------------------------------------------------
// Helpers (moved from LiveGame.tsx)
// ---------------------------------------------------------------------------

function loserDealsChoice(winner: Seat): DealerChoice {
  return winner === 0 ? 1 : 0
}

// ---------------------------------------------------------------------------
// Shared bot / setup prop group
// ---------------------------------------------------------------------------

interface MatchSetupSharedProps {
  isBrowserOnline: boolean
  selectedBotKind: BotKind
  selectedBotProfile: BotProfile
  selectedBotModel: string
  llmProviders: LlmProviderCatalog[]
  solverAvailable: boolean
  isLoadingProviders: boolean
  selectedProvider: LlmProviderCatalog | null
  showBotProviderStatus: boolean
  providerStatusCopy: string | null
  matchStartBlocked: boolean
  providerLoadIssue: string | null
  handleBotKindChange: (kind: BotKind) => void
  setSelectedBotProfile: (profile: BotProfile) => void
  setSelectedBotModel: (modelId: string) => void
  dealerChoice: DealerChoice
  selectNewMatchDealerChoice: (choice: DealerChoice) => void
  overlayMenuOpen: OverlayMenuId | null
  setOverlayMenuOpen: Dispatch<SetStateAction<OverlayMenuId | null>>
  setOverlayMenuRef: (menuId: OverlayMenuId, node: HTMLDivElement | null) => void
}

type LiveReplaceMatchStatus = {
  youScore: number
  themScore: number
  botKind: BotKind | null
  botProfile: BotProfile | null
  botModel: string | null
}

// ---------------------------------------------------------------------------
// Carved launcher fields
// ---------------------------------------------------------------------------

function CarvedMenuOption({
  children,
  selected,
  testId,
  onClick,
}: {
  children: ReactNode
  selected?: boolean
  testId: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={`mmc-menu-option ${selected ? 'is-selected' : ''}`}
      aria-pressed={selected}
      data-testid={testId}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function titleScreenBotOptions(llmProviders: LlmProviderCatalog[], solverAvailable: boolean, isBrowserOnline: boolean) {
  if (!isBrowserOnline) return opponentOptions()
  return opponentOptions().filter((kind) => {
    if (kind === 'solver') return solverAvailable
    return !isLlmBotKind(kind) || Boolean(findLlmProviderCatalog(llmProviders, kind)?.enabled)
  })
}

function CarvedLauncherSetupFields({
  isBrowserOnline,
  selectedBotKind,
  selectedBotProfile,
  selectedBotModel,
  llmProviders,
  solverAvailable,
  isLoadingProviders,
  selectedProvider,
  showBotProviderStatus,
  providerStatusCopy,
  matchStartBlocked,
  providerLoadIssue,
  handleBotKindChange,
  setSelectedBotProfile,
  setSelectedBotModel,
  dealerChoice,
  selectNewMatchDealerChoice,
  overlayMenuOpen,
  setOverlayMenuOpen,
  setOverlayMenuRef,
}: MatchSetupSharedProps) {
  const tCommon = useTranslations('Common')
  const tLauncher = useTranslations('Live.launcher')
  const tBot = useTranslations('Bot')
  const tConnection = useTranslations('Live.connection')
  const isOpponentMenuOpen = overlayMenuOpen === 'launcher-bot'
  const isProfileMenuOpen = overlayMenuOpen === 'launcher-profile'
  const isModelMenuOpen = overlayMenuOpen === 'launcher-model'
  const isDealerMenuOpen = overlayMenuOpen === 'launcher-dealer'
  const modelItems = selectedProvider?.models ?? []
  const showProfilePicker = selectedBotKind === 'heuristic'
  const showModelPicker = isLlmBotKind(selectedBotKind) && Boolean(selectedProvider?.enabled)
  const modelPickerDisabled = isLoadingProviders || !selectedProvider?.enabled || modelItems.length === 0
  const botKindOptions = titleScreenBotOptions(llmProviders, solverAvailable, isBrowserOnline)
  const botKindText = (kind: BotKind) => tBot(`kind.${kind}.label`)
  const botProfileText = (profile: BotProfile) => tBot(`profile.${profile}.label`)
  const botProfileDescriptionText = (profile: BotProfile) => tBot(`profile.${profile}.description`)
  const dealerChoiceText = (choice: DealerChoice) => (
    choice === 'random' ? tCommon('random') : choice === 0 ? tCommon('you')
      : isRival(selectedBotKind) ? botKindText(selectedBotKind) : tCommon('them')
  )
  const botKindSummaryText = (kind: BotKind) => {
    if (!isBrowserOnline && !isLocalOpponent(kind)) return tConnection('requiresInternet')
    switch (kind) {
      case 'bento':
      case 'zeca':
      case 'lucia':
      case 'helena':
      case 'random':
      case 'simple':
        return tBot(`kind.${kind}.summary`)
      case 'heuristic':
        return tBot('kind.heuristic.summary')
      case 'solver':
        return tBot('kind.solver.summary')
      default: {
        if (isLoadingProviders) return tBot('model.loading')
        const provider = findLlmProviderCatalog(llmProviders, kind)
        if (!provider || !provider.enabled) return tBot('model.unavailable')

        return resolvePreferredLlmModel(
          provider,
          kind === selectedBotKind ? selectedBotModel : '',
        ) || tBot('model.choose')
      }
    }
  }

  return (
    <div className="mmc-lines" data-testid="live-game-launcher-carved-fields">
      <div
        className={`mmc-line mmc-line--menu mmc-line--opponent ${isOpponentMenuOpen ? 'has-open-menu' : ''}`}
        ref={(node) => {
          setOverlayMenuRef('launcher-bot', node)
        }}
      >
        <span className="mmc-line-label">{tLauncher('opponent')}</span>
        <button
          className="mmc-line-value"
          type="button"
          aria-expanded={isOpponentMenuOpen}
          aria-haspopup="listbox"
          data-testid="live-game-launcher-bot-trigger"
          onClick={() => {
            setOverlayMenuOpen((current) => current === 'launcher-bot' ? null : 'launcher-bot')
          }}
        >
          {botKindText(selectedBotKind)}
        </button>

        {isOpponentMenuOpen && (
          <div
            className="mmc-menu"
            role="listbox"
            aria-label={tLauncher('opponent')}
            data-testid="live-game-launcher-bot-menu"
          >
            <div className="mmc-menu-grid">
              {botKindOptions.map((kind) => (
                <CarvedMenuOption
                  key={kind}
                  selected={selectedBotKind === kind}
                  testId={`live-game-launcher-bot-option-${kind}`}
                  onClick={() => {
                    handleBotKindChange(kind)
                    setOverlayMenuOpen(null)
                  }}
                >
                  <span className="mmc-menu-option-label">{botKindText(kind)}</span>
                  <span className="mmc-menu-option-copy">{botKindSummaryText(kind)}</span>
                </CarvedMenuOption>
              ))}
            </div>
          </div>
        )}
      </div>

      {showProfilePicker && (
        <div
          className={`mmc-line mmc-line--menu mmc-line--sub ${isProfileMenuOpen ? 'has-open-menu' : ''}`}
          data-testid="live-game-launcher-bot-config"
          ref={(node) => {
            setOverlayMenuRef('launcher-profile', node)
          }}
        >
          <span className="mmc-line-label">{tLauncher('style')}</span>
          <button
            className="mmc-line-value"
            type="button"
            aria-expanded={isProfileMenuOpen}
            aria-haspopup="listbox"
            data-testid="live-game-launcher-bot-profile-trigger"
            onClick={() => {
              setOverlayMenuOpen((current) => current === 'launcher-profile' ? null : 'launcher-profile')
            }}
          >
            {botProfileText(selectedBotProfile)}
          </button>

          {isProfileMenuOpen && (
            <div
              className="mmc-menu"
              role="listbox"
              aria-label={tLauncher('style')}
              data-testid="live-game-launcher-bot-profile-menu"
            >
              <div className="mmc-menu-grid mmc-menu-grid--profiles">
                {BOT_PROFILE_OPTIONS.map((profile) => (
                  <CarvedMenuOption
                    key={profile}
                    selected={selectedBotProfile === profile}
                    testId={`live-game-launcher-bot-profile-option-${profile}`}
                    onClick={() => {
                      setSelectedBotProfile(profile)
                      setOverlayMenuOpen(null)
                    }}
                  >
                    <span className="mmc-menu-option-label">{botProfileText(profile)}</span>
                    <span className="mmc-menu-option-copy">{botProfileDescriptionText(profile)}</span>
                  </CarvedMenuOption>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {showModelPicker && (
        <div
          className={`mmc-line mmc-line--menu mmc-line--sub ${isModelMenuOpen ? 'has-open-menu' : ''}`}
          data-testid="live-game-launcher-bot-config"
          ref={(node) => {
            setOverlayMenuRef('launcher-model', node)
          }}
        >
          <span className="mmc-line-label">{tLauncher('model')}</span>
          <button
            className="mmc-line-value"
            type="button"
            aria-expanded={isModelMenuOpen}
            aria-haspopup="listbox"
            data-testid="live-game-launcher-bot-model-trigger"
            disabled={modelPickerDisabled}
            onClick={() => {
              if (modelPickerDisabled) return
              setOverlayMenuOpen((current) => current === 'launcher-model' ? null : 'launcher-model')
            }}
          >
            {selectedBotModel || tBot('model.select')}
          </button>

          {isModelMenuOpen && (
            <div
              className="mmc-menu mmc-menu--compact"
              role="listbox"
              aria-label={tLauncher('model')}
              data-testid="live-game-launcher-bot-model-menu"
            >
              <div className="mmc-menu-grid mmc-menu-grid--models">
                {modelItems.map((model) => (
                  <CarvedMenuOption
                    key={model.id}
                    selected={selectedBotModel === model.id}
                    testId={`live-game-launcher-bot-model-option-${model.id}`}
                    onClick={() => {
                      setSelectedBotModel(model.id)
                      setOverlayMenuOpen(null)
                    }}
                  >
                    <span className="mmc-menu-option-label">{model.id}</span>
                  </CarvedMenuOption>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div
        className={`mmc-line mmc-line--menu mmc-line--last ${isDealerMenuOpen ? 'has-open-menu' : ''}`}
        ref={(node) => {
          setOverlayMenuRef('launcher-dealer', node)
        }}
      >
        <span className="mmc-line-label">{tLauncher('firstDealer')}</span>
        <button
          className="mmc-line-value"
          type="button"
          aria-expanded={isDealerMenuOpen}
          aria-haspopup="listbox"
          data-testid="live-game-launcher-dealer-trigger"
          onClick={() => {
            setOverlayMenuOpen((current) => current === 'launcher-dealer' ? null : 'launcher-dealer')
          }}
        >
          {dealerChoiceText(dealerChoice)}
        </button>

        {isDealerMenuOpen && (
          <div
            className="mmc-menu mmc-menu--compact"
            role="listbox"
            aria-label={tLauncher('firstDealer')}
            data-testid="live-game-launcher-dealer-menu"
          >
            {NEW_MATCH_DEALER_OPTIONS.map((option) => (
              <CarvedMenuOption
                key={String(option.value)}
                selected={dealerChoice === option.value}
                testId={`live-game-launcher-dealer-option-${option.value}`}
                onClick={() => {
                  selectNewMatchDealerChoice(option.value)
                  setOverlayMenuOpen(null)
                }}
              >
                <span className="mmc-menu-option-label">{dealerChoiceText(option.value)}</span>
              </CarvedMenuOption>
            ))}
          </div>
        )}
      </div>

      {showBotProviderStatus && providerStatusCopy && (
        <div
          className={`mmc-status ${matchStartBlocked || providerLoadIssue ? 'is-warning' : ''}`}
          data-testid="live-match-connection-note"
          role={matchStartBlocked || providerLoadIssue ? 'alert' : undefined}
        >
          {providerStatusCopy}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// LiveLauncherOverlay
// ---------------------------------------------------------------------------

export function LiveLauncherOverlay({
  recent, practiceSave, onResume, chooseOpponent, confirming, arcadeRival, rememberRival,
  matchStartDisabled,
  startLauncherMatch,
  showStudyLabLink,
  ...setup
}: MatchSetupSharedProps & Omit<ResumeProps, 'online'> & {
  arcadeRival: ArcadeRival
  rememberRival: (id: ArcadeRival) => void
  chooseOpponent: boolean
  confirming: boolean
  matchStartDisabled: boolean
  startLauncherMatch: (learn?: boolean, practiceOpening?: string, drill?: import('../../lib/practice-drill').Drill) => void | Promise<void>
  showStudyLabLink: boolean
}) {
  const t = useTranslations('Live.launcher')
  const locale = useLocale()

  return (
    <div
      className="win-overlay is-neutral live-launcher-screen match-setup-overlay match-carved-overlay ts-chestnut"
      role="dialog"
      aria-modal="true"
      aria-label={t('ariaLabel')}
      data-testid="live-game-launcher-screen"
      aria-hidden={confirming}
    >
      {isRival(setup.selectedBotKind) && opponentOptions().includes('bento') ?
        <OpponentRoster arcadeRival={arcadeRival} rememberRival={rememberRival}
          recent={recent} practiceSave={practiceSave} onResume={onResume} chooseOpponent={chooseOpponent} selected={setup.selectedBotKind} choose={setup.handleBotKindChange}
          dealer={setup.dealerChoice} setDealer={setup.selectNewMatchDealerChoice}
          start={startLauncherMatch} disabled={matchStartDisabled} study={showStudyLabLink}
          online={setup.isBrowserOnline} status={setup.providerStatusCopy} /> :
      <div className="mmc-slab ts-atlas-paper match-setup-card--launcher">
        <div className="mmc-eyebrow">{t('eyebrow')}</div>
        <h1 className="mmc-title">{t('title')}</h1>
        <div className="ts-atlas-rule mmc-section-rule" aria-hidden="true" />

        <LanguagePicker variant="launcher" />

        <ResumeButton recent={recent} onResume={onResume} online={setup.isBrowserOnline} />
        <CarvedLauncherSetupFields {...setup} />

        <div className="mmc-cta-row">
          <button
            className="mmc-cta"
            type="button"
            aria-label={t('startAria')}
            data-testid="live-game-launcher-start-button"
            disabled={matchStartDisabled}
            onClick={() => { void startLauncherMatch() }}
          >
            {t('start')}
          </button>
        </div>

        <div className="mmc-launcher-links">
          <a className="mmc-lab-link" href={`/${locale}/history`} data-testid="live-game-launcher-history-link">
            {t('history')}
          </a>
          {showStudyLabLink && (setup.isBrowserOnline ? (
            <a className="mmc-lab-link" href={`/${locale}/lab/study`} data-testid="live-game-launcher-lab-link">
              {t('studyLab')}
            </a>
          ) : (
            <span className="mmc-lab-link is-disabled" aria-disabled="true">{t('studyLabOffline')}</span>
          ))}
        </div>
      </div>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// LiveMatchCompleteOverlay
// ---------------------------------------------------------------------------

function Portrait({ kind }: { kind: BotKind | null }) {
  return isRival(kind)
    ? <img className="match-portrait" src={`/portraits/${kind}.png`} alt="" width="96" height="96" />
    : null
}

export function LiveMatchCompleteOverlay({
  practice,
  matchId,
  botKind,
  showStudyLabLink,
  studySpotHref,
  reviewHand,
  visibleMatchWinner,
  humanPlayer,
  heroScore,
  villainScore,
  mainMenu,
  matchEndActionsDisabled,
  matchStartBlocked,
  requestRematch,
  requestChangeOpponent,
  dismissMatchCompleteOverlay,
}: {
  matchId?: string
  practice: boolean
  showStudyLabLink: boolean
  studySpotHref?: string | null
  reviewHand?: ReactNode
  botKind: BotKind | null
  visibleMatchWinner: Seat
  humanPlayer: Seat
  heroScore: number
  villainScore: number
  mainMenu: () => void
  matchEndActionsDisabled: boolean
  matchStartBlocked: boolean
  requestRematch: (dealerChoice: DealerChoice) => void
  requestChangeOpponent: (dealerChoice: DealerChoice) => void
  dismissMatchCompleteOverlay: () => void
}) {
  const t = useTranslations('Live.result')
  const tBot = useTranslations('Bot')
  const tCommon = useTranslations('Common')
  const locale = useLocale()
  const opponent = isRival(botKind) ? tBot(`kind.${botKind}.label`) : tCommon('them').toLowerCase()
  const isVictory = visibleMatchWinner === humanPlayer
  // heroScore/villainScore are already mapped from the human's perspective.
  const youScore = heroScore
  const themScore = villainScore
  const menu = useTranslations('Live.roster')
  const nextDealerChoice = loserDealsChoice(visibleMatchWinner)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const rematchRef = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const dialog = dialogRef.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  useLayoutEffect(() => {
    const dialog = dialogRef.current!
    const rematch = rematchRef.current!
    // A blocked rematch must never turn Space into a change of opponent.
    if (rematch.disabled) dialog.focus()
    else if (document.activeElement === dialog) rematch.focus()
  }, [matchEndActionsDisabled, matchStartBlocked])

  function navigateResult(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    if (event.key === 'Enter' || event.key === ' ') {
      if (event.repeat || matchEndActionsDisabled) {
        event.preventDefault()
      } else if (event.key === ' ' && event.target instanceof HTMLAnchorElement) {
        // Let Tab and Space reach every choice without leaving the left-hand keys.
        event.preventDefault()
        event.target.click()
      }
      return
    }
    const direction = menuDirection(event.key)
    if (!direction && event.key !== 'Tab') return
    const back = direction === 'up' || direction === 'left' || (event.key === 'Tab' && event.shiftKey)
    event.preventDefault()
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, a[href]'))
    if (!items.length || matchEndActionsDisabled) return
    const current = items.findIndex(item => item === document.activeElement)
    const next = back ? (current <= 0 ? items.length - 1 : current - 1) : (current + 1) % items.length
    items[next].focus()
  }

  return (
    <dialog
      ref={dialogRef}
      className={`win-overlay match-carved-overlay match-result-overlay ts-chestnut ${isVictory ? 'is-victory' : 'is-defeat'}`}
      aria-labelledby="match-complete-title"
      aria-describedby="match-complete-score"
      data-testid="match-complete-overlay"
      onKeyDown={navigateResult}
      onCancel={event => {
        event.preventDefault()
        if (!matchEndActionsDisabled) dismissMatchCompleteOverlay()
      }}
      onClick={() => { if (!matchEndActionsDisabled) dismissMatchCompleteOverlay() }}
    >
      <div
        className="ts-atlas-paper match-result-slab"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mmc-eyebrow">{t(practice ? 'practiceComplete' : 'complete')}</div>
        <div
          className={`mmc-verdict ${isVictory ? 'is-win' : 'is-loss'}`}
          id="match-complete-title"
        >
          {isVictory ? t('won') : t('lost')}
        </div>
        <div className="ts-atlas-rule" aria-hidden="true" />

        <div
          className="mmc-tally"
          id="match-complete-score"
          role="group"
          aria-label={t('finalScoreAria', { youScore, themScore, opponent })}
        >
          <div className="mmc-tally-side">
            <div className="mmc-tally-name">{tCommon('you').toLowerCase()}</div>
            <div className={`mmc-tally-num ${isVictory ? 'is-winner' : 'is-loser'}`}>
              {youScore}
            </div>
          </div>
          {isRival(botKind)
            ? <OpponentPortrait className="match-result-portrait" opponent={botKind} result={isVictory ? 'cracked' : 'glint'} />
            : <div className="mmc-tally-rule" aria-hidden="true" />}
          <div className="mmc-tally-side">
            <div className="mmc-tally-name">{opponent}</div>
            <div className={`mmc-tally-num ${isVictory ? 'is-loser' : 'is-winner'}`}>
              {themScore}
            </div>
          </div>
        </div>

        <div className="ts-atlas-rule" aria-hidden="true" />
        <div className="result-actions">
          <button
            ref={rematchRef}
            className="paper-action"
            type="button"
            aria-label={t('rematchAria')}
            disabled={matchEndActionsDisabled || matchStartBlocked}
            onClick={() => { requestRematch(nextDealerChoice) }}
          >
            {t('rematch')}
            <kbd aria-hidden="true">Enter</kbd>
          </button>

          <button
            className="paper-action secondary"
            type="button"
            aria-label={t('changeOpponentAria')}
            disabled={matchEndActionsDisabled}
            onClick={() => { requestChangeOpponent(nextDealerChoice) }}
          >
            {t('changeOpponent')}
          </button>
        </div>

        <nav className="paper-links">
          <button type="button" onClick={mainMenu}>← {menu('mainMenu')}</button>
          <a href={`/${locale}/history${matchId ? '#match=' + encodeURIComponent(matchId) : ''}`}>{menu('book')}</a>
          {reviewHand || (showStudyLabLink && (
            <a href={studySpotHref ?? `/${locale}/lab/study`} data-testid="match-complete-lab-link"
              title={studySpotHref ? t('studyLastHand') : t('studyLab')}>{menu('study')} ↗</a>
          ))}
        </nav>
        <div className="result-keys" aria-hidden="true">
          <span><kbd>WASD</kbd><kbd>←↑↓→</kbd><span>{t('move')}</span></span>
          <span><kbd>Space</kbd><kbd>Enter</kbd><span>{t('select')}</span></span>
          <span><kbd>Esc</kbd><span>{t('viewTable')}</span></span>
        </div>
      </div>
    </dialog>
  )
}

// ---------------------------------------------------------------------------
// LiveNewMatchConfirmDialog
// ---------------------------------------------------------------------------

export function LiveNewMatchConfirmDialog({
  fromMenu,
  setupAfterResult,
  pendingNewMatchSubtitle,
  pendingNewMatchTitle,
  pendingNewMatchCopy,
  pendingNewMatchCancelLabel,
  pendingNewMatchConfirmLabel,
  liveMatchStatus,
  matchStartDisabled,
  cancelPendingNewMatch,
  confirmPendingNewMatch,
  ...setup
}: MatchSetupSharedProps & {
  fromMenu: boolean
  setupAfterResult: boolean
  pendingNewMatchSubtitle: string
  pendingNewMatchTitle: string
  pendingNewMatchCopy: string | null
  pendingNewMatchCancelLabel: string
  pendingNewMatchConfirmLabel: string
  liveMatchStatus: LiveReplaceMatchStatus | null
  matchStartDisabled: boolean
  cancelPendingNewMatch: () => void
  confirmPendingNewMatch: () => void
}) {
  const t = useTranslations('Live.newMatch')
  const launcher = useTranslations('Live.launcher')
  const common = useTranslations('Common')

  return (
    <div
      className="win-overlay is-neutral match-setup-overlay match-carved-overlay rm-overlay ts-chestnut"
      role={setupAfterResult ? 'dialog' : 'alertdialog'}
      aria-modal="true"
      aria-labelledby="new-match-confirm-title"
      data-testid="live-game-new-match-confirmation"
      onClick={cancelPendingNewMatch}
    >
      <div className="rm-lamp" aria-hidden="true" />
      <div
        className="mmc-slab ts-atlas-paper rm-slab match-setup-card--replace"
        onClick={(event) => event.stopPropagation()}
      >
        {!setupAfterResult && <div className="rm-eyebrow">{pendingNewMatchSubtitle}</div>}
        <h2 className="rm-verdict" id="new-match-confirm-title">
          {setupAfterResult ? common('newMatch') : pendingNewMatchTitle}
        </h2>
        {!setupAfterResult && pendingNewMatchCopy && (
          <p className="rm-sub">
            {pendingNewMatchCopy}
          </p>
        )}
        <div className="ts-atlas-rule rm-section-rule" aria-hidden="true" />

        {liveMatchStatus && <ReplaceLiveMatchStatus status={liveMatchStatus} />}

        {!fromMenu && <>
          {!setupAfterResult && <div className="rm-divider"><span>{t('divider')}</span></div>}
          <ReplaceMatchSetupFields {...setup} />
        </>}

        <div className="rm-cta-row">
          <button
            type="button"
            autoFocus
            className="rm-cta-secondary"
            onClick={cancelPendingNewMatch}
          >
            {setupAfterResult ? t('cancelStart') : pendingNewMatchCancelLabel}
          </button>
          <button
            type="button"
            className="rm-cta"
            onClick={confirmPendingNewMatch}
            disabled={matchStartDisabled}
          >
            {setupAfterResult ? launcher('title') : pendingNewMatchConfirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

function ReplaceLiveMatchStatus({ status }: { status: LiveReplaceMatchStatus }) {
  const t = useTranslations('Live.newMatch')
  const tCommon = useTranslations('Common')
  const tBot = useTranslations('Bot')
  const botKindText = (kind: BotKind | null) => {
    switch (kind) {
      case 'bento':
      case 'zeca':
      case 'lucia':
      case 'helena':
      case 'random':
      case 'simple':
      case 'heuristic':
      case 'solver':
      case 'openai':
      case 'anthropic':
      case 'openrouter':
        return tBot(`kind.${kind}.label`)
      default:
        return tBot('kind.unknown.label')
    }
  }
  const botProfileText = (profile: BotProfile | null) => {
    switch (profile) {
      case 'conservative':
      case 'balanced':
      case 'aggressive':
      case 'tricky':
        return tBot(`profile.${profile}.label`)
      default:
        return tBot('profile.balanced.label')
    }
  }
  const kindLabel = botKindText(status.botKind)
  const opponent = status.botKind === 'heuristic'
    ? `${kindLabel} · ${botProfileText(status.botProfile)}`
    : isLlmBotKind(status.botKind)
      ? status.botModel ? `${kindLabel} · ${status.botModel}` : kindLabel
      : kindLabel

  return (
    <div
      className="rm-live"
      aria-label={t('currentAria', {
        youScore: status.youScore,
        themScore: status.themScore,
        opponent,
      })}
    >
      <div className="rm-live-bar">
        <div className="rm-live-eyebrow">{t('inProgress')}</div>
        {!isRival(status.botKind) && <div className="rm-live-against">{t('against')} <em>{opponent}</em></div>}
      </div>
      <div className="rm-live-score">
        <div className="rm-live-side">
          <div className="rm-live-name">{tCommon('you').toLowerCase()}</div>
          <div className={`rm-live-num ${status.youScore > status.themScore ? 'is-ahead' : ''}`}>{status.youScore}</div>
        </div>
        {isRival(status.botKind) ? <Portrait kind={status.botKind} /> : <div className="rm-live-rule" aria-hidden="true" />}
        <div className="rm-live-side">
          <div className="rm-live-name">{isRival(status.botKind) ? opponent : tCommon('them').toLowerCase()}</div>
          <div className={`rm-live-num ${status.themScore > status.youScore ? 'is-ahead' : ''}`}>{status.themScore}</div>
        </div>
      </div>
    </div>
  )
}

function ReplaceMatchSetupFields({
  isBrowserOnline,
  selectedBotKind,
  selectedBotProfile,
  selectedBotModel,
  llmProviders,
  solverAvailable,
  isLoadingProviders,
  selectedProvider,
  showBotProviderStatus,
  providerStatusCopy,
  matchStartBlocked,
  providerLoadIssue,
  handleBotKindChange,
  setSelectedBotProfile,
  setSelectedBotModel,
  dealerChoice,
  selectNewMatchDealerChoice,
  overlayMenuOpen,
  setOverlayMenuOpen,
  setOverlayMenuRef,
}: MatchSetupSharedProps) {
  const tCommon = useTranslations('Common')
  const tLauncher = useTranslations('Live.launcher')
  const tBot = useTranslations('Bot')
  const tConnection = useTranslations('Live.connection')
  const isBotMenuOpen = overlayMenuOpen === 'replace-bot'
  const isProfileMenuOpen = overlayMenuOpen === 'replace-profile'
  const isModelMenuOpen = overlayMenuOpen === 'replace-model'
  const isDealerMenuOpen = overlayMenuOpen === 'replace-dealer'
  const modelItems = selectedProvider?.models ?? []
  const showModelPicker = isLlmBotKind(selectedBotKind)
  const botKindOptions = titleScreenBotOptions(llmProviders, solverAvailable, isBrowserOnline)
  const botKindText = (kind: BotKind) => tBot(`kind.${kind}.label`)
  const botProfileText = (profile: BotProfile) => tBot(`profile.${profile}.label`)
  const botProfileDescriptionText = (profile: BotProfile) => tBot(`profile.${profile}.description`)
  const dealerChoiceText = (choice: DealerChoice) => (
    choice === 'random' ? tCommon('random') : choice === 0 ? tCommon('you')
      : isRival(selectedBotKind) ? botKindText(selectedBotKind) : tCommon('them')
  )
  const botKindSummaryText = (kind: BotKind) => {
    if (!isBrowserOnline && !isLocalOpponent(kind)) return tConnection('requiresInternet')
    switch (kind) {
      case 'bento':
      case 'zeca':
      case 'lucia':
      case 'helena':
      case 'random':
      case 'simple':
        return tBot(`kind.${kind}.summary`)
      case 'heuristic':
        return tBot('kind.heuristic.summary')
      case 'solver':
        return tBot('kind.solver.summary')
      default: {
        if (isLoadingProviders) return tBot('model.loading')
        const provider = findLlmProviderCatalog(llmProviders, kind)
        if (!provider || !provider.enabled) return tBot('model.unavailable')

        return resolvePreferredLlmModel(
          provider,
          kind === selectedBotKind ? selectedBotModel : '',
        ) || tBot('model.choose')
      }
    }
  }

  return (
    <div className="rm-fields">
      <ReplaceField
        label={tLauncher('opponent')}
        menuId="replace-bot"
        isOpen={isBotMenuOpen}
        value={<><Portrait kind={selectedBotKind} />{botKindText(selectedBotKind)}</>}
        testId="new-match-confirm-bot-trigger"
        menuTestId="new-match-confirm-bot-menu"
        setOverlayMenuOpen={setOverlayMenuOpen}
        setOverlayMenuRef={setOverlayMenuRef}
      >
        <div className="rm-menu-grid">
          {botKindOptions.map((kind) => (
            <ReplaceMenuOption
              key={kind}
              selected={selectedBotKind === kind}
              testId={`new-match-confirm-bot-option-${kind}`}
              onClick={() => {
                handleBotKindChange(kind)
                setOverlayMenuOpen(null)
              }}
            >
              <Portrait kind={kind} />
              <span className="rm-menu-option-label">{botKindText(kind)}</span>
              <span className="rm-menu-option-copy">{botKindSummaryText(kind)}</span>
            </ReplaceMenuOption>
          ))}
        </div>
      </ReplaceField>

      {selectedBotKind === 'heuristic' && (
        <div className="rm-field-group" data-testid="new-match-confirm-bot-config">
          <ReplaceField
            label={tLauncher('style')}
            menuId="replace-profile"
            isOpen={isProfileMenuOpen}
            value={botProfileText(selectedBotProfile)}
            testId="new-match-confirm-bot-profile-trigger"
            menuTestId="new-match-confirm-bot-profile-menu"
            setOverlayMenuOpen={setOverlayMenuOpen}
            setOverlayMenuRef={setOverlayMenuRef}
            subField
          >
            <div className="rm-menu-grid rm-menu-grid--profiles">
              {BOT_PROFILE_OPTIONS.map((profile) => (
                <ReplaceMenuOption
                  key={profile}
                  selected={selectedBotProfile === profile}
                  testId={`new-match-confirm-bot-profile-option-${profile}`}
                  onClick={() => {
                    setSelectedBotProfile(profile)
                    setOverlayMenuOpen(null)
                  }}
                >
                  <span className="rm-menu-option-label">{botProfileText(profile)}</span>
                  <span className="rm-menu-option-copy">{botProfileDescriptionText(profile)}</span>
                </ReplaceMenuOption>
              ))}
            </div>
          </ReplaceField>
        </div>
      )}

      {showModelPicker && (
        <div className="rm-field-group" data-testid="new-match-confirm-bot-config">
          <ReplaceField
            label={tLauncher('model')}
            menuId="replace-model"
            isOpen={isModelMenuOpen}
            value={selectedBotModel || tBot('model.select')}
            testId="new-match-confirm-bot-model-trigger"
            menuTestId="new-match-confirm-bot-model-menu"
            disabled={isLoadingProviders || !selectedProvider?.enabled || modelItems.length === 0}
            setOverlayMenuOpen={setOverlayMenuOpen}
            setOverlayMenuRef={setOverlayMenuRef}
            subField
          >
            <div className="rm-menu-grid rm-menu-grid--models">
              {modelItems.map((model) => (
                <ReplaceMenuOption
                  key={model.id}
                  selected={selectedBotModel === model.id}
                  testId={`new-match-confirm-bot-model-option-${model.id}`}
                  onClick={() => {
                    setSelectedBotModel(model.id)
                    setOverlayMenuOpen(null)
                  }}
                >
                  <span className="rm-menu-option-label">{model.id}</span>
                </ReplaceMenuOption>
              ))}
            </div>
          </ReplaceField>
        </div>
      )}

      {showBotProviderStatus && providerStatusCopy && (
        <div
          className={`rm-note ${matchStartBlocked || providerLoadIssue ? 'is-warning' : ''}`}
          data-testid="live-match-connection-note"
          role={matchStartBlocked || providerLoadIssue ? 'alert' : undefined}
        >
          {providerStatusCopy}
        </div>
      )}

      <ReplaceField
        label={tLauncher('firstDealer')}
        menuId="replace-dealer"
        isOpen={isDealerMenuOpen}
        value={dealerChoiceText(dealerChoice)}
        testId="new-match-confirm-dealer-trigger"
        menuTestId="new-match-confirm-dealer-menu"
        setOverlayMenuOpen={setOverlayMenuOpen}
        setOverlayMenuRef={setOverlayMenuRef}
      >
        <div className="rm-menu-grid rm-menu-grid--compact">
          {NEW_MATCH_DEALER_OPTIONS.map((option) => (
            <ReplaceMenuOption
              key={String(option.value)}
              selected={dealerChoice === option.value}
              testId={`new-match-confirm-dealer-option-${option.value}`}
              onClick={() => {
                selectNewMatchDealerChoice(option.value)
                setOverlayMenuOpen(null)
              }}
            >
              <span className="rm-menu-option-label">{dealerChoiceText(option.value)}</span>
            </ReplaceMenuOption>
          ))}
        </div>
      </ReplaceField>
    </div>
  )
}

function ReplaceField({
  label,
  menuId,
  isOpen,
  value,
  testId,
  menuTestId,
  disabled,
  subField,
  setOverlayMenuOpen,
  setOverlayMenuRef,
  children,
}: {
  label: string
  menuId: OverlayMenuId
  isOpen: boolean
  value: ReactNode
  testId: string
  menuTestId: string
  disabled?: boolean
  subField?: boolean
  setOverlayMenuOpen: Dispatch<SetStateAction<OverlayMenuId | null>>
  setOverlayMenuRef: (menuId: OverlayMenuId, node: HTMLDivElement | null) => void
  children: ReactNode
}) {
  return (
    <div
      className={`rm-field rm-field--menu ${subField ? 'rm-field-sub' : ''} ${isOpen ? 'has-open-menu' : ''}`}
      ref={(node) => {
        setOverlayMenuRef(menuId, node)
      }}
    >
      <span className="rm-field-label">{label}</span>
      <div className="rm-field-control">
        <button
          type="button"
          className="rm-field-select"
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          data-testid={testId}
          disabled={disabled}
          onClick={() => {
            setOverlayMenuOpen((current) => current === menuId ? null : menuId)
          }}
        >
          <span>{value}</span>
          <span className="rm-field-caret" aria-hidden="true">⌄</span>
        </button>
      </div>

      {isOpen && (
        <div className="rm-menu" role="listbox" aria-label={label} data-testid={menuTestId}>
          {children}
        </div>
      )}
    </div>
  )
}

function ReplaceMenuOption({
  children,
  selected,
  testId,
  onClick,
}: {
  children: ReactNode
  selected?: boolean
  testId: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={`rm-menu-option ${selected ? 'is-selected' : ''}`}
      aria-pressed={selected}
      data-testid={testId}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
