import { recording } from './hand-history.ts'
import { reviewSpot } from './learn.ts'
import { validScore } from './practice-openings.ts'
import type { ScorebookMatch } from './scorebook.ts'
import { walkLine } from './study-data.ts'
import { checkedSetup, fromLab, type Setup } from './vega/setup.ts'
import { summarize } from './vega/performance.ts'

export type Mistake = { setup: Setup; cards: string[]; moves: number }

export function mistakeKey({ score, drill }: Setup) {
  return JSON.stringify([score, drill.dealer, drill.vira, drill.range, drill.history ?? ''])
}

export function cachedReview(match: ScorebookMatch, version: string) {
  if (match.report?.version === 1 && match.report.release === version) return match.report
  const { analysis } = match
  if (analysis?.release === version && analysis.hands.length &&
    analysis.hands.every(hand => hand?.performanceData?.version === 1)) return summarize(analysis.hands)
}

// Keep the information available at the decision. A final frame may show
// both hands, but its cards and the action chosen never enter this queue.
export function practiceMistakes(matches: readonly ScorebookMatch[], version: string) {
  const candidates: { text: string; cost: number }[] = []
  for (const match of matches) {
    const report = cachedReview(match, version)
    if (report) {
      for (const move of report.moves) {
        if (!move.conditional && !move.proof?.offPath && move.cost >= 1 && Number.isFinite(move.cost))
          candidates.push({ text: move.spot.text, cost: move.cost })
      }
      continue
    }
    if (!match.practice || match.opponentVersion !== version) continue
    for (const hand of match.reviews ?? []) {
      if (hand.gradeVersion !== 1) continue
      for (const item of hand.decisions) {
        const { analysis, point, translation } = item
        if (translation || item.proof?.offPath || !point || typeof analysis === 'string' ||
          (analysis.kind !== 'loss' && analysis.kind !== 'recovered') ||
          !Number.isFinite(analysis.loss) || analysis.loss < 1) continue
        if ((item.recovered?.release ?? item.evidence?.release) !== version) continue
        const text = reviewSpot(point, true, true)
        if (text) candidates.push({ text, cost: analysis.loss })
      }
    }
  }
  const queue = new Map<string, Mistake>()
  for (const { text } of candidates.sort((a, b) => b.cost - a.cost)) {
    const setup = fromLab(text)
    if (!setup || !validScore(setup.score)) continue
    const key = mistakeKey(setup)
    if (queue.has(key)) continue
    const entry = recording(text)
    if (!entry || entry.ranks.length !== 3 || entry.ranks.includes('?')) continue
    const replay = checkedSetup(setup)
    if (!replay) continue
    const score = setup.score.split('x').map(Number) as [number, number]
    const { toAct, steps } = walkLine(replay.line, { score, dealer: setup.drill.dealer })
    if (toAct !== 0 || steps.some(s => s.seat === 1 && s.code >= 13 && s.code < 26)) continue
    queue.set(key, { setup, cards: entry.ranks, moves: steps.length })
  }
  return [...queue.values()]
}
