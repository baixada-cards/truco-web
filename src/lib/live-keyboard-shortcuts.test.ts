import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  CLASSIC_SHORTCUTS,
  getLiveShortcutAction,
  assignLiveShortcut,
  buildDefaultLiveShortcutMap,
  getLiveShortcutFromKeyboardEvent,
  sanitizeLiveShortcutMap,
} from './live-keyboard-shortcuts.ts'

test('assigning a shortcut clears any conflicting binding', () => {
  const shortcuts = assignLiveShortcut(buildDefaultLiveShortcutMap(), 'raise_stake', '1')

  assert.equal(shortcuts.raise_stake, '1')
  assert.equal(shortcuts.play_card_1, '')
})

test('default shortcuts include tab for the strength guide', () => {
  const shortcuts = buildDefaultLiveShortcutMap()

  assert.equal(shortcuts.toggle_strength_guide, 'Tab')
})

test('keyboard events normalize letter and digit shortcuts consistently', () => {
  assert.equal(
    getLiveShortcutFromKeyboardEvent({ key: 'a', code: 'KeyA', shiftKey: false }),
    'A',
  )
  assert.equal(
    getLiveShortcutFromKeyboardEvent({ key: '!', code: 'Digit1', shiftKey: true }),
    'Shift+1',
  )
  assert.equal(
    getLiveShortcutFromKeyboardEvent({ key: 'Tab', code: 'Tab', shiftKey: false }),
    'Tab',
  )
})

test('sanitizing legacy defaults upgrades to the live shortcut cluster', () => {
  const shortcuts = sanitizeLiveShortcutMap({
    raise_stake: 'T',
    accept_raise: 'A',
    decline_raise: 'D',
  })

  assert.equal(shortcuts.raise_stake, 'Q')
  assert.equal(shortcuts.accept_raise, 'W')
  assert.equal(shortcuts.decline_raise, 'E')
  assert.equal(shortcuts.hide_card_1, 'A')
  assert.equal(shortcuts.hide_card_2, 'S')
  assert.equal(shortcuts.hide_card_3, 'D')
  assert.equal(shortcuts.toggle_strength_guide, 'Tab')
})

test('sanitizing older shortcuts leaves strength guide unassigned when tab is already taken', () => {
  const shortcuts = sanitizeLiveShortcutMap({
    play_card_1: 'Tab',
    play_card_2: '2',
    play_card_3: '3',
    hide_card_1: 'A',
    hide_card_2: 'S',
    hide_card_3: 'D',
    raise_stake: 'Q',
    accept_raise: 'W',
    decline_raise: 'E',
  })

  assert.equal(shortcuts.play_card_1, 'Tab')
  assert.equal(shortcuts.toggle_strength_guide, '')
})

test('shortcut reference follows the typed question mark and respects older custom bindings', () => {
  const shortcuts = buildDefaultLiveShortcutMap()
  assert.equal(shortcuts.toggle_shortcuts, '?')
  for (const [code, shiftKey] of [['Slash', true], ['IntlRo', false], ['Digit7', true]] as const) {
    assert.equal(getLiveShortcutFromKeyboardEvent({ key: '?', code, shiftKey }), '?')
  }
  assert.equal(getLiveShortcutFromKeyboardEvent({ key: '/', code: 'Slash', shiftKey: false }), '/')
  assert.equal(getLiveShortcutFromKeyboardEvent({ key: '/', code: 'Slash', shiftKey: true }), '?')
  const existing = sanitizeLiveShortcutMap({ raise_stake: 'Shift+?' })
  assert.equal(existing.raise_stake, '?')
  assert.equal(existing.toggle_shortcuts, '')
  const changed = assignLiveShortcut(shortcuts, 'toggle_shortcuts', 'h')
  assert.equal(sanitizeLiveShortcutMap(changed).toggle_shortcuts, 'H')
  assert.equal(sanitizeLiveShortcutMap({ toggle_shortcuts: '' }).toggle_shortcuts, '')
})

test('saved Standard bindings drop direct stake keys without changing card preferences', () => {
  const keys = { ...buildDefaultLiveShortcutMap(), play_card_1: 'X' }
  const old = { ...keys, play_selected: 'W', hide_selected: 'S', raise_stake: 'R', accept_raise: 'Space', decline_raise: 'F' }
  const saved = Object.fromEntries(Object.entries(old).filter(([key]) =>
    !['select_up', 'select_down', 'arrow_up', 'arrow_down', 'confirm_alternate'].includes(key)))
  assert.deepEqual(sanitizeLiveShortcutMap(saved), keys)
  assert.equal(getLiveShortcutAction(keys, 's'), 'select_down')
  assert.equal(getLiveShortcutAction(keys, 'Enter'), 'confirm_alternate')
  assert.equal(getLiveShortcutAction(keys, 'r'), null)
  assert.equal(getLiveShortcutAction(keys, 'f'), null)
})

test('Space confirms the current selection unless explicitly reassigned', () => {
  const keys = buildDefaultLiveShortcutMap()
  assert.equal(getLiveShortcutAction(keys, 'Space'), 'play_primary')
  assert.equal(getLiveShortcutAction(keys, 'Space', true), 'play_primary')
  assert.equal(getLiveShortcutAction(keys, 'Shift+Space', true), 'hide_primary')
  assert.equal(getLiveShortcutAction(keys, 'w', true), 'select_up')
  const remap = assignLiveShortcut(keys, 'accept_raise', 'X')
  assert.equal(remap.play_primary, 'Space')
  assert.equal(assignLiveShortcut(remap, 'accept_raise', 'Space').play_primary, 'Space')
  const conflict = assignLiveShortcut(keys, 'decline_raise', 'Space')
  assert.equal(conflict.accept_raise, '')
  assert.equal(conflict.play_primary, '')
})

test('unchanged old defaults upgrade once while Classic and custom layouts round-trip', () => {
  const old = Object.fromEntries(Object.entries(CLASSIC_SHORTCUTS).filter(([, key]) => key))
  assert.deepEqual(sanitizeLiveShortcutMap(old), buildDefaultLiveShortcutMap())
  assert.deepEqual(sanitizeLiveShortcutMap(CLASSIC_SHORTCUTS), CLASSIC_SHORTCUTS)
  const custom = sanitizeLiveShortcutMap({ ...old, raise_stake: 'Space' })
  assert.equal(custom.play_primary, '')
  assert.equal(custom.raise_stake, 'Space')
  assert.deepEqual(sanitizeLiveShortcutMap(custom), custom)
})
