import { grade, type PracticeGrade } from './learn.ts'
import type { SessionAction } from './session-api.ts'
import { practiceRelease } from './practice-source.ts'
import { readPacket, type Evidence, type Position } from './practice-page.ts'

type Estimate = (PracticeGrade & { frequency: number; win: number })
  | { kind: 'conditional'; loss: number; win: number }
  | { kind: 'recovered'; loss: number; win: number }
export type Decision = {
  id: number
  action: SessionAction['type']
  card?: string
  trick: number
  analysis: Estimate | 'tinyReach' | 'conflict' | 'rare' | 'translated' | 'offPath' | 'policy' | 'strategyMix' | 'outside' | 'even' | 'missing' | 'pending' | 'forced' | 'uncertain' | 'unavailable'
  recovered?: { actions: { c: number; win: number }[]; release: string }
  proof?: { offPath: boolean }
  referenceFrequency?: number
  translation?: import('./vega/reader.mjs').Translation
  spot?: string
  code?: number
  point?: Position
  evidence?: Evidence
  packetRelease?: string
}

export type PracticeHand = {
  version: 1
  gradeVersion?: 1
  id: string
  score: [number, number]
  decisions: Decision[]
}

export function evaluate(item: Decision, evidence: Evidence | null): Decision {
  const code = item.code
  const choice = evidence?.row.actions.find(a => a.c === code)
  if (!evidence || !choice || code === undefined) return { ...item, analysis: 'missing' }
  const value = grade(evidence.row, code, evidence.threshold, evidence.residue)
  return { ...item, evidence, analysis: !value ? 'uncertain' : {
    ...value, frequency: choice.p, win: (1 + choice.q) * 50,
  } }
}

// Percentage points. An unpriced decision must never silently become zero.
export function decisionCost(analysis: Decision['analysis']) {
  if (typeof analysis === 'string') return analysis === 'even' || analysis === 'rare' ? 0 : undefined
  return 'loss' in analysis ? analysis.loss : 0
}

export function focusDecision(decisions: Decision[]) {
  let index = 0
  let highest = -1
  decisions.forEach(({ analysis }, i) => {
    const cost = decisionCost(analysis)
    if (cost !== undefined && cost > highest) {
      index = i
      highest = cost
    }
  })
  return index
}

// Never regrade a saved decision against a later release.
export async function retryComparison(item: Decision, change: (next: Decision) => void) {
  const { point } = item
  if (!point || item.analysis !== 'unavailable' || item.packetRelease !== practiceRelease) return
  change({ ...item, analysis: 'pending' })
  try {
    change(evaluate(item, await readPacket(point)))
  } catch {
    change(item)
  }
}
