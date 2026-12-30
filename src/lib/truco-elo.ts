import { isFullGame, type ScorebookMatch, type ScorebookOpponent } from './scorebook.ts'

// Dec 2026, bot core 35ae24e and Vega v3 29bea4f9. Equal-pair Bradley–Terry fit to 68,000
// seat-swapped games from 0–0 (2,000 per Vega pairing, 10,000 otherwise).
// Stretch the display AND the logistic divisor so the odds stay unchanged.
const calibration = { simple: 1358.37, zeca: 1467.37, lucia: 1540.85, bento: 1544.61, solver: 1588.79 }
const scale = 1600 / (calibration.solver - calibration.simple)
const slope = Math.log(10) / (400 * scale)
export const eloRivals = Object.entries(calibration).map(([opponent, raw]) => ({
  opponent: opponent as ScorebookOpponent,
  rating: Math.round(800 + (raw - calibration.simple) * scale),
}))

// Keep the endpoints fixed. Use the same linear scale between Nico
// and Vega. Beyond them, compress only for display. Limiting inference to
// 0..3200 would imply that even the weakest player beats Nico 34% of the time.
export const maxElo = 3200
function display(rating: number) {
  if (rating < 800) return Math.round(800 * Math.exp((rating - 800) / 800))
  if (rating > 2400) return maxElo - Math.round(800 * Math.exp((2400 - rating) / 800))
  return Math.round(rating)
}

// One latent win probability per rival. At evenly matched strength,
// Beta(32,32) allows about 6 percentage points of matchup variation.
// This is a modelling choice, close to the error when holding a bot
// pairing out of the calibration. It isn't a measured human distribution.
const concentration = 64
const step = 20
const grid = Array.from({ length: 1501 }, (_, i) => {
  const rating = 1500 + (i - 750) * step
  const z = (rating - 1500) / 600
  // Logistic prior centered at 1500, with scale 600. Its longer tails
  // allow a weak player to be well below Nico on the latent scale.
  const prior = 1 / Math.cosh(z / 2) ** 2
  const expected = eloRivals.map(r => 1 / (1 + Math.exp(slope * (r.rating - rating))))
  return { rating, logPrior: Math.log(prior), expected }
})

// Fractional counts use log Gamma(x+n) − log Gamma(x). Shift both
// arguments above 10 before applying the Stirling correction.
function rising(x: number, n: number) {
  if (n === 0) return 0
  let log = 0
  while (x < 10) {
    log -= Math.log1p(n / x)
    x++
  }
  const y = x + n
  return log + (y - 0.5) * Math.log1p(n / x) + n * Math.log(x) - n
    + (1/y - 1/x)/12 - (1/y**3 - 1/x**3)/360
}

function quantiles(logs: number[]) {
  const peak = Math.max(...logs)
  const weights = logs.map(w => Math.exp(w - peak))
  const total = weights.reduce((a, b) => a + b, 0)
  function quantile(p: number) {
    let left = total * p
    for (let i = 0; i < weights.length; i++) {
      if (left <= weights[i]) return grid[i].rating + step * (left / weights[i] - 0.5)
      left -= weights[i]
    }
    return grid[grid.length - 1].rating
  }
  return { median: quantile(0.5), low: display(quantile(0.025)), high: display(quantile(0.975)), weights, total }
}

// Rank opponents by estimated reduction in rating variance for
// one more match at current weights. This is Cov(strength, win)^2
// divided by Var(win). Repeated games reveal less about other matchups.
function information(index: number, wins: number, losses: number, weights: number[], total: number) {
  let mean = 0
  let win = 0
  let product = 0
  for (let i = 0; i < grid.length; i++) {
    const { rating, expected } = grid[i]
    const p = (concentration * expected[index] + wins) / (concentration + wins + losses)
    const mass = weights[i] / total
    mean += mass * rating
    win += mass * p
    product += mass * rating * p
  }
  return (product - mean * win) ** 2 / (win * (1 - win))
}

// Age by completed rated matches. Time away from the game has no effect.
const halfLife = 80
const discount = 2 ** (-1 / halfLife)
type RecordCounts = { wins: number; losses: number }

// Scale the weighted observations to their effective sample size.
// For geometric weights, sum(w) / sum(w²) = (1 + d) / (1 + d^n).
function effectiveCounts(counts: RecordCounts[], n: number) {
  const factor = (1 + discount) / (1 + discount ** n)
  return counts.map(({ wins, losses }) => ({ wins: wins * factor, losses: losses * factor }))
}

function posterior(counts: RecordCounts[]) {
  return quantiles(grid.map(({ logPrior, expected }) => {
    let log = logPrior
    counts.forEach(({ wins, losses }, i) => {
      if (!wins && !losses) return
      const a = concentration * expected[i]
      // Integrate the recency-weighted likelihood over this rival’s win rate.
      // The denominator is constant across candidate ratings.
      log += rising(a, wins) + rising(concentration - a, losses)
    })
    return log
  }))
}

export function estimateElo(matches: readonly ScorebookMatch[]) {
  const games = eloRivals.map(rival => ({ ...rival, wins: 0, losses: 0 }))
  const rated = matches.filter(m => m.outcome && isFullGame(m) && games.some(g => g.opponent === m.opponent))
    .sort((a, b) => a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const count = rated.length
  const last = rated[count - 1]
  if (!last?.outcome || !last.opponent) return null

  // Keep lifetime records exact. Reconstruct the previous estimate with
  // its original weights so the change agrees with the last screen.
  const counts = games.map(() => ({ wins: 0, losses: 0 }))
  const ratingAt = (n: number) => display(posterior(effectiveCounts(counts, n)).median)
  let previous: number | null = null
  let twentyAgo: number | null = null
  for (const [index, match] of rated.entries()) {
    if (index === count - 1 && index > 0) previous = ratingAt(index)
    if (index === count - 20 && index > 0) twentyAgo = ratingAt(index)
    for (const c of counts) {
      c.wins *= discount
      c.losses *= discount
    }
    const i = games.findIndex(g => g.opponent === match.opponent)
    const key = match.outcome === 'win' ? 'wins' : 'losses'
    games[i][key]++
    counts[i][key]++
  }
  const weighted = effectiveCounts(counts, count)
  const { median, low, high, weights, total } = posterior(weighted)
  const rating = display(median)
  const change = previous === null ? null : rating - previous
  const byInformation = weighted.map(({ wins, losses }, index) => ({
    opponent: games[index].opponent, gain: information(index, wins, losses, weights, total),
  })).sort((a, b) => b.gain - a.gain)
  return {
    count, rating, low, high, change, twentyAgo, games, lastOpponent: last.opponent, lastOutcome: last.outcome,
    suggestions: byInformation.map(entry => entry.opponent),
    median,
  }
}
