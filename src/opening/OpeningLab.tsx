'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { classLabels } from '../lib/study-data'
import type { Hand, Lock, Result } from '../lib/opening-locks'
import { startSolver } from './solver'
import s from './OpeningLab.module.css'

const ranks = classLabels(2)
const label = (h: Hand) => h.hand.map(rank => ranks[rank]).join(' ')
const compact = (v: string) => v.toUpperCase().replaceAll(/\s/g, '')
type Status = 'loading' | 'unsupported' | 'failure' | 'ready' | 'solving'

export default function OpeningLab() {
  const locale = useLocale()
  const t = useTranslations('OpeningLocks')
  const solver = useRef<ReturnType<typeof startSolver> | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [attempt, retry] = useState(0)
  const [progress, setProgress] = useState(0)
  const [hands, setHands] = useState<Hand[]>([])
  const [locks, setLocks] = useState<Lock[]>([])
  const [result, setResult] = useState<Result>()
  const [id, select] = useState(228)
  const [editing, setEditing] = useState(false)
  const [revision, setRevision] = useState(0)
  const [reply, setReply] = useState(1)
  const [query, search] = useState('')
  const [onlyLocked, filter] = useState(false)
  const solving = status === 'solving'

  useEffect(() => {
    if (!matchMedia('(min-width: 900px) and (pointer: fine)').matches ||
        !window.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined' ||
        typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') {
      queueMicrotask(() => setStatus('unsupported'))
      return
    }
    const session = startSolver({
      catalog: setHands,
      progress: setProgress,
      ready: () => setStatus('ready'),
      failure: () => setStatus('failure'),
      solved: value => {
        setResult(value)
        setStatus('ready')
      },
    })
    solver.current = session
    return () => session.dispose()
  }, [attempt])

  function change(next: Lock[]) {
    setResult(undefined)
    setEditing(false)
    setRevision(n => n + 1)
    setLocks(next)
    if (!next.length) filter(false)
  }

  const hand = hands[id]
  const byId = new Map(locks.map(l => [l.id, l.mix]))
  const locked = byId.get(id)
  const visible = hands.map((h, i) => ({ i, name: label(h) }))
    .filter(({ i, name }) => (!onlyLocked || byId.has(i)) && compact(name).includes(compact(query)))
  const menus = [t('raise'), ...new Set(hand?.hand.map(rank => t('play', { rank: ranks[rank] })))]
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  const pct = (value: number) => format.format(100 * value) + '%'

  function table(column: number) {
    const base = hand.base[column]
    if (!base) return <p>{t('impossible')}</p>
    const plan = result?.plans[id][column]
    const names = column === 1 ? [t('fold'), t('call')] : menus
    return <table>
      <thead><tr><th>{t('action')}</th><th>{t('base')}</th><th>{t('adapted')}</th>
        {!column && <th>{t('target')}</th>}</tr></thead>
      <tbody>{base.map((p, i) => <tr key={names[i]}>
        <th scope="row">{names[i]}</th><td>{pct(p)}</td>
        <td>{plan ? pct(plan[i]) : '—'}</td>
        {!column && <td><input aria-label={names[i]} name={String(i)} type="number" min="0" max="100"
          step="any" required defaultValue={Number(((locked ?? base)[i] * 100).toFixed(7))} /></td>}
      </tr>)}</tbody>
    </table>
  }

  return <main className={s.page}>
    <div className={s.shell}>
      <a href={`/${locale}/lab/study`}>← {t('back')}</a>
      <header><h1>{t('link')}</h1><strong>{t('game')}</strong></header>
      <p>{t('intro')}</p>
      <div className={s.toolbar}>
        <div role="status">
          {result ? <strong className={result.gap > 0.1 ? s.warn : s.pass}>
            {t(result.gap > 0.1 ? 'miss' : 'pass', {
              gap: result.gap.toFixed(5), seconds: (result.ms / 1000).toFixed(2),
            })}
          </strong> : t(status)}
          {status === 'loading' && <progress value={progress} max="1" />}
        </div>
        {status === 'failure' && <button onClick={() => {
          setProgress(0)
          setStatus('loading')
          retry(attempt + 1)
        }}>{t('retry')}</button>}
        {hand && <>
          <button disabled={!locks.length || solving} onClick={() => change([])}>{t('clear')}</button>
          <button className={s.primary} disabled={editing || !locks.length || status !== 'ready'} onClick={() => {
            setResult(undefined)
            setStatus('solving')
            solver.current?.solve(locks)
          }}>{t('solve', { count: locks.length })}</button>
        </>}
      </div>
      {hand && <div className={s.grid}>
        <aside>
          <input type="search" placeholder={t('find')} aria-label={t('find')}
            value={query} onChange={e => search(e.target.value)} />
          <label><input type="checkbox" checked={onlyLocked} onChange={e => filter(e.target.checked)} />
            {t('locked')} ({locks.length})</label>
          <div className={s.head}><span>{t('hands')} ({visible.length})</span>{t('raise')}</div>
          <div className={s.list} key={query + onlyLocked} ref={node => {
            if (!node || node.dataset.positioned) return
            node.dataset.positioned = 'true'
            const selected = node.querySelector<HTMLElement>('[aria-pressed=true]')
            if (selected) node.scrollTop = selected.offsetTop - node.clientHeight / 2
          }}>
            {visible.map(({ i, name }) => {
              const mix = result?.plans[i][0] ?? byId.get(i) ?? hands[i].base[0]!
              return <button key={i} aria-pressed={id === i} onClick={() => {
                if (id !== i) setEditing(false)
                select(i)
              }}>
                <b>{name}</b>
                {byId.has(i) && <small>{t('fixed')}</small>}
                <span className={s.track}><span style={{ width: mix[0] * 100 + '%' }} /></span>
                <span className={s.frequency}>{pct(mix[0])}</span>
              </button>
            })}
          </div>
        </aside>
        <section>
          <h2>{t('opener')} <span>{label(hand)}</span></h2>
          <form key={id + '/' + revision} onInput={e => {
            setEditing(true)
            const target = e.target as HTMLInputElement
            const inputs = e.currentTarget.querySelectorAll('input')
            inputs[0].setCustomValidity('')
            if (target === inputs[0] && target.validity.valid) {
              const rest = (100 - target.valueAsNumber) / (inputs.length - 1)
              inputs.forEach((input, i) => { if (i) input.value = String(rest) })
            }
          }} onSubmit={e => {
            e.preventDefault()
            const inputs = Array.from(e.currentTarget.querySelectorAll('input'))
            const values = inputs.map(input => input.valueAsNumber)
            const total = values.reduce((a, b) => a + b, 0)
            if (Math.abs(total - 100) > 0.000001) {
              inputs[0].setCustomValidity(t('total'))
              inputs[0].reportValidity()
              return
            }
            change([...locks.filter(l => l.id !== id), { id, mix: values.map(v => v / total) }])
          }}>
            <fieldset disabled={solving}>{table(0)}
              <p>{t('hint')}</p>
              {editing && <p className={s.warn}>{t('unsaved')}</p>}
              <div className={s.buttons}>
                {locked && <button type="button" onClick={() => change(locks.filter(l => l.id !== id))}>{t('remove')}</button>}
                <button className={s.primary}>{t(locked ? 'update' : 'add')}</button>
              </div>
            </fieldset>
          </form>
        </section>
        <section>
          <h2>{t('dealer')} <span>{label(hand)}</span></h2>
          <select value={reply} aria-label={t('facing')} onChange={e => setReply(Number(e.target.value))}>
            <option value={1}>{t('raised')}</option>
            {ranks.map((rank, i) => <option value={i + 2} key={rank}>{t('led', { rank })}</option>)}
          </select>
          {table(reply)}
          <p>{t('dealerHint')}</p>
        </section>
      </div>}
    </div>
  </main>
}
