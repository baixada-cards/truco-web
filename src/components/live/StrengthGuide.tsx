import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslations } from 'next-intl'

import type { DeckSystem } from '../../lib/deck-system'
import {
  rankLabel,
  rankingForTurnup,
  STRENGTH_RANK_ORDER,
  type StrengthGuideCard,
  type StrengthGuideRanking,
} from '../../lib/strength-guide'
import { DeckCard } from '../farol/DeckCard'
import { toFarolRank, toFarolSuit } from '../farol/farol-card-utils'
import './StrengthGuide.css'

function RankDirection() {
  const t = useTranslations('Live.strengthGuide')
  return (
    <div className="sg3-rank-direction">
      <span>{t('weakest')}</span>
      <span className="sg3-rank-direction-line" aria-hidden="true" />
      <span>{t('strongest')}</span>
    </div>
  )
}

function SG3Paper({
  ranking,
  deckSystem,
  onClose,
}: {
  ranking: StrengthGuideRanking
  deckSystem: DeckSystem
  onClose: () => void
}) {
  const t = useTranslations('Live.strengthGuide')
  const turnupLabel = rankLabel(ranking.turnup.rank, deckSystem)
  const manilhaLabel = rankLabel(ranking.manilhaRank, deckSystem)

  return (
    <aside
      id="strength-guide-panel"
      className="strength-guide sg3-paper layout-pocket"
      data-testid="strength-guide-panel"
      aria-label={t('panelAria')}
    >
      <button type="button" className="sg3-close" aria-label={t('closeAria')} onClick={onClose}>×</button>
      <div className="sg3-content">
        <div className="sg3-head">
          <div>
            <div className="sg3-head-title">{t('title')}</div>
            <div className="sg3-head-sub">
              {t('sub', { turnup: turnupLabel, manilha: manilhaLabel })}
            </div>
          </div>
        </div>

        <div className="sg3-rank-section" role="group" aria-label={t('cardStrengthAria')}>
          <RankDirection />
          <div className="sg3-rank-row">
            {STRENGTH_RANK_ORDER.map(rank => {
              const promoted = rank === ranking.manilhaRank
              return (
                <span key={rank} className={`sg3-rcard${promoted ? ' is-manilha' : ''}`}
                  aria-hidden={promoted || undefined}>
                  <span className="sg3-rcard-rank">{rankLabel(rank, deckSystem)}</span>
                </span>
              )
            })}
          </div>
        </div>
        <div className="sg3-rank-section" role="group" aria-label={t('manilhasAria')}>
          <div className="sg3-manilha-title">{t('higher')}</div>
          <RankDirection />
          <div className="sg3-manilhas">
            {ranking.manilhas.map(manilha => (
              <div key={manilha.id} className="sg3-mcard" role="img"
                aria-label={`${manilhaLabel} ${manilha.name}`}>
                <DeckCard system={deckSystem} rank={toFarolRank(manilha.rank)} suit={toFarolSuit(manilha.id)} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </aside>
  )
}

function SG3Peek({
  expanded,
  pulse,
  placement = 'host',
  disabled = false,
  onOpen,
}: {
  expanded: boolean
  pulse: boolean
  placement?: 'host' | 'deck'
  disabled?: boolean
  onOpen: () => void
}) {
  const t = useTranslations('Live.strengthGuide')
  const className = [
    'sg3-peek',
    `sg3-peek-${placement}`,
    pulse ? 'is-pulsing' : '',
  ].filter(Boolean).join(' ')

  return (
    <button
      type="button"
      className={className}
      aria-label={t('peekAria')}
      aria-controls="strength-guide-panel"
      aria-expanded={expanded}
      disabled={disabled}
      data-testid="strength-guide-peek"
      onClick={onOpen}
    >
      <span className="sg3-peek-paper" aria-hidden="true" />
      <span className="sg3-peek-fold" aria-hidden="true" />
    </button>
  )
}

export function StrengthGuidePressRing({ progress = 0 }: { progress?: number }) {
  const radius = 48
  const circumference = 2 * Math.PI * radius
  const safeProgress = Math.min(1, Math.max(0, progress))

  return (
    <div className="sg2-press-ring" aria-hidden="true">
      <svg viewBox="-60 -60 120 120" focusable="false">
        <circle className="track" r={radius} />
        <circle
          className="fill"
          r={radius}
          transform="rotate(-90)"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - safeProgress)}
        />
      </svg>
    </div>
  )
}

export function StrengthGuidePanel({
  open,
  turnup,
  deckSystem,
  pulse = false,
  peekPortalRef,
  peekDisabled = false,
  onOpen,
  onClose,
}: {
  open: boolean
  turnup: StrengthGuideCard | null
  deckSystem: DeckSystem
  pulse?: boolean
  peekPortalRef?: { current: HTMLElement | null }
  peekDisabled?: boolean
  onOpen: () => void
  onClose: () => void
}) {
  const ranking = rankingForTurnup(turnup, deckSystem)
  const [peekPortal, setPeekPortal] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setPeekPortal(peekPortalRef?.current ?? null)
  }, [peekPortalRef])

  if (!ranking) return null
  const peek = (
    <SG3Peek expanded={false} pulse={pulse} placement={peekPortal ? 'deck' : 'host'}
      disabled={peekDisabled} onOpen={onOpen} />
  )

  return (
    <div className="sg3-table-host" data-testid="strength-guide-host">
      {open ? (
        <div className="sg3-overlay" data-testid="strength-guide-overlay"
          onClick={event => { if (event.target === event.currentTarget) onClose() }}>
          <SG3Paper ranking={ranking} deckSystem={deckSystem} onClose={onClose} />
        </div>
      ) : peekPortal ? createPortal(peek, peekPortal) : !peekPortalRef && peek}
    </div>
  )
}
