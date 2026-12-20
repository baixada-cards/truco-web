import type { DeckSystem } from './deck-system.ts'
import { normalizeStrengthSuit, rankLabel, suitMetaFor } from './strength-guide.ts'

// Shared card display utilities used by LiveCard.tsx and LiveGame.tsx.

export type CardDisplay = {
  id: string
  rank: string
  suit: string
  hidden?: boolean
}

export function suitGlyph(suit: string) {
  switch (suit) {
    case 'SPADES': return '♠'
    case 'HEARTS': return '♥'
    case 'DIAMONDS': return '♦'
    case 'CLUBS': return '♣'
    default: return suit
  }
}

export function cardLabel(card: Pick<CardDisplay, 'rank' | 'suit'>, deck: DeckSystem) {
  const suit = normalizeStrengthSuit(card.suit)
  return rankLabel(card.rank, deck) + (suit ? suitMetaFor(deck, suit).glyph : suitGlyph(card.suit))
}
