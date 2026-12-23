import { nextManilhaRank } from '../components/farol/farol-card-utils'
import type { StatePlay } from './session-api'

export function visibleZap(plays: StatePlay[], turnupRank: string | undefined) {
  if (!turnupRank) return
  const rank = nextManilhaRank(turnupRank)
  return plays.find(play => play.visibility === 'up' &&
    play.card.suit === 'CLUBS' && play.card.rank === rank)
}

// Keep the halo outside the rotated card so it can spread across the table.
export function slamZap(slot: HTMLElement) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const table = slot.closest('.ft-root')
  if (!table) return
  // Only lift the revealed face. The in-flight back must not give away its rank.
  slot.animate({
    scale: [1.24, 1], rotate: ['5deg', '0deg'],
    filter: ['drop-shadow(0 22px 9px #14070099)', 'none'],
  }, { duration: 96, easing: 'ease-in' })
  const rect = slot.getBoundingClientRect()
  const radius = rect.height * 1.22
  const ring = document.createElement('div')
  ring.className = 'ft-zap-impact'
  ring.setAttribute('aria-hidden', 'true')
  Object.assign(ring.style, {
    left: `${rect.left + rect.width / 2 - radius}px`,
    top: `${rect.top + rect.height / 2 - radius}px`,
    width: `${radius * 2}px`,
    height: `${radius * 2}px`,
  })
  document.body.append(ring)
  const pulse = ring.animate({
    transform: ['scale(.38)', 'scale(.82)', 'scale(1.18)'],
    opacity: [0, .63, 0],
  }, { delay: 96, duration: 282, easing: 'cubic-bezier(.16,.69,.28,1)' })
  pulse.onfinish = pulse.oncancel = () => ring.remove()
  for (const piece of table.querySelectorAll('.ft-deck-slot,.ft-hero-hand,.ft-villain-hand,.scorepad')) {
    piece.animate({ translate: ['0 0', '0 -2.8px', '0 0'] }, { delay: 96, duration: 155, easing: 'ease-out' })
  }
}
