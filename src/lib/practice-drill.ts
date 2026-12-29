import { classCopies, draftMatchesHand, viraChoices, type HandDraft } from './study-data.ts'
import { cardToken, resolveDraftSlots, tokenizeCards } from './study-string.ts'

export type Drill = { vira: string; dealer: 0 | 1; range: string; history?: string; mistakes?: true }
export const allHands = '? ? ?'
export const maxPatterns = 32
export const maxRangeLength = 512
export const turnups = viraChoices()

export function isDrill(value: unknown): value is Drill {
  if (!value || typeof value !== 'object') return false
  const { vira, dealer, range, history, mistakes } = value as Partial<Drill>
  return (mistakes === undefined || mistakes === true) &&
    (history === undefined || (typeof history === 'string' && history.length <= 128)) && (dealer === 0 || dealer === 1) && typeof vira === 'string' &&
    typeof range === 'string' && parseRange(range, vira) !== null
}

// Slots have the same strongest-to-weakest meaning as a Lab draft.
// A union is tested once per holding, so overlap never adds extra weight.
export function parseRange(input: string, vira: string): HandDraft[] | null {
  const tc = turnups.find(v => v.rank === vira)?.tc
  if (tc === undefined || input.length > maxRangeLength) return null
  const parts = input.split('|')
  if (parts.length > maxPatterns) return null
  try {
    return parts.map(part => {
      const tokens = tokenizeCards(part.trim(), 'hand')
      if (tokens.length !== 3) throw Error('Three slots required')
      return resolveDraftSlots(tokens, tc, vira)
    })
  } catch { return null }
}

export function formatRange(patterns: HandDraft[], vira: string) {
  const tc = turnups.find(v => v.rank === vira)!.tc
  return patterns.map(pattern => pattern.map(c => c === null ? '?' : cardToken(c, tc, vira)).join(' ')).join(' | ')
}

type Holding = { hand: number[]; copies: number }
const pools = new Map<number, Holding[]>()

// For each vira there are C(39,3) equally likely physical hands. Tally
// combinations of distinct cards, including the three copies of the vira.
export function holdings(tc: number) {
  const cached = pools.get(tc)
  if (cached) return cached
  const deck = Array.from({ length: 13 }, (_, c) =>
    Array<number>(classCopies(c) - Number(c === tc)).fill(c)).flat()
  const groups = new Map<number, Holding>()
  for (let a = 2; a < deck.length; a++) for (let b = 1; b < a; b++) for (let c = 0; c < b; c++) {
    const key = (deck[a] * 13 + deck[b]) * 13 + deck[c]
    const group = groups.get(key)
    if (group) group.copies++
    else groups.set(key, { hand: [deck[a], deck[b], deck[c]], copies: 1 })
  }
  const result = Array.from(groups.values())
  pools.set(tc, result)
  return result
}

export function matchingHands(tc: number, patterns: HandDraft[]) {
  const choices = holdings(tc).filter(({ hand }) => patterns.some(pattern => draftMatchesHand(pattern, hand)))
  return { choices, count: choices.reduce((sum, h) => sum + h.copies, 0) }
}

export function sampleHand(drill: Drill, draw: (count: number) => number) {
  const tc = turnups.find(v => v.rank === drill.vira)!.tc
  const { choices, count } = matchingHands(tc, parseRange(drill.range, drill.vira)!)
  let n = draw(count)
  for (const { hand, copies } of choices) {
    if (n < copies) return hand
    n -= copies
  }
  throw Error('Invalid hand draw')
}
