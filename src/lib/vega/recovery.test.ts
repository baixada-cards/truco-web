import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Position } from '../practice-page.ts'
import { equity } from './equity.ts'
import type { Menu } from './reader.mjs'
import { concession, determined, recover, winningCall } from './recovery.ts'

function position(history: number[], score: [number, number] = [5, 0], hand = [12, 5, 0]): Position {
  return { band: { score, dealer: 1, tc: 0 }, dealer: true, hand, history, vira: '4', playCount: history.filter(c => c < 27).length }
}

function priced(first: string, win: number, alternative: string): Menu {
  return { actions: [{ move: first, win, weight: 3 }, { move: alternative, win: 0, weight: 0 }],
    total: 3, reach: 0.001, own: 0.1, ownZero: false, opponentZero: false }
}

function reduced(rank: number): Menu {
  return { actions: [{ move: 'up:' + rank, win: null, weight: 1 }],
    total: 1, ownZero: null, opponentZero: null }
}

test('concessions rotate seats and pay the last accepted stake, including pending counters', () => {
  for (const [line, stake] of [
    [[], 1], [[27], 1], [[27, 31], 3], [[27, 28], 3], [[27, 28, 31], 6],
    [[27, 28, 29], 6], [[27, 28, 29, 30], 9], [[27, 28, 29, 30, 31], 12],
  ] as const) {
    const point = position([...line], [0, 2])
    assert.equal(concession(point), 1 - equity[2][1 + 2 * [1, 3, 6, 9, 12].indexOf(stake)])
    assert.equal(concession({ ...point, dealer: false }), equity[2][2 + 2 * [1, 3, 6, 9, 12].indexOf(stake)])
    assert.equal(concession({ ...point, band: { ...point.band, score: [2, 0], dealer: 0 } }), concession(point))
  }
})

test('the eleven decision pays one before acceptance, three after, and three at iron', () => {
  assert.equal(concession(position([], [8, 11])), equity[11 * 12 + 9][0])
  assert.equal(concession(position([33], [8, 11])), equity[11 * 12 + 11][0])
  assert.equal(concession(position([], [11, 11])), 0)
  assert.equal(concession(position([33], [9, 11])), 0)
})

test('a concession compares to the best priced action, including a zero-weight alternative', () => {
  const point = position([3], [4, 0])
  const menu = priced('up:0', .23, 'raise')
  menu.actions[1].win = .24246
  const row = recover(point, 35, menu)!
  assert.equal(row.conditional, false)
  assert.equal(row.source, menu)
  assert.equal(row.actions.find(a => a.c === 35)?.win, 1 - equity[4 * 12][1])
  assert.equal(Math.max(...row.actions.map(a => a.win)), .24246)
  assert.equal(recover(point, 35, { ...menu, ownZero: true, own: 0 })?.conditional, true)
  for (const blocked of [null, reduced(5), { ...menu, opponentZero: null }, { ...menu, reach: 0 },
    { ...menu, translation: 'counter' as const }, { ...menu, ownZero: null },
    { ...menu, actions: [...menu.actions, menu.actions[0]] }]) {
    assert.equal(recover(point, 35, blocked), undefined)
  }
})

test('a quiet second reply carries its own continuation to the last lead, including a tied concession', () => {
  const point = position([3, 0, 4, 5], [8, 1], [5, 1, 0])
  const menu = priced('up:5', concession(point), 'raise')
  const policy = (events: string[]) => events.join() === 'up:3,up:0,up:4' ? menu : null
  const row = recover(point, 1, reduced(1), policy)!
  assert.equal(row.source, menu)
  assert.deepEqual(row.actions, [1, 35, 14].map(c => ({ c, win: concession(point) })))
  menu.actions[0].win = .08
  assert.equal(recover(point, 35, reduced(1), policy)?.actions[0].win, .08)
  assert.equal(recover(point, 1, { ...reduced(1), translation: 'cardOrder' }, policy), undefined)
  assert.equal(recover(point, 1, reduced(1), () => ({ ...menu, opponentZero: true })), undefined)
  assert.equal(recover(point, 1, reduced(1), () => ({ ...menu, translation: 'counter' })), undefined)
  assert.equal(recover(point, 1, reduced(1), () => ({ ...menu, ownZero: true, own: 0 }))?.conditional, true)
})

