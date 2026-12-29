import { isFullGame, type ScorebookMatch, type ScorebookOpponent } from './scorebook.ts'

// Dec 2026, bot core 35ae24e. Equal-pair Bradley–Terry fit to 68,000
// seat-swapped games from 0–0 (2,000 per Vega pairing, 10,000 otherwise).
// Stretch the display AND the logistic divisor so the odds stay unchanged.
const calibration = { simple: 1361.83, zeca: 1466.86, lucia: 1541.22, bento: 1544.15, solver: 1585.94 }
const scale = 1600 / (calibration.solver - calibration.simple)
const slope = Math.log(10) / (400 * scale)
export const eloRivals = Object.entries(calibration).map(([opponent, raw]) => ({
  opponent: opponent as ScorebookOpponent,
  rating: Math.round(800 + (raw - calibration.simple) * scale),
}))

export const maxElo = 3200

export function estimateElo(matches: readonly ScorebookMatch[]) {
  const games = eloRivals.map(rival => ({ ...rival, count: 0 }))
  let count = 0
  let wins = 0
  for (const match of matches) {
    if (!match.outcome || !isFullGame(match)) continue
    const rival = games.find(g => g.opponent === match.opponent)
    if (!rival) continue
    rival.count++
    count++
    if (match.outcome === 'win') wins++
  }
  if (!count) return null

  // A broad normal prior (1500 ± 600) keeps sweeps finite. Integrate on
  // the displayed scale. Only total wins and opponent counts affect the
  // slope of the log likelihood, so this cost is independent of history size.
  const logWeights = Array.from({ length: maxElo + 1 }, (_, rating) => {
    let log = -0.5 * ((rating - 1500) / 600) ** 2 + wins * slope * rating
    for (const game of games) {
      log -= game.count * Math.log1p(Math.exp(slope * (rating - game.rating)))
    }
    return log
  })
  const peak = Math.max(...logWeights)
  const weights = logWeights.map(log => Math.exp(log - peak))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  function quantile(p: number) {
    let remaining = total * p
    return weights.findIndex(weight => (remaining -= weight) <= 0)
  }
  return { count, rating: quantile(0.5), low: quantile(0.025), high: quantile(0.975) }
}
