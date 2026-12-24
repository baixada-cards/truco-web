import dynamic from 'next/dynamic'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { focusDecision, type Decision } from '../../lib/use-learn'
import styles from './LearnFeedback.module.css'

const StudyLab = dynamic(() => import('../../StudyLab'))

function useDecisionText({ action, card, analysis }: Decision) {
  const locale = useLocale()
  const t = useTranslations('Live.coach')
  const name = action === 'play_face_down' ? t('hidden', { card: card ?? '?' }) :
    action === 'play_face_up' ? card ?? '?' : t(action)
  if (typeof analysis === 'string') return { name, title: t(analysis), detail: t(analysis + 'Detail') }

  const { loss, win, frequency } = analysis
  const fmt = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 })
  const cost = loss === 0 ? '0 pp' : loss < 0.005 ? '<' + fmt(0.01) + ' pp' : '≈' + fmt(loss) + ' pp'
  const mixed = frequency > 0 && frequency < 1
  const pct = frequency < 0.0001 ? '<' + fmt(0.01) : frequency > 0.9999 ? '>' + fmt(99.99) : fmt(100 * frequency)
  return {
    name, cost, mixed,
    title: mixed ? t('mix') : t(loss ? 'cost' : 'best'),
    detail: mixed ? t('mixDetail', { pct }) : t(loss ? 'costDetail' : 'bestDetail'),
    comparison: t('compare', { win: fmt(win), best: fmt(win + loss) }),
  }
}

export function LastDecision({ item }: { item: Decision }) {
  const text = useDecisionText(item)
  return <span className={styles.last} role="status">{text.name} {text.title} {text.cost}</span>
}

export function LearnFeedback({ decision, rail }: { decision: Decision; rail: boolean }) {
  const t = useTranslations('Live.coach')
  const text = useDecisionText(decision)
  const [open, setOpen] = useState(false)
  const note = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!note.current?.contains(e.target as Node)) setOpen(false) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return <div ref={note} className={styles.note} data-rail={rail} data-testid="learn-feedback">
    <button type="button" className={styles.tab} aria-expanded={open} onClick={() => setOpen(!open)}>
      <span role="status" aria-atomic="true">
        <b>{text.name}</b>
        <em>{text.title}</em>
        {text.cost && <span>{text.cost}</span>}
      </span>
    </button>
    {open && <div className={styles.explanation}>
      <strong>{t('yourMove')} &nbsp; {text.name}</strong>
      <p>{text.detail}</p>
      {text.comparison && <p>{text.comparison}</p>}
    </div>}
  </div>
}

function DecisionButton({ item, index, selected, select }: {
  item: Decision; index: number; selected: boolean; select: () => void
}) {
  const text = useDecisionText(item)
  return <button type="button" aria-pressed={selected} onClick={select}>
    <span>{index + 1}. {text.name}</span> <em>{text.title}</em> {text.cost}
  </button>
}

function DecisionView({ item, manifestUrl }: { item: Decision; manifestUrl: string }) {
  const text = useDecisionText(item)
  const [revision, setRevision] = useState(0)
  const t = useTranslations('Live.coach')
  return <>
    <div className={styles.summary}>
      <strong>{t('yourMove')} &nbsp; {text.name}</strong>
      <span>{typeof item.analysis !== 'object' || text.mixed ? text.detail : null} {text.comparison}</span>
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
