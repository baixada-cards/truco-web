import { playerDraft } from './replay-spot.ts'
import type { Frame } from './scorebook.ts'

export type ReplayHand = { start: number; end: number; raises: number[]; decisions: number[]; fold: number[] }

export function replayHands(frames: readonly Frame[]) {
  const hands: ReplayHand[] = []
  frames.forEach((frame, i) => {
    const prev = frames[i - 1]
    // A finished hand keeps the final trick and updated score. The *next*
    // snapshot is the deal, even for a draw or the same turnup twice.
    if (!prev || (prev.inProgress === false && frame.inProgress) ||
      (prev.turnup && frame.turnup && (prev.turnup.rank !== frame.turnup.rank || prev.turnup.suit !== frame.turnup.suit)) ||
      (prev.rounds.length > frame.rounds.length && frame.inProgress !== false)) {
      hands.push({ start: i, end: i, raises: [], decisions: [], fold: [] })
    }
    const hand = hands[hands.length - 1]
    hand.end = i
    if (frame.action === 'raise' || frame.pendingRaise != null) hand.raises.push(i)
    if (frame.action === 'fold' || frame.action === 'fold_eleven' || frame.action === 'concede_hand') hand.fold.push(i)
    // Go to the position the player saw before choosing the action.
    if (frame.action && i > hand.start) hand.decisions.push(i - 1)
  })
  return hands
}

export function scoreChange(frame: Frame, previous?: Frame) {
  if (!previous) return
  for (const player of [0, 1] as const) {
    const points = frame.score[player] - previous.score[player]
    if (points > 0) return { player, points }
  }
}

export function replaySummary(frames: readonly Frame[], hero: 0 | 1) {
  const hands = replayHands(frames)
  const scores: [number, number][] = []
  let biggest = 0
  let deficit = 0
  let low: [number, number] | undefined
  frames.forEach((frame, i) => {
    const points = scoreChange(frame, frames[i - 1])?.points
    if (i && !points) return
    biggest = Math.max(biggest, points ?? 0)
    const us = frame.score[hero]
    const them = frame.score[hero === 0 ? 1 : 0]
    scores.push([us, them])
    if (them - us > deficit) {
      deficit = them - us
      low = [us, them]
    }
  })
  return { scores, biggest, comeback: deficit >= 3 ? low : undefined, hands: hands.length }
}

export function ledger(frames: readonly Frame[], hero: 0 | 1) {
  return replayHands(frames).map((hand, i) => {
    const end = frames[hand.end]
    const award = scoreChange(end, frames[hand.start])
    const swept = award && end.winners?.[0] === award.player && end.winners[1] === award.player
    const rivalFold = (end.action === 'raise' || (end as ReplayFrame).reply?.startsWith('fold')) && award?.player === hero && end.inProgress === false
    return {
      ...hand, number: i + 1, award, swept, rivalFold,
      score: [end.score[hero], end.score[hero === 0 ? 1 : 0]],
    }
  })
}

export type Decision = 'calls' | 'raised' | 'raiseAccept' | 'fold' | 'hidden'

export function decisionKind(frame: Frame): Decision | undefined {
  switch (frame.action) {
    case 'raise': return frame.raiseTo === 3 ? 'calls' : frame.raiseTo ? 'raised' : undefined
    case 'accept_raise': return 'raiseAccept'
    case 'fold': return 'fold'
    case 'play_face_down': return 'hidden'
  }
}

// An engine checkpoint includes every automatic reply up to the next human
// decision. Expand it for playback only. The stored revision remains the key
// for recovery and for links from older versions of Scorebook.
export type ReplayFrame = Frame & {
  reply?: 'accept' | 'fold' | 'raise' | 'accept_eleven' | 'fold_eleven'
  checkpoint?: number
  draft?: (number | null)[]
}

