import type { HandEntry } from './hand-history.ts'
import type { ReplayFrame } from './replay.ts'
import { viraChoices, walkLine } from './study-data.ts'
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
    case 'accept_eleven': return { actor, code: 33 }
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
