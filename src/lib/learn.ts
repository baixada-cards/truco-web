import type { SessionPayload, SessionAction } from './session-api.ts'
import { serializeStudyString } from './study-string.ts'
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
  if (session.observation) return { band, hand, history: [...session.observation.line], vira: rank,
    dealer: session.humanPlayer === st.dealer, playCount: plays.length }
  const eleven = (st.score[0] === 11) !== (st.score[1] === 11)
  if (eleven) {
    if (!st.pending_decision) history.unshift(33)
  } else if (st.score[0] !== 11 && st.hand_value > 1) {
    // At 11–11 the stake starts at three, without a raise or acceptance.
    // At 10–10 the only effective raise is to three. Its location matters.
    if (st.hand_value !== 3 || raiseAt === undefined || raiseAt > plays.length) return
    history.splice(raiseAt, 0, 27, 31)
  }
  if (st.pending_raise) {
    if (st.pending_raise.to !== 3) return
    history.push(27)
  }
  return { band, hand, history, vira: rank, dealer: session.humanPlayer === st.dealer, playCount: plays.length }
}

export function actionCode(session: SessionPayload, action: SessionAction) {
  if ('card_id' in action) {
    const card = session.playerView.hand?.hand.find(c => c.id === action.card_id)
    const rank = session.state.current_hand?.state.turnup.rank
    if (!card || !rank) return
    return classOf(card, rank) + (action.type === 'play_face_down' ? 13 : 0)
  }
  if (action.type === 'raise') return [3,6,9,12].includes(action.to) ? 27 + [3,6,9,12].indexOf(action.to) : undefined
  if (action.type === 'concede_hand') return
  return { accept_raise: 31, fold: 32, accept_eleven: 33, fold_eleven: 34 }[action.type]
}

// Accepting eleven adds one gate before the three exported card plays.
export function inChartWindow(point: { band: Band; history: number[] }) {
  const [a, b] = point.band.score
  return point.history.length <= 3 || (point.history.length === 4 &&
    (a === 11) !== (b === 11) && point.history[0] === 33)
}

// Review shares the exact pre-action position with the Lab. Its input
// legacy charts lack the unknown face-down token used by the local reader.
export function reviewSpot(point: NonNullable<ReturnType<typeof position>>, observed = false, pinned = false) {
  if (!observed && point.history.includes(26)) return
  const { band, hand, dealer, history, vira } = point
  return serializeStudyString({
    mao: band.score[1 - band.dealer], pe: band.score[band.dealer],
    tc: band.tc, viraRankLabel: vira, ctx: band,
    drafts: [{ role: dealer ? 'pé' : 'mão', slots: [hand[0], hand[1], hand[2]], pinned }],
    line: history,
  })
}

// The export certificate concerns strategy purification. It is not a
// confidence interval for one action. Use the Lab's 1 pp caution boundary
// on both the measured best-response gap and the mix's own expected loss.
function reliableRow(row: ChartRow, threshold: number) {
  return Number.isFinite(threshold) && threshold >= 0 &&
    (!row.br || (Number.isFinite(row.br.gap) && row.br.gap * 50 <= 1)) &&
    rowSelfLossPP(row) <= Math.min(1, threshold)
}

// A Practice verdict is deliberately more conservative than the Lab's raw
// action-value spread. It is not a claim that the computed values are equal.
export type PracticeGrade =
  | { kind: 'best' | 'mix' }
  | { kind: 'loss'; loss: number }

export function grade(row: ChartRow, code: number, threshold: number, residue = 0.01): PracticeGrade | undefined {
  const choice = row.actions.find(a => a.c === code)
  if (row.actions.length < 2 || !Number.isFinite(residue) || residue < 0 || residue >= 1 ||
    (row.own_reach !== undefined && (!Number.isFinite(row.own_reach) || row.own_reach <= 0))) return
  if (!choice || !Number.isFinite(row.w) || !(row.w > 0) ||
    new Set(row.actions.map(a => a.c)).size !== row.actions.length || row.actions.some(a =>
    !Number.isFinite(a.q) || Math.abs(a.q) > 1 || !Number.isFinite(a.p) || a.p < 0 || a.p > 1)) return
  if (Math.abs(row.actions.reduce((sum,a) => sum + a.p, 0) - 1) > 0.001 || !reliableRow(row, threshold)) return
  // The exporter only removes small probabilities when their value gap
  // also clears its purification threshold. Tiny surviving weights can be
  // residue. Never infer a mistake or a genuine mix from those alone.
  const supported = row.actions.filter(a => a.p > 0 && a.p >= residue)
  const best = Math.max(...row.actions.map(a => a.q))
  const gap = (q: number) => (best - q) * 50 // actor-relative q = 2P(win) - 1
  // Use the same 1 pp caution band as the row checks above. A material
  // disagreement inside the strategy makes the whole comparison suspect.
  if (!supported.length || supported.some(a => gap(a.q) > 1 + 1e-9)) return
  if (supported.includes(choice)) return { kind: supported.length > 1 ? 'mix' : 'best' }
  const loss = gap(choice.q)
  if (choice.p === 0 && loss > 1 + 1e-9) return { kind: 'loss', loss }
}