export function playbackFrames(saved: readonly Frame[], hero: 0 | 1) {
  const frames: ReplayFrame[] = []
  const rival = hero === 0 ? 1 : 0
  for (const hand of replayHands(saved)) {
    for (let i = hand.start; i <= hand.end; i++) {
      const f = saved[i]
      const first = i === hand.start
      const before = first ? undefined : saved[i - 1]
      const plays = f.rounds.flat()
      const from = before?.rounds.flat().length ?? 0
      const batch: ReplayFrame[] = []
      const opening = before?.score ?? (first && i ? saved[i - 1].score : f.score)
      const gate = (opening[0] === 11) !== (opening[1] === 11)
      const alreadyRaised = (f.stake ?? 1) > 1 && opening[0] !== 11 && opening[1] !== 11
      const startedMidHand = plays.some(p => p.player === hero) || alreadyRaised || f.raisedBy === hero
      if (first && f.study && !f.study.openingOnly && startedMidHand) {
        // A seeded drill begins in mid-hand. Its prior bets are absent
        // from the snapshots, so preserve the actual recorded position.
        frames.push({ ...f, checkpoint: i })
        continue
      }
      // Some older hosted entries have only a score. Do not invent a deal.
      if (first && f.turnup) {
        batch.push({
          turnup: f.turnup, dealer: f.dealer, rounds: [], winners: [], score: opening,
          draft: f.remaining ? undefined : playerDraft(f.study, hero),
          remaining: plays.some(p => p.player === hero) ? undefined : f.remaining,
          inProgress: true, stake: gate ? f.stake : f.pendingRaise ? 1 : f.stake,
          currentPlayer: gate ? (opening[0] === 11 ? 0 : 1) :
            plays[0]?.player ?? f.raisedBy ?? f.currentPlayer,
        })
      }
      // The engine can pause at eleven before the rival decides. In that
      // case the gate and the first card arrive in a later checkpoint.
      const deferred = i === hand.start + 1 && before?.currentPlayer === rival &&
        before.stake !== 3 && from === 0 && !f.action
      if (gate && opening[rival] === 11 && (batch.length || deferred) &&
          (plays.length || f.inProgress === false || f.currentPlayer === hero || f.stake === 3)) {
        const passed = f.inProgress === false && !plays.length
        batch.push({ ...(batch[0] ?? before!), reply: passed ? 'fold_eleven' : 'accept_eleven',
          stake: passed ? 1 : 3, currentPlayer: plays[0]?.player ?? f.currentPlayer })
      }
      const base = batch.at(-1) ?? before ?? f
      const table: ReplayFrame = {
        turnup: f.turnup, dealer: f.dealer, score: opening, inProgress: true,
        rounds: base.rounds, winners: base.winners, remaining: base.remaining, stake: base.stake,
      }
      if (f.action && !f.action.startsWith('play_')) {
        if (f.action === 'raise') {
          table.stake = before?.pendingRaise ?? table.stake
          batch.push({ ...table, action: f.action, raiseTo: f.raiseTo, pendingRaise: f.raiseTo,
            raisedBy: hero, currentPlayer: rival })
          if (f.raiseTo && f.stake === f.raiseTo && (!f.pendingRaise || plays.length > from)) {
            table.stake = f.raiseTo
            batch.push({ ...table, reply: 'accept', currentPlayer: plays[from]?.player ?? f.currentPlayer })
          } else if (f.inProgress === false && scoreChange(f, before)?.player === hero) {
            batch.push({ ...table, reply: 'fold' })
          }
        } else {
          if (f.action === 'accept_raise' || f.action === 'accept_eleven') table.stake = before?.pendingRaise ?? f.stake
          batch.push({ ...table, action: f.action, currentPlayer: plays[from]?.player ?? f.currentPlayer })
        }
      }
      for (let n = from; n < plays.length; n++) {
        const play = plays[n]
        if (play.player === hero) table.remaining = f.remaining
        const visible = plays.slice(0, n + 1)
        const rounds = Array.from({ length: Math.ceil(visible.length / 2) }, (_, r) => visible.slice(2*r, 2*r+2))
        batch.push({
          ...table, rounds, winners: f.winners?.slice(0, Math.floor(visible.length / 2)),
          currentPlayer: plays[n + 1]?.player ?? f.raisedBy ?? f.currentPlayer,
          action: play.player === hero && f.action?.startsWith('play_') ? f.action : undefined,
        })
      }
      if (f.pendingRaise && f.raisedBy !== hero) {
        batch.push({ ...f, reply: 'raise', action: undefined })
      }
      // Only the last event can carry the new score, final reveals or
      // terminal status. Preserve sparse legacy snapshots as recorded.
      const last = batch.pop()
      frames.push(...batch, { ...f, action: last ? last.action : f.action, reply: last?.reply, checkpoint: i })
    }
  }
  return frames
}

// Count the expanded events. The saved action and an automatic response
// can share one checkpoint, including a raise followed by a reraise.
export function replayStats(frames: readonly ReplayFrame[], hero: 0 | 1) {
  const counts = {
    won: [0, 0],
    raises: [0, 0],
    folds: [0, 0],
  }
  for (const { start, end } of replayHands(frames)) {
    const award = scoreChange(frames[end], frames[start])
    if (award) counts.won[award.player]++
  }
  // Score-only archives cannot establish action counts for either player.
  if (frames.some(f => !f.turnup)) return []
  for (const frame of frames) {
    const actor = frame.reply ? 1 - hero : hero
    const action = frame.reply ?? frame.action
    if (action === 'raise') counts.raises[actor]++
    if (action === 'fold' || action === 'fold_eleven' || action === 'concede_hand') counts.folds[actor]++
  }
  return (['won', 'raises', 'folds'] as const).map(key => ({
    key, us: counts[key][hero], them: counts[key][1 - hero],
  }))
}
