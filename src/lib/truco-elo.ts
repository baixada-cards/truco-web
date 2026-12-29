import { isFullGame, type Outcome, type ScorebookMatch, type ScorebookOpponent } from './scorebook.ts'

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

// The five bot anchors stay fixed. Use the same linear scale between Nico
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

// log(x (x+1) ... (x+n-1)). Sum the small terms directly. For long
// histories take the difference of two Stirling expansions above 10.
function rising(x: number, n: number) {
  let log = 0
  while (n > 0 && (x < 10 || n < 6)) {
    log += Math.log(x++)
    n--
  }
  if (n === 0) return log
  const y = x + n
  return log + (y - 0.5) * Math.log(y) - (x - 0.5) * Math.log(x) - n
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

// Rank opponents by the expected reduction in rating variance after
// one more match. For a binary outcome this is Cov(strength, win)^2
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

export function estimateElo(matches: readonly ScorebookMatch[]) {
  const games = eloRivals.map(rival => ({ ...rival, wins: 0, losses: 0 }))
  let count = 0
  let last: { opponent: ScorebookOpponent; outcome: Outcome; updatedAt: number; id: string } | undefined
  for (const match of matches) {
    if (!match.outcome || !isFullGame(match)) continue
    const rival = games.find(g => g.opponent === match.opponent)
    if (!rival) continue
    if (match.outcome === 'win') rival.wins++
    else rival.losses++
    count++
    if (!last || match.updatedAt > last.updatedAt ||
      (match.updatedAt === last.updatedAt && match.id > last.id)) {
      last = { opponent: rival.opponent, outcome: match.outcome, updatedAt: match.updatedAt, id: match.id }
    }
  }
  if (!last) return null

  const previous: number[] = []
  const logs = grid.map(({ logPrior, expected }) => {
    let log = logPrior
    let lastTerm = 0
    games.forEach(({ opponent, wins, losses }, i) => {
      if (!wins && !losses) return
      const a = concentration * expected[i]
      const b = concentration - a
      // Beta-binomial marginal likelihood, omitting factors independent of strength.
      log += rising(a, wins) + rising(b, losses)
      if (opponent === last.opponent) {
        lastTerm = Math.log(last.outcome === 'win' ? a + wins - 1 : b + losses - 1)
      }
    })
    previous.push(log - lastTerm)
    return log
  })
  const { median, low, high, weights, total } = quantiles(logs)
  const rating = display(median)
  const change = count > 1 ? rating - display(quantiles(previous).median) : null
  const byInformation = games.map(({ wins, losses, opponent }, index) => ({
    opponent, gain: information(index, wins, losses, weights, total),
  })).sort((a, b) => b.gain - a.gain)
  return {
    count, rating, low, high, change, games, lastOpponent: last.opponent, lastOutcome: last.outcome,
    suggestions: byInformation.map(entry => entry.opponent),
    // Keep the uncompressed median for calibration checks against new rivals.
    median,
  }
}
