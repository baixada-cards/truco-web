import type { HandEntry } from './hand-history.ts'
import type { ReplayFrame, ReplayHand } from './replay.ts'
import type { DealRecord } from './vega/match.ts'
import { draftFitsLine, nextLegalRaiseTarget, RAISE_TARGETS, resolveTrick, viraChoices, walkLine } from './study-data.ts'
import { classOf } from './study-link.ts'
import { parseStudyString, resolveDraftSlots, resolveHistory, serializeStudyString } from './study-string.ts'

const turnups = viraChoices()

// Hosted saves may have a pinned player draft but no physical cards. Carry
// just that draft back to the deal, never the checkpoint's later actions.
export function playerDraft(entry: HandEntry | undefined, hero: 0 | 1) {
  if (!entry) return
  try {
    const { drafts, tc } = parseStudyString(entry.text)
    const own = drafts?.find(d => d.pinned && d.role === (hero === entry.dealer ? 'pé' : 'mão'))
    if (own && tc != null) return resolveDraftSlots(own.slots, tc, entry.vira)
  } catch { return }
}

function event(frame: ReplayFrame, prev: ReplayFrame, hero: 0 | 1, vira: string) {
  const actor = frame.reply ? 1 - hero : hero
  switch (frame.reply ?? frame.action) {
    case 'raise': {
      const bid = [3, 6, 9, 12].indexOf((frame.reply ? frame.pendingRaise : frame.raiseTo) ?? 0)
      if (bid >= 0) return { actor, code: 27 + bid }
      return
    }
    case 'accept':
    case 'accept_raise': return { actor, code: 31 }
    case 'fold': return { actor, code: 32 }
    case 'accept_eleven': return { actor, code: 33 }
    case 'fold_eleven': return { actor, code: 34 }
    case 'concede_hand': return { actor, code: 35 }
  }
  const plays = frame.rounds.flat()
  const play = plays.at(-1)
  if (!play || plays.length !== prev.rounds.flat().length + 1) return
  if (play.visibility === 'down' && play.player !== hero) return { actor: play.player, code: 26 }
  const card = play.visibility === 'up' ? play.card :
    prev.remaining?.find(c => frame.remaining && !frame.remaining.some(r => r.rank === c.rank && r.suit === c.suit))
  if (!card) return
  return { actor: play.player, code: classOf(card, vira) + (play.visibility === 'down' ? 13 : 0) }
}

function originalCards(frames: readonly ReplayFrame[], hero: 0 | 1, vira: string) {
  for (const frame of frames) {
    const slots = frame.draft ?? playerDraft(frame.study, hero)
    if (slots?.length === 3 && slots.every(c => c != null && c >= 0)) return [...slots] as number[]
    const played = frame.rounds.flat().filter(p => p.player === hero)
    const remaining = frame.remaining ?? []
    if (played.length + remaining.length === 3 && played.every(p => p.card)) {
      return [...played.map(p => p.card!), ...remaining].map(c => classOf(c, vira))
    }
  }
}

// A missing face-down card is identifiable only if the other cards
// accounted for by the viewer leave a single possible class.
function hiddenCard(frames: readonly ReplayFrame[], hero: 0 | 1, vira: string, cards: number[], position: number) {
  const left = [...cards]
  const last = frames.at(-1)!
  const revealed = last.rounds.flat()[position]
  if (revealed?.player === hero && revealed.visibility === 'down' && revealed.card)
    return 13 + classOf(revealed.card, vira)
  const shown = last.rounds.flat().filter(p => p.player === hero && p.card).map(p => p.card!)
  for (const card of [...shown, ...(last.remaining ?? [])]) {
    const index = left.indexOf(classOf(card, vira))
    if (index < 0) return
    left.splice(index, 1)
  }
  if (left.length && left.every(c => c === left[0])) return 13 + left[0]
}

function openingDealer(frames: readonly ReplayFrame[], hero: 0 | 1, gate: boolean) {
  const recorded = frames.find(f => f.dealer != null)?.dealer
  if (recorded != null) return recorded
  for (const frame of frames) {
    if (frame.study?.dealer != null) return frame.study.dealer
    if (frame.action === 'accept_eleven' || frame.reply === 'accept_eleven') {
      if (frame.currentPlayer != null) return 1 - frame.currentPlayer
    }
    if (frame.action === 'raise' || frame.reply === 'raise') return frame.reply ? hero : 1 - hero
    const lead = frame.rounds[0]?.[0]
    if (lead) return 1 - lead.player
  }
  const opener = frames[0].currentPlayer
  if (!gate && opener != null) return 1 - opener
}