test('a closed accepted offer with a saved zap prices both clicks and the losing alternatives', () => {
  const point = { ...position([0, 3, 4, 27, 31], [2, 9]), dealer: false }
  const menu = priced('raise', .1634274468, 'up:5')
  const policy = (events: string[]) => events.join() === 'up:0,up:3,up:4' ? menu : null
  const win = equity[2 * 12 + 9][3]
  const row = recover(point, 5, reduced(5), policy)!
  assert.equal(row.actions[0].win, win)
  assert.ok(Math.abs(row.acceptance! - .447309) < .00001)
  assert.equal(row.actions.find(a => a.c === 18)?.win, 0)
  assert.equal(recover(point, 12, reduced(5), policy), undefined)
  const final = { ...point, history: [...point.history, 5], playCount: 4 }
  assert.equal(recover(final, 12, reduced(12), policy)?.actions[0].win, win)
  assert.equal(recover(final, 35, reduced(12), policy)?.actions[1].win, 0)
  assert.equal(recover(point, 5, reduced(5), () => priced('raise', equity[2 * 12 + 9][1], 'up:5')), undefined)
})

test('the last lead keeps a quiet continuation price even when the opponent can still offer', () => {
  const point = { ...position([0, 3, 0, 1], [0, 5], [5, 1, 0]), dealer: false }
  const menu = priced('up:1', .1805998981, 'raise')
  const row = recover(point, 5, reduced(5), () => menu)!
  assert.equal(row.actions[0].win, .1805998981)
  assert.equal(row.actions.find(a => a.c === 35)?.win, equity[5][2])
  assert.equal(recover(point, 18, reduced(5), () => menu)?.actions.find(a => a.c === 18)?.win, concession(point))
})

test('the final visible reply after acceptance uses the exposed card and first-trick tie priority', () => {
  const point = position([0, 3, 5, 8, 3, 27, 31], [10, 8], [7, 5, 3])
  const policy = () => priced('raise', .45660, 'up:7')
  const row = recover(point, 7, reduced(7), policy)!
  assert.equal(row.actions[0].win, 1 - equity[10 * 12 + 8][4])
  assert.equal(row.actions.find(a => a.c === 20)?.win, 0)
  const tied = { ...point, history: [0, 3, 5, 8, 7, 27, 31] }
  assert.equal(recover(tied, 7, reduced(7), policy)?.actions[0].win, row.actions[0].win)
  const lost = { ...point, history: [0, 3, 5, 8, 8, 27, 31] }
  assert.equal(recover(lost, 7, reduced(7), () => priced('raise', .2, 'up:7'))?.actions[0].win, 0)
})

test('acceptance alone cannot price a contested river or an open betting continuation', () => {
  const point = position([3, 0, 4, 27, 31], [10, 5], [9, 5, 0])
  const policy = () => priced('raise', .1834612197, 'up:5')
  assert.equal(recover(point, 5, reduced(5), policy), undefined)
  assert.equal(recover(position([...point.history, 5], [10, 5], point.hand), 9, reduced(9), policy), undefined)
  assert.equal(recover(position(point.history, [5, 2]), 5, reduced(5), policy), undefined)
  assert.equal(recover(position([3, 0, 26, 27, 31], [10, 5]), 5, reduced(5), policy), undefined)
  assert.equal(recover(position([3, 0, 4, 5, 27, 31], [10, 5]), 12, reduced(12), policy), undefined)
})

test('a winning call needs no range or translated values and preserves the card order', () => {
  const immediate = position([7, 6, 8, 27, 28], [0, 0], [12, 11, 6])
  immediate.band.tc = 2
  immediate.vira = '6'
  const delayed = { ...immediate, history: [7, 6, 8, 27, 31, 11, 12, 28] }
  assert.deepEqual(winningCall(immediate), { cards: [11, 12], points: 6, fold: 3 })
  assert.deepEqual(winningCall(delayed), { cards: [], points: 6, fold: 3 })
  assert.equal(winningCall({ ...immediate, hand: [6, 10, 11] }), undefined)
  assert.equal(winningCall({ ...immediate, hand: [6, 8, 12] }), undefined)
  assert.equal(winningCall({ ...immediate, history: [7, 6, 8, 27, 31] }), undefined)
  assert.equal(winningCall({ ...immediate, history: [27] }), undefined)
  assert.equal(winningCall({ ...delayed, history: [7, 6, 8, 27, 31, 11, 25, 28] }), undefined)
  assert.deepEqual(winningCall(position([0, 3, 5, 8, 3, 27, 28], [0, 0], [7, 5, 3])),
    { cards: [7], points: 6, fold: 3 })
})

