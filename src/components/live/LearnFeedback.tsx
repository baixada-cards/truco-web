import dynamic from 'next/dynamic'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { focusDecision, type Decision } from '../../lib/use-learn'
import styles from './LearnFeedback.module.css'

const StudyLab = dynamic(() => import('../../StudyLab'))

function useDecisionText({ action, card, analysis }: Decision) {
  const locale = useLocale()
  const t = useTranslations('Live.coach')
  const name = action === 'play_face_down' ? t('hidden', { card: card ?? '?' }) :
    action === 'play_face_up' ? card ?? '?' : t(action)
  if (typeof analysis === 'string') return { name, title: t(analysis), detail: t(analysis + 'Detail') }

  const { win, frequency, kind } = analysis
  const fmt = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 })
  if (kind === 'loss') return {
    name, title: '−' + fmt(analysis.loss) + ' pp',
    detail: t('compare', { win: fmt(win), best: fmt(win + analysis.loss) }),
  }
  return {
    name, title: t(kind),
    detail: kind === 'mix' ? t('frequency', { pct: fmt(100 * frequency) }) : t('bestDetail'),
  }
}

function ink(item: Decision) {
  return typeof item.analysis === 'object' ? item.analysis.kind : 'neutral'
}

export function LastDecision({ item }: { item: Decision }) {
  const text = useDecisionText(item)
  return <span className={styles.last} role="status">{text.name} {text.title}</span>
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
      slip.style.left = x + 'px'
      slip.style.top = y + 'px'
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const pose = (tx: number, ty: number, turn: number, size: number) =>
        'translate(' + tx + 'px,' + ty + 'px) rotate(' + turn + 'deg) scale(' + size + ')'
      const rest = pose(0, 0, -3, 1)
      const frames = reduced ? [
        { opacity: 1 }, { opacity: 1, offset: .9 }, { opacity: 0 },
      ] : [
        { transform: pose(0, -12, -7, .92), opacity: 0 },
        { transform: pose(0, 2, -2, 1.02), opacity: 1, offset: .07 },
        { transform: rest, opacity: 1, offset: .12 },
        { transform: rest, opacity: 1, offset: .77, easing: 'ease-in' },
        { transform: pose(dx * .48, dy * .6 - 16, 4, .94), opacity: 1, offset: .88, easing: 'ease-out' },
        { transform: pose(dx, dy, 1, entry ? .72 : .4), opacity: 0, offset: 1 },
      ]
      const timing = { duration: reduced ? 1600 : 2100, delay: reduced ? 0 : 140 }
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

function DecisionView({ item, manifestUrl }: { item: Decision; manifestUrl: string }) {
  const text = useDecisionText(item)
  const [revision, setRevision] = useState(0)
  const t = useTranslations('Live.coach')
  return <>
    <div className={styles.summary}>
      <strong>{t('yourMove')} &nbsp; {text.name}</strong>
      <span>{text.detail}</span>
    </div>
    {item.spot && item.code !== undefined && typeof item.analysis === 'object' &&
      <StudyLab key={revision} manifestUrl={manifestUrl}
        review={{ spot: item.spot, code: item.code, reset: () => setRevision(n => n + 1) }} />}
  </>
}

export function LearnReview({ decisions, manifestUrl, close }: {
  decisions: Decision[]; manifestUrl: string; close: () => void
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
      <button type="button" onClick={close}>← {t('back')}</button>
      <nav aria-label={t('moves')}>
        {decisions.map((item, i) => <DecisionButton key={item.id} item={item} index={i}
          selected={index === i} select={() => { setIndex(i); dialog.current?.scrollTo(0, 0) }} />)}
      </nav>
    </header>
    <DecisionView key={selected.id} item={selected} manifestUrl={manifestUrl} />
  </dialog>
}
