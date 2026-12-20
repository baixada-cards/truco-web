'use client'

import { useId } from 'react'
import { useTranslations } from 'next-intl'
import type { DecisionChoice } from '../../lib/live-decision'
import type { SessionAction } from '../../lib/session-api'
import type { StakeFx } from '../../lib/live-stake-fx'
import { FarolSettingsButton } from './FarolSettingsButton'
import { FarolStudyButton, type FarolStudyButtonState } from './FarolStudyButton'
import { Peg } from './Peg'
import './FarolActionRail.css'

const LADDER = [
  { val: 3,  name: 'three' },
  { val: 6,  name: 'six' },
  { val: 9,  name: 'nine' },
  { val: 12, name: 'twelve' },
] as const

function DecisionStrip({ choices, disabled, onAct }: {
  choices: DecisionChoice[]
  disabled: boolean
  onAct: (action: SessionAction) => void
}) {
  const t = useTranslations('Live.actions')
  const id = useId()
  return (
    <div className="td-decision" role="group" aria-label={t('decision')} data-testid="decision-strip">
      {choices.map(({ action, title, consequence, points }) => {
        const label = t(title, { stake: points })
        const description = `${id}-${action.type}`
        return (
          <button
            key={action.type}
            type="button"
            disabled={disabled}
            aria-label={label}
            aria-describedby={description}
            onClick={() => onAct(action)}
          >
            <span>{label}</span>
            <small id={description}>{t(consequence, { stake: points })}</small>
          </button>
        )
      })}
    </div>
  )
}

export function FarolActionRail({
  responses,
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
}: {
  responses: DecisionChoice[] | null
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
  return (
    <div
      className="td-rail"
      data-testid="live-decision-panel"
      data-stake-fx-action={stakeFx?.action ?? ''}
      data-stake-fx-actor={stakeFx?.actor ?? ''}
      aria-label={t('decision')}
      aria-busy={isPending}
    >
      <span className="td-rail-status">{decisionSummary}</span>
      {decisionFxLabel && !responses && (
        <span className="td-rail-fx-ribbon" data-testid="live-decision-fx-ribbon">
          {decisionFxLabel}
        </span>
      )}
      <div className={responses ? 'td-rail-inner is-answering' : 'td-rail-inner'}>
        {responses ? (
          <DecisionStrip choices={responses} disabled={disabled} onAct={onAct} />
        ) : (
          <div className="td-rail-section td-rail-section-left">
            {LADDER.map((rung) => {
              const canRaise = !disabled && raiseAction?.to === rung.val
              const state = canRaise ? 'legal' : rung.val <= displayedStake ? 'past' : 'future'
              const raiseLabel = rung.val === 3 && displayedStake <= 1
                ? t('truco')
                : t('raiseTo', { stake: rung.val })
              const actionLabel = canRaise ? raiseLabel : t(rung.name)
              return (
                <button
                  type="button"
                  key={rung.val}
                  className={`td-rail-slot td-rail-slot-${state}`}
                  title={actionLabel}
                  aria-label={actionLabel}
                  disabled={!canRaise}
                  onClick={() => { if (canRaise) onAct(raiseAction) }}
                >
                  <Peg value={rung.val} state={state} size={40} />
                  <span className="td-rail-slot-label">{t(rung.name)}</span>
                </button>
              )
            })}
          </div>
        )}
        <div className="td-rail-section td-rail-section-right">
          {!responses && (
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
          {(settingsButton || studyButton) && (
            <>
              {!responses && <div className="td-rail-sep td-rail-settings-sep" />}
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
            </>
          )}
        </div>
      </div>
    </div>
  )
}
