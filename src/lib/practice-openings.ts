import { localVega } from './vega/assets.ts'
export const validScore = (s:string) => /^(?:[0-9]|1[01])x(?:[0-9]|1[01])$/.test(s)
// Scores are always You × Vega, independent of who deals. Only offer
// openings with complete public coverage through the end of the match.
const otherScores = Array.from({ length: 11 }, (_, i) => 10 - i)
export const practiceOpenings = {
  tied: ['10x10', '11x11'],
  you: otherScores.map(n => '11x' + n),
  vega: otherScores.map(n => n + 'x11'),
}
export const defaultOpening = practiceOpenings.tied[0]
const allowed = new Set(Object.values(practiceOpenings).flat())

export function isPracticeOpening(value: unknown): value is string {
  return typeof value === 'string' && (allowed.has(value) || (localVega && validScore(value)))
}
