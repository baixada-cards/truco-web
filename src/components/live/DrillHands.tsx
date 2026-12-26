import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { allHands, formatRange, holdings, matchingHands, maxPatterns, maxRangeLength, parseRange, turnups } from '../../lib/practice-drill'
import { classLabels, draftMatchesHand, type HandDraft } from '../../lib/study-data'

type Props = { vira: string; range: string; apply: (value: string) => void; cancel: () => void }

export function DrillHands({ vira, range, apply, cancel }: Props) {
  const t = useTranslations('Live.drill')
  const locale = useLocale()
  const dialog = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState(range)
  const tc = turnups.find(v => v.rank === vira)!.tc
  const labels = classLabels(tc, vira)
  const drafts = useMemo(() => parseRange(text, vira), [text, vira])
  const [lastValid, setLastValid] = useState(() => parseRange(range, vira)!)
  const count = drafts && matchingHands(tc, drafts).count
  const blankRow = drafts && drafts.length > 1 && drafts.some(row => row.every(v => v === null))
  const all = count === 39 * 38 * 37 / 6
  function save() {
    if (drafts && count && !blankRow) apply(all ? allHands : formatRange(drafts, vira))
  }
  const slots = [t('highest'), t('middle'), t('lowest')]

  useEffect(() => {
    const sheet = dialog.current!
    sheet.showModal()
    return () => sheet.close()
  }, [])

  function update(value: string) {
    setText(value)
    const parsed = parseRange(value, vira)
    if (parsed) setLastValid(parsed)
  }
  function write(rows: HandDraft[]) {
    update(formatRange(rows, vira))
  }

  return <dialog className="drill-hands ts-atlas-paper" ref={dialog} aria-labelledby="drill-title"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); cancel() }}>
    <header>
      <button type="button" onClick={cancel}>{t('cancel')}</button>
      <h2 id="drill-title">{t('hands')}</h2>
      <button type="button" onClick={() => update(allHands)}>{t('reset')}</button>
    </header>
    <p>{t('order')}</p>
    <div className="drill-patterns">
      {lastValid.map((row, i) => <div className="drill-pattern" key={i}>
        {row.map((card, j) => <label key={j} className="drill-card">
          <span aria-hidden="true">{card === null ? '?' : labels[card]}</span>
          <select aria-label={slots[j] + ' ' + (i + 1)} value={card ?? ''}
            onChange={event => {
              const value = event.target.value
              write(lastValid.map((r, k) => k !== i ? r : r.map((c, slot) =>
                slot === j ? value === '' ? null : Number(value) : c)))
            }}>
            <option value="">{t('any')}</option>
            {labels.map((label, c) => {
              const proposed = row.map((v, slot) => slot === j ? c : v)
              return <option key={c} value={c} disabled={!holdings(tc).some(h => draftMatchesHand(proposed, h.hand))}>{label}</option>
            }).reverse()}
          </select>
        </label>)}
        {lastValid.length > 1 && <button type="button" aria-label={t('remove', { n: i + 1 })}
          onClick={() => write(lastValid.filter((_, k) => k !== i))}>×</button>}
      </div>)}
    </div>
    <button className="drill-add" type="button" disabled={!drafts || lastValid.length >= maxPatterns ||
      lastValid.some(row => row.every(v => v === null))}
      onClick={() => write([...lastValid, [null, null, null]])}>+ {t('add')}</button>
    <label className="drill-text">{t('notation')}
      <input autoComplete="off" spellCheck={false} autoCapitalize="off" maxLength={maxRangeLength}
        value={text} onChange={event => update(event.target.value)} aria-invalid={!drafts}
        onKeyDown={event => { if (event.key === 'Enter') save() }} />
    </label>
    <p>{t('hint')}</p>
    <footer>
      <span role="status">{blankRow ? t('blankRow') : !count ? t('invalid') : all ? t('all') :
        t('count', { n: count.toLocaleString(locale) })}</span>
      <button type="button" disabled={!count || !!blankRow} onClick={save}>{t('done')}</button>
    </footer>
  </dialog>
}
