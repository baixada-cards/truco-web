import { useLayoutEffect, useRef, useState } from 'react'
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
import { foldPaper, type PaperSound } from './fold-paper'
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
      <button type="button" data-menu-start="" className="sg3-close" aria-label={t('closeAria')} onClick={onClose}>×</button>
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

export type GuidePhase = 'closed' | 'opening' | 'open' | 'closing'

export function StrengthGuidePanel({
  phase, first, turnup, deckSystem, peekPortalRef, peekDisabled,
  onOpen, onClose, onFinish, playPaper,
}: {
  phase: GuidePhase
  first: boolean
  turnup: StrengthGuideCard | null
  deckSystem: DeckSystem
  peekPortalRef: { current: HTMLElement | null }
  peekDisabled: boolean
  onOpen: () => void
  onClose: () => void
  onFinish: () => void
  playPaper: PaperSound
}) {
  const t = useTranslations('Live.strengthGuide')
  const ranking = rankingForTurnup(turnup, deckSystem)
  const [portal, setPortal] = useState<HTMLElement | null>(null)
  const tab = useRef<HTMLButtonElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const progress = useRef(0)
  const expanded = phase !== 'closed'
  useLayoutEffect(() => { setPortal(peekPortalRef.current) }, [peekPortalRef])
  useLayoutEffect(() => {
    if (!expanded) {
      progress.current = 0
      return
    }
    const overlay = layer.current
    const button = tab.current
    if (!overlay || !button) return
    const table = portal?.closest<HTMLElement>('.live-arena__strength-table')
    if (table) table.inert = true
    overlay.focus({ preventScroll: true })
    const restore = () => { if (table) table.inert = false }
    if (phase === 'open') return restore
    const finish = () => {
      restore()
      if (phase === 'closing' && overlay.matches(':focus-within') && overlay.matches(':focus-visible')) {
        requestAnimationFrame(() => button.focus({ preventScroll: true }))
      }
      onFinish()
    }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const stop = foldPaper(overlay, button, progress, phase === 'opening', reduced ? 0 : first ? 860 : 400, finish, playPaper)
    return () => { stop?.(); restore() }
  }, [expanded, phase, first, portal, onFinish, playPaper, deckSystem])

  if (!ranking) return null
  return (
    <div className="sg3-table-host" data-testid="strength-guide-host" data-phase={phase}>
      {portal && createPortal(
        <button type="button" ref={tab} className="sg3-paper-tab" aria-label={t('peekAria')}
          aria-expanded={expanded} aria-controls="strength-guide-panel" disabled={peekDisabled}
          data-testid="strength-guide-peek" onClick={onOpen}>
          <span aria-hidden="true" className="sg3-packet"><i className="sg3-peek-fold" /></span>
        </button>, portal)}
      {expanded && (
        <div className="sg3-overlay" data-testid="strength-guide-overlay" ref={layer}
          role="dialog" tabIndex={-1} aria-modal="true" aria-label={t('panelAria')}
          onClick={event => { if (event.target === event.currentTarget) onClose() }}>
          <SG3Paper ranking={ranking} deckSystem={deckSystem} onClose={onClose} />
        </div>
      )}
    </div>
  )
}
