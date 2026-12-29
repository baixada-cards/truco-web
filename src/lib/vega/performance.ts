import type { HandEntry } from '../hand-history.ts'
import type { Position } from '../practice-page.ts'
import { walkLine } from '../study-data.ts'
import { equityRelease } from './equity.ts'
import type { EquityHand, Exclusion, MatchAnalysis } from './match.ts'

export type ReviewedMove = {
  hand: number
  number: number
  cost: number // percentage points
  bestWin?: number // match win probability, absent in older reviews
  code: number
  alternatives: number[]
  spot: HandEntry
  conditional: boolean
  proof?: { offPath: boolean }
}
export type PerformanceData = {
  version: 1
  penalty: number
  baseline: number
  compared: number
  moves: Omit<ReviewedMove, 'hand'>[]
}
type Gap = Exclusion['reason'] | 'incompleteHistory' | 'noBenchmark'
export type MatchReport = {
  gaps?: { reason: Gap; count: number }[]
  version: 1
  release: string
  decisions: number
  graded: number
  compared: number
  performance?: number
  moves: ReviewedMove[]
  // Archived deals retain their original probabilities. Overlay the new
  // per-hand grades only for a replay aligned with that exact archive.
  regraded?: Pick<EquityHand, 'cost' | 'graded' | 'decisions' | 'conditional' | 'excluded'>[]
  archive?: MatchAnalysis
}

// Price three simple plans at the same observation as the player. The
// random plan samples distinct ranks, so interchangeable cards count once.
export function comparison(point: Position, cost: (code: number) => number | undefined) {
  const { stage, steps, toAct } = walkLine(point.history, point.band)
  if (toAct !== (point.dealer ? point.band.dealer : 1 - point.band.dealer)) return
  const left = [...point.hand]
  for (const step of steps) {
    if (step.kind !== 'play' || step.seat !== toAct) continue
    const index = left.indexOf(step.code % 13)
    if (index < 0 || step.code === 26) return
    left.splice(index, 1)
  }
  const codes = stage.kind === 'eleven' ? [33, 34] :
    stage.kind === 'raise-answer' ? [31] : [...new Set(left)].sort((a,b) => a-b)
  if (!codes.length) return
  const penalties: number[] = []
  for (const code of codes) {
    const loss = cost(code)
    if (loss === undefined || !Number.isFinite(loss) || loss < 0) return
    penalties.push(Math.log1p(loss))
  }
  const high = stage.kind === 'eleven' ? penalties[0] : penalties[penalties.length-1]
  return (penalties[0] + high + penalties.reduce((s,p) => s+p,0) / penalties.length) / 3
}

type Hand = { excluded?: Exclusion[]; graded: number; decisions: number; performanceData?: PerformanceData }

export function summarize(hands: readonly (Hand | null)[], recorded = 0): MatchReport {
  const moves: ReviewedMove[] = []
  const gaps = new Map<Gap, number>()
  let penalty = 0, baseline = 0, compared = 0, decisions = 0, graded = 0
  hands.forEach((hand, index) => {
    decisions += hand?.decisions ?? 0
    const data = hand?.performanceData
    if (!hand || data?.version !== 1) return
    for (const {reason} of hand.excluded ?? []) gaps.set(reason, (gaps.get(reason) ?? 0) + 1)
    graded += hand.graded
    compared += data.compared
    penalty += data.penalty
    baseline += data.baseline
    for (const move of data.moves) moves.push({ ...move, hand: index + 1 })
  })
  const total = Math.max(recorded, decisions)
  const unknown = total - graded - [...gaps.values()].reduce((a,b) => a+b, 0)
  if (unknown > 0) gaps.set('incompleteHistory', unknown)
  if (graded > compared) gaps.set('noBenchmark', graded - compared)
  moves.sort((a,b) => b.cost - a.cost)
  // Aggregate before normalizing. A forced hand contributes no free credit.
  return { version: 1, release: equityRelease, decisions: total, graded, compared, moves,
    gaps: [...gaps].map(([reason,count]) => ({ reason, count })).sort((a,b) => b.count-a.count),
    performance: baseline > 0 ? 100 * (1 - penalty / baseline) : undefined }
}

export function reviewedArchive(archive?: MatchAnalysis, report?: MatchReport): MatchAnalysis | undefined {
  const grades = report?.regraded
  if (!archive || !grades || report?.release !== archive.release ||
    report.version !== 1 || grades.length !== archive.hands.length) return archive
  return { release: archive.release, hands: archive.hands.map((h,i) => h && { ...h, ...grades[i] }) }
}
