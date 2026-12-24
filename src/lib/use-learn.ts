import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionAction, SessionPayload } from './session-api.ts'
import type { ChartNode } from './study-data.ts'
import { actionCode, grade, matchesBand, position, reviewSpot, type PracticeGrade, type Spot } from './learn.ts'
import { resolveStudyAssetUrl } from './study-assets.ts'

type WindowData = { nodes: ChartNode[]; threshold: number; residue?: number }
type Estimate = PracticeGrade & { frequency: number; win: number }
export type Decision = {
  id: number
  action: SessionAction['type']
  card?: string
  trick: number
  analysis: Estimate | 'missing' | 'pending' | 'forced' | 'uncertain'
  spot?: string
  code?: number
}

export function focusDecision(decisions: Decision[]) {
  let index = 0
  let highest = -1
  decisions.forEach(({ analysis, spot }, i) => {
    if (!spot || typeof analysis !== 'object') return
    const cost = analysis.kind === 'loss' ? analysis.loss : 0
    if (cost > highest) {
      index = i
      highest = cost
    }
  })
  return index
}

function readChart(url: string, point: NonNullable<ReturnType<typeof position>>) {
  return new Promise<WindowData | null>(resolve => {
    const worker = new Worker(new URL('./learn.worker.ts', import.meta.url))
    const finish = (result: WindowData | null) => {
      worker.terminate()
      resolve(result)
    }
    worker.onmessage = event => finish(event.data)
    worker.onerror = () => finish(null)
    worker.postMessage({ url, ...point })
  }).catch(() => null)
}

export function useLearn(session: SessionPayload | null, manifestUrl: string) {
  const [match, setMatch] = useState<string | null>(() => {
    try { return sessionStorage.getItem('truco-practice') } catch { return null }
  })
  const [decisions, setDecisions] = useState<Decision[]>([])
  const active = session?.botKind === 'solver' && session.matchId === match
  const seq = useRef(0)
  const raise = useRef<{ key: string; at: number } | null>(null)
  const cache = useRef<{ key: string; data: Promise<WindowData | null> } | null>(null)
  const manifest = useRef<Promise<Spot[]> | null>(null)
  const start = useCallback((id: string | null) => {
    seq.current++
    setMatch(id)
    try {
      if (id) sessionStorage.setItem('truco-practice', id)
      else sessionStorage.removeItem('truco-practice')
    } catch { /* Storage is optional during a live game. */ }
    setDecisions([])
    raise.current = null
    cache.current = null
    manifest.current = null
  }, [])

  const lookup = useCallback((before: SessionPayload) => {
    const state = before.state.current_hand?.state
    const key = JSON.stringify([before.matchId, state?.score, state?.dealer])
    const point = position(before, raise.current?.key === key ? raise.current.at : undefined)
    if (!point || point.history.length > 3) return
    const deep = point.history.length === 3
    const windowKey = JSON.stringify([key, point.band.tc, point.hand, deep])
    if (cache.current?.key !== windowKey) {
      manifest.current ??= fetch(manifestUrl, { signal: AbortSignal.timeout(10000) })
        .then(async res => res.ok ? (await res.json()).spots as Spot[] : [])
        .catch(() => [])
      const data = manifest.current.then(spots => {
        const spot = spots.find(s => matchesBand(s, point.band))
        const file = deep ? spot?.deep : spot?.file
        return file ? readChart(resolveStudyAssetUrl(file, manifestUrl, window.location.origin), point) : null
      }).catch(() => null)
      cache.current = { key: windowKey, data }
    }
    return { point, key, data: cache.current.data }
  }, [manifestUrl])

  useEffect(() => {
    if (active && session.publicView.current_player === session.humanPlayer && session.publicView.hand_in_progress) {
      lookup(session)
    }
  }, [active, session, lookup])

  const review = useCallback((action: SessionAction) => {
    if (!active) return
    const id = ++seq.current
    const card = 'card_id' in action && session.playerView.hand?.hand.find(c => c.id === action.card_id)
    const suits: Record<string, string> = { HEARTS: '♥', DIAMONDS: '♦', CLUBS: '♣', SPADES: '♠' }
    const trick = session.state.current_hand?.state.completed_rounds.length ?? 0
    const move = { id, trick, action: action.type, card: card ? card.rank + suits[card.suit] : undefined }
    const code = actionCode(session, action)
    const entry = lookup(session)
    if (entry && (code === 27 || code === 31)) {
      raise.current = { key: entry.key, at: entry.point.playCount }
    }
    const forced = session.legalActions.length === 1 && action.type !== 'concede_hand'
    if (forced || !entry || code === undefined) {
      setDecisions(list => [...list, { ...move, analysis: forced ? 'forced' : 'missing' }])
      return
    }
    const { point, data } = entry
    const spot = reviewSpot(point)
    setDecisions(list => [...list, { ...move, code, spot, analysis: 'pending' }])
    // Results may arrive out of order. Update only the matching decision,
    // even if it is no longer the most recent play or the hand has ended.
    void data.then(chart => {
      const row = chart?.nodes.find(n => n.history.join() === point.history.join())?.rows[0]
      const choice = row?.actions.find(a => a.c === code)
      // A lone exported action cannot establish the cost of a choice
      // when the player had other moves in the live game.
      const value = chart && row && grade(row, code, chart.threshold, chart.residue)
      const analysis: Decision['analysis'] = !choice ? 'missing' : !value ? 'uncertain' : {
        ...value, frequency: choice.p, win: (1 + choice.q) * 50,
      }
      setDecisions(list => list.map(item => item.id === id ? { ...item, analysis } : item))
    })
  }, [active, session, lookup])

  const nextHand = useCallback(() => {
    setDecisions([])
    raise.current = null
    cache.current = null
  }, [])
  return { active, start, review, decisions, nextHand }
}
