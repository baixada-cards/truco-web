// Keep menu navigation independent of the player's optional card bindings.
export function menuDirection(key: string) {
  switch (key.toLowerCase()) {
    case 'a': case 'arrowleft': return 'left'
    case 'd': case 'arrowright': return 'right'
    case 'w': case 'arrowup': return 'up'
    case 's': case 'arrowdown': return 'down'
    default: return null
  }
}

export function navigateGameMenu(surface: HTMLElement, event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const direction = menuDirection(event.key)
  const confirm = event.key === ' ' || event.key === 'Enter'
  if (!direction && !confirm) return

  const active = document.activeElement
  if (active instanceof HTMLElement && (active.isContentEditable || active.matches('textarea, select, input:not([type=range])'))) return
  const modal = active?.closest('dialog[open]') ?? surface.querySelector('dialog[open]')
  const menu = modal ?? surface.querySelector('[aria-modal="true"]:not([aria-hidden="true"])') ??
    surface.querySelector('[data-game-menu]')
  if (!menu || !surface.contains(menu) || menu.matches('.match-result-overlay') || menu.querySelector('.is-listening')) return

  // Replay owns horizontal seeking and playback while the timeline has focus.
  if (menu.hasAttribute('data-replay') && (direction === 'left' || direction === 'right' ||
      (confirm && active instanceof HTMLInputElement))) return

  const scope = menu.querySelector('[role=listbox]') ?? menu
  const items = Array.from(scope.querySelectorAll<HTMLElement>('button:enabled, a[href], summary, input[type=range]:enabled'))
    .filter(item => item.getClientRects().length && !item.closest('[inert], [aria-hidden=true], [aria-disabled=true]') &&
      getComputedStyle(item).visibility === 'visible')
  if (!items.length) return
  const index = items.findIndex(item => item === active)
  const initial = items.find(item => item.matches('[data-menu-start], .home-menu button'))

  if (confirm) {
    if (event.repeat) event.preventDefault()
    else if (index < 0 && initial) {
      event.preventDefault()
      initial.click()
    } else if (event.key === ' ' && active instanceof HTMLAnchorElement && index >= 0) {
      event.preventDefault()
      active.click()
    }
    return
  }

  event.preventDefault()
  const step = direction === 'up' || direction === 'left' ? -1 : 1
  const start = index >= 0 ? index : initial ? items.indexOf(initial) : step < 0 ? 0 : -1
  items[(start + step + items.length) % items.length].focus()
}
