import { reviewedArchive } from './vega/performance.ts'
import { totals } from './vega/match.ts'
import type { Drill } from './practice-drill.ts'
import { decisionCost, type PracticeHand } from './practice-review.ts'
import type { BotProfile, SessionAction, SessionPayload, TurnupCard } from './session-api.ts'

export const personaOpponents = ['simple', 'bento', 'zeca', 'lucia', 'helena'] as const
export const scorebookOpponents = [...personaOpponents, 'solver'] as const
export type ScorebookOpponent = typeof scorebookOpponents[number]
export type Outcome = 'win' | 'loss'
export type Behavior = { actions: number; trucoCalls: number; raises: number; accepted: number; folded: number; hiddenPlays: number; cardsPlayed: number }
export type ScorebookMatch = {
  version: 1
  id: string
  opponent: ScorebookOpponent | null
  practice?: boolean
  drill?: Drill & { complete: boolean }
  previousDeal?: string
  reviews?: PracticeHand[]
  report?: import('./vega/performance.ts').MatchReport
  analysis?: import('./vega/match.ts').MatchAnalysis
  opponentVersion: string | null
  botKind: SessionPayload['botKind']
  botProfile: BotProfile | null
  humanPlayer: 0 | 1
  source: 'local' | 'hosted'
  score: [number, number]
  outcome: Outcome | null
  updatedAt: number
  frameCount: number
  behavior: Behavior
}

export type ReplayPlay = { player: 0 | 1; visibility: 'up' | 'down'; card?: TurnupCard }
export type Frame = {
  // Lab notation contains only the player's abstract ranks and public actions.
  study?: import('./hand-history.ts').HandEntry
  score: SessionPayload['publicView']['score']
  rounds: ReplayPlay[][]
  stake?: number
  turnup?: TurnupCard
  dealer?: 0 | 1
  remaining?: TurnupCard[]
  winners?: (0 | 1 | null)[]
  pendingRaise?: number
  raisedBy?: 0 | 1
  raiseTo?: number
  currentPlayer?: 0 | 1 | null
  inProgress?: boolean
  action?: SessionAction['type']
}

export function emptyBehavior(): Behavior {
  return { actions: 0, trucoCalls: 0, raises: 0, accepted: 0, folded: 0, hiddenPlays: 0, cardsPlayed: 0 }
}

export function countAction(previous: Behavior, action?: SessionAction): Behavior {
  if (!action) return previous
  const result = { ...previous, actions: previous.actions + 1 }
  switch (action.type) {
    case 'raise':
      if (action.to === 3) result.trucoCalls++
      result.raises++
      break
    case 'accept_raise': result.accepted++; break
    case 'fold': result.folded++; break
    case 'play_face_down': result.hiddenPlays++; result.cardsPlayed++; break
    case 'play_face_up': result.cardsPlayed++; break
  }
  return result
}

export function scorebookOpponent(kind: string | null): ScorebookOpponent | null {
  if ((scorebookOpponents as readonly string[]).includes(kind ?? '')) return kind as ScorebookOpponent
  return null
}

// Hosted snapshots always use the public table, even if the transport includes engine state.
export function visibleFrame(session: SessionPayload, action?: SessionAction): Frame {
  return tableFrame(session, action, false)
}

function tableFrame(session: SessionPayload, action: SessionAction | undefined, reveal: boolean): Frame {
  const hand = session.state.current_hand?.state
  const rounds = hand ? [...hand.completed_rounds, hand.current_round] : []
  return {
    score: { ...session.publicView.score },
    stake: hand?.hand_value,
    turnup: hand?.turnup ? { rank: hand.turnup.rank, suit: hand.turnup.suit } : undefined,
    rounds: rounds.map(round => round.plays.map(({ player, visibility, card }) => ({
      player, visibility, card: (visibility === 'up' || reveal) && card ? { rank: card.rank, suit: card.suit } : undefined,
    }))).filter(plays => plays.length),
    dealer: hand?.dealer,
    winners: hand?.completed_rounds.map(round => round.winner),
    pendingRaise: session.publicView.hand?.pending_raise?.to,
    raisedBy: session.publicView.hand?.pending_raise?.raised_by,
    raiseTo: action?.type === 'raise' ? action.to : undefined,
    currentPlayer: session.publicView.current_player,
    inProgress: session.publicView.hand_in_progress,
    action: action?.type,
  }
}

// Only the offline save already holds the player's private hand. Never copy
// it from a hosted game or reconstruct it from cards played later.
export function localFrame(session: SessionPayload, action?: SessionAction): Frame {
  // Only the final snapshot can disclose face-down plays. A player can
  // still resume an unfinished hand from the Scorebook.
  const frame = tableFrame(session, action, !session.observation && session.publicView.hand_in_progress === false)
  if (session.playerView.player === session.humanPlayer) {
    frame.remaining = session.playerView.hand?.hand.map(({ rank, suit }) => ({ rank, suit }))
  }
  return frame
}

