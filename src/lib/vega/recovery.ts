import type { Position } from '../practice-page.ts'
import { classCopies, nextLegalRaiseTarget, RAISE_TARGETS, resolveTrick, walkLine } from '../study-data.ts'
import type { Policy } from './assets.ts'
import { equity } from './equity.ts'
import type { Menu } from './reader.mjs'
import { move, moveCode } from './table.ts'

type Price = { c: number; win: number }
type Recovery = { actions: Price[]; source: Menu; conditional: boolean; acceptance?: number }

// A counter implicitly accepts the previous rung. While an offer is
// pending, folding or conceding still pays that previous rung.
function stake({ band: { score }, history }: Position) {
  if (score.includes(11)) return score[0] === score[1] || history[0] === 33 ? 3 : 1
  const raise = history.findLast(c => c >= 27 && c <= 30)
  if (raise === undefined) return 1
  const index = raise - 27 - Number(history.at(-1) === raise)
  return RAISE_TARGETS[index] ?? 1
}

function settlement(point: Position, won: boolean) {
  const { score, dealer } = point.band
  const hero = point.dealer ? dealer : 1 - dealer
  // Compare in the same units as the stored decision values. Ordinary
  // settlement prices differ slightly from newly evaluated deal averages.
  const points = stake(point)
  if (!score.includes(11)) {
    const prices = equity[score[1 - dealer] * 12 + score[dealer]]
    const winner = Number(won === point.dealer)
    const value = prices[1 + 2 * [1, 3, 6, 9, 12].indexOf(points) + winner]
    // Higher stakes can be omitted once both players would clinch.
    if (value !== undefined) return point.dealer ? 1 - value : value
  }
  const next = [...score]
  next[won ? hero : 1 - hero] += points
  if (next[hero] >= 12) return 1
  if (next[1 - hero] >= 12) return 0
  // The old dealer opens the next hand. Equity rows are opener first.
  const opener = equity[next[dealer] * 12 + next[1 - dealer]][0]
  return point.dealer ? opener : 1 - opener
}

export function concession(point: Position) {
  return settlement(point, false)
}

function priced(menu: Menu | null, history: number[]) {
  if (!menu || menu.translation || menu.opponentZero !== false ||
      !Number.isFinite(menu.reach) || menu.reach! <= 0 || menu.actions.length < 2 ||
      !Number.isFinite(menu.own) || menu.ownZero !== (menu.own === 0) || menu.own! < 0 ||
      (menu.ownZero && !history.length)) return
  const actions: Price[] = []
  for (const { move, win, weight } of menu.actions) {
    if (win === null || !Number.isFinite(win) || win < 0 || win > 1 ||
        !Number.isFinite(Number(weight)) || Number(weight) < 0) return
    const c = moveCode(move, history)
    if (actions.some(a => a.c === c)) return
    actions.push({ c, win })
  }
  return { actions, source: menu, conditional: menu.ownZero }
}

// Only the visible cards and the viewer's original holding can rule out
// an opposing rank. An unseen down card leaves every available rank possible.
function highestUnseen(point: Position, shown: number[]) {
  const known = [...point.hand, ...shown]
  for (let rank = 12; rank >= 0; rank--) {
    if (known.filter(c => c === rank).length < classCopies(rank) - Number(rank === point.band.tc))
      return rank
  }
  return -1
}

function remaining(point: Position, steps: ReturnType<typeof walkLine>['steps']) {
  const hero = point.dealer ? point.band.dealer : 1 - point.band.dealer
  const rest = [...point.hand]
  if (rest.length !== 3) return
  const shown: number[] = []
  for (const { code, seat } of steps) {
    if (code > 26) continue
    if (seat !== hero) {
      if (code < 13) shown.push(code)
      continue
    }
    const index = rest.indexOf(code % 13)
    if (code === 26 || index < 0) return
    rest.splice(index, 1)
  }
  const known = [...point.hand, ...shown]
  if (known.some(rank => rank < 0 || rank > 12 ||
    known.filter(c => c === rank).length > classCopies(rank) - Number(rank === point.band.tc))) return
  return { hero, rest, shown }
}

