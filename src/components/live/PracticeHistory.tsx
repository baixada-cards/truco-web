import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { parseRange, turnups } from '../../lib/practice-drill'
import { classLabels, nextLegalRaiseTarget, walkLine } from '../../lib/study-data'
import { serializeStudyString } from '../../lib/study-string'
import { checkedSetup, type Setup } from '../../lib/vega/setup'

type Props = { value: Setup; cancel: () => void; apply: (history: string) => void }
const stakes = [3, 6, 9, 12]

export function PracticeHistory({ value, cancel, apply }: Props) {
  const t = useTranslations('Live.drill')
  const coach = useTranslations('Live.coach')
  const you = useTranslations('Common')('you')
  const locale = useLocale()
  const dialog = useRef<HTMLDialogElement>(null)
  const { dealer, vira, range } = value.drill
  const [history, setHistory] = useState(value.drill.history ?? '')
  const [down, setDown] = useState(false)
  const setup = useMemo(() => checkedSetup({ ...value, drill: { ...value.drill, history } }), [value, history])
  const [typing, setTyping] = useState(!setup)
  const score = value.score.split('x').map(Number) as [number, number]
  const ctx = { dealer, score }
  const tc = turnups.find(v => v.rank === vira)!.tc
  const labels = classLabels(tc, vira)
  const patterns = parseRange(range, vira)!
  const line = setup?.line ?? []
  const { stage, steps, toAct } = walkLine(line, ctx)
  const target = nextLegalRaiseTarget(line, ctx)
  const lastRaise = steps.filter(x => x.code >= 27 && x.code <= 30).at(-1)
  const canRaise = target && lastRaise?.seat !== toAct
  const canHide = stage.kind === 'play' && stage.trick > 1

  useEffect(() => {
    const sheet = dialog.current!
    sheet.showModal()
    return () => sheet.close()
  }, [])

  function notation(next: number[]) {
    return serializeStudyString({ mao: score[1-dealer], pe: score[dealer], tc, viraRankLabel: vira, ctx, line: next,
      drafts: [{ role: dealer ? 'mão' : 'pé', slots: patterns[0], pinned: true }] })
  }
  function write(next: number[]) {
    setHistory(notation(next).split(': ')[1] ?? '')
    setDown(false)
  }
  function name(code: number) {
    if (code < 13) return labels[code]
    if (code < 26) return coach('hidden', { card: labels[code - 13] })
    if (code === 26) return t('down')
    if (code <= 30) return coach('raise') + ' ' + stakes[code - 27]
    return coach(code === 33 ? 'accept_eleven' : 'accept_raise')
  }
  function action(code: number) {
    const next = [...line, code]
    const text = notation(next).split(': ')[1]
    // Use exactly the deal validator used by Start. A legal move which
    // ends the hand is also unavailable as a practice starting point.
    const valid = checkedSetup({ ...value, drill: { ...value.drill, history: text } })
    return <button key={code} type="button" disabled={!valid} onClick={() => write(next)}>{name(code)}</button>
  }
  const labQuery = setup && patterns.length === 1
    ? new URLSearchParams({ s: notation(line), seat: String(dealer) })
    : null
  return <dialog ref={dialog} className="spot-dialog history-sheet ts-atlas-paper" aria-labelledby="history-title"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); cancel() }}>
    <header>
      <button type="button" onClick={cancel}>{t('cancel')}</button>
      <h2 id="history-title">{t('handHistory')}</h2>
      <button type="button" disabled={!history} onClick={() => { write([]) }}>{t('reset')}</button>
    </header>
    <p className="history-context">{score.join(' × ')}&emsp;{t('vira')} {vira}</p>
    {setup && <div className="history-log">
      {!steps.length && <p>{t('instruction')}</p>}
      {[1, 2, 3].map(trick => {
        const moves = steps.filter(s => (s.trick ?? 1) === trick)
        return moves.length > 0 && <div key={trick}>
          <strong>{t('trick', { n: trick })}</strong>
          <ol>{moves.map(({ seat, code }, i) =>
            <li key={i}>{seat ? t('other') : you} <b>{name(code)}</b></li>)}</ol>
        </div>
      })}
    </div>}
    <div className="history-tools">
      <button type="button" disabled={!setup} aria-pressed={typing} onClick={() => { setTyping(!typing); setDown(false) }}>
        {typing ? t('cards') : t('notation')}
      </button>
      <button type="button" disabled={!line.length} onClick={() => { write(line.slice(0, -1)) }}>↶ {t('undo')}</button>
    </div>
    {typing ? <label className="history-text">{t('history')}
      <input maxLength={128} value={history} spellCheck={false} autoCapitalize="none" autoComplete="off"
        onChange={e => setHistory(e.target.value)} aria-invalid={!setup}/>
      <small>{t('example')}</small>
    </label> : setup && <>
      <h3 aria-live="polite">{t(toAct ? 'vegaMove' : 'yourMove')}</h3>
      {stage.kind === 'play' && <div className="history-cards">
        {labels.map((_, i) => action(i + (down ? 13 : 0)))}
      </div>}
      <div className="history-actions">
        {canHide && (toAct ? action(26) :
          <button type="button" aria-pressed={down} onClick={() => setDown(!down)}>{t('down')}</button>)}
        {stage.kind === 'eleven' && action(33)}
        {stage.kind === 'raise-answer' && action(31)}
        {canRaise && action(27 + stakes.indexOf(target))}
      </div>
    </>}
    {!setup && <p role="alert" className="spot-error">{t('invalidLine')}</p>}
    {setup && !!line.length && <small className="spot-limit">{t('scripted')}</small>}
    <footer>
      {labQuery && <a href={`/${locale}/lab/study?${labQuery}`}>{t('lab')} →</a>}
      <button type="button" className="paper-action" disabled={!setup} onClick={() => apply(history.trim())}>{t('done')}</button>
    </footer>
  </dialog>
}
