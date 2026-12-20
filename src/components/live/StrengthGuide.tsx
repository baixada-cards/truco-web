import type { CSSProperties } from 'react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocale, useTranslations } from 'next-intl'

import type { DeckSystem } from '../../lib/deck-system'
import {
  rankLabel,
  rankingForTurnup,
  normalizeStrengthSuit,
  suitMetaFor,
  type StrengthGuideCard,
  type StrengthGuideManilha,
  type StrengthGuideRanking,
} from '../../lib/strength-guide'
import { DEFAULT_LOCALE, isAppLocale } from '../../i18n/locales'

import './StrengthGuide.css'

type StrengthGuideCorner = 'tr' | 'tl' | 'br' | 'bl'
function strengthGuideLocale(locale: string) {
  return isAppLocale(locale) ? locale : DEFAULT_LOCALE
}

function sg3SuitStyle(colorVar?: string): CSSProperties {
  return { '--sg3-suit-color': colorVar ?? 'var(--ink-0)' } as CSSProperties
}

function SG3ManilhaCard({
  held,
  manilha,
  deckSystem,
}: {
  held: boolean
  manilha: StrengthGuideManilha
  deckSystem: DeckSystem
}) {
  const display = rankLabel(manilha.rank, deckSystem)
  const t = useTranslations('Live.strengthGuide')

  return (
    <div
      className="sg3-mcard"
      data-held={held || undefined}
      style={sg3SuitStyle(manilha.colorVar)}
      role="img"
      aria-label={`${display} ${manilha.name}${held ? ', ' + t('inHand') : ''}`}
    >
      <span className="sg3-mcard-ink" aria-hidden="true" />
      <span className="sg3-mcard-corner tl" aria-hidden="true">{display}</span>
      <span className="sg3-mcard-rank">{display}</span>
      <span className="sg3-mcard-suit" aria-hidden="true">{manilha.glyph}</span>
      <span className="sg3-mcard-corner br" aria-hidden="true">{display}</span>
    </div>
  )
}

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
  hand,
  ranking,
  deckSystem,
  withClose = false,
  onClose,
}: {
  hand: StrengthGuideCard[]
  ranking: StrengthGuideRanking
  deckSystem: DeckSystem
  withClose?: boolean
  onClose?: () => void
}) {
  const locale = strengthGuideLocale(useLocale())
  const t = useTranslations('Live.strengthGuide')
  const turnupLabel = rankLabel(ranking.turnup.rank, deckSystem)
  const manilhaLabel = rankLabel(ranking.manilhaRank, deckSystem)
  const heldSuits = (rank: string) => hand.flatMap(card => {
    const suit = normalizeStrengthSuit(card.suit)
    return rank === card.rank && suit ? [suitMetaFor(deckSystem, suit)] : []
  })

  return (
    <aside
      id="strength-guide-panel"
      className="strength-guide sg3-paper layout-pocket"
      data-testid="strength-guide-panel"
      aria-label={t('panelAria')}
      data-locale={locale}
    >
      {withClose && (
        <button
          type="button"
          className="sg3-close"
          aria-label={t('closeAria')}
          onClick={onClose}
        >
          ×
        </button>
      )}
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
            {ranking.others.map(({ rank }) => {
              const suits = heldSuits(rank)
              const label = rankLabel(rank, deckSystem)
              const turned = rank === ranking.turnup.rank
              return (
                <span key={rank} className={`sg3-rcard${turned ? ' is-turnup' : ''}`}
                  data-held={suits.length > 0 || undefined} role="img"
                  aria-label={suits.length ? `${label} ${suits.map(s => s.glyph).join(' ')}, ${t('inHand')}` : label}>
                  <span className="sg3-rcard-ink" />
                  <span className="sg3-rcard-rank">{label}</span>
                  {suits.length > 0 && <span className="sg3-suits">{suits.map(s => s.glyph).join('')}</span>}
                </span>
              )
            })}
          </div>
        </div>
        <div className="sg3-rank-section" role="group" aria-label={t('manilhasAria')}>
          <div className="sg3-manilha-title">{t('higher')}</div>
          <div className="sg3-manilhas">
            {ranking.manilhas.map(manilha => <SG3ManilhaCard key={manilha.id} manilha={manilha}
              deckSystem={deckSystem} held={heldSuits(manilha.rank).some(suit => suit.id === manilha.id)} />)}
          </div>
        </div>
        {hand.length > 0 && <div className="sg3-hand-key">{t('inHand')}</div>}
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
  hand,
  deckSystem,
  pulse = false,
  corner = 'tr',
  breakpoint = 720,
  paperWidth = 336,
  peekPortalRef,
  peekDisabled = false,
  onOpen,
  onClose,
}: {
  open: boolean
  hand: StrengthGuideCard[]
  turnup: StrengthGuideCard | null
  deckSystem: DeckSystem
  pulse?: boolean
  corner?: StrengthGuideCorner
  breakpoint?: number
  paperWidth?: number
  peekPortalRef?: { current: HTMLElement | null }
  peekDisabled?: boolean
  onOpen: () => void
  onClose: () => void
}) {
  const ranking = rankingForTurnup(turnup, deckSystem)
  const rankingKey = ranking ? `${ranking.turnup.rank}:${ranking.turnup.suit}:${deckSystem}` : null
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [peekPortalElement, setPeekPortalElement] = useState<HTMLElement | null>(null)
  const [hasRoom, setHasRoom] = useState(false)
  const [overlayOpen, setOverlayOpen] = useState(false)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined

    const updateRoom = (width: number, height: number) => {
      setHasRoom(width >= breakpoint && height >= 400)
    }

    const bounds = host.getBoundingClientRect()
    updateRoom(bounds.width, bounds.height)

    const observer = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect
      updateRoom(width, height)
    })
    observer.observe(host)

    return () => { observer.disconnect() }
  }, [breakpoint, rankingKey])

  useEffect(() => {
    const nextElement = peekPortalRef?.current ?? null
    setPeekPortalElement((previous) => (
      previous === nextElement ? previous : nextElement
    ))
  }, [peekPortalRef])

  useEffect(() => {
    if (hasRoom || !open) {
      setOverlayOpen(false)
      return
    }

    setOverlayOpen(true)
  }, [hasRoom, open])

  if (!ranking) return null

  const showAnchored = hasRoom && open
  const showOverlay = !hasRoom && overlayOpen
  const showPeek = !showAnchored && !showOverlay
  const currentPeekPortalElement = peekPortalRef?.current ?? peekPortalElement
  const paperStyle = { '--sg3-paper-width': `${paperWidth}px` } as CSSProperties

  const handlePeekOpen = () => {
    if (peekDisabled) return
    onOpen()
    if (!hasRoom) setOverlayOpen(true)
  }

  const handleClose = () => {
    setOverlayOpen(false)
    onClose()
  }

  const peekButton = (
    <SG3Peek
      expanded={showOverlay || showAnchored}
      pulse={pulse}
      placement={currentPeekPortalElement ? 'deck' : 'host'}
      disabled={peekDisabled}
      onOpen={handlePeekOpen}
    />
  )

  return (
    <div
      ref={hostRef}
      className={`sg3-table-host ${showAnchored ? 'is-dismiss-layer' : ''}`}
      data-testid="strength-guide-host"
      style={paperStyle}
      onClick={showAnchored ? handleClose : undefined}
    >
      {showAnchored && (
        <div
          className={`sg3-anchor sg3-anchor-${corner}`}
          onClick={(event) => { event.stopPropagation() }}
        >
          <SG3Paper
            hand={hand}
            ranking={ranking}
            deckSystem={deckSystem}
            withClose
            onClose={handleClose}
          />
        </div>
      )}

      {showPeek && (
        currentPeekPortalElement
          ? createPortal(peekButton, currentPeekPortalElement)
          : (!peekPortalRef ? peekButton : null)
      )}

      {showOverlay && (
        <div
          className="sg3-overlay"
          data-testid="strength-guide-overlay"
          onClick={handleClose}
        >
          <span
            className="sg3-overlay-paper"
            onClick={(event) => { event.stopPropagation() }}
          >
            <SG3Paper
              hand={hand}
              ranking={ranking}
              deckSystem={deckSystem}
              withClose
              onClose={handleClose}
            />
          </span>
        </div>
      )}
    </div>
  )
}