// Settle only comparisons whose chosen price and best attainable price
// follow from the cards. Unknown alternatives can be omitted only when
// a certain winner already attains the ceiling at the fixed stake.
export function determined(point: Position, code: number): Price[] | undefined {
  const { band, history } = point
  const { steps, stage, plays, toAct, trickLeaders } = walkLine(history, band)
  const cards = remaining(point, steps)
  if (!cards || toAct !== cards.hero || plays.length < 3 || plays.length > 5 ||
      (band.score.includes(11) && band.score[0] !== band.score[1] && history[0] !== 33)) return
  const { hero, rest, shown } = cards
  const pending = stage.kind === 'raise-answer'
  const accepted = pending ? { ...point, history: [...history, 31] } : point
  const next = nextLegalRaiseTarget(history, band)
  const last = steps.findLast(s => s.code >= 27 && s.code <= 30)?.seat
  const canRaise = next !== null && last !== hero
  const opponentCanRaise = next !== null && last !== 1 - hero
  const win = settlement(accepted, true)
  const lose = settlement(accepted, false)
  const first = resolveTrick(plays[0], plays[1])
  if (plays.length >= 4) {
    const second = resolveTrick(plays[2], plays[3])
    if (first === 'tie' ? second !== 'tie' : second !== 'reply') return
  }
  const priority = trickLeaders[1]
  const highest = highestUnseen(point, shown)
  const winsLast = (mine: number, theirs: number) => {
    const result = resolveTrick(mine, theirs)
    return result === 'lead' || (result === 'tie' && priority === hero)
  }
  const actions: Price[] = [{ c: 35, win: concession(point) }]
  let uncertain = false
  const play = (rank: number, won: boolean | undefined) => {
    if (won === undefined) uncertain = true
    else actions.push({ c: rank, win: won ? win : lose })
  }
  if (plays.length === 5 && rest.length === 1) {
    // The visible reply is the last card. A tie goes to the first
    // trick's winner, or to the opening seat after three ties.
    play(rest[0], winsLast(rest[0], plays[4]))
    play(rest[0] + 13, winsLast(rest[0] + 13, plays[4]))
  } else if (plays.length === 4 && rest.length === 1) {
    if (opponentCanRaise && win !== 1) return
    if (!winsLast(rest[0], highest)) return
    play(rest[0], true)
    // The reference answers a concealed final lead with a visible card.
    if (!opponentCanRaise) play(rest[0] + 13, false)
  } else if (plays.length === 3 && rest.length === 2) {
    for (const rank of new Set(rest)) {
      const saved = rest[0] === rank ? rest[1] : rest[0]
      for (const c of [rank, rank + 13]) {
        const result = resolveTrick(plays[2], c)
        if (result === 'tie' && first !== 'tie') play(c, priority === hero)
        else if (result !== 'tie' && (first === 'tie' || (result === 'reply') === (priority === hero)))
          play(c, result === 'reply')
        else play(c, winsLast(saved, highest) && (!opponentCanRaise || win === 1) ? true : undefined)
      }
    }
  } else if (pending && plays.length === 5 && rest.length === 0 && winsLast(plays[4], highest)) {
    // We already led the winning card when the other player offered.
    actions.push({ c: 31, win })
  } else return

  const winner = actions.some(a => a.c !== 35 && a.win === win)
  if ((canRaise && !(winner && win === 1)) || (uncertain && !winner)) return
  if (pending) {
    const call = winner ? win : lose
    const fold = concession(point)
    if (code !== 31 && code !== 32 && code !== 35) return
    return [{ c: 31, win: call }, { c: 32, win: fold }, { c: 35, win: fold }]
  }
  if (!actions.some(a => a.c === code)) return
  return actions
}

// An omitted final reply still settles immediately. With an original
// priced menu we can compare that settlement to a priced raise even
// when the cards alone do not bound the value of betting.
function omittedReply(point: Position, code: number) {
  if (code < 0 || code > 25) return
  const { steps, plays, toAct, stage, trickLeaders } = walkLine(point.history, point.band)
  if (stage.kind !== 'play' || plays.length !== 5) return
  const cards = remaining(point, steps)
  if (!cards || toAct !== cards.hero || cards.rest[0] !== code % 13) return
  const result = resolveTrick(plays[4], code)
  return settlement(point, result === 'reply' || (result === 'tie' && trickLeaders[1] === cards.hero))
}

