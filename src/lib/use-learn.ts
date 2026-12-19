import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionAction, SessionPayload } from './session-api.ts'
import type { ChartNode } from './study-data.ts'
import { actionCode, grade, matchesBand, position, type Spot } from './learn.ts'
import { resolveStudyAssetUrl } from './study-assets.ts'

type WindowData = { nodes: ChartNode[]; threshold: number }
type Feedback = NonNullable<ReturnType<typeof grade>> | 'missing' | 'pending' | 'forced'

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
  const [feedback, setFeedback] = useState<Feedback>()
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
    setFeedback(undefined)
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
    const ticket = ++seq.current
    if (session.legalActions.length === 1 && action.type !== 'concede_hand') {
      setFeedback('forced')
      return
    }
    const entry = lookup(session)
    const code = actionCode(session, action)
    if (!entry || code === undefined) {
      setFeedback('missing')
      return
    }
    const { point, key, data } = entry
    if (code === 27 || code === 31) raise.current = { key, at: point.playCount }
    setFeedback('pending')
    void data.then(chart => {
      if (ticket !== seq.current) return
      const node = chart?.nodes.find(n => n.history.join() === point.history.join())
      setFeedback(chart && node ? grade(node.rows[0], code, chart.threshold) ?? 'missing' : 'missing')
    })
  }, [active, session, lookup])

  return { active, start, review, feedback: active ? feedback : undefined, dismiss: () => {
    seq.current++
    setFeedback(undefined)
  } }
}
