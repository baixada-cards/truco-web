import dynamic from 'next/dynamic'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { focusDecision, type Decision } from '../../lib/practice-review'
import { winningCall } from '../../lib/vega/recovery'
import { classLabels } from '../../lib/study-data'
import { practiceRelease } from '../../lib/practice-source'
import styles from './LearnFeedback.module.css'
import { useMoveName } from './useMoveName'

const StudyLab = dynamic(() => import('../../StudyLab'))

function useDecisionText({ action, card, analysis }: Decision) {
  const locale = useLocale()
  const t = useTranslations('Live.coach')
  const name = action === 'play_face_down' ? t('hidden', { card: card ?? '?' }) :
    action === 'play_face_up' ? card ?? '?' : t(action)
  if (typeof analysis === 'string') return { name, title: t(analysis), detail: t(analysis + 'Detail') }

  const fmt = (value: number, digits = 1) => value.toLocaleString(locale, { maximumFractionDigits: digits })
  if (analysis.kind === 'recovered') return {
    name, title: analysis.loss ? '−' + fmt(analysis.loss, 2) + ' pp' : t('even'),
    detail: analysis.loss ? t('compare', { win: fmt(analysis.win, 2), best: fmt(analysis.win + analysis.loss, 2) })
      : t('conditionalEven', { win: fmt(analysis.win, 2) }),
  }
  if (analysis.kind === 'conditional') {
    const value = analysis.loss ? '−' + fmt(analysis.loss, 2) : '0'
    return {
      name, title: t('conditional', { value }).replace(' pp','\u00a0pp'),
      detail: analysis.loss ? t('compare', { win: fmt(analysis.win, 2), best: fmt(analysis.win + analysis.loss, 2) })
        : t('conditionalEven', { win: fmt(analysis.win, 2) }),
    }
  }
  const { win, frequency, kind } = analysis
  if (kind === 'loss') return {
    name, title: '−' + fmt(analysis.loss, 2) + ' pp',
    detail: t('compare', { win: fmt(win), best: fmt(win + analysis.loss) }),
  }
  return {
    name, title: t(kind),
    detail: kind === 'mix' ? t('frequency', { pct: fmt(100 * frequency) }) : t('bestDetail'),
  }
}

function ink(item: Decision) {
  if (typeof item.analysis !== 'object') return 'neutral'
  if (item.analysis.kind === 'conditional' || item.analysis.kind === 'recovered') return item.analysis.loss ? 'loss' : 'neutral'
  return item.analysis.kind
}

function PlayRow({ item, index }: { item: Decision; index: number }) {
  const text = useDecisionText(item)
  return <li className={styles.play}>
    <span className={styles.number}>{index + 1}</span>
    <b data-red={/[♥♦]/.test(text.name)}>{text.name}</b>
    <em data-ink={ink(item)} data-practice-entry={item.id}>{text.title}</em>
  </li>
}

export function LearnFeedback({ decisions, rail }: { decisions: Decision[]; rail: boolean }) {
  const t = useTranslations('Live.coach')
  const latest = decisions[decisions.length - 1]
  const text = useDecisionText(latest)
  const [openedAt, setOpenedAt] = useState<number | null>(null)
  const open = openedAt === latest.id
  const note = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [open, latest.id])
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!note.current?.contains(e.target as Node)) setOpenedAt(null) }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      setOpenedAt(null)
      note.current?.querySelector('button')?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return <div ref={note} className={styles.note} data-rail={rail} data-testid="learn-feedback" data-practice-open={open}>
    <span role="status" className={styles.announcement}>{text.name} {text.title}</span>
    {rail && <button type="button" className={styles.tab} aria-expanded={open}
      aria-label={open ? t('close') : t('plays') + ', ' + text.name + ', ' + text.title}
      onClick={() => setOpenedAt(open ? null : latest.id)}>
      {open ? '×' : <><b data-red={/[♥♦]/.test(text.name)}>{text.name}</b><i aria-hidden="true" /></>}
    </button>}
    {(!rail || open) && <div className={styles.paper}>
      <div className={styles.heading}>{t('plays')}</div>
      <ol className={styles.list} ref={list}>
        {decisions.map((item, index) => <PlayRow key={item.id} item={item} index={index} />)}
      </ol>
    </div>}
  </div>
}

