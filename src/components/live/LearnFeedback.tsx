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
  const pct = mixed && frequency < 0.0001 ? '<' + fmt(0.01) : mixed && frequency > 0.9999 ? '>' + fmt(99.99) : fmt(100 * frequency)
  return {
    name, title: cost, win: fmt(win), best: fmt(win + loss),
    detail: t('frequency', { pct }),
    comparison: t('compare', { win: fmt(win), best: fmt(win + loss) }),
  }
}

export function LastDecision({ item }: { item: Decision }) {
  const text = useDecisionText(item)
  return <span className={styles.last} role="status">{text.name} {text.title}</span>
}

function PlayRow({ item, index, expanded, toggle }: {
  item: Decision; index: number; expanded: boolean; toggle: () => void
}) {
  const t = useTranslations('Live.coach')
  const text = useDecisionText(item)
  const valued = text.win !== undefined
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Scroll only the notebook, never the table or the page.
    const entry = row.current
    const list = entry?.parentElement
    if (!entry || !list) return
    if (expanded) list.scrollTop = entry.offsetTop
    else if (!entry.nextElementSibling) list.scrollTop = list.scrollHeight
  }, [expanded])

  return <div ref={row} className={styles.entry}>
    <button type="button" className={styles.play} aria-expanded={expanded} onClick={toggle}>
      <span className={styles.number}>{index + 1}</span>
      <b data-red={/[♥♦]/.test(text.name)}>{text.name}</b>
      <span className={styles.cost} data-valued={valued}>{text.title}</span>
      <i aria-hidden="true" />
    </button>
    {expanded && <div className={styles.explanation}>
      {valued && <>
        <strong>{t('chance')}</strong>
        <dl>
          <div><dt>{t('yourMove')}</dt><dd>{text.win}%</dd></div>
          <div><dt>{t('best')}</dt><dd>{text.best}%</dd></div>
        </dl>
      </>}
      <p>{text.detail}</p>
      {valued && <small>{t('units')}</small>}
    </div>}
  </div>
}

export function LearnFeedback({ decisions, rail }: { decisions: Decision[]; rail: boolean }) {
  const t = useTranslations('Live.coach')
  const latest = decisions[decisions.length - 1]
  const text = useDecisionText(latest)
  const [selection, setSelection] = useState<{ latestId: number; row: number | null } | null>(null)
  const open = selection?.latestId === latest.id
  const note = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!note.current?.contains(e.target as Node)) setSelection(null) }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      setSelection(null)
      note.current?.querySelector<HTMLButtonElement>('button[aria-expanded=true]')?.focus()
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
      aria-label={open ? t('close') : t('moves') + ', ' + text.name + ', ' + text.title}
      onClick={() => setSelection(open ? null : { latestId: latest.id, row: latest.id })}>
      {open ? '×' : <><b data-red={/[♥♦]/.test(text.name)}>{text.name}</b><span>{text.title}</span><i aria-hidden="true" /></>}
    </button>}
    {(!rail || open) && <div className={styles.paper}>
      <div className={styles.heading}><span>{t('plays')}</span><span>{t('cost')}</span></div>
      <div className={styles.list}>
        {decisions.map((item, index) => {
          const expanded = open && item.id === selection.row
          return <PlayRow key={item.id} item={item} index={index} expanded={expanded}
            toggle={() => setSelection(expanded && !rail ? null : { latestId: latest.id, row: expanded ? null : item.id })} />
        })}
      </div>
    </div>}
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
      <span>{text.detail} {text.comparison}</span>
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