// Reconstruct only the verified prefix of expanded playback. The viewer's
// original cards are fixed throughout the hand. Never import opposing cards
// from the result or let a later event enter a pre-action history.
export function replayDeal(frames: readonly ReplayFrame[], hand: ReplayHand, hero: 0 | 1): DealRecord | undefined {
  const saved = frames.slice(hand.start, hand.end + 1)
  const deal = saved[0]
  const vira = deal?.turnup?.rank
  const tc = turnups.find(v => v.rank === vira)?.tc
  if (!vira || tc == null || deal.rounds.length || deal.action || deal.reply) return
  const score: [number, number] = [deal.score[0], deal.score[1]]
  if (score.some(n => !Number.isInteger(n) || n < 0 || n > 11)) return
  const gate = (score[0] === 11) !== (score[1] === 11)
  const dealer = openingDealer(saved, hero, gate)
  const cards = originalCards(saved, hero, vira)?.sort((a, b) => a - b)
  if ((dealer !== 0 && dealer !== 1) || !cards || cards.some(c => c < 0 || c > 12) ||
      (!score.includes(11) && (deal.stake ?? 1) > 1)) return
  const ctx = { score, dealer }
  const slots = [...cards].reverse() as [number, number, number]
  if (!draftFitsLine(slots, hero, [], ctx, tc)) return
  const result: DealRecord = { score, dealer, hero, tc, vira, cards: [[], []], choices: [], after: 0 }
  result.cards[Number(hero === dealer)] = cards
  const line: number[] = []
  for (let i = 1; i < saved.length; i++) {
    const frame = saved[i]
    const prev = saved[i - 1]
    const action = frame.reply ?? frame.action
    let next = event(frame, prev, hero, vira)
    if (!next && action === 'raise' && (frame.reply ? frame.pendingRaise : frame.raiseTo) == null) {
      const target = nextLegalRaiseTarget(line, ctx)
      if (target != null) next = { actor: frame.reply ? 1 - hero : hero, code: 27 + RAISE_TARGETS.indexOf(target) }
    }
    if (!next && (!action || action === 'play_face_down')) {
      const play = frame.rounds.flat().at(-1)
      const code = hiddenCard(saved, hero, vira, cards, prev.rounds.flat().length)
      if (play?.player === hero && play.visibility === 'down' && code != null &&
          frame.rounds.flat().length === prev.rounds.flat().length + 1) next = { actor: hero, code }
    }
    if (!next) break
    const { actor, code } = next
    let walk = walkLine(line, ctx)
    // A card proves a pending offer was accepted. Only the automatic
    // opponent response can be missing without dropping a human decision.
    if (code <= 26 && walk.toAct !== hero && walk.stage.kind !== 'play') {
      line.push(walk.stage.kind === 'eleven' ? 33 : 31)
      walk = walkLine(line, ctx)
    }
    if (walk.toAct !== actor || (frame.dealer != null && frame.dealer !== dealer)) break
    const stage = walk.stage.kind
    if (code <= 26 && (stage !== 'play' || (code >= 13 && walk.plays.length < 2))) break
    if (code >= 27 && code <= 30 && (stage === 'eleven' ||
        nextLegalRaiseTarget(line, ctx) !== RAISE_TARGETS[code - 27] ||
        walk.steps.findLast(s => s.code >= 27 && s.code <= 30)?.seat === actor)) break
    if ((code === 31 || code === 32) && stage !== 'raise-answer') break
    if ((code === 33 || code === 34) && stage !== 'eleven') break
    if (code <= 26 && !draftFitsLine(slots, hero, [...line, code], ctx, tc)) break
    if (actor === hero) {
      const choice = code <= 26 ? code < 13 ? 'play_face_up' : 'play_face_down' : frame.action
      if (!choice || (frame.action && choice !== frame.action)) break
      result.choices.push({ history: [...line], code, action: choice })
    }
    if (code === 32 || code >= 34 || frame.inProgress === false) break
    line.push(code)
    if (code <= 26 && walk.plays.length === 3) {
      const first = resolveTrick(walk.plays[0], walk.plays[1])
      const second = resolveTrick(walk.plays[2], code)
      if (first === 'tie' ? second !== 'tie' : second !== 'reply') break
    }
    if (code <= 26 && walk.plays.length === 5) break
  }
  return result
}

// A terminal hand has no legal continuation. Reopen the position just
// before its last action, using the score at the deal, even after a fold.
export function replaySpot(frames: readonly ReplayFrame[], start: number, index: number, hero: 0 | 1): HandEntry | undefined {
  const deal = frames[start]
  const { dealer, score } = deal
  const vira = deal.turnup?.rank
  const tc = turnups.find(v => v.rank === vira)?.tc
  const end = frames[index].inProgress === false ? index - 1 : index
  if (end < start || dealer == null || !vira || tc == null) return
  const ctx = { dealer, score: [score[0], score[1]] as [number, number] }
  const slots = deal.remaining?.length === 3 ? deal.remaining.map(c => classOf(c, vira)).sort((a,b) => b-a)
    : deal.draft ?? playerDraft(deal.study, hero)
  if (!slots || slots.length !== 3 || slots.some(c => c == null || c < 0)) return
  const line: number[] = []
  // Practice can begin at an already played position.
  if (deal.study && !deal.study.openingOnly) {
    try {
      const { history } = parseStudyString(deal.study.text)
      if (history) {
        const { steps } = walkLine(resolveHistory(history, ctx, tc, vira), ctx)
        for (const { seat, code } of steps) {
          line.push(seat !== hero && code >= 13 && code < 26 ? 26 : code)
        }
      }
    } catch { return }
  }
  for (let i = start + 1; i <= end; i++) {
    const next = event(frames[i], frames[i-1], hero, vira)
    if (!next || walkLine(line, ctx).toAct !== next.actor) return
    line.push(next.code)
  }
  const text = serializeStudyString({
    mao: score[dealer === 0 ? 1 : 0], pe: score[dealer], tc, viraRankLabel: vira, ctx, line,
    drafts: [{ role: hero === dealer ? 'pé' : 'mão', slots, pinned: true }],
  })
  return { text, vira, dealer, score: [score[hero], score[hero === 0 ? 1 : 0]], openingOnly: false }
}
