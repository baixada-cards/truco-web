'use client'

import type { ReactNode, SyntheticEvent } from 'react'

// Let card and stake handlers run first, including inside React portals.
function preventBrowserAction(event: SyntheticEvent) {
  if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]')) return
  event.preventDefault()
}

export default function GameSurface({ children }: { children: ReactNode }) {
  return (
    <div className="game-surface" onContextMenu={preventBrowserAction} onDragStart={preventBrowserAction}>
      {children}
    </div>
  )
}