// The slip and the paper share the table's coordinate system. Measure the
// original trick, even if the opponent has already started the next one.
export function PracticeSlip({ item, seen }: { item: Decision; seen: { current: number } }) {
  const text = useDecisionText(item)
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const slip = ref.current
    const table = slip?.parentElement
    if (!slip || !table || item.analysis === 'pending' || seen.current >= item.id) return
    let arrival: Animation | undefined
    const frame = requestAnimationFrame(() => {
      seen.current = item.id
      const entry = table.querySelector<HTMLElement>('[data-practice-entry="' + item.id + '"]')
      const target = entry ?? table.querySelector('[data-practice-open] button')
      const slot = table.querySelector('[data-practice-trick="' + item.trick + '"]')
      if (!target || !slot) return
      const base = table.getBoundingClientRect()
      const card = slot.getBoundingClientRect()
      const dest = target.getBoundingClientRect()
      const w = slip.offsetWidth
      const h = slip.offsetHeight
      const stake = table.querySelector('.ft-stake')?.getBoundingClientRect()
      const rail = table.querySelector('.td-rail')?.getBoundingClientRect()
      const center = card.left + card.width / 2
      let left = center - w / 2
      let top = card.bottom + 10
      // Short landscape tables leave room beside the trick instead of below.
      if (top + h + 6 > (rail?.top ?? base.bottom)) {
        left = card.right + 10
        top = card.top + (card.height - h) / 2
      } else if (stake && top < stake.bottom + 6 && top + h > stake.top - 6 &&
          left < stake.right + 6 && left + w > stake.left - 6) {
        left = center <= stake.left + stake.width / 2 ? stake.left - w - 10 : stake.right + 10
        top = Math.min(top, stake.top + (stake.height - h) / 2)
      }
      const x = Math.min(base.width - w - 8, Math.max(8, left - base.left))
      const y = top - base.top
      const dx = dest.left - base.left + (dest.width - w) / 2 - x
      const dy = dest.top - base.top + (dest.height - h) / 2 - y
      // Center the live box even when the webfont arrives during the slip.
      slip.style.left = x + w / 2 + 'px'
      slip.style.top = y + 'px'
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const pose = (tx: number, ty: number, turn: number, size: number) =>
        'translateX(-50%) translate(' + tx + 'px,' + ty + 'px) rotate(' + turn + 'deg) scale(' + size + ')'
      const rest = pose(0, 0, -3, 1)
      const frames = reduced ? [
        { opacity: 1 }, { opacity: 1, offset: .9 }, { opacity: 0 },
      ] : [
        { transform: pose(0, -12, -7, .92), opacity: 0 },
        { transform: pose(0, 2, -2, 1.02), opacity: 1, offset: .045 },
        { transform: rest, opacity: 1, offset: .12 },
        { transform: rest, opacity: 1, offset: .77, easing: 'ease-in' },
        { transform: pose(dx * .48, dy * .6 - 16, 4, .94), opacity: 1, offset: .88, easing: 'ease-out' },
        { transform: pose(dx, dy, 1, entry ? .72 : .4), opacity: 0, offset: 1 },
      ]
      const timing = { duration: reduced ? 1600 : 2100, delay: reduced ? 0 : 30 }
      slip.animate(frames, timing)
      if (entry && !reduced) arrival = entry.animate([{ opacity: 0 }, { opacity: 0, offset: .88 }, { opacity: 1 }],
        { ...timing, fill: 'backwards' })
    })
    return () => {
      cancelAnimationFrame(frame)
      arrival?.cancel()
    }
  }, [item, seen])

  return <div ref={ref} aria-hidden="true" className={styles.slip} data-testid="practice-slip" data-ink={ink(item)}>
    {text.title}
  </div>
}

function DecisionButton({ item, index, selected, select }: {
  item: Decision; index: number; selected: boolean; select: () => void
}) {
  const text = useDecisionText(item)
  return <button type="button" aria-pressed={selected} onClick={select}>
    <span>{index + 1}. {text.name}</span> <em>{text.title}</em>
  </button>
}

