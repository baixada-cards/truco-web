export type LiveShortcutAction =
  | 'select_up'
  | 'select_down'
  | 'arrow_up'
  | 'arrow_down'
  | 'confirm_alternate'
  | 'select_left'
  | 'select_right'
  | 'arrow_left'
  | 'arrow_right'
  | 'play_selected'
  | 'hide_selected'
  | 'play_primary'
  | 'hide_primary'
  | 'play_card_1'
  | 'play_card_2'
  | 'play_card_3'
  | 'hide_card_1'
  | 'hide_card_2'
  | 'hide_card_3'
  | 'raise_stake'
  | 'accept_raise'
  | 'decline_raise'
  | 'toggle_strength_guide'
  | 'toggle_shortcuts'

export type LiveShortcutMap = Record<LiveShortcutAction, string>

export const CLASSIC_SHORTCUTS: LiveShortcutMap = {
  select_up: '',
  select_down: '',
  arrow_up: '',
  arrow_down: '',
  confirm_alternate: '',
  select_left: '',
  select_right: '',
  arrow_left: '',
  arrow_right: '',
  play_selected: '',
  hide_selected: '',
  play_primary: '',
  hide_primary: '',
  play_card_1: '1',
  play_card_2: '2',
  play_card_3: '3',
  hide_card_1: 'A',
  hide_card_2: 'S',
  hide_card_3: 'D',
  raise_stake: 'Q',
  accept_raise: 'W',
  decline_raise: 'E',
  toggle_strength_guide: 'Tab',
  toggle_shortcuts: '?',
}

export const DEFAULT_LIVE_SHORTCUTS: LiveShortcutMap = {
  ...CLASSIC_SHORTCUTS,
  select_left: 'A',
  select_right: 'D',
  arrow_left: 'ArrowLeft',
  arrow_right: 'ArrowRight',
  select_up: 'W',
  select_down: 'S',
  arrow_up: 'ArrowUp',
  arrow_down: 'ArrowDown',
  confirm_alternate: 'Enter',
  play_primary: 'Space',
  hide_primary: 'Shift+Space',
  hide_card_1: 'Shift+1',
  hide_card_2: 'Shift+2',
  hide_card_3: 'Shift+3',
  raise_stake: '',
  accept_raise: '',
  decline_raise: '',
}

export const LIVE_SHORTCUT_ACTIONS: LiveShortcutAction[] = [
  'select_up',
  'select_down',
  'arrow_up',
  'arrow_down',
  'confirm_alternate',
  'select_left',
  'select_right',
  'arrow_left',
  'arrow_right',
  'play_selected',
  'hide_selected',
  'play_primary',
  'hide_primary',
  'play_card_1',
  'play_card_2',
  'play_card_3',
  'hide_card_1',
  'hide_card_2',
  'hide_card_3',
  'raise_stake',
  'accept_raise',
  'decline_raise',
  'toggle_strength_guide',
  'toggle_shortcuts',
]

export const LIVE_SHORTCUT_LABELS: Record<LiveShortcutAction, string> = {
  select_up: 'Move up',
  select_down: 'Move down',
  arrow_up: 'Move up (alternate)',
  arrow_down: 'Move down (alternate)',
  confirm_alternate: 'Confirm (alternate)',
  select_left: 'Select left',
  select_right: 'Select right',
  arrow_left: 'Select left (alternate)',
  arrow_right: 'Select right (alternate)',
  play_selected: 'Play face up',
  hide_selected: 'Play face down',
  play_primary: 'Play selected card',
  hide_primary: 'Play face down (alternate)',
  play_card_1: 'Play Your Card 1',
  play_card_2: 'Play Your Card 2',
  play_card_3: 'Play Your Card 3',
  hide_card_1: 'Hide Your Card 1',
  hide_card_2: 'Hide Your Card 2',
  hide_card_3: 'Hide Your Card 3',
  raise_stake: 'Raise Stake',
  accept_raise: 'Accept',
  decline_raise: 'Fold / Decline',
  toggle_strength_guide: 'Toggle Manilhas Guide',
  toggle_shortcuts: 'Show shortcuts',
}

function canonicalizeShortcutToken(token: string) {
  if (token === ' ') return 'Space'
  if (token.length === 1) return token.toUpperCase()
  return token
}

export function buildDefaultLiveShortcutMap(): LiveShortcutMap {
  return { ...DEFAULT_LIVE_SHORTCUTS }
}