export function recover(point: Position, code: number, menu: Menu | null, policy?: Policy): Recovery | undefined {
  const { history, hand, band } = point
  const giveUp = { c: 35, win: concession(point) }
  if (code === 35 || (code < 26 && !menu?.actions.some(a => a.move === move(code)))) {
    const row = priced(menu, history)
    if (row) {
      const win = code === 35 ? giveUp.win : omittedReply(point, code)
      if (win !== undefined) return { ...row, actions: [...row.actions, { c: code, win }] }
    }
  }

  // The ordinary reader emits a single unpriced visible play for these
  // compact continuations. A translated or explicitly unreachable node
  // cannot establish the original observation's range.
  if (!policy || !menu || menu.translation || menu.opponentZero === true ||
      (menu.reach !== undefined && !(menu.reach > 0)) ||
      menu.actions.length !== 1 || menu.actions[0].win !== null ||
      !menu.actions[0].move.startsWith('up:') || Number(menu.actions[0].weight) <= 0 ||
      band.score.includes(11)) return
  const seat = Number(point.dealer)
  const score: [number, number] = [band.score[1 - band.dealer], band.score[band.dealer]]
  const { steps, plays, toAct, stage } = walkLine(history, { score, dealer: 1 })
  if (toAct !== seat || stage.kind !== 'play' || plays.length < 3 || plays.length > 5 ||
      plays[0] === plays[1] || plays[2] > 12) return

  const final = plays.length === 4
  const riverReply = plays.length === 5
  const lead = plays[2]
  const chosen = moveCode(menu.actions[0].move, history)
  const reply = final ? plays[3] : chosen
  if (riverReply) {
    if (plays[4] > 12 || resolveTrick(lead, plays[3]) !== 'reply') return
  } else if (reply <= lead || reply > 12 || (final && history.at(-1) !== reply)) return
  const rest = [...hand]
  for (const { code, seat: actor } of steps) {
    if (actor !== seat || code > 26) continue
    const at = rest.indexOf(code % 13)
    if (code === 26 || at < 0) return
    rest.splice(at, 1)
  }
  if (!rest.includes(chosen) || rest.length !== (plays.length === 3 ? 2 : 1) ||
      (plays.length === 3 && rest.some(r => r > lead && r < chosen))) return

  // A free second reply can be the next click of the viewer's preceding
  // plan. If the opponent acted in between, its new information prevents
  // copying an unconditional value into this decision.
  const prefix = final ? history.slice(0, -1) : history
  const accepted = prefix.at(-1) === 31 && prefix.at(-2)! >= 27 && prefix.at(-2)! <= 30
  if (!final && !accepted) return
  const before = accepted ? prefix.slice(0, -2) : prefix
  const previous = priced(policy(before.map(move), true), before)
  const priorCode = accepted ? prefix.at(-2) : reply
  const prior = previous?.actions.find(a => a.c === priorCode)
  if (!previous || !prior) return

  const winning = settlement(point, true)
  const saving = final ? chosen : rest.find(r => r !== chosen) ?? chosen
  const guaranteed = saving > highestUnseen(point, [plays[seat === 0 ? 1 : 0], lead])
  const opponentCanRaise = score[1 - seat] + stake(point) < 12 &&
    steps.findLast(s => s.code >= 27 && s.code <= 30)?.seat !== 1 - seat
  let win: number
  let acceptance: number | undefined
  if (accepted) {
    // The raise price mixes fold and acceptance. The last visible reply
    // settles immediately, with ties going to the first-trick winner.
    // Earlier replies need closed betting and a guaranteed final winner.
    if (!riverReply && (!guaranteed || opponentCanRaise)) return
    win = riverReply && chosen < plays[4] ? giveUp.win : winning
    const fold = settlement({ ...point, history: before }, true)
    if (Math.abs(prior.win - fold) <= 1e-7) return
    const callChance = (prior.win - fold) / (win - fold)
    if (!(callChance > 0) || callChance > 1 + 1e-7) return
    acceptance = Math.min(1, callChance)
  } else {
    if (prior.win < giveUp.win - 1e-7 || (!opponentCanRaise && prior.win > winning + 1e-7)) return
    win = prior.win
  }
  const actions = [{ c: chosen, win }, giveUp]
  if (final || riverReply) {
    actions.push({ c: chosen + 13, win: giveUp.win })
  } else {
    for (const rank of new Set(rest)) {
      if (rank <= lead) actions.push({ c: rank, win: giveUp.win })
      if (rank !== chosen && rank > lead && !opponentCanRaise && chosen > highestUnseen(point, [plays[1 - seat], lead]))
        actions.push({ c: rank, win: winning })
      actions.push({ c: rank + 13, win: giveUp.win })
    }
  }
  if (!actions.some(a => a.c === code)) return
  const priorAction = previous.source.actions[previous.actions.indexOf(prior)]
  return { actions, source: previous.source, acceptance,
    conditional: previous.conditional || Number(priorAction.weight) === 0 }
}

// A public guarantee, independent of both the strategy and hidden cards.
// After we call, the last raiser cannot raise again unless we reopen.
// Require strict winners so this never depends on a tie convention.
export function winningCall(point: Position) {
  const { band, history } = point
  const offer = history.at(-1)
  if (offer === undefined || offer < 27 || offer > 30 || band.score.includes(11)) return
  const { steps, stage, plays, toAct } = walkLine(history, band)
  const cards = remaining(point, steps)
  if (toAct !== cards?.hero || stage.kind !== 'raise-answer' || (plays.length !== 3 && plays.length !== 5)) return
  const { rest, shown } = cards
  rest.sort((a,b) => a-b)
  const lead = plays.at(-1)!
  const highest = highestUnseen(point, shown)
  if (rest.length === 0 && plays.length === 5) {
    // We led the last trick and our card is already on the table.
    if (lead > 12 || lead <= highest) return
  } else {
    if (rest.length !== (plays.length === 3 ? 2 : 1) || resolveTrick(lead, rest[0]) !== 'reply') return
    if (rest.length === 2 && rest[1] <= highest) return
  }
  return { cards: rest, points: RAISE_TARGETS[offer - 27], fold: stake(point) }
}
