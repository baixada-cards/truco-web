'use client'

import { useEffect, useRef } from 'react'
import { motion } from 'framer-motion'

import { DEFAULT_DECK_SYSTEM, type DeckSystem } from '../../lib/deck-system.ts'
import { suitGlyph, type CardDisplay } from '../../lib/live-card-utils.ts'
import { DeckCard } from '../farol/DeckCard'
import type { CardSize } from '../farol/SpanishCard'
import { toFarolSuit, toFarolRank, MANILHA_SUIT_STRENGTH } from '../farol/farol-card-utils'

export type { CardDisplay }

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const LAYOUT_MOVE_DURATION_S = 0.15
const CARD_LAYOUT_TRANSITION = {
  duration: LAYOUT_MOVE_DURATION_S,
  ease: [0.2, 0.8, 0.2, 1] as const,
}

// ---------------------------------------------------------------------------
// Card component
// ---------------------------------------------------------------------------

export function Card({
  card,
  faceDown,
  isHeroCard,
  handAffordance,
  enableHoverLift,
  variant,
  cardSize,
  deckSystem = DEFAULT_DECK_SYSTEM,
  glow,
  dim,
  className: extraClassName,
  layoutId,
  playLabel,
  onClick,
  onHide,
  motionDurationS = LAYOUT_MOVE_DURATION_S,
  manilhaRank,
  onLayoutAnimationStart,
  onLayoutAnimationComplete,
}: {
  card: CardDisplay | null
  faceDown: boolean
  isHeroCard?: boolean
  handAffordance?: 'playable' | 'inactive'
  enableHoverLift?: boolean
  variant?: 'reference'
  cardSize?: CardSize
  deckSystem?: DeckSystem
  glow?: boolean
  dim?: boolean
  className?: string
  layoutId?: string
  playLabel?: string
  onClick?: () => void
  onHide?: () => void
  motionDurationS?: number
  manilhaRank?: string | null
  onLayoutAnimationStart?: () => void
  onLayoutAnimationComplete?: () => void
}) {
  const isRef = variant === 'reference'
  const isHidden = faceDown || (card?.hidden ?? false)
  const showTraceHiddenHeroReveal = isRef && isHeroCard && Boolean(card?.hidden)
  // manilhaRank is the actual manilha rank (next after the vira), pre-computed by callers
  const isManilha = !isRef && !isHidden && card != null && manilhaRank != null && card.rank === manilhaRank
  const manilhaSuitStrength: 0 | 1 | 2 | 3 | null = isManilha ? (MANILHA_SUIT_STRENGTH[card!.suit] ?? null) : null
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
  const pressSourceRef = useRef<'pointer' | 'mouse' | null>(null)
  const clearWindowReleaseListenersRef = useRef<(() => void) | null>(null)
  const baseClass = isRef ? 'card-ref' : 'card'
  const isRed = card ? (card.suit === 'HEARTS' || card.suit === 'DIAMONDS' || card.suit === '♥' || card.suit === '♦') : false
  const farolSuit = card ? toFarolSuit(card.suit) : 'oros'
  const farolRank = card ? toFarolRank(card.rank) : 1
  const classes = [
    baseClass,
    isHidden ? 'is-face-down' : 'is-face-up',
    isHeroCard && card?.hidden ? 'hero-hidden' : '',
    handAffordance === 'playable' ? 'is-playable' : '',
    handAffordance === 'inactive' ? 'is-inactive' : '',
    onHide ? 'is-foldable' : '',
    cardSize === 'sm' ? 'card-size-sm' : '',
    cardSize === 'md' ? 'card-size-md' : '',
    glow ? 'winner-glow' : '',
    dim ? 'loser-dim' : '',
    extraClassName ?? '',
  ].filter(Boolean).join(' ').trim()

  const clearWindowReleaseListeners = () => {
    clearWindowReleaseListenersRef.current?.()
    clearWindowReleaseListenersRef.current = null
  }

  useEffect(() => () => {
    clearWindowReleaseListenersRef.current?.()
  }, [])

  const beginPrimaryPress = (source: 'pointer' | 'mouse', clientX: number, clientY: number) => {
    if (source === 'mouse' && pressSourceRef.current === 'pointer') {
      return
    }

    if (!onClick) return
    clearWindowReleaseListeners()
    pressSourceRef.current = source
    pointerStartRef.current = { x: clientX, y: clientY }
    // Crossing the movement threshold cancels the press even if it ends
    // back on the card. A drag must never turn into a play on release.
    const trackMovement = (event: MouseEvent) => {
      const start = pointerStartRef.current
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) {
        pointerStartRef.current = null
      }
    }
    const moveEvent = source === 'pointer' ? 'pointermove' : 'mousemove'
    window.addEventListener(moveEvent, trackMovement)
    const handleWindowPointerUp = (event: PointerEvent) => {
      if (!event.isPrimary) return
      handlePrimaryRelease('pointer', event.clientX, event.clientY)
    }

    const handleWindowMouseUp = (event: MouseEvent) => {
      handlePrimaryRelease('mouse', event.clientX, event.clientY)
    }

    window.addEventListener('pointerup', handleWindowPointerUp)
    window.addEventListener('mouseup', handleWindowMouseUp)
    clearWindowReleaseListenersRef.current = () => {
      window.removeEventListener(moveEvent, trackMovement)
      window.removeEventListener('pointerup', handleWindowPointerUp)
      window.removeEventListener('mouseup', handleWindowMouseUp)
    }
  }

  const handlePrimaryRelease = (source: 'pointer' | 'mouse', clientX: number, clientY: number) => {
    if (pressSourceRef.current && pressSourceRef.current !== source) {
      return
    }

    const start = pointerStartRef.current
    pointerStartRef.current = null
    pressSourceRef.current = null
    clearWindowReleaseListeners()

    if (start && Math.hypot(clientX - start.x, clientY - start.y) <= 8) onClick?.()
  }

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!e.isPrimary) return
    if (e.button === 2) {
      e.preventDefault()
      onHide?.()
      return
    }
    if (e.button !== 0) return
    beginPrimaryPress('pointer', e.clientX, e.clientY)
  }

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!e.isPrimary) return
    handlePrimaryRelease('pointer', e.clientX, e.clientY)
  }

  const handleMouseDown = (e: React.MouseEvent) => {
    if (typeof window.PointerEvent !== 'undefined') return
    if (e.button === 2) {
      e.preventDefault()
      onHide?.()
      return
    }
    if (e.button !== 0) return
    beginPrimaryPress('mouse', e.clientX, e.clientY)
  }

  const handleMouseUp = (e: React.MouseEvent) => {
    if (typeof window.PointerEvent !== 'undefined') return
    handlePrimaryRelease('mouse', e.clientX, e.clientY)
  }

  return (
    <div className="card-shell">
      <motion.div
        layoutId={layoutId}
        transition={{
          duration: motionDurationS,
          ease: CARD_LAYOUT_TRANSITION.ease,
        }}
        whileHover={enableHoverLift ? { y: -7, scale: 1.02 } : undefined}
        className={classes}
        onLayoutAnimationStart={onLayoutAnimationStart}
        onLayoutAnimationComplete={onLayoutAnimationComplete}
        onContextMenu={event => event.preventDefault()}
        role={onClick ? 'button' : undefined}
        aria-label={onClick ? playLabel : undefined}
        tabIndex={onClick ? 0 : undefined}
        onKeyDown={event => {
          if (!onClick || (event.key !== 'Enter' && event.key !== ' ')) return
          event.preventDefault()
          if (!event.repeat) onClick()
        }}
        onClick={event => { if (event.detail === 0) onClick?.() }}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onPointerCancel={(event) => {
          if (!event.isPrimary) return
          pointerStartRef.current = null
          pressSourceRef.current = null
          clearWindowReleaseListeners()
        }}
        draggable={false}
        data-card-id={card?.id}
        style={{ touchAction: onClick ? 'none' : undefined }}
      >
        {card && (
          <div className="card-inner">
            {isRef ? (
              <>
                <div className="card-face" style={{ color: isRed ? 'red' : 'black' }}>
                  <div className="card-rank">{card.rank}</div>
                  <div className="card-suit">{suitGlyph(card.suit)}</div>
                </div>
                <div className="card-back">
                  {showTraceHiddenHeroReveal && (
                    <div className="card-back-peek" aria-hidden="true">
                      <div className="card-back-peek-rank">{card.rank}</div>
                      <div className="card-back-peek-suit">{suitGlyph(card.suit)}</div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="card-flip">
                <div className="card-flip__face card-flip__face--front" aria-hidden={isHidden}>
                  <DeckCard
                    system={deckSystem}
                    rank={farolRank}
                    suit={farolSuit}
                    size={cardSize ?? 'lg'}
                    lost={dim}
                    isManilha={isManilha}
                    manilhaSuitStrength={manilhaSuitStrength ?? undefined}
                  />
                </div>
                <div className="card-flip__face card-flip__face--back" aria-hidden={!isHidden}>
                  <DeckCard
                    system={deckSystem}
                    rank={farolRank}
                    suit={farolSuit}
                    size={cardSize ?? 'lg'}
                    faceDown={true}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </motion.div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// DealerMarker component
// ---------------------------------------------------------------------------

export function DealerMarker({ label, testId }: { label: string; testId: string }) {
  return (
    <div
      className="dealer-marker"
      role="img"
      aria-label={label}
      title={label}
      data-testid={testId}
    >
      <svg
        className="dealer-marker__glyph"
        viewBox="0 0 24 32"
        aria-hidden="true"
        focusable="false"
      >
        <circle className="dealer-marker__toe dealer-marker__toe--1" cx="7.05" cy="7.45" r="2.12" />
        <circle className="dealer-marker__toe dealer-marker__toe--2" cx="10.85" cy="5.4" r="1.86" />
        <circle className="dealer-marker__toe dealer-marker__toe--3" cx="14.75" cy="5.55" r="1.58" />
        <circle className="dealer-marker__toe dealer-marker__toe--4" cx="17.85" cy="8.15" r="1.28" />
        <path
          className="dealer-marker__sole"
          d="M11.2 9.25c2.55-.55 5.38.84 6.76 3.18 1.2 2.04 1.03 4.48.31 6.6-.54 1.67-.71 3.38-.28 5.05.55 1.95-.18 4.18-1.84 5.56-1.96 1.61-4.93 1.88-7.2.6-2.24-1.29-3.32-4.15-2.58-6.67.45-1.57.55-3.28 0-4.9-.75-2.24-.57-4.76.73-6.73 1.18-1.78 3.08-2.88 5.1-2.69Z"
        />
      </svg>
    </div>
  )
}