function Comparison({ item }: { item: Decision }) {
  const t = useTranslations('Live.coach')
  const locale = useLocale()
  const { point, evidence } = item
  const conditional = typeof item.analysis === 'object' && item.analysis.kind === 'conditional'
  const name = useMoveName(point ? classLabels(point.band.tc, point.vira) : [])
  if (!point) return null
  const pct = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: conditional ? 2 : 1 })
  return <>
    <div className={styles.context}>
      <span>{t('turnup')} <b>{point.vira}</b></span>
      {point.history.length > 0 && <span>{t('line')} <b>{point.history.map(name).join(' → ')}</b></span>}
    </div>
    {item.recovered && <>
      <table className={styles.comparison}>
        <thead><tr><th>{t('choice')}</th><th>{t('winHead')}</th></tr></thead>
        <tbody>{[...item.recovered.actions].sort((a, b) => b.win - a.win).map(a =>
          <tr key={a.c} aria-current={item.code === a.c ? 'true' : undefined}>
            <th scope="row">{name(a.c)} {item.code === a.c && <small>{t('you')}</small>}</th>
            <td>{pct.format(a.win)}</td>
          </tr>)}</tbody>
      </table>
      {conditional && <p className={styles.legend}>{t('conditionalKey')}</p>}
    </>}
    {evidence && (typeof item.analysis === 'object' || ['rare','even','outside','offPath'].includes(item.analysis)) && <>
      <table className={styles.comparison}>
        <thead><tr><th>{t('choice')}</th>{!conditional && <th>{t('frequencyHead')}</th>}<th>{t('winHead')}</th></tr></thead>
        <tbody>{[...evidence.row.actions].sort((a, b) => b.p - a.p || b.q - a.q).map(a =>
          <tr key={a.c} aria-current={item.code === a.c ? 'true' : undefined}>
            <th scope="row">{name(a.c)} {item.code === a.c && <small>{t('you')}</small>}</th>
            {!conditional && <td>{evidence.row.own_reach === 0 ? '—' : <span className={styles.frequency}>
              <span aria-hidden="true"><i style={{ width: a.p * 100 + '%' }} /></span>
              {a.p > 0 && a.p < .001 ? '<' + pct.format(.001) :
                a.p < 1 && a.p > .999 ? '>' + pct.format(.999) : pct.format(a.p)}
            </span>}</td>}
            <td>{pct.format((a.q + 1) / 2)}</td>
          </tr>)}</tbody>
      </table>
      <p className={styles.legend}>{t(conditional ? 'conditionalKey' : 'key')}</p>
    </>}
  </>
}

