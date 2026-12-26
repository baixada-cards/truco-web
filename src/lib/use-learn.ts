import { assessment, departure, type Departure } from './vega/analysis.ts'
import { move as policyMove } from './vega/table.ts'
import { loadPolicy, release, type Policy } from './vega/assets.ts'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionAction, SessionPayload } from './session-api.ts'
import type { ChartNode } from './study-data.ts'
import { actionCode, inChartWindow, matchesBand, position, reviewSpot, type Spot } from './learn.ts'
import { resolveStudyAssetUrl } from './study-assets.ts'
import { savePracticeHand } from './offline-store.ts'
import { evaluate, retryComparison, type Decision, type PracticeHand } from './practice-review.ts'
import { packetSource, readPacket, type Evidence } from './practice-page.ts'
import { practiceRelease } from './practice-source.ts'

type WindowData = { nodes: ChartNode[]; threshold: number; residue?: number }
type Manifest = { spots: Spot[]; release?: { id: string } }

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
  const ready = useRef<{ observation: SessionPayload['observation']; policy: Policy; exit?: Departure } | null>(null)
  const [exit,setExit] = useState<{observation: SessionPayload['observation']; value?: Departure}>()
  useEffect(() => {
    const observation = session?.observation
    if (!active || !observation || !session?.publicView.hand_in_progress) return
    let alive = true
    void loadPolicy(observation).then(policy => {
      if (!alive) return
      const value = departure(observation,policy)
      ready.current = { observation, policy, exit: value }
      if (value) setExit({ observation, value })
    }).catch(() => { if (alive) setExit(undefined) })
    return () => { alive = false }
  }, [session,active])
  const seq = useRef(0)
  const raise = useRef<{ key: string; at: number } | null>(null)
  const cache = useRef<{ key: string; data: Promise<WindowData | null> } | null>(null)
  const manifest = useRef<Promise<Manifest> | null>(null)
  const hand = useRef<{ record: PracticeHand; closed: boolean } | null>(null)
  const page = useRef<{ key: string; data: Promise<Evidence | null>; compact: boolean } | null>(null)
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
    page.current = null
    hand.current = null
    manifest.current = null
  }, [])

  const lookup = useCallback((before: SessionPayload) => {
    const state = before.state.current_hand?.state
    const key = JSON.stringify([before.matchId, state?.score, state?.dealer])
    const point = position(before, raise.current?.key === key ? raise.current.at : undefined)
    if (before.observation || !point || !inChartWindow(point)) return
    const pageKey = JSON.stringify([key, point])
    if (page.current?.key !== pageKey) {
      const entry = { key: pageKey, compact: false, data: Promise.resolve<Evidence | null>(null) }
      const read = async (): Promise<Evidence | null> => {
        // The pinned public release can start immediately, without an index round trip.
        const source = packetSource(point)
        if (source && manifestUrl.endsWith('/releases/' + practiceRelease + '/manifest.json')) {
          entry.compact = true
          return readPacket(point)
        }
        manifest.current ??= fetch(manifestUrl, { signal: AbortSignal.timeout(10000) })
          .then(res => {
            if (!res.ok) throw Error('Study manifest unavailable')
            return res.json()
          }).catch(error => { manifest.current = null; throw error })
        const index = await manifest.current
        if (source && index.release?.id === practiceRelease) {
          entry.compact = true
          return readPacket(point)
        }
        const deep = point.history.length >= 3
        const windowKey = JSON.stringify([key, point.band.tc, point.hand, deep])
        const spot = index.spots.find(s => s.dealer === point.band.dealer && matchesBand(s, point.band))
          ?? index.spots.find(s => matchesBand(s, point.band))
        const file = deep ? spot?.deep : spot?.file
        if (!file) return null
        if (cache.current?.key !== windowKey) {
          cache.current = { key: windowKey, data: readChart(resolveStudyAssetUrl(file, manifestUrl, window.location.origin), point) }
        }
        const chart = await cache.current.data
        const row = chart?.nodes.find(n => n.history.join() === point.history.join())?.rows[0]
        if (!chart || !row) return null
        return { row, file: spot?.file, threshold: chart.threshold, residue: chart.residue, release: index.release?.id ?? 'legacy' }
      }
      entry.data = read()
      // A prefetch may fail while the player is thinking. Consume the rejection
      // here, and let the committed decision distinguish it from no coverage.
      void entry.data.catch(() => { if (page.current === entry) page.current = null })
      page.current = entry
    }
    return { point, key, page: page.current }
  }, [manifestUrl])

  useEffect(() => {
    if (active && session.publicView.current_player === session.humanPlayer && session.publicView.hand_in_progress) {
      lookup(session)
    }
  }, [active, session, lookup])

  const retry = useCallback((item: Decision) => {
    const group = hand.current
    if (!group?.closed || !match) return
    void retryComparison(item, next => {
      group.record.decisions = group.record.decisions.map(d => d.id === item.id ? next : d)
      if (hand.current === group) setDecisions(group.record.decisions)
      if (next.analysis !== 'pending') void savePracticeHand(match, group.record).catch(() => undefined)
    })
  }, [match])

  const review = useCallback((action: SessionAction, accepted: SessionPayload) => {
    if (!active || accepted.matchId !== session.matchId) return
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
    const score = session.publicView.score
    hand.current ??= { closed: false, record: {
      version: 1, id: crypto.randomUUID(), decisions: [], score: [score[session.humanPlayer], score[session.botPlayer]],
    } }
    const group = hand.current
    group.closed = accepted.publicView.hand_in_progress === false
    const publish = (item: Decision) => {
      const items = group.record.decisions
      const existing = items.findIndex(d => d.id === id)
      if (existing < 0) items.push(item)
      else items[existing] = item
      if (hand.current === group) setDecisions([...items])
      if (group.closed) void savePracticeHand(session.matchId, group.record).catch(() => undefined)
    }
    if (session.observation && code !== undefined && !forced) {
      const point = position(session)
      const item: Decision = { ...move, code, point, spot: point && reviewSpot(point, true), analysis: 'pending' }
      const observation = session.observation
      // The policy is already warm at deal. Publish once in the same
      // React update as the engine's acceptance, never before the move.
      if (ready.current?.observation === observation) {
        const { policy, exit } = ready.current
        try {
          const result = assessment(item, policy(observation.line.map(policyMove)), release!)
          if (exit) result.analysis = 'offPath'
          publish(result)
        } catch { publish({ ...item, analysis: 'unavailable' }) }
        return
      }
      publish(item)
      void loadPolicy(observation).then(policy => {
        const result = assessment(item, policy(observation.line.map(policyMove)), release!)
        // A reduced continuation may have no row of its own. Its prior
        // departure is still observable from this player's history.
        if (departure(observation, policy)) result.analysis = 'offPath'
        publish(result)
      })
        .catch(() => publish({ ...item, analysis: 'unavailable' }))
      return
    }
    if (forced || !entry || code === undefined) {
      publish({ ...move, analysis: forced ? 'forced' : 'missing' })
      return
    }
    const { point, page } = entry
    const item: Decision = { ...move, code, point, spot: reviewSpot(point), analysis: 'pending',
      packetRelease: page.compact ? practiceRelease : undefined }
    publish(item)
    void page.data.then(evidence => publish(evaluate(item, evidence))).catch(() => {
      publish({ ...item, packetRelease: page.compact ? practiceRelease : undefined, analysis: 'unavailable' })
    })
  }, [active, session, lookup])

  const nextHand = useCallback(() => {
    setDecisions([])
    raise.current = null
    cache.current = null
    page.current = null
    hand.current = null
  }, [])
  return { active, start, review, retry, decisions, nextHand, departure: exit && exit.observation === session?.observation ? exit.value : undefined }
}
