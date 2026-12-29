import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { canReview, reviewMatch } from '../../lib/match-report'
import { listScorebook } from '../../lib/offline-store'
import { isDrill, type Drill } from '../../lib/practice-drill'
import { cachedReview, mistakeKey, practiceMistakes } from '../../lib/practice-mistakes'
import { validScore } from '../../lib/practice-openings'
import type { ScorebookMatch } from '../../lib/scorebook'
import { release } from '../../lib/vega/assets'
import type { Setup } from '../../lib/vega/setup'
import './PracticeMistakes.css'

const queueKey = 'truco.practice.mistakes.v1'
let queue: Setup[] = []

function rememberQueue(setups: Setup[]) {
  queue = setups
  try { sessionStorage.setItem(queueKey, JSON.stringify(setups)) } catch { /* Use memory instead. */ }
}

function nextMistake(score: string | undefined, drill: Drill) {
  if (!score || !drill.mistakes) return
  if (!queue.length) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(queueKey) ?? '[]')
      if (Array.isArray(saved)) queue = saved.filter(s => s && validScore(s.score) && isDrill(s.drill))
    } catch { return }
  }
  const key = mistakeKey({ score, drill, repeat: true })
  const index = queue.findIndex(setup => mistakeKey(setup) === key)
  const next = index >= 0 ? queue[index + 1] : undefined
  if (next) return { ...next, drill: { ...next.drill, mistakes: true as const } }
}

export function NextMistake({ score, drill, start, disabled }: {
  score?: string
  drill: Drill
  start: (setup: Setup) => void
  disabled: boolean
}) {
  const t = useTranslations('Live.mistakes')
  const next = nextMistake(score, drill)
  return next ? <button type="button" className="next-mistake" disabled={disabled} onClick={() => start(next)}>
    {t('next')} →
  </button> : null
}

type Props = { disabled: boolean; start: (setup: Setup) => void }

export function PracticeMistakes({ disabled, start }: Props) {
  const t = useTranslations('Live.mistakes')
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="roster-line drill-range mistakes-link" aria-haspopup="dialog"
      onClick={() => setOpen(true)}>
      <span>{t('title')}</span><i aria-hidden>›</i>
    </button>
    {open && <MistakeList disabled={disabled} start={start} close={() => setOpen(false)} />}
  </>
}

function MistakeList({ disabled, start, close }: Props & { close: () => void }) {
  const t = useTranslations('Live.mistakes')
  const d = useTranslations('Live.drill')
  const analysis = useTranslations('Live.analysis')
  const dialog = useRef<HTMLDialogElement>(null)
  const task = useRef<AbortController | null>(null)
  const [matches, setMatches] = useState<ScorebookMatch[]>()
  const [progress, setProgress] = useState<{ n: number; total: number }>()
  const [failed, setFailed] = useState(false)
  const mistakes = useMemo(() => progress ? [] : practiceMistakes(matches ?? [], release!), [matches, progress])
  const pending = useMemo(() => matches?.filter(match => canReview(match) && !cachedReview(match, release!)) ?? [], [matches])

  useEffect(() => {
    const sheet = dialog.current!
    sheet.showModal()
    let active = true
    listScorebook().then(items => { if (active) setMatches(items) })
      .catch(() => { if (active) setFailed(true) })
    return () => {
      active = false
      task.current?.abort()
      sheet.close()
    }
  }, [])

  async function grade() {
    const run = new AbortController()
    task.current = run
    setFailed(false)
    setProgress({ n: 0, total: pending.length })
    let n = 0
    for (const match of pending) {
      try {
        const report = await reviewMatch(match.id)
        if (run.signal.aborted) return
        setMatches(items => items?.map(item => item.id === match.id ? { ...item, report } : item))
      } catch {
        if (run.signal.aborted) return
        setFailed(true)
      }
      setProgress({ n: ++n, total: pending.length })
    }
    setProgress(undefined)
  }

  function play(setup: Setup) {
    rememberQueue(mistakes.map(item => item.setup))
    close()
    start({ ...setup, drill: { ...setup.drill, mistakes: true } })
  }

  return <dialog ref={dialog} className="roster spot-dialog mistakes-sheet ts-atlas-paper" aria-labelledby="mistakes-title"
    onCancel={event => { event.preventDefault(); close() }}>
    <button type="button" className="roster-back" onClick={close}>← {t('back')}</button>
    <h2 id="mistakes-title" className="roster-heading">{t('title')}</h2>
    <div role="status">
      {failed && <p>{t('failed')}</p>}
      {progress && <p>{t('progress', progress)}</p>}
      {!matches && !failed && <p>{t('loading')}</p>}
      {mistakes.length > 0 && <p>{t('count', { n: mistakes.length })}</p>}
      {matches && !failed && !progress && !mistakes.length && !pending.length && <p>{t('empty')}</p>}
    </div>
    {progress ? <button type="button" className="paper-action" onClick={() => {
      task.current?.abort()
      setProgress(undefined)
    }}>{t('stop')}</button> : <>
      {mistakes.length > 0 && <ol>
        {mistakes.map(({ setup, cards, moves }) => <li key={mistakeKey(setup)}>
          <button type="button" disabled={disabled} onClick={() => play(setup)}>
            <b>{cards.join(' ')}</b>
            <span>{setup.score.replace('x', ' × ')}&emsp;{d('vira')} {setup.drill.vira}</span>
            <small>{d(setup.drill.dealer ? 'lead' : 'deal')}&emsp;{moves ? d('moves', { n: moves }) : d('beginning')}</small>
            <i aria-hidden>›</i>
          </button>
        </li>)}
      </ol>}
      {matches && !failed && <p>{analysis('costlyNote')}</p>}
      {pending.length > 0 && <button type="button" className="paper-action" disabled={disabled}
        onClick={() => void grade()}>{t('grade', { n: pending.length })}</button>}
    </>}
  </dialog>
}