function DecisionView({ item, manifestUrl, retry }: {
  item: Decision; manifestUrl: string; retry: (item: Decision) => void
}) {
  const text = useDecisionText(item)
  const locale = useLocale()
  const [revision, setRevision] = useState(0)
  const [explore, setExplore] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine)
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
    }
  }, [])
  const t = useTranslations('Live.coach')
  const analysis = useTranslations('Live.analysis')
  if (explore && item.spot && item.code !== undefined) return <>
    <button type="button" className={styles.restore} onClick={() => setExplore(false)}>← {t('returnReview')}</button>
    <StudyLab key={revision} manifestUrl={manifestUrl}
      review={{ spot: item.spot, file: item.evidence?.file, code: item.code, reset: () => setRevision(n => n + 1) }} />
  </>
  const point = item.point
  const cards = point && classLabels(point.band.tc, point.vira)
  const plan = point && typeof item.analysis === 'string' &&
    ['offPath', 'tinyReach', 'translated', 'conflict', 'missing'].includes(item.analysis)
    ? winningCall(point) : undefined
  const hero = point && (point.dealer ? point.band.dealer : 1 - point.band.dealer)
  return <section className={styles.sheet} data-ink={ink(item)}>
    <div className={styles.headline}>
      <div>
        <div className={styles.played}>{t('yourMove')} &nbsp; {text.name}
          {point && hero !== undefined && <> &nbsp; / &nbsp; {point.band.score[hero]}–{point.band.score[1 - hero]}</>}
        </div>
        <h2>{text.title}</h2>
      </div>
      {point && cards && <span className={styles.cards} aria-label={t('original')} role="group">
        {point.hand.map((c, i) => <span key={i}>{cards[c]}</span>)}
      </span>}
    </div>
    {plan && cards && <p><strong>{t(plan.cards.length ? 'winningCall' : 'winningLead', {
      cards: plan.cards.map(rank => cards[rank]).join(' → '), points: plan.points, fold: plan.fold,
    })}</strong></p>}
    <p>{text.detail}</p>
    {item.proof && <p>{item.proof.offPath && t('offPathDetail') + ' '}{analysis('proof')}</p>}
    {item.referenceFrequency !== undefined && <p>
      <strong>{t('reference')}</strong>{' '}{text.name}{' '}
      {item.referenceFrequency>0 && item.referenceFrequency<.0001 ? '<0.01%' :
        item.referenceFrequency<1 && item.referenceFrequency>.9999 ? '>99.99%' :
        item.referenceFrequency.toLocaleString(locale, {style:'percent',maximumFractionDigits:2})}
    </p>}
    {item.translation && <p>{t(`translation.${item.translation}`)} {t('referenceLimit')}</p>}
    <Comparison item={item} />
    {item.analysis === 'unavailable' && item.packetRelease === practiceRelease &&
      <button type="button" onClick={() => retry(item)}>{t('retry')}</button>}
    {item.spot && item.code !== undefined &&
      (online ? <button type="button" onClick={() => setExplore(true)}>{t('explore')} →</button>
        : <p className={styles.legend}>{t('reconnect')}</p>)}
  </section>
}

export function LearnReview({ decisions, manifestUrl, close, retry, archived }: {
  decisions: Decision[]; manifestUrl: string; close: () => void; retry: (item: Decision) => void; archived?: boolean
}) {
  const t = useTranslations('Live.coach')
  const [index, setIndex] = useState(() => focusDecision(decisions))
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  const selected = decisions[index]
  return <dialog ref={dialog} className={styles.review} aria-label={t('review')}
    onCancel={e => { e.preventDefault(); close() }}>
    <header>
      <button type="button" onClick={close}>← {t(archived ? 'scorebook' : 'back')}</button>
      <nav aria-label={t('moves')}>
        {decisions.map((item, i) => <DecisionButton key={item.id} item={item} index={i}
          selected={index === i} select={() => { setIndex(i); dialog.current?.scrollTo(0, 0) }} />)}
      </nav>
    </header>
    <DecisionView retry={retry} key={selected.id} item={selected} manifestUrl={manifestUrl} />
  </dialog>
}

export function OffPath({exit,vira,tc,revisit}:{
  exit:import('../../lib/vega/analysis').Departure
  vira:string
  tc:number
  revisit:()=>void
}) {
  const t=useTranslations('Live.coach')
  const labels=classLabels(tc,vira)
  const c=exit.code
  const move=c<13?labels[c]:c<26?t('hidden',{card:labels[c-13]}):c===26?'↓':
    c<=30?t('raise')+' '+[3,6,9,12][c-27]:t(c===33?'accept_eleven':'accept_raise')
  const ref = useRef<HTMLDivElement>(null)
  const [open,setOpen] = useState(false)
  useEffect(() => {
    const tab = ref.current!
    const outside = (event: PointerEvent) => {
      if (!tab.contains(event.target as Node)) setOpen(false)
    }
    const dismiss = (event: KeyboardEvent) => {
      if (tab.dataset.offPath === 'open' && event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        tab.querySelector('button')?.focus()
      }
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', dismiss, true)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', dismiss, true)
    }
  }, [])
  return <div ref={ref} className={styles.bookmark} data-off-path={open?'open':'closed'}>
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{t('offPath')}</button>
    <div className={styles.fold} aria-hidden={!open}>
      <p>{t(exit.counter?'counterExit':exit.by==='player'?'playerExit':'opponentExit',{n:exit.at+1,move})}</p>
      <button type="button" tabIndex={open?0:-1} onClick={()=>{setOpen(false);revisit()}}>{t('revisit')} →</button>
    </div>
  </div>
}
