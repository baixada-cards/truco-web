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
    const rivalFold = end.action === 'raise' && award?.player === hero && end.inProgress === false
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
