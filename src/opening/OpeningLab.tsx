'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { classLabels } from '../lib/study-data'
import {
  frequencies, maxRounds, meetsTarget, target,
  type Hand, type Lock, type Menu, type Result, type Seat, type Step, type View,
} from '../lib/opening-locks'
import { startSolver } from './solver'
import s from './OpeningLab.module.css'

const ranks = classLabels(2)
const compact = (v: string) => v.toUpperCase().replaceAll(/\s/g, '')
type Status = 'loading' | 'unsupported' | 'failure' | 'ready' | 'solving' | 'refining'

export default function OpeningLab() {
  const locale = useLocale()
  const t = useTranslations('OpeningLocks')
  const solver = useRef<ReturnType<typeof startSolver> | null>(null)
  const destination = useRef<{ menu?: number; hand?: number }>({ hand: 228 })
  const [status, setStatus] = useState<Status>('loading')
  const [attempt, retry] = useState(0)
  const [progress, setProgress] = useState(0)
  const [hands, setHands] = useState<Hand[]>([])
  const [locks, setLocks] = useState<Lock[]>([])
  const [result, setResult] = useState<Result>()
  const [view, setView] = useState<View>()
  const [selected, select] = useState<number>()
  const [moving, setMoving] = useState(false)
  const [editing, setEditing] = useState(false)
  const [revision, setRevision] = useState(0)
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
    function show(next: View) {
      const { menu, hand } = destination.current
      select((next.menus.find(d => d.menu === menu) ?? next.menus.find(d => d.hand === hand) ?? next.menus[0])?.menu)
      setView(next)
      setMoving(false)
      setEditing(false)
      search('')
      filter(false)
    }
    const session = startSolver({
      progress: setProgress,
      ready: (catalog, root) => {
        setHands(catalog)
        show(root)
        setStatus('ready')
      },
      view: show,
      failure: () => {
        setMoving(false)
        setResult(undefined)
        setView(undefined)
        setStatus('failure')
      },
      solved: (value, refining) => {
        setResult(value)
        setStatus(refining ? 'refining' : 'ready')
      },
    })
    solver.current = session
    return () => session.dispose()
  }, [attempt])

  function stop() {
    solver.current?.cancel()
    setStatus('ready')
  }

  function change(next: Lock[]) {
    stop()
    setResult(undefined)
    setEditing(false)
    setRevision(n => n + 1)
    setLocks(next)
    if (!next.some(l => l.location === view?.id)) filter(false)
  }

  const here = locks.filter(l => l.location === view?.id)
  const byMenu = new Map(here.map(l => [l.decision.menu, l.mix]))
  const decision = view?.menus.find(d => d.menu === selected)
  const locked = decision && byMenu.get(decision.menu)
  const adapted = view && result?.plans[view.seat]
  const plan = decision && frequencies(adapted, decision)
  const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  const pct = (v: number) => fmt.format(100 * v) + '%'
  const who = (seat: Seat) => t(seat ? 'dealer' : 'opener')
  const name = (d: Menu) => hands[d.hand].hand.map(r => ranks[r]).join(' ') +
    (d.hidden >= 0 ? ' (' + t('hide', { rank: ranks[d.hidden] }) + ')' : '')
  const visible = view?.menus.filter(d =>
    (!onlyLocked || byMenu.has(d.menu)) && compact(name(d)).includes(compact(query))) ?? []

  function move(id: number, menu?: number) {
    destination.current = { menu, hand: decision?.hand }
    setMoving(true)
    solver.current?.browse(id)
  }

  function action(key: string) {
    if (key.startsWith('card')) return t('play', { rank: ranks[Number(key.slice(4))] })
    if (key.startsWith('hide')) return t('hide', { rank: ranks[Number(key.slice(4))] })
    if (key.startsWith('raise')) return key === 'raise3' ? t('raise') : t('increase', { points: key.slice(5) })
    switch (key) {
      case 'hidden': return t('hidden')
      case 'opening': return t('opening')
      case 'direct': return t('direct')
      case 'match': return t('match')
      case 'pass': return t('check')
      case 'accept': return t('call')
      case 'fold': return t('fold')
      case 'threshold': return t('threshold')
      default: throw Error('Unknown action')
    }
  }

  function stage(step: Step) {
    switch (step.kind) {
      case 1: return t('opening')
      case 2: return t('firstReply')
      case 3: return t('secondLead')
      case 4: return t('secondReply')
      case 5: return t('last')
      case 13: return t('finalOffer')
      default: return t('answer')
    }
  }

  function gap(value: number | null) {
    return value === null ? <span className={s.warn}>{t('unreachable')}</span> :
      <b className={value > target ? s.warn : s.pass}>{value.toFixed(5)} pp</b>
  }

  const current = view?.path.at(-1)
  const spots = new Map(result?.spots.map(v => [v.id, v]))
  const groups = new Map<number, Lock[]>()
  for (const l of locks) {
    if (!groups.has(l.location)) groups.set(l.location, [])
    groups.get(l.location)!.push(l)
  }

  return <main className={s.page}>
    <div className={s.shell}>
      <a href={`/${locale}/lab/study`}>← {t('back')}</a>
      <header><h1>{t('link')}</h1><strong>{t('game')}</strong></header>
      <p>{t('intro')}</p>
      <div className={s.toolbar}>
        <div role="status">
          {result ? <>
            <strong className={meetsTarget(result) ? s.pass : s.warn}>
              {t(result.missing ? 'unverified' : meetsTarget(result) ? 'pass' : 'miss')}
            </strong>
            <span>{t('global')} {gap(result.global)}</span>
            <span>{t('local')} {gap(result.missing ? null : result.local)}</span>
            <span>{(result.ms / 1000).toFixed(2)} s</span>
            {status === 'refining' && <span>{t('refining', { round: result.round + 1, total: maxRounds })}</span>}
          </> : t(status === 'refining' ? 'solving' : status)}
          {status === 'loading' && <progress value={progress} max="1" />}
        </div>
        {status === 'failure' && <button onClick={() => {
          setProgress(0)
          setStatus('loading')
          retry(attempt + 1)
        }}>{t('retry')}</button>}
        {view && <>
          <button disabled={!locks.length && !editing} onClick={() => change([])}>{t('clear')}</button>
          {status === 'refining' || solving
            ? <button onClick={stop}>{t('stop')}</button>
            : <button className={s.primary} disabled={editing || !locks.length || moving} onClick={() => {
              setResult(undefined)
              setStatus('solving')
              solver.current?.solve(locks)
            }}>{t('solve', { count: locks.length })}</button>}
        </>}
      </div>
      {view && current && <>
        <nav className={s.path} aria-label={t('path')}>
          {view.path.map(step => <button key={step.id} disabled={moving || step.id === view.id}
            aria-current={step.id === view.id ? 'step' : undefined} onClick={() => move(step.id)}>
            {action(step.edge)}
          </button>)}
          {view.children.length ? <select value="" disabled={moving} aria-label={t('next')}
            onChange={e => move(Number(e.target.value))}>
            <option value="" disabled>{t('next')}</option>
            {view.children.map(child => <option key={child.id} value={child.id}>
              {action(child.edge)} → {who(child.seat)} / {stage(child)}
            </option>)}
          </select> : <span>{t('end')}</span>}
          {moving && <span>{t('moving')}</span>}
        </nav>
        <div className={s.grid}>
          <aside>
            <input type="search" placeholder={t('find')} aria-label={t('find')}
              value={query} onChange={e => search(e.target.value)} />
            <label><input type="checkbox" checked={onlyLocked} onChange={e => filter(e.target.checked)} />
              {t('locked')} ({here.length})</label>
            <div className={s.head}><span>{t('hands')} ({visible.length})</span>{who(view.seat)}</div>
            <div className={s.list} key={view.id + '/' + query + onlyLocked} ref={node => {
              if (!node || node.dataset.positioned) return
              node.dataset.positioned = 'true'
              const active = node.querySelector<HTMLElement>('[aria-pressed=true]')
              if (active) node.scrollTop = active.offsetTop - node.clientHeight / 2
            }}>
              {visible.map(d => {
                const mix = byMenu.get(d.menu) ?? (result ? frequencies(adapted, d) : d.base)
                return <button key={d.menu} aria-pressed={selected === d.menu} onClick={() => {
                  if (d.menu !== selected) setEditing(false)
                  select(d.menu)
                }}>
                  <b>{name(d)}</b>
                  {byMenu.has(d.menu) && <small>{t('fixed')}</small>}
                  {mix && <span className={s.frequency}>{action(d.actions[0])} {pct(mix[0])}</span>}
                </button>
              })}
            </div>
          </aside>
          <section>
            <div className={s.head}>{stage(current)}</div>
            <h2>{who(view.seat)} {decision && <span>{name(decision)}</span>}</h2>
            {!decision ? <p>{t('forced')}</p> : <form key={view.id + '/' + selected + '/' + revision}
              onInput={e => {
                if (status === 'refining') stop()
                setEditing(true)
                const inputs = e.currentTarget.querySelectorAll('input')
                inputs[0].setCustomValidity('')
                if (e.target === inputs[0] && inputs[0].validity.valid) {
                  const rest = (100 - inputs[0].valueAsNumber) / (inputs.length - 1)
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
                change([...locks.filter(l => l.location !== view.id || l.decision.menu !== selected),
                  { decision, seat: view.seat, location: view.id, path: view.path, mix: values.map(v => v / total) }])
              }}>
              <fieldset disabled={moving || solving}>
                <table>
                  <thead><tr><th>{t('action')}</th><th>{t('base')}</th><th>{t('adapted')}</th><th>{t('target')}</th></tr></thead>
                  <tbody>{decision.actions.map((key, i) => <tr key={key}>
                    <th scope="row">{action(key)}</th>
                    <td>{decision.base ? pct(decision.base[i]) : '—'}</td>
                    <td>{plan ? pct(plan[i]) : '—'}</td>
                    <td><input aria-label={action(key)} type="number" min="0" max="100" step="any" required
                      defaultValue={Number((((locked ?? decision.base)?.[i] ?? 1 / decision.actions.length) * 100).toFixed(7))} /></td>
                  </tr>)}</tbody>
                </table>
                {current.kind === 13 && <p>{t('reduced')}</p>}
                {(!decision.base || (result && !plan)) && <p>{t('noMix')}</p>}
                <p>{t('hint')}</p>
                {editing && <p className={s.warn}>{t('unsaved')}</p>}
                <div className={s.buttons}>
                  {locked && <button type="button" onClick={() => change(locks.filter(l =>
                    l.location !== view.id || l.decision.menu !== selected))}>{t('remove')}</button>}
                  <button className={s.primary}>{t(locked ? 'update' : 'add')}</button>
                </div>
              </fieldset>
            </form>}
          </section>
          <section>
            <h2>{t('saved')} <span>{locks.length}</span></h2>
            <p>{t('quality')}</p>
            <div className={s.saved}>
              {Array.from(groups, ([id, items]) => <div key={id}>
                <button className={s.jump} disabled={moving} onClick={() => move(id, items[0].decision.menu)}>
                  {items[0].path.map(step => action(step.edge)).join(' › ')}
                </button>
                <div className={s.position}>
                  {who(items[0].seat)} / {stage(items[0].path.at(-1)!)}
                  {spots.has(id) && <span>{t('positionGap')} {gap(spots.get(id)!.gap)}</span>}
                </div>
                {items.map(l => <button className={s.savedHand} key={l.decision.menu} disabled={moving}
                  onClick={() => move(id, l.decision.menu)}>
                  {name(l.decision)} <span>{action(l.decision.actions[0])} {pct(l.mix[0])}</span>
                </button>)}
              </div>)}
            </div>
          </section>
        </div>
      </>}
    </div>
  </main>
}
