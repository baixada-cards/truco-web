'use client'

import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { BotKind, BotProfile, LlmProviderCatalog } from '../../lib/session-api'
import type { DealerChoice } from '../../lib/live-bot-selection'
import { isLlmBotKind, opponentOptions } from '../../lib/live-bot-selection'
import type { LiveGamePreferences } from '../../lib/live-game-preferences'
import type { LiveSoundSettings } from '../../lib/live-sound-settings'
import type { OverlayMenuId } from '../../lib/use-live-panel-layout'
import type { DeckSystem } from '../../lib/deck-system'
import { playArrival } from '../../arrival/launch'
import './LiveSettingsDrawer.css'
import {
  LIVE_SHORTCUT_ACTIONS,
  CLASSIC_SHORTCUTS,
  DEFAULT_LIVE_SHORTCUTS,
  type LiveShortcutAction,
} from '../../lib/live-keyboard-shortcuts'
import { MatchSetupFields } from './MatchSetupFields'
import { DeckSettings } from '../farol/DeckSettings'
import { LanguagePicker } from './LanguagePicker'

function SettingsToggle({
  pressed,
  ariaLabel,
  testId,
  onClick,
}: {
  pressed: boolean
  ariaLabel: string
  testId?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={`sp-toggle ${pressed ? 'is-on is-active' : ''}`}
      data-testid={testId}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      onClick={onClick}
    >
      <span className="sp-toggle-bead" aria-hidden="true" />
    </button>
  )
}

const shortcutRows: LiveShortcutAction[][] = [
  ['select_left', 'arrow_left'], ['select_right', 'arrow_right'],
  ['select_up', 'arrow_up'], ['select_down', 'arrow_down'],
  ['play_primary', 'confirm_alternate'], ['hide_selected', 'hide_primary'], ['play_selected'],
  ['raise_stake'], ['accept_raise'], ['decline_raise'],
  ['play_card_1'], ['play_card_2'], ['play_card_3'],
  ['hide_card_1'], ['hide_card_2'], ['hide_card_3'],
  ['toggle_strength_guide'], ['toggle_shortcuts'],
]

function shortcutDisplayValue(value: string | null | undefined) {
  if (value === 'ArrowLeft') return '←'
  if (value === 'ArrowRight') return '→'
  return value && value.trim() ? value : '—'
}

// ---------------------------------------------------------------------------
// LiveSettingsDrawer
// ---------------------------------------------------------------------------