test('third-trick ties follow first-trick priority, including three ties', () => {
  const withPriority = position([33, 0, 3, 5, 8, 7], [11, 8], [7, 5, 3])
  const allTied = { ...withPriority, history: [33, 3, 3, 5, 5, 7] }
  const price = (point: Position) => determined(point, 7)?.find(a => a.c === 7)?.win
  assert.equal(price(withPriority), equity[11 * 12 + 11][0])
  assert.equal(price(allTied), 0)
  assert.equal(price({ ...allTied, history: [33, 3, 3, 5, 5, 26] }), equity[11 * 12 + 11][0])
  assert.equal(determined(allTied, 20)?.find(a => a.c === 20)?.win, concession(allTied))
})

test('an unseen opposing card cannot be inferred from a translated final lead', () => {
  const lead = position([33, 3, 0, 4, 5], [11, 8], [12, 5, 0])
  assert.equal(determined(lead, 12)?.find(a => a.c === 12)?.win, equity[11 * 12 + 11][0])
  assert.equal(determined(lead, 25)?.find(a => a.c === 25)?.win, 0)
  assert.equal(determined({ ...lead, hand: [11, 5, 0] }, 11), undefined)
  assert.equal(determined({ ...lead, hand: [11, 5, 0], history: [33, 12, 0, 4, 5] }, 11)?.length, 3)
  assert.equal(determined({ ...lead, hand: [11, 5, 0], history: [33, 3, 0, 26, 5] }, 11), undefined)
  assert.equal(determined({ ...lead, history: [33, 12, 0, 4, 5] }, 12), undefined)
})

test('a closed counter prices both responses at their respective stakes', () => {
  const point = position([0, 3, 5, 8, 7, 27, 28, 29, 30], [0, 0], [7, 5, 3])
  const fold = 1 - equity[0][7]
  assert.deepEqual(determined(point, 31), [{ c: 31, win: 1 }, { c: 32, win: fold }, { c: 35, win: fold }])
  const lost = { ...point, history: [0, 3, 5, 8, 8, 27, 28, 29, 30] }
  assert.equal(determined(lost, 31)?.find(a => a.c === 31)?.win, 0)
  assert.equal(determined({ ...point, history: point.history.slice(0, -2) }, 31), undefined)
  assert.equal(determined({ ...point, history: point.history.slice(0, -4) }, 7), undefined)
})

test('a second reply needs either immediate settlement or a guaranteed saved winner', () => {
  const point = position([33, 3, 0, 4], [11, 8])
  const win = equity[11 * 12 + 11][0]
  assert.equal(determined(point, 5)?.find(a => a.c === 5)?.win, win)
  assert.equal(determined(point, 12), undefined)
  assert.equal(determined(point, 18)?.find(a => a.c === 18)?.win, 0)
  assert.equal(determined({ ...point, hand: [11, 5, 0] }, 35), undefined)
  const tied = { ...point, history: [33, 0, 0, 26] }
  assert.equal(determined(tied, 5)?.find(a => a.c === 5)?.win, win)
  assert.equal(determined(tied, 25), undefined)
})

test('a priced open offer gives a baseline for an omitted losing final reply', () => {
  const point = position([0, 3, 5, 8, 6], [0, 0], [7, 5, 3])
  const source = priced('raise', .6, 'up:7')
  source.actions[1].win = 1 - equity[0][2]
  assert.equal(determined(point, 20), undefined)
  assert.deepEqual(recover(point, 20, source)?.actions, [
    { c: 27, win: .6 }, { c: 7, win: 1 - equity[0][2] }, { c: 20, win: concession(point) }
  ])
  assert.equal(recover(point, 19, source), undefined)
  assert.equal(recover(point, 20, { ...source, translation: 'cardOrder' }), undefined)
  assert.equal(recover(point, 20, { ...source, opponentZero: true }), undefined)
})
