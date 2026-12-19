import type { SessionPayload, SessionAction } from './session-api.ts'
import { classOf } from './study-link.ts'
import { rowSelfLossPP, viraChoices, type ChartRow } from './study-data.ts'

export type Band = { score: [number, number]; dealer: number; tc: number }
export type Spot = Band & { file: string; deep?: string }

export function matchesBand(a: Band, b: Band) {
  return a.tc === b.tc && a.score[a.dealer] === b.score[b.dealer] &&
    a.score[1 - a.dealer] === b.score[1 - b.dealer]
}

// Only the player's original holding and observations enter the lookup.
// Never read the opponent's down card, even from a replay that reveals it.
export function position(session: SessionPayload, raiseAt?: number) {
  const st = session.state.current_hand?.state
  const cards = session.playerView.hand?.hand
  if (!st || !cards) return
  const rank = st.turnup.rank
  const tc = viraChoices().find(v => v.rank === rank)?.tc
  if (tc === undefined) return
  const band: Band = { score: [st.score[0], st.score[1]], dealer: st.dealer, tc }
  const plays = [...st.completed_rounds.flatMap(round => round.plays), ...st.current_round.plays]
  const own = [...cards, ...plays.filter(p => p.player === session.humanPlayer).map(p => p.card)]
  if (own.length !== 3 || own.some(c => !c?.rank)) return
  const hand = own.map(c => classOf(c, rank)).sort((a,b) => b-a)
  const history = plays.map(p => p.visibility === 'down' && p.player !== session.humanPlayer
    ? 26 : p.card?.rank ? classOf(p.card, rank) + (p.visibility === 'down' ? 13 : 0) : -1)
  if (hand.includes(-1) || history.includes(-1)) return
  const eleven = (st.score[0] === 11) !== (st.score[1] === 11)
  if (eleven) {
    if (!st.pending_decision) history.unshift(33)
  } else if (st.hand_value > 1) {
    // At 10–10 the only effective raise is to three. Its location matters.
    if (st.hand_value !== 3 || raiseAt === undefined || raiseAt > plays.length) return
    history.splice(raiseAt, 0, 27, 31)
  }
  if (st.pending_raise) {
    if (st.pending_raise.to !== 3) return
    history.push(27)
  }
  return { band, hand, history, dealer: session.humanPlayer === st.dealer, playCount: plays.length }
}

export function actionCode(session: SessionPayload, action: SessionAction) {
  if ('card_id' in action) {
    const card = session.playerView.hand?.hand.find(c => c.id === action.card_id)
    const rank = session.state.current_hand?.state.turnup.rank
    if (!card || !rank) return
    return classOf(card, rank) + (action.type === 'play_face_down' ? 13 : 0)
  }
  if (action.type === 'raise') return action.to === 3 ? 27 : undefined
  if (action.type === 'concede_hand') return
  return { accept_raise: 31, fold: 32, accept_eleven: 33, fold_eleven: 34 }[action.type]
}

export function grade(row: ChartRow, code: number, threshold: number) {
  const choice = row.actions.find(a => a.c === code)
  if (!choice || !(row.w > 0) || row.actions.some(a =>
    !Number.isFinite(a.q) || Math.abs(a.q) > 1 || !Number.isFinite(a.p) || a.p < 0 || a.p > 1)) return
  if (Math.abs(row.actions.reduce((sum,a) => sum + a.p, 0) - 1) > 0.001 || rowSelfLossPP(row) > threshold) return
  // Actor-relative q = 2P(match win) - 1. Frequency is never an EV.
  const best = Math.max(...row.actions.map(a => a.q))
  return { loss: (best - choice.q) * 50, mixed: choice.p > 0 && choice.p < 1 }
}