export function makeScorebookMatch(session: SessionPayload, source: ScorebookMatch['source'], updatedAt: number,
  frameCount: number, previous?: ScorebookMatch, action?: SessionAction): ScorebookMatch {
  const { matchId, botKind, botProfile, humanPlayer, botPlayer, publicView } = session
  return {
    ...(previous?.previousDeal && { previousDeal: previous.previousDeal }),
    ...(previous?.reviews && { reviews: previous.reviews }),
    version: 1, id: matchId, source, botKind, botProfile, humanPlayer, updatedAt, frameCount,
    opponent: scorebookOpponent(botKind),
    opponentVersion: previous?.opponentVersion ?? (scorebookOpponent(botKind) ? '1' : null),
    score: [publicView.score[humanPlayer], publicView.score[botPlayer]],
    outcome: publicView.winner == null ? null : publicView.winner === humanPlayer ? 'win' : 'loss',
    behavior: countAction(previous?.behavior ?? emptyBehavior(), action),
  }
}

export type OpponentSummary = {
  adjusted?: {
    count:number; raw:number; rate:number; luck:number
    cost:number; graded:number; decisions:number; conditional:number
  }
  wins: number
  losses: number
  winRate: number | null
  lastFive: Outcome[]
  currentStreak: { outcome: Outcome; count: number } | null
  bestWinStreak: number
  rolling: { match: number; rate: number }[]
  behavior: Behavior
}

export type ScorebookSummary = {
  practice: OpponentSummary
  drills: { completed: number; rated: number; losses: number }
  overall: OpponentSummary
  opponents: Record<ScorebookOpponent, OpponentSummary>
}

// Rolling ten-match win rate. Finished matches determine both streaks and rates.
export function summarizeMatches(matches: readonly ScorebookMatch[]): OpponentSummary {
  const ordered = [...matches].sort((a, b) => a.updatedAt - b.updatedAt || a.id.localeCompare(b.id))
  const outcomes = ordered.flatMap(match => match.outcome ? [match.outcome] : [])
  const analyzed = ordered.flatMap(match => {
    const report = match.outcome && !match.drill && totals(reviewedArchive(match.analysis, match.report))
    return report ? [{ won: Number(match.outcome === 'win'), ...report }] : []
  })
  const count = analyzed.length
  const sum = (key: 'won'|'luck'|'cost'|'graded'|'decisions'|'conditional') =>
    analyzed.reduce((total, match) => total + match[key], 0)
  const raw = count ? sum('won') / count : 0
  const luck = count ? sum('luck') / count : 0
  const wins = outcomes.filter(outcome => outcome === 'win').length
  let streakOutcome: Outcome | undefined
  let streakCount = 0
  let bestWinStreak = 0
  for (const outcome of outcomes) {
    streakCount = streakOutcome === outcome ? streakCount + 1 : 1
    streakOutcome = outcome
    if (outcome === 'win') bestWinStreak = Math.max(bestWinStreak, streakCount)
  }
  const currentStreak = streakOutcome ? { outcome: streakOutcome, count: streakCount } : null
  const behavior = emptyBehavior()
  for (const match of ordered) {
    for (const key of Object.keys(behavior) as (keyof Behavior)[]) behavior[key] += match.behavior[key]
  }
  return {
    adjusted: count ? {
      count, raw, luck, rate: raw - luck, cost: sum('cost'),
      graded: sum('graded'), decisions: sum('decisions'), conditional: sum('conditional'),
    } : undefined,
    wins, losses: outcomes.length - wins, winRate: outcomes.length ? wins / outcomes.length : null,
    lastFive: outcomes.slice(-5), currentStreak, bestWinStreak, behavior,
    rolling: outcomes.map((_, index) => {
      const window = outcomes.slice(Math.max(0, index - 9), index + 1)
      return { match: index + 1, rate: window.filter(outcome => outcome === 'win').length / window.length }
    }),
  }
}

// The hosted Vega challenge started at 10–10. Local Play starts at 0–0.
export function isFullGame(match: ScorebookMatch) {
  return !match.practice && !match.drill && !!match.opponent &&
    (match.opponent !== 'solver' || match.source === 'local')
}

export function summarizeScorebook(matches: readonly ScorebookMatch[]): ScorebookSummary {
  const competitive = matches.filter(match => !match.practice)
  const fullGames = competitive.filter(isFullGame)
  const opponents = Object.fromEntries(scorebookOpponents.map(opponent => [
    opponent, summarizeMatches(competitive.filter(match => match.opponent === opponent)),
  ])) as ScorebookSummary['opponents']
  const completed = matches.filter(match => match.drill?.complete)
  const ratings = completed.flatMap(m => m.reviews ?? []).flatMap(h => h.decisions)
    .map(d => decisionCost(d.analysis)).filter(cost => cost !== undefined)
  return {
    overall: summarizeMatches(fullGames), opponents,
    practice: summarizeMatches(matches.filter(match => match.practice && !match.drill)),
    drills: { completed: completed.length, rated: ratings.length, losses: ratings.filter(cost => cost > 0).length },
  }
}
