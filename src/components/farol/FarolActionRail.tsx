'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import type { DecisionChoice } from '../../lib/live-decision'
import type { LiveShortcutMap } from '../../lib/live-keyboard-shortcuts'
import type { DeckSystem } from '../../lib/deck-system'
import { cardLabel } from '../../lib/live-card-utils'
import type { SessionCard, SessionAction } from '../../lib/session-api'
import type { StakeFx } from '../../lib/live-stake-fx'
import { FarolSettingsButton } from './FarolSettingsButton'
import { FarolStudyButton, type FarolStudyButtonState } from './FarolStudyButton'
import { Peg } from './Peg'
import './FarolActionRail.css'

type HiddenPlayProps = {
  faceDownCards: (SessionCard & { staged: boolean })[]
  deckSystem: DeckSystem
  playImmediately: boolean
  onHide: (cardId: string) => void
}

function HiddenPlay({ faceDownCards, deckSystem, playImmediately, onHide }: HiddenPlayProps) {
  const t = useTranslations('Live.actions')
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const group = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        toggle.current?.focus({ preventScroll: true })
      }
    }
    const outside = (event: PointerEvent) => {
      if (!group.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', cancel)
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('keydown', cancel)
      document.removeEventListener('pointerdown', outside)
    }
  }, [open])

  return (
    <div ref={group} className="td-hide" data-testid="face-down-control">
      <button type="button" aria-expanded={open} ref={toggle} className="td-rail-slot td-hide-toggle"
        onClick={() => setOpen(!open)}>
        <span className="td-hide-back" aria-hidden="true">{open ? '×' : '◇'}</span>
        <span className="td-rail-slot-label">{open ? t('cancelHide') : t('faceDown')}</span>
      </button>
      {open && (
        <div className="td-hide-choices" role="group" aria-label={t('faceDown')}>
          {faceDownCards.map(card => {
            const label = cardLabel(card, deckSystem)
            const verb = card.staged ? 'showCard' : playImmediately ? 'playHidden' : 'hideCard'
            return (
              <button type="button" key={card.id} data-suit={card.suit}
                aria-label={t(verb, { card: label })}
                onClick={() => {
                  setOpen(false)
                  toggle.current?.focus({ preventScroll: true })
                  onHide(card.id)
                }}>
                {label}
                {card.staged && <small>{t('reveal')}</small>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function DecisionStrip({ choices, shortcuts, disabled, onAct }: {
  choices: DecisionChoice[]
  shortcuts: LiveShortcutMap | null
  disabled: boolean
  onAct: (action: SessionAction) => void
}) {
  const t = useTranslations('Live.actions')
  const id = useId()
  return (
    <div className="td-decision" role="group" aria-label={t('decision')} data-testid="decision-strip">
      {choices.map(({ action, shortcut, title, consequence, points }) => {
        const label = t(title, { stake: points })
        const description = `${id}-${action.type}`
        const key = shortcuts?.[shortcut]
        return (
          <button
            key={action.type}
            type="button"
            disabled={disabled}
            aria-label={label}
            aria-keyshortcuts={key || undefined}
            aria-describedby={description}
            onClick={() => onAct(action)}
          >
            <span className="td-decision-title">
              {key && <kbd aria-hidden="true">{key}</kbd>}
              {label}
            </span>
            <small id={description}>{t(consequence, { stake: points })}</small>
          </button>
        )
      })}
    </div>
  )
}

export function FarolActionRail({
  finished,
  responses,
  shortcuts,
  onShowShortcuts,
  disabled,
  displayedStake,
  raiseAction,
  concedeHandAction,
  isPending,
  onAct,
  stakeFx,
  decisionSummary,
  decisionFxLabel,
  settingsButton,
  studyButton,
  ...hiddenPlay
}: HiddenPlayProps & {
  finished: { mainMenu: () => void; viewResult: () => void } | null
  responses: DecisionChoice[] | null
  shortcuts: LiveShortcutMap | null
  onShowShortcuts: () => void
  disabled: boolean
  displayedStake: number
  raiseAction: Extract<SessionAction, { type: 'raise' }> | undefined
  concedeHandAction: SessionAction | undefined
  isPending: boolean
  onAct: (action: SessionAction) => void
  stakeFx: StakeFx | null
  decisionSummary: string
  decisionFxLabel: string | null
  settingsButton?: {
    isOpen: boolean
    hasAlert: boolean
    onClick: () => void
  } | null
  studyButton?: FarolStudyButtonState | null
}) {
  const t = useTranslations('Live.actions')
  const foldDisabled = disabled || !concedeHandAction
  const menu = useTranslations('Live.roster')
  const result = useTranslations('Live.result')
  const keys = useTranslations('Live.settings.shortcuts')
  return (
    <div
      className="td-rail"
      data-testid="live-decision-panel"
      data-stake-fx-action={stakeFx?.action ?? ''}
      data-stake-fx-actor={stakeFx?.actor ?? ''}
      aria-label={finished ? result('complete') : t('decision')}
      aria-busy={isPending}
    >
      <span className="td-rail-status">{decisionSummary}</span>
      {decisionFxLabel && !responses && (
        <span className="td-rail-fx-ribbon" data-testid="live-decision-fx-ribbon">
          {decisionFxLabel}
        </span>
      )}
      <div className={responses ? 'td-rail-inner is-answering' : 'td-rail-inner'}>
        {finished ? (
          <div className="td-finished">
            <button type="button" onClick={finished.mainMenu}><span aria-hidden="true">← </span>{menu('mainMenu')}</button>
            <button type="button" autoFocus onClick={finished.viewResult}>{result('view')}</button>
          </div>
        ) : responses ? (
          <DecisionStrip choices={responses} shortcuts={shortcuts} disabled={disabled} onAct={onAct} />
        ) : (
          <div className="td-rail-section td-rail-section-left">
            {raiseAction && (
              <button type="button"
                className="td-rail-slot td-rail-slot-legal"
                disabled={disabled}
                onClick={() => onAct(raiseAction)}>
                <span aria-hidden="true"><Peg value={raiseAction.to} state="legal" size={40} /></span>
                <span className="td-rail-slot-label">
                  {raiseAction.to === 3 && displayedStake <= 1 ? t('truco') : t('raiseAgain', { stake: raiseAction.to })}
                </span>
              </button>
            )}
            {!disabled && hiddenPlay.faceDownCards.length > 0 && (
              <HiddenPlay {...hiddenPlay} />
            )}
          </div>
        )}
        <div className="td-rail-section td-rail-section-right">
          {!finished && !responses && (
            <button
              type="button"
              className="td-rail-fold"
              title={t('foldTitle')}
              aria-label={t('foldTitle')}
              onClick={() => { if (!foldDisabled) onAct(concedeHandAction) }}
              disabled={foldDisabled}
              style={{ opacity: foldDisabled ? 0.35 : 1, cursor: foldDisabled ? 'default' : 'pointer' }}
            >
              <span className="td-rail-fold-icon">✕</span>
              <span className="td-rail-slot-label">{t('fold')}</span>
            </button>
          )}
          {!finished && !responses && (settingsButton || studyButton) && (
            <div className="td-rail-sep td-rail-settings-sep" />
          )}
          {!finished && shortcuts?.toggle_shortcuts && (
            <button type="button" className="td-shortcuts" aria-haspopup="dialog"
              title={keys('title')} aria-label={keys('title')}
              aria-keyshortcuts={shortcuts.toggle_shortcuts} onClick={onShowShortcuts}>
              <kbd>{shortcuts.toggle_shortcuts}</kbd>
            </button>
          )}
          {studyButton && (
            <FarolStudyButton
              className="td-rail-study"
              label={studyButton.label}
              href={studyButton.href}
              disabledReason={studyButton.disabledReason}
            />
          )}
          {settingsButton && (
            <FarolSettingsButton
              className="td-rail-settings"
              isOpen={settingsButton.isOpen}
              hasAlert={settingsButton.hasAlert}
              onClick={settingsButton.onClick}
            />
          )}
        </div>
      </div>
    </div>
  )
}
