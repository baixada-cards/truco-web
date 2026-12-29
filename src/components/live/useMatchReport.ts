import { useEffect, useState } from 'react'
import { reviewMatch, type MatchReport } from '../../lib/match-report'

// The results screen and replay are keyed by match ID. Older matches may need
// policy downloads, so let the viewer request that backfill explicitly.
export function useMatchReport(id: string, enabled = true) {
  const [attempt, retry] = useState(0)
  const [state, set] = useState<MatchReport | 'loading' | 'failed'>('loading')
  useEffect(() => {
    if (!enabled) return
    let active = true
    reviewMatch(id).then(report => {
      if (active) set(report)
    }).catch(() => { if (active) set('failed') })
    return () => { active = false }
  }, [id, enabled, attempt])
  return {
    report: typeof state === 'object' ? state : undefined,
    failed: state === 'failed',
    retry() { set('loading'); retry(n => n + 1) },
  }
}
