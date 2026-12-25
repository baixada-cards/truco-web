import { classLabels, walkLine } from './study-data.ts'
import { parseStudyString, resolveDraftSlots, resolveHistory } from './study-string.ts'
import type { Frame } from './scorebook.ts'
import type { SessionPayload } from './session-api.ts'
import { buildStudySpotString, cardTokenFor, classOf } from './study-link.ts'

export type HandEntry = {
  score: [number, number]
  dealer: 0 | 1
  vira: string
  text: string
  openingOnly: boolean
}

export function handEntry(session: SessionPayload): HandEntry | undefined {
  const state = session.state.current_hand?.state
  if (!session.publicView.hand_in_progress || !state?.turnup || !state.score) return
  const point = buildStudySpotString(session)
  const safe = point.ok ? point : buildStudySpotString(session, true)
  if (!safe.ok) return
  const hero = session.humanPlayer
  return {
    dealer: state.dealer, score: [state.score[hero], state.score[hero === 0 ? 1 : 0]],
    vira: safe.viraRank, text: safe.text, openingOnly: !point.ok,
  }
}

// Older local games stored the player's remaining cards, but no Lab string.
// Use only cards already visible in this frame. Never inspect a final reveal.
function olderDeal(frame: Frame, hero: 0 | 1): HandEntry | undefined {
  const { turnup, dealer, score } = frame
  if (!frame.inProgress || !turnup || dealer == null) return
  const vira = turnup.rank
  const cards = [...(frame.remaining ?? [])]
  for (const p of frame.rounds.flat()) {
    if (p.player === hero && p.visibility === 'up' && p.card) cards.push(p.card)
  }
  const tokens = cards.sort((a,b) => classOf(b, vira) - classOf(a, vira)).map(c => cardTokenFor(c, vira))
  const draft = tokens.length === 3 ? ' ' + (hero === dealer ? 'pe' : 'mao') + '![' + tokens.join(' ') + ']' : ''
  return {
    score: [score[hero], score[hero === 0 ? 1 : 0]], dealer, vira, openingOnly: true,
    text: score[dealer === 0 ? 1 : 0] + 'x' + score[dealer] + ' v' + vira.toLowerCase() + draft,
  }
}

export function handList(frames: Frame[], session: SessionPayload) {
  const entries: HandEntry[] = []
  let active = false
  function add(hand: HandEntry) {
    const last = entries.at(-1)
    if (!active || !last || last.dealer !== hand.dealer || last.vira !== hand.vira ||
      last.score[0] !== hand.score[0] || last.score[1] !== hand.score[1]) entries.push(hand)
    else if (hand.text.includes('![') || !last.text.includes('![')) entries[entries.length - 1] = hand
    active = true
  }
  for (const frame of frames) {
    if (!frame.inProgress) { active = false; continue }
    const hand = frame.study ?? olderDeal(frame, session.humanPlayer)
    if (hand) add(hand)
  }
  const current = handEntry(session)
  if (current) add(current)
  return entries
}

export function handHref(locale: string, hand: HandEntry) {
  return '/' + locale + '/lab/study?s=' + encodeURIComponent(hand.text) + '&seat=' + hand.dealer
}

export function recording(text: string) {
  try {
    const { mao, pe, tc, viraRankLabel, drafts, history } = parseStudyString(text)
    if (mao == null || pe == null || tc == null || !viraRankLabel) return
    const labels = classLabels(tc, viraRankLabel)
    const draft = drafts?.[0]
    const ranks = draft ? resolveDraftSlots(draft.slots, tc, viraRankLabel)
      .map(c => c == null ? '?' : labels[c]) : []
    const ctx = { score: [mao, pe] as [number, number], dealer: 1 }
    const line = history ? resolveHistory(history, ctx, tc, viraRankLabel) : []
    const steps = walkLine(line, ctx).steps
    return { ranks, steps, labels, mao, pe, viraRankLabel, role: draft?.role }
  } catch { return }
}

export function handRanks(text: string) {
  return recording(text)?.ranks ?? []
}
