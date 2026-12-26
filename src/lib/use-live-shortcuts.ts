'use client'

import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react'

import {
  getLiveShortcutAction,
  getLiveShortcutFromKeyboardEvent,
  type LiveShortcutAction,
  type LiveShortcutMap,
} from './live-keyboard-shortcuts.ts'
import { resolveLiveShortcutIntent } from './live-game-shortcut-intents.ts'
import type { GroupedLiveShortcutActions, LiveShortcutHeroCardState } from './live-game-shortcut-intents.ts'
import type { SessionAction } from './session-api.ts'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * All runtime context the keydown handler needs. Passed by reference so the
 * effect never needs to re-register when these values change.
 */
export type LiveShortcutsContext = {
  handKey: string | null
  openSettings: () => void
  guideOpen: boolean
  faceDownMode: boolean
  shortcutsEnabled: boolean
  shortcuts: LiveShortcutMap
  hideCardPlaysImmediately: boolean
  canAct: boolean
  heroIsResponder: boolean
  humanElevenDecisionPending: boolean
  isPending: boolean
  isAutoStartingHand: boolean
  isDealingCards: boolean
  heroCardSlots: LiveShortcutHeroCardState[]
  groupedActions: GroupedLiveShortcutActions | null
  settingsDrawerOpen: boolean
  strengthGuideAvailable: boolean
  /**
   * True while a dialog/overlay (new-match confirm, match-complete screen,
   * settings drawer, first-run deck picker) covers the table. Game-action
   * shortcuts must not fire into the game behind it.
   */
  gameShortcutsBlocked: boolean

  // Action callbacks
  act: (action: SessionAction) => void
  assignShortcut: (action: LiveShortcutAction, key: string | null) => void
  handleHideCardChoice: (cardId: string) => void
  submitHeroCardAction: (cardId: string, type: 'play_face_up' | 'play_face_down') => void
  toggleStrengthGuide: () => void
  closeStrengthGuide: () => void
}

// ---------------------------------------------------------------------------
// Exported return type
// ---------------------------------------------------------------------------