export function LiveSettingsDrawer({
  mainMenu,
  closeUtilitySurface,
  // Match actions
  requestStartNewGame,
  newMatchDealerChoice,
  showBotProviderStatus,
  isBrowserOnline,
  matchStartBlocked,
  providerLoadIssue,
  providerStatusCopy,
  // Playback toggles
  fastModeEnabled,
  gamePreferences,
  updateGamePreferences,
  compactViewportActive,
  // Sound
  soundSettings,
  updateSoundSettings,
  beginSoundSliderGesture,
  endSoundSliderGesture,
  soundSliderStartVolumeRef,
  primeSound,
  // Bot setup
  selectedBotKind,
  selectedBotProfile,
  selectedBotModel,
  llmProviders,
  solverAvailable,
  isLoadingProviders,
  selectedProvider,
  onBotKindChange,
  onBotProfileChange,
  onBotModelChange,
  apiKeyValue,
  onApiKeyChange,
  overlayMenuOpen,
  setOverlayMenuOpen,
  setOverlayMenuRef,
  refreshProviderCatalogs,
  isPending,
  isAutoStartingHand,
  switchBackToHeuristic,
  // Shortcuts
  shortcutCaptureAction,
  setShortcutCaptureAction,
  studyHref, unlock,
}: {
  mainMenu: () => void
  closeUtilitySurface: () => void
  requestStartNewGame: (dealerChoice: DealerChoice) => void
  newMatchDealerChoice: DealerChoice
  showBotProviderStatus: boolean
  isBrowserOnline: boolean
  matchStartBlocked: boolean
  providerLoadIssue: string | null
  providerStatusCopy: string | null
  fastModeEnabled: boolean
  gamePreferences: LiveGamePreferences
  updateGamePreferences: (updater: (previous: LiveGamePreferences) => LiveGamePreferences) => void
  compactViewportActive: boolean
  soundSettings: LiveSoundSettings
  updateSoundSettings: (updater: (previous: LiveSoundSettings) => LiveSoundSettings) => void
  beginSoundSliderGesture: () => void
  endSoundSliderGesture: () => void
  soundSliderStartVolumeRef: MutableRefObject<number | null>
  primeSound: () => void
  selectedBotKind: BotKind
  selectedBotProfile: BotProfile
  selectedBotModel: string
  llmProviders: LlmProviderCatalog[]
  solverAvailable: boolean
  isLoadingProviders: boolean
  selectedProvider: LlmProviderCatalog | null
  onBotKindChange: (kind: BotKind) => void
  onBotProfileChange: (profile: BotProfile) => void
  onBotModelChange: (modelId: string) => void
  apiKeyValue: string
  onApiKeyChange: (value: string) => void
  overlayMenuOpen: OverlayMenuId | null
  setOverlayMenuOpen: Dispatch<SetStateAction<OverlayMenuId | null>>
  setOverlayMenuRef: (menuId: OverlayMenuId, node: HTMLDivElement | null) => void
  refreshProviderCatalogs: () => Promise<void>
  isPending: boolean
  isAutoStartingHand: boolean
  switchBackToHeuristic: () => void
  shortcutCaptureAction: LiveShortcutAction | null
  setShortcutCaptureAction: Dispatch<SetStateAction<LiveShortcutAction | null>>
  studyHref: string | null
  unlock?: () => void
}) {
  const locale = useLocale()
  const handLog = useTranslations('Live.handLog')
  const tCommon = useTranslations('Common')
  const menu = useTranslations('Live.roster')
  const tSettings = useTranslations('Live.settings')
  const tBot = useTranslations('Bot')
  const tDeck = useTranslations('Live.deck')
  type Panel = 'extras' | 'match' | 'deck' | 'shortcuts'
  const [panel, setPanel] = useState<Panel | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const previous = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  useLayoutEffect(() => {
    if (panel) dialog.current?.querySelector<HTMLButtonElement>('.settings-back')?.focus()
    else if (previous.current) {
      dialog.current?.querySelector<HTMLButtonElement>(`[data-testid="${previous.current.dataset.testid}"]`)?.focus()
    }
    dialog.current?.scrollTo(0, 0)
  }, [panel])

  useEffect(() => {
    if (!compactViewportActive || !shortcutCaptureAction) return
    setShortcutCaptureAction(null)
  }, [compactViewportActive, shortcutCaptureAction, setShortcutCaptureAction])

  const shortcutsSummary = gamePreferences.shortcutsEnabled
    ? tSettings('shortcuts.enabled')
    : tSettings('shortcuts.disabled')
  const deckSummary = tDeck(`summary.${gamePreferences.deckSystem}`)
  const soundPercent = Math.round(soundSettings.soundVolume * 100)
  const showShortcutsSection = !compactViewportActive
  const changeDeckSystem = (deckSystem: DeckSystem) => {
    updateGamePreferences((previous) => ({
      ...previous,
      deckSystem,
    }))
  }
  const toPanel = (key: Panel, summary: string) => (
    <button type="button" className="settings-index" data-testid={`live-settings-section-${key}-toggle`}
      onClick={event => { previous.current = event.currentTarget; setPanel(key) }}>
      <span>{tSettings(`section.${key === 'match' ? 'bot' : key}`)}</span>
      <small>{summary}</small><span aria-hidden="true">›</span>
    </button>
  )
  return (
    <dialog ref={dialog} className="live-settings-drawer ts-atlas-paper"
      aria-label={tSettings('ariaLabel')} data-testid="live-settings-drawer"
      onCancel={closeUtilitySurface}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const rect = event.currentTarget.getBoundingClientRect()
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeUtilitySurface()
      }}>
      <header className="settings-title">
        {panel && <button type="button" className="settings-back" aria-label={tSettings('title')}
          onClick={() => { setShortcutCaptureAction(null); setOverlayMenuOpen(null); setPanel(null) }}>←</button>}
        <h2>{panel ? tSettings(`section.${panel === 'match' ? 'bot' : panel}`) : tSettings('title')}</h2>
        <button type="button" className="settings-close" aria-label={tSettings('closeAria')} onClick={closeUtilitySurface}>×</button>
      </header>
      {panel === null && (
        <>
          <div className="settings-options" data-testid="live-game-settings-playback-panel">
            <div className="sp-field">
              <span className="sp-field-label">{tSettings('fastMode')}</span>
              <SettingsToggle
                pressed={fastModeEnabled}
                ariaLabel={fastModeEnabled ? tSettings('fastModeAriaOn') : tSettings('fastModeAriaOff')}
                onClick={() => {
                  updateGamePreferences((previous) => ({
                    ...previous,
                    fastMode: !previous.fastMode,
                  }))
                }}
              />
            </div>

            <div className="sp-field">
              <div>
                <div className="sp-field-label">{tSettings('playOnHide')}</div>
                <span className="sp-field-hint">{tSettings('playOnHideHint')}</span>
              </div>
              <SettingsToggle
                pressed={gamePreferences.hideCardPlaysImmediately}
                testId="live-hide-card-plays-immediately-toggle"
                ariaLabel={gamePreferences.hideCardPlaysImmediately ? tSettings('playOnHideAriaOn') : tSettings('playOnHideAriaOff')}
                onClick={() => {
                  updateGamePreferences((previous) => ({
                    ...previous,
                    hideCardPlaysImmediately: !previous.hideCardPlaysImmediately,
                  }))
                }}
              />
            </div>

            <div className="sp-field live-settings-drawer__volume-row">
              <span className="sp-field-label">{tSettings('soundFx')}</span>
              <div
                className={`live-settings-drawer__volume sp-slider-row ${!soundSettings.soundEnabled ? 'is-muted' : ''}`}
                style={{ ['--volume-pct' as string]: `${soundPercent}%` }}
              >
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={soundPercent}
                  onPointerDown={beginSoundSliderGesture}
                  onPointerUp={endSoundSliderGesture}
                  onPointerCancel={endSoundSliderGesture}
                  onBlur={endSoundSliderGesture}
                  onChange={(event) => {
                    const nextVolume = Number(event.target.value) / 100
                    const preservedSoundVolume = soundSliderStartVolumeRef.current
                    updateSoundSettings((previous) => ({
                      ...previous,
                      soundEnabled: nextVolume > 0,
                      soundVolume: nextVolume,
                      soundLastAudibleVolume:
                        nextVolume > 0
                          ? nextVolume
                          : preservedSoundVolume && preservedSoundVolume > 0
                            ? preservedSoundVolume
                            : previous.soundLastAudibleVolume,
                    }))
                  }}
                  aria-label={tSettings('soundVolumeAria')}
                />
                <button
                  type="button"
                  className={`live-settings-drawer__mute sp-slider-value ${!soundSettings.soundEnabled ? 'is-muted' : ''}`}
                  aria-label={soundSettings.soundEnabled ? tSettings('muteSoundAria') : tSettings('unmuteSoundAria')}
                  aria-pressed={!soundSettings.soundEnabled}
                  onClick={() => {
                    if (!soundSettings.soundEnabled) {
                      primeSound()
                    }

                    updateSoundSettings((previous) => ({
                      ...previous,
                      soundEnabled: !previous.soundEnabled,
                      soundVolume: previous.soundEnabled
                        ? 0
                        : previous.soundLastAudibleVolume,
                      soundLastAudibleVolume:
                        previous.soundEnabled && previous.soundVolume > 0
                          ? previous.soundVolume
                          : previous.soundLastAudibleVolume,
                    }))
                  }}
                >
                  {soundPercent}%
                </button>
              </div>
            </div>
          </div>
          <div className="settings-index-list">
            {toPanel('deck', deckSummary)}
            {toPanel('extras', tSettings('arrival'))}
            <div data-testid="live-game-settings-language-panel"><LanguagePicker variant="settings" /></div>
            {showShortcutsSection && toPanel('shortcuts', shortcutsSummary)}
            {!opponentOptions().includes('bento') && toPanel('match', tBot(`kind.${selectedBotKind}.label`))}
          </div>
          <nav className="paper-links">
            <button type="button" onClick={mainMenu} disabled={isPending || isAutoStartingHand}
              data-testid="table-main-menu">← {menu('mainMenu')}</button>
            <a href={`/${locale}/history`}>{menu('book')}</a>
            <button type="button" data-testid="live-game-new-match-button"
              onClick={() => { closeUtilitySurface(); requestStartNewGame(newMatchDealerChoice) }}>
              {tCommon('newMatch')}
            </button>
          </nav>
          {unlock && <button type="button" className="settings-study" title={handLog('hint')}
            onClick={unlock}>{handLog('unlock')} →</button>}
          {studyHref && (
            <a className="settings-study" data-testid="live-game-study-spot-link"
              href={studyHref}
              target="_blank" rel="noreferrer">{tSettings('studySpot')} ↗</a>
          )}
        </>
      )}
      {panel === 'extras' && (
        <div className="settings-index-list">
          <button type="button" className="settings-index" data-testid="replay-arrival"
            onClick={playArrival}>
            <span>{tSettings('arrival')}</span><small>0:20</small><span aria-hidden="true">▷</span>
          </button>
        </div>
      )}
      {panel === 'deck' && <DeckSettings value={gamePreferences.deckSystem} onChange={changeDeckSystem} />}
      {panel === 'match' && (
        <div className="settings-opponent">
          <MatchSetupFields
            isBrowserOnline={isBrowserOnline}
            scope="settings"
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
            providerLoadIssue={providerLoadIssue}
            onBotKindChange={onBotKindChange}
            onBotProfileChange={onBotProfileChange}
            onBotModelChange={onBotModelChange}
            apiKeyValue={apiKeyValue}
            onApiKeyChange={onApiKeyChange}
            overlayMenuOpen={overlayMenuOpen}
            setOverlayMenuOpen={setOverlayMenuOpen}
            setOverlayMenuRef={setOverlayMenuRef}
          />

          {(selectedBotKind === 'random' || selectedBotKind === 'simple') && (
            <div className="live-settings-drawer__note">
              {tSettings('simpleBotNote')}
            </div>
          )}

          {showBotProviderStatus && providerStatusCopy && (
            <div
              className={`live-settings-drawer__note ${matchStartBlocked || providerLoadIssue ? 'is-warning' : ''}`}
              data-testid="live-match-connection-note"
              role={matchStartBlocked || providerLoadIssue ? 'alert' : undefined}
            >
              {providerStatusCopy}
            </div>
          )}

          {showBotProviderStatus && isLlmBotKind(selectedBotKind) && (
            <div className="live-settings-drawer__action-row">
              <button
                type="button"
                className="sp-stamp"
                disabled={!isBrowserOnline || isLoadingProviders || isPending || isAutoStartingHand}
                onClick={() => { void refreshProviderCatalogs() }}
              >
                {tSettings('reloadLlm')}
              </button>
              <button
                type="button"
                className="sp-stamp"
                disabled={isPending || isAutoStartingHand}
                onClick={switchBackToHeuristic}
              >
                {tSettings('useHeuristic')}
              </button>
            </div>
          )}
        </div>
      )}
      {panel === 'shortcuts' && (
          <div className="settings-options" data-testid="live-game-shortcuts-panel">
            <div className="sp-field">
              <span className="sp-field-label">{tSettings('shortcuts.enable')}</span>
              <SettingsToggle
                pressed={gamePreferences.shortcutsEnabled}
                testId="live-shortcuts-enabled-toggle"
                ariaLabel={gamePreferences.shortcutsEnabled ? tSettings('shortcuts.ariaOn') : tSettings('shortcuts.ariaOff')}
                onClick={() => {
                  updateGamePreferences((previous) => ({
                    ...previous,
                    shortcutsEnabled: !previous.shortcutsEnabled,
                  }))
                }}
              />
            </div>

            {gamePreferences.shortcutsEnabled && (
              <div className="sp-shortcuts">
                <div className="sp-layouts">
                  {([['modern', DEFAULT_LIVE_SHORTCUTS], ['classic', CLASSIC_SHORTCUTS]] as const).map(([name, layout]) => (
                    <button key={name} type="button" className="sp-stamp"
                      aria-pressed={LIVE_SHORTCUT_ACTIONS.every(action => gamePreferences.shortcuts[action] === layout[action])}
                      onClick={() => {
                        setShortcutCaptureAction(null)
                        updateGamePreferences(previous => ({ ...previous, shortcuts: { ...layout } }))
                      }}>
                      {tSettings(`shortcuts.${name}`)}
                    </button>
                  ))}
                </div>
                {shortcutRows.map(([label, ...alternates]) => (
                  <div className="sp-shortcut-row" key={label}>
                    <span className="sp-shortcut-label">{tSettings(`shortcuts.action.${label}`)}</span>
                    <div className="sp-bindings">
                      {[label, ...alternates].map(action => (
                        <button key={action}
                          type="button"
                          aria-label={tSettings(`shortcuts.action.${action}`)}
                          className={`sp-keycap shortcut-key ${shortcutCaptureAction === action ? 'is-listening' : ''}`}
                          data-testid={`live-shortcut-${action}`}
                          onClick={() => setShortcutCaptureAction(current => current === action ? null : action)}
                        >
                          {shortcutCaptureAction === action
                            ? tSettings('shortcuts.pressKey')
                            : shortcutDisplayValue(gamePreferences.shortcuts[action])}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
      )}
    </dialog>
  )
}
