'use client'

import { useEffect, useRef, type ReactNode, type SyntheticEvent } from 'react'

import './live/PaperMenu.css'
import { navigateGameMenu } from '../lib/game-navigation'

// Let card and stake handlers run first, including inside React portals.
function preventBrowserAction(event: SyntheticEvent) {
  if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]')) return
  event.preventDefault()
}

export default function GameSurface({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const surface = root.current!
    const navigate = (event: KeyboardEvent) => navigateGameMenu(surface, event)
    document.addEventListener('keydown', navigate)
    return () => document.removeEventListener('keydown', navigate)
  }, [])

  return (
    <div ref={root} className="game-surface" onContextMenu={preventBrowserAction} onDragStart={preventBrowserAction}>
      {children}
    </div>
  )
}