export type LiveShortcutsState = {
  railRef: RefObject<HTMLDivElement>
  keyboardActive: boolean
  selection: number | null
  previewDown: boolean
  shortcutSheetOpen: boolean
  closeShortcutSheet: () => void
  shortcutCaptureAction: LiveShortcutAction | null
  setShortcutCaptureAction: Dispatch<SetStateAction<LiveShortcutAction | null>>
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * Owns keyboard-shortcut capture state and installs the global keydown handler.
 *
 * Uses a latest-value ref so the keydown listener is registered exactly once
 * and does not need to be torn down / re-added when game state changes.
 *
 * @param ctx - Live context bag. Pass a stable-structured object; the hook
 *   reads the latest values via a ref on every keydown event.
 */
export function useLiveShortcuts(ctx: LiveShortcutsContext): LiveShortcutsState {
  const railRef = useRef<HTMLDivElement>(null)
  const [railActive, setRailActive] = useState(false)
  const [keyboardActive, setKeyboardActive] = useState(false)
  const [shiftHeld, setShiftHeld] = useState(false)
  const [choice, setChoice] = useState<{ hand: string | null; id: string } | null>(null)
  const occupied = ctx.heroCardSlots.flatMap((slot, i) => slot.cardId ? [i] : [])
  const chosen = choice?.hand === ctx.handKey ? ctx.heroCardSlots.findIndex(slot => slot.cardId === choice.id) : -1
  const selected = chosen >= 0 ? chosen : occupied.includes(1) ? 1 : occupied[0]
  const navigation = Boolean(ctx.shortcuts.confirm_alternate || ctx.shortcuts.play_selected || ctx.shortcuts.play_primary || ctx.shortcuts.hide_selected || ctx.shortcuts.hide_primary)
  useEffect(() => {
    setRailActive(false)
  }, [ctx.handKey, ctx.heroIsResponder, ctx.humanElevenDecisionPending, ctx.gameShortcutsBlocked, ctx.canAct])

  const [shortcutCaptureAction, setShortcutCaptureAction] = useState<LiveShortcutAction | null>(null)
  const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false)
  const sheetOpenRef = useRef(shortcutSheetOpen)
  sheetOpenRef.current = shortcutSheetOpen

  useEffect(() => {
    if (ctx.gameShortcutsBlocked || !ctx.shortcutsEnabled) setShortcutSheetOpen(false)
  }, [ctx.gameShortcutsBlocked, ctx.shortcutsEnabled])

  // Keep a ref so the keydown handler always sees current values without
  // needing to be re-registered every render.
  const current = { ...ctx, selected, occupied, keyboardActive, navigation, railActive }
  const ctxRef = useRef(current)
  ctxRef.current = current

  // Also keep a ref to shortcutCaptureAction so the handler can read it
  // without being in its own dep array.
  const captureActionRef = useRef(shortcutCaptureAction)
  captureActionRef.current = shortcutCaptureAction

  // -------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------

  // Clear capture mode when the settings drawer is closed.
  useEffect(() => {
    if (!ctx.settingsDrawerOpen && shortcutCaptureAction) {
      setShortcutCaptureAction(null)
    }
  }, [ctx.settingsDrawerOpen, shortcutCaptureAction])

  // Global keydown handler — registered once.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const c = ctxRef.current
      if ((event.key === ' ' || event.key === 'Enter') && event.target instanceof Element &&
          event.target.closest('[data-practice-open], [data-off-path]')) return
      const captureAction = captureActionRef.current

      const activeElement = document.activeElement as HTMLElement | null
      const tagName = activeElement?.tagName
      const isTextEntry =
        activeElement?.isContentEditable ||
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT'

      if (captureAction) {
        event.preventDefault()

        if (event.key === 'Escape') {
          setShortcutCaptureAction(null)
          return
        }

        if (event.key === 'Backspace' || event.key === 'Delete') {
          c.assignShortcut(captureAction, null)
          setShortcutCaptureAction(null)
          return
        }

        const shortcutKey = getLiveShortcutFromKeyboardEvent(event)
        if (!shortcutKey) return

        c.assignShortcut(captureAction, shortcutKey)
        setShortcutCaptureAction(null)
        return
      }

      if (event.defaultPrevented || isTextEntry || event.metaKey || event.ctrlKey || event.altKey || event.repeat || event.isComposing) return

      if (c.shortcutsEnabled && !c.gameShortcutsBlocked) {
        if (event.key === 'Shift' && c.navigation && !sheetOpenRef.current && !c.guideOpen &&
            c.shortcuts.hide_primary === 'Shift+Space') {
          setKeyboardActive(true)
          setShiftHeld(true)
          return
        }
        const shortcutKey = getLiveShortcutFromKeyboardEvent(event)
        if (!shortcutKey) return
        const answering = Boolean(c.groupedActions?.acceptRaise || c.groupedActions?.acceptEleven)
        const binding = getLiveShortcutAction(c.shortcuts, shortcutKey, answering)
        const unshifted = !binding && event.shiftKey
          ? getLiveShortcutAction(c.shortcuts, shortcutKey.slice(6)) : null
        const shiftedMove = unshifted === 'select_left' || unshifted === 'select_right' ||
          unshifted === 'arrow_left' || unshifted === 'arrow_right' ? unshifted : null
        const shortcutAction = binding === 'confirm_alternate' ? 'play_primary' : binding ?? shiftedMove
        if (shortcutAction) setKeyboardActive(true)
        if (shortcutAction === 'toggle_shortcuts') {
          event.preventDefault()
          c.closeStrengthGuide()
          setShortcutSheetOpen(open => !open)
          return
        }
        // Leave Tab and Escape to the modal, never dispatch a play through it.
        if (sheetOpenRef.current) return
        // Let the guide own confirmation even when its close button has focus.
        // Other explicit bindings, including a reassigned Tab, still work.
        if (c.guideOpen && (event.key === ' ' || event.key === 'Enter')) return
        // Use the actual enabled buttons in display order. Focus is the selection,
        // so Space and pointer clicks go through the same action and locking path.
        const enterRail = shortcutAction === 'select_down' || shortcutAction === 'arrow_down'
        const leaveRail = shortcutAction === 'select_up' || shortcutAction === 'arrow_up'
        const previous = shortcutAction === 'select_left' || shortcutAction === 'arrow_left'
        const next = shortcutAction === 'select_right' || shortcutAction === 'arrow_right'
        if (c.navigation && (enterRail || leaveRail || answering || c.railActive) &&
            (enterRail || leaveRail || previous || next || shortcutAction === 'play_primary')) {
          event.preventDefault()
          if (!c.canAct) return
          const buttons = Array.from(railRef.current?.querySelectorAll<HTMLButtonElement>('[data-rail-action]:enabled') ?? [])
          if (!buttons.length) return
          setKeyboardActive(true)
          if (leaveRail && !answering) {
            buttons.find(button => button === activeElement)?.blur()
            setRailActive(false)
            return
          }
          const focused = buttons.findIndex(button => button === activeElement)
          const start = Math.max(0, buttons.findIndex(button => button.dataset.response === 'accept_raise'))
          if (shortcutAction === 'play_primary') {
            const button = focused >= 0 ? buttons[focused] : answering ? buttons[start] : null
            button?.click()
            button?.blur()
            setRailActive(false)
            return
          }
          const index = focused >= 0 ? focused : start
          const entering = enterRail && !answering && !c.railActive
          const step = entering ? 0 : previous || leaveRail ? -1 : 1
          buttons[(index + step + buttons.length) % buttons.length].focus({ preventScroll: true })
          setRailActive(true)
          return
        }
        if (shortcutAction) {
          if (shortcutAction === 'toggle_strength_guide') {
            if (c.strengthGuideAvailable) {
              event.preventDefault()
              c.toggleStrengthGuide()
            }
            return
          }

          // Consume even an illegal hidden play. Shift+Space must never
          // activate a focused Accept button or scroll the table.
          event.preventDefault()
          if (shortcutAction === 'select_left' || shortcutAction === 'arrow_left' ||
              shortcutAction === 'select_right' || shortcutAction === 'arrow_right') {
            if (!c.occupied.length) return
            const delta = shortcutAction.endsWith('left') ? -1 : 1
            const index = (c.occupied.indexOf(c.selected) + delta + c.occupied.length) % c.occupied.length
            const id = c.heroCardSlots[c.occupied[index]].cardId
            if (id) setChoice({ hand: c.handKey, id })
            return
          }
          const intent = resolveLiveShortcutIntent({
            selectedIndex: c.selected,
            shortcutAction,
            heroCardSlots: c.heroCardSlots,
            groupedActions: c.groupedActions ?? {},
            hideCardPlaysImmediately: c.hideCardPlaysImmediately,
            canAct: c.canAct,
            heroIsResponder: c.heroIsResponder,
            humanElevenDecisionPending: c.humanElevenDecisionPending,
            isPending: c.isPending,
            isAutoStartingHand: c.isAutoStartingHand,
            isDealingCards: c.isDealingCards,
          })

          if (intent) {

            if (intent.kind === 'toggle_face_down') {
              c.handleHideCardChoice(intent.cardId)
              return
            }

            if (intent.action.type === 'play_face_up' || intent.action.type === 'play_face_down') {
              // Explicit face keys bypass the pointer toggle. Space and
              // positional plays still honor the armed face-down mode.
              if (c.faceDownMode && (shortcutAction === 'play_primary' || shortcutAction.startsWith('play_card_'))) {
                c.handleHideCardChoice(intent.action.card_id)
              } else {
                c.submitHeroCardAction(intent.action.card_id, intent.action.type)
              }
              return
            }

            void c.act(intent.action)
            return
          }
        }
      }

    }

    // The previously clicked card may still have focus. Confirmation
    // belongs to the current selection, before a card's own key handler.
    const captureTableKey = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return
      if (event.key === 'Escape' && !event.repeat && !event.isComposing && !event.defaultPrevented &&
          !event.metaKey && !event.ctrlKey && !event.altKey && !sheetOpenRef.current) {
        // Check overlays before document handlers dismiss them, so a single
        // Escape never both cancels an action and opens settings.
        const c = ctxRef.current
        if (!c.shortcutsEnabled || c.gameShortcutsBlocked || c.guideOpen || c.faceDownMode ||
            document.querySelector('[data-practice-open="true"], [data-off-path="open"]')) return
        event.preventDefault()
        event.stopPropagation()
        if (c.keyboardActive && c.navigation) {
          railRef.current?.querySelector<HTMLButtonElement>('[data-rail-action]:focus')?.blur()
          setRailActive(false)
          setKeyboardActive(false)
          setChoice(null)
          setShiftHeld(false)
        } else c.openSettings()
        return
      }
      const c = ctxRef.current
      if ((event.key !== ' ' && event.key !== 'Enter') || event.ctrlKey || event.metaKey || event.altKey || !c.shortcutsEnabled || c.gameShortcutsBlocked || c.guideOpen || sheetOpenRef.current) return
      if (event.repeat) {
        const key = getLiveShortcutFromKeyboardEvent(event)
        if (key && getLiveShortcutAction(c.shortcuts, key)) event.preventDefault()
        return
      }
      handleKeyDown(event)
      if (event.defaultPrevented) event.stopPropagation()
    }
    const release = (event: KeyboardEvent) => {
      if (event.key === 'Shift') setShiftHeld(false)
    }
    const pointer = (event: PointerEvent) => {
      if (event.type === 'pointermove' && !event.movementX && !event.movementY) return
      if (ctxRef.current.railActive) railRef.current?.querySelector<HTMLButtonElement>('[data-rail-action]:focus')?.blur()
      setRailActive(false)
      setKeyboardActive(false)
      setShiftHeld(false)
      const target = event.target instanceof Element ? event.target.closest('[data-hand-card]') : null
      const id = target?.getAttribute('data-hand-card')
      if (id && ctxRef.current.navigation && ctxRef.current.heroCardSlots[ctxRef.current.selected]?.cardId !== id) {
        setChoice({ hand: ctxRef.current.handKey, id })
      }
    }
    const blur = () => setShiftHeld(false)
    window.addEventListener('keydown', captureTableKey, true)
    window.addEventListener('blur', blur)
    window.addEventListener('pointermove', pointer)
    window.addEventListener('pointerdown', pointer)
    window.addEventListener('keyup', release)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', captureTableKey, true)
      window.removeEventListener('blur', blur)
      window.removeEventListener('pointermove', pointer)
      window.removeEventListener('pointerdown', pointer)
      window.removeEventListener('keyup', release)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, []) // registered once — all live state accessed via ctxRef / captureActionRef

  // -------------------------------------------------------------------------
  // Return
  // -------------------------------------------------------------------------

  return {
    railRef,
    keyboardActive,
    selection: !railActive && keyboardActive && navigation && ctx.shortcutsEnabled && !ctx.gameShortcutsBlocked &&
      !ctx.isDealingCards && !ctx.heroIsResponder && !ctx.humanElevenDecisionPending && !shortcutSheetOpen ? selected ?? null : null,
    previewDown: shiftHeld && Boolean(ctx.heroCardSlots[selected]?.canPlayFaceDown),
    shortcutSheetOpen,
    closeShortcutSheet: () => setShortcutSheetOpen(false),
    shortcutCaptureAction,
    setShortcutCaptureAction,
  }
}
