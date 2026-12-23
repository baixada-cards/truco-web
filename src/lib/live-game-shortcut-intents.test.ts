import assert from 'node:assert/strict'
import { test } from 'node:test'

import { resolveLiveShortcutIntent } from './live-game-shortcut-intents.ts'

test('play shortcut follows the current staged face-down card behavior', () => {
  const intent = resolveLiveShortcutIntent({
    shortcutAction: 'play_card_2',
    heroCardSlots: [
      { cardId: 'hero-1', isStagedFaceDown: false, canPlayFaceUp: true, canPlayFaceDown: true },
      { cardId: 'hero-2', isStagedFaceDown: true, canPlayFaceUp: false, canPlayFaceDown: true },
      { cardId: 'hero-3', isStagedFaceDown: false, canPlayFaceUp: true, canPlayFaceDown: true },
    ],
    groupedActions: {},
    hideCardPlaysImmediately: false,
    canAct: true,
    heroIsResponder: false,
    humanElevenDecisionPending: false,
    isPending: false,
    isAutoStartingHand: false,
    isDealingCards: false,
  })

  assert.deepEqual(intent, {
    kind: 'act',
    action: { type: 'play_face_down', card_id: 'hero-2' },
  })
})

test('hide shortcut can submit the face-down play immediately when configured', () => {
  const intent = resolveLiveShortcutIntent({
    shortcutAction: 'hide_card_1',
    heroCardSlots: [
      { cardId: 'hero-1', isStagedFaceDown: false, canPlayFaceUp: true, canPlayFaceDown: true },
      { cardId: 'hero-2', isStagedFaceDown: false, canPlayFaceUp: true, canPlayFaceDown: true },
      { cardId: 'hero-3', isStagedFaceDown: false, canPlayFaceUp: true, canPlayFaceDown: true },
    ],
    groupedActions: {},
    hideCardPlaysImmediately: true,
    canAct: true,
    heroIsResponder: false,
    humanElevenDecisionPending: false,
    isPending: false,
    isAutoStartingHand: false,
    isDealingCards: false,
  })

  assert.deepEqual(intent, {
    kind: 'act',
    action: { type: 'play_face_down', card_id: 'hero-1' },
  })
})

test('raise shortcut no-ops when the action is currently illegal', () => {
  const intent = resolveLiveShortcutIntent({
    shortcutAction: 'raise_stake',
    heroCardSlots: [],
    groupedActions: { raise: { type: 'raise', to: 6 } },
    hideCardPlaysImmediately: false,
    canAct: true,
    heroIsResponder: false,
    humanElevenDecisionPending: true,
    isPending: false,
    isAutoStartingHand: false,
    isDealingCards: false,
  })

  assert.equal(intent, null)
})

test('decline shortcut falls back to eleven-hand fold decisions', () => {
  const intent = resolveLiveShortcutIntent({
    shortcutAction: 'decline_raise',
    heroCardSlots: [],
    groupedActions: { foldEleven: { type: 'fold_eleven' } },
    hideCardPlaysImmediately: false,
    canAct: true,
    heroIsResponder: false,
    humanElevenDecisionPending: true,
    isPending: false,
    isAutoStartingHand: false,
    isDealingCards: false,
  })

  assert.deepEqual(intent, {
    kind: 'act',
    action: { type: 'fold_eleven' },
  })
})

test('selection plays only on turn and never converts a hidden play to a response', () => {
  const options = {
    selectedIndex: 0, heroCardSlots: [{ cardId: 'one', isStagedFaceDown: false, canPlayFaceUp: true, canPlayFaceDown: true }],
    groupedActions: {}, hideCardPlaysImmediately: false, canAct: true, heroIsResponder: false,
    humanElevenDecisionPending: false, isPending: false, isAutoStartingHand: false, isDealingCards: false,
  }
  for (const shortcutAction of ['hide_selected', 'hide_primary', 'play_selected', 'play_primary'] as const) {
    const play = { ...options, shortcutAction }
    assert.equal(resolveLiveShortcutIntent({ ...play, canAct: false }), null)
    assert.equal(resolveLiveShortcutIntent({ ...play, isPending: true }), null)
    assert.equal(resolveLiveShortcutIntent({ ...play, heroIsResponder: true }), null)
    assert.equal(resolveLiveShortcutIntent({ ...play, humanElevenDecisionPending: true }), null)
    assert.deepEqual(resolveLiveShortcutIntent(play), {
      kind: 'act', action: { type: shortcutAction.startsWith('hide') ? 'play_face_down' : 'play_face_up', card_id: 'one' },
    })
  }
  const concedeHand = { type: 'concede_hand' } as const
  assert.deepEqual(resolveLiveShortcutIntent({ ...options, shortcutAction: 'decline_raise', groupedActions: { concedeHand } }),
    { kind: 'act', action: concedeHand })
})
