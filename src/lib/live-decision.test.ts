import assert from 'node:assert/strict'
import test from 'node:test'
import { decisionChoices } from './live-decision.ts'
import { DEFAULT_LIVE_SHORTCUTS } from './live-keyboard-shortcuts.ts'
import type { SessionAction } from './session-api.ts'

const eleven: SessionAction[] = [{ type: 'fold_eleven' }, { type: 'accept_eleven' }, { type: 'concede_hand' }]
const answer: SessionAction[] = [{ type: 'fold' }, { type: 'accept_raise' }]

for (const [previous, to, next] of [[1, 3, 6], [3, 6, 9], [6, 9, 12], [9, 12, null]] as const) {
  test(`raise to ${to} shows the actual stake, lawful response and fold price`, () => {
    const actions: SessionAction[] = next ? [{ type: 'raise', to: next }, ...answer] : answer
    const choices = decisionChoices({ to, previous_value: previous }, { hero: 1, villain: 2 }, actions)
    assert.deepEqual(choices.map(c => c.action.type), next ? ['raise', 'accept_raise', 'fold'] : ['accept_raise', 'fold'])
    assert.deepEqual(choices.map(c => DEFAULT_LIVE_SHORTCUTS[c.shortcut]), next ? ['R', 'Space', 'F'] : ['Space', 'F'])
    assert.equal(choices.at(-2)?.points, to)
    assert.equal(choices.at(-2)?.consequence, to === 12 ? 'decidesMatch' : 'playFor')
    if (next) assert.equal(choices[0].points, next)
    assert.equal(choices.at(-1)?.points, previous)
    assert.equal(choices.at(-1)?.consequence, 'theyGet')
  })
}

test('no invented raise button when only accept and fold are legal', () => {
  const choices = decisionChoices({ to: 3, previous_value: 1 }, { hero: 10, villain: 10 }, answer)
  assert.deepEqual(choices.map(c => c.action.type), ['accept_raise', 'fold'])
  assert.equal(choices[0].title, 'acceptStake')
  assert.equal(choices[0].consequence, 'decidesMatch')
})

test('fold can end a match even below the maximum raise', () => {
  const choices = decisionChoices({ to: 6, previous_value: 3 }, { hero: 5, villain: 9 }, answer)
  assert.equal(choices[0].consequence, 'playFor')
  assert.equal(choices[1].consequence, 'theyWin')
})

test('a twelve call at 4–3 is match-deciding and folding gives away the match', () => {
  const choices = decisionChoices({ to: 12, previous_value: 9 }, { hero: 4, villain: 3 }, answer)
  assert.deepEqual(choices.map(c => c.consequence), ['decidesMatch', 'theyWin'])
})

for (const villain of [0, 8, 9, 10]) {
  test(`eleven at 11–${villain} uses the score after the choice`, () => {
    const choices = decisionChoices('eleven', { hero: 11, villain }, eleven)
    assert.deepEqual(choices.map(c => c.action.type), ['accept_eleven', 'fold_eleven'])
    assert.deepEqual(choices.map(c => DEFAULT_LIVE_SHORTCUTS[c.shortcut]), ['Space', 'F'])
    assert.equal(choices[0].title, 'playFor3')
    assert.equal(choices[0].consequence, villain >= 9 ? 'decidesMatch' : 'winToFinish')
    assert.equal(choices[1].consequence, villain === 10 ? 'nextEleven' : 'theyGet')
    assert.equal(choices[1].points, 1)
  })
}
