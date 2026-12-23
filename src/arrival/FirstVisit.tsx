'use client'

import { useLayoutEffect } from 'react'
import { playArrival } from './launch'

export default function FirstVisit() {
  useLayoutEffect(() => {
    if (location.search || location.hash) return
    let disposed = false
    let dismiss: (() => void) | undefined
    // Wait for the mount to survive React's development-only effect probe.
    queueMicrotask(() => {
      if (disposed) return
      const key = 'baixada-arrival-seen-v1'
      try {
        if (localStorage.getItem(key)) return
        localStorage.setItem(key, '1')
      } catch { return }
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) dismiss = playArrival()
    })
    return () => {
      disposed = true
      dismiss?.()
    }
  }, [])
  return null
}
