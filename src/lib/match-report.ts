import { finishAnalysis, readFrames, readScorebookMatch, saveMatchReport } from './offline-store.ts'
import { playbackFrames, replayHands } from './replay.ts'
import { replayDeal } from './replay-spot.ts'
import type { ScorebookMatch } from './scorebook.ts'
import { loadPolicy, localVega, release } from './vega/assets.ts'
import { equityRelease } from './vega/equity.ts'
import { gradeChoices } from './vega/match.ts'
import { reviewedArchive, summarize, type MatchReport } from './vega/performance.ts'

export type { ReviewedMove, MatchReport } from './vega/performance.ts'

function current(match: ScorebookMatch) {
  return match.report?.version === 1 && match.report.release === equityRelease ? match.report : undefined
}

function gradedArchive(archive: ScorebookMatch['analysis']) {
  return archive?.release === equityRelease && archive.hands.length > 0 &&
    archive.hands.every(h => h?.performanceData?.version === 1)
}

export function hasSavedGrades(match: ScorebookMatch) {
  return !!current(match) || gradedArchive(match.analysis)
}

export function canReview(match: ScorebookMatch) {
  return !!match.outcome && !match.drill && (hasSavedGrades(match) || (localVega && release === equityRelease))
}

async function compute(id: string): Promise<MatchReport> {
  const match = await readScorebookMatch(id)
  if (!match || !canReview(match)) throw Error('No completed match')
  const cached = current(match)
  if (cached) return { ...cached, archive: reviewedArchive(match.analysis, cached) }
  const archive = await finishAnalysis(id)
  const saved = archive?.release === equityRelease ? archive.hands : undefined
  if (saved && gradedArchive(archive)) {
    return { ...summarize(saved, match.behavior.actions), archive }
  }

  // Backfill on demand. Older games retain public playback, not necessarily
  // both holdings. Only load the viewer's page and leave deal luck untouched.
  const frames = playbackFrames(await readFrames(id), match.humanPlayer)
  const hands = replayHands(frames)
  const grades = []
  let aligned = saved?.length === hands.length
  for (const hand of hands) {
    const deal = replayDeal(frames, hand, match.humanPlayer)
    const prior = saved?.[grades.length]
    if (!prior || !deal || prior.vira !== deal.vira || prior.dealer !== deal.dealer ||
        prior.score[0] !== deal.score[deal.hero] || prior.score[1] !== deal.score[1-deal.hero]) aligned = false
    if (!deal?.choices.length) {
      grades.push(null)
      continue
    }
    const { score, dealer, hero, tc, cards } = deal
    const seat = Number(dealer === hero)
    const read = await loadPolicy({ score: [score[1-dealer],score[dealer]], seat, tc, cards: cards[seat] })
    grades.push(gradeChoices(deal, read))
  }
  const count = hands.reduce((n,h) => n + h.decisions.length, 0)
  const report = summarize(grades, Math.max(match.behavior.actions, count))
  if (aligned && saved) {
    report.regraded = grades.map((g,i) => ({
      cost: g?.cost ?? 0, graded: g?.graded ?? 0, decisions: Math.max(g?.decisions ?? 0, saved[i]!.decisions),
      conditional: g?.conditional, excluded: g?.excluded,
    }))
  }
  // A storage quota error shouldn't prevent reviewing an already graded match.
  await saveMatchReport(match, report).catch(() => undefined)
  return { ...report, archive: reviewedArchive(archive, report) }
}

const running = new Map<string, Promise<MatchReport>>()
export function reviewMatch(id: string) {
  const prior = running.get(id)
  if (prior) return prior
  const job = compute(id).finally(() => running.delete(id))
  running.set(id, job)
  return job
}
