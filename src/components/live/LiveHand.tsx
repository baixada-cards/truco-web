'use client'

import type { MutableRefObject } from 'react'
import { useTranslations } from 'next-intl'
import { cardLabel } from '../../lib/live-card-utils'

import type { DeckSystem } from '../../lib/deck-system'
import type { SessionCard } from '../../lib/session-api'
import { Card } from './LiveCard'

import './LiveHand.css'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getCardLayoutId(cardId: string) {
  return `card-${cardId}`
}

// ---------------------------------------------------------------------------
// LiveVillainHand — live-arena__villain player-zone (face-down opponent cards)
// ---------------------------------------------------------------------------

export function LiveVillainHand({
  opponentName,
  visibleOpponentSlots,
  opponentSlotRefs,
  deckSystem,
}: {
  opponentName: string
  visibleOpponentSlots: boolean[]
  opponentSlotRefs: MutableRefObject<(HTMLDivElement | null)[]>
  deckSystem: DeckSystem
}) {
  return (
    <section className="live-arena__player-zone live-arena__villain" aria-label={opponentName}>
      <div className="live-arena__player-hand-wrap">
        <div className="hand-row" data-testid="opponent-hand-row">
          <div className="hand opponent-hand">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                ref={(el) => {
                  opponentSlotRefs.current[index] = el
                }}
                data-testid={`opponent-hand-slot-${index}`}
              >
                {visibleOpponentSlots[index] && (
                  <Card
                    card={{ id: `opp-${index}`, rank: '?', suit: '?' }}
                    faceDown={true}
                    cardSize="md"
                    deckSystem={deckSystem}
                    layoutId={undefined}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="live-arena__player-status" aria-hidden="true" />
    </section>
  )
}

// ---------------------------------------------------------------------------
// LiveHeroHand — live-arena__hero player-zone (player cards)
// ---------------------------------------------------------------------------

export type HeroCardAffordance = {
  isStagedFaceDown: boolean
  canPlayFaceUp: boolean
  canPlayFaceDown: boolean
  handAffordance: 'playable' | 'inactive'
}

export function LiveHeroHand({
  selection, previewDown,
  visibleHeroCards,
  faceDownMode,
  playOnHide,
  heroDealSlotsFaceDown,
  heroCardAffordances,
  heroCardHiddenForPlayMotionId,
  deckSystem,
  compactViewportActive,
  layoutMoveDurationS,
  manilhaRank,
  playerSlotRefs,
  submitHeroCardAction,
  handleHideCardChoice,
}: {
  selection: number | null
  previewDown: boolean
  visibleHeroCards: (SessionCard | null)[]
  faceDownMode: boolean
  playOnHide: boolean
  heroDealSlotsFaceDown: boolean[]
  heroCardAffordances: (HeroCardAffordance | null)[]
  heroCardHiddenForPlayMotionId: string | null
  deckSystem: DeckSystem
  compactViewportActive: boolean
  layoutMoveDurationS: number
  manilhaRank?: string | null
  playerSlotRefs: MutableRefObject<(HTMLDivElement | null)[]>
  submitHeroCardAction: (cardId: string, type: 'play_face_up' | 'play_face_down') => boolean | void
  handleHideCardChoice: (cardId: string) => void
}) {
  const t = useTranslations('Live.actions')
  return (
    <section className="live-arena__player-zone live-arena__hero" aria-label={t('yourHand')}>
      <div className="live-arena__player-hand-wrap">
        <div className="hand-row" data-testid="hero-hand-row" data-face-down-mode={faceDownMode || undefined}>
          <div className="hand player-hand" data-keyboard={selection != null || undefined}>
            {visibleHeroCards.map((card, index) => (
              <div
                key={card?.id ?? `empty-${index}`}
                className={card ? 'hand-slot has-card' : 'hand-slot is-empty'}
                ref={(el) => {
                  playerSlotRefs.current[index] = el
                }}
                data-hand-card={card?.id}
                data-selected={index === selection || undefined}
                data-preview-down={(index === selection && previewDown) || undefined}
                data-testid={`hero-hand-slot-${index}`}
              >
                {card && (() => {
                  const affordance = heroCardAffordances[index]
                  const hidden = affordance?.isStagedFaceDown
                  const label = faceDownMode && !playOnHide
                    ? hidden ? 'showCard' : 'hideCard'
                    : faceDownMode || hidden ? 'playHidden' : 'playCard'
                  if (heroCardHiddenForPlayMotionId === card.id) {
                    return null
                  }

                  return (
                    <Card
                      key={`${card.id}-${index}`}
                      card={card}
                      faceDown={(index === selection && previewDown) || heroDealSlotsFaceDown[index] || Boolean(affordance?.isStagedFaceDown)}
                      isHeroCard={true}
                      deckSystem={deckSystem}
                      cardSize={compactViewportActive ? 'sm' : undefined}
                      handAffordance={affordance?.handAffordance}
                      enableHoverLift={selection == null && affordance?.handAffordance === 'playable' && !compactViewportActive}
                      layoutId={getCardLayoutId(card.id)}
                      motionDurationS={layoutMoveDurationS}
                      manilhaRank={manilhaRank}
                      playLabel={t(label, { card: cardLabel(card, deckSystem) })}
                      onClick={(faceDownMode || hidden ? affordance?.canPlayFaceDown : affordance?.canPlayFaceUp)
                        ? () => submitHeroCardAction(card.id, faceDownMode || hidden ? 'play_face_down' : 'play_face_up')
                        : undefined}
                      onHide={affordance?.canPlayFaceDown
                        ? () => {
                            handleHideCardChoice(card.id)
                          }
                        : undefined}
                    />
                  )
                })()}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="live-arena__player-status" aria-hidden="true" />
    </section>
  )
}