export function normalizeLiveShortcutKey(key: string) {
  if (key === 'Shift+?' || key === 'Shift+/') return '?'
  return key
    .split('+')
    .map((token) => canonicalizeShortcutToken(token.trim()))
    .filter(Boolean)
    .join('+')
}

function getShortcutBaseKey(key: string, code?: string) {
  if (key === ' ') return 'Space'
  if (code?.startsWith('Digit')) return code.slice(5)
  if (code?.startsWith('Key')) return code.slice(3).toUpperCase()
  if (key.length === 1) return key.toUpperCase()
  return key
}

export function getLiveShortcutFromKeyboardEvent(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey'>,
) {
  // The question mark can live on Slash, a number key or its own key.
  if (event.key === '?') return '?'
  const baseKey = getShortcutBaseKey(event.key, event.code)
  if (['Shift', 'Control', 'Alt', 'Meta'].includes(baseKey)) return null

  const modifiers: string[] = []
  if (event.shiftKey) modifiers.push('Shift')

  return normalizeLiveShortcutKey([...modifiers, baseKey].join('+'))
}

export function sanitizeLiveShortcutMap(value: unknown): LiveShortcutMap {
  const source = value && typeof value === 'object' ? value as Partial<LiveShortcutMap> : {}
  // Older saves contain the entire default map even if the player never
  // customized it. Only upgrade an exact match. Explicit Classic includes
  // blank selection bindings, so it survives a reload.
  const old = typeof source.select_left !== 'string'
  const stored = LIVE_SHORTCUT_ACTIONS.filter(action => typeof source[action] === 'string')
  const legacy = old && source.raise_stake === 'T' && source.accept_raise === 'A' &&
    source.decline_raise === 'D' && !source.hide_card_1
  if (legacy) {
    return sanitizeLiveShortcutMap({ ...source, raise_stake: 'Q', accept_raise: 'W', decline_raise: 'E' })
  }
  if (!stored.length || (old && source.raise_stake === 'Q' && source.accept_raise === 'W' &&
      source.decline_raise === 'E' && source.hide_card_3 === 'D' &&
      stored.every(action => source[action] === CLASSIC_SHORTCUTS[action]))) {
    return buildDefaultLiveShortcutMap()
  }
  // Previously saved Standard layouts had direct stake keys. Keep unrelated edits.
  const previousStandard = !old && source.raise_stake === 'R' &&
    source.accept_raise === 'Space' && source.decline_raise === 'F'
  const savedClassic = source.select_up === undefined && !source.play_primary && !source.select_left && !source.select_right
  const result = { ...(old || savedClassic ? CLASSIC_SHORTCUTS : DEFAULT_LIVE_SHORTCUTS) }
  for (const action of stored) result[action] = normalizeLiveShortcutKey(source[action]!)
  if (!old && source.select_up === undefined) {
    if (source.play_selected === 'W') result.play_selected = ''
    if (source.hide_selected === 'S') result.hide_selected = ''
  }
  if (previousStandard) {
    result.raise_stake = ''
    result.accept_raise = ''
    result.decline_raise = ''
  }
  for (const action of LIVE_SHORTCUT_ACTIONS) {
    if (!stored.includes(action) && stored.some(other => result[other] === result[action] && !canShare(action, other))) {
      result[action] = ''
    }
  }
  return result
}

function canShare(a: LiveShortcutAction, b: LiveShortcutAction) {
  return (a === 'accept_raise' && b === 'play_primary') || (b === 'accept_raise' && a === 'play_primary')
}

export function assignLiveShortcut(
  shortcuts: LiveShortcutMap,
  action: LiveShortcutAction,
  key: string | null,
) {
  const nextShortcuts = { ...shortcuts }

  if (!key) {
    nextShortcuts[action] = ''
    return nextShortcuts
  }

  const normalizedKey = normalizeLiveShortcutKey(key)

  for (const shortcutAction of LIVE_SHORTCUT_ACTIONS) {
    if (shortcutAction !== action && !canShare(action, shortcutAction) && nextShortcuts[shortcutAction] === normalizedKey) {
      nextShortcuts[shortcutAction] = ''
    }
  }

  nextShortcuts[action] = normalizedKey
  return nextShortcuts
}

export function getLiveShortcutAction(shortcuts: LiveShortcutMap, key: string, answering = false) {
  const normalizedKey = normalizeLiveShortcutKey(key)
  if (answering && shortcuts.accept_raise === normalizedKey) return 'accept_raise'
  return LIVE_SHORTCUT_ACTIONS.find((action) => shortcuts[action] === normalizedKey) ?? null
}
