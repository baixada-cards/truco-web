'use client'

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { PERSONAS, NEW_MATCH_DEALER_OPTIONS, type DealerChoice } from '../../lib/live-bot-selection'
import { listScorebook } from '../../lib/offline-store'
import { summarizeScorebook, type ScorebookOpponent, type ScorebookSummary } from '../../lib/scorebook'
import { LanguagePicker } from './LanguagePicker'
import './OpponentRoster.css'

interface Props {
  selected: ScorebookOpponent
  choose: (id: ScorebookOpponent) => void
  dealer: DealerChoice
  setDealer: (value: DealerChoice) => void
  start: (learn: boolean) => void | Promise<void>
  disabled: boolean
  online: boolean
  study: boolean
  status: string | null
}

export default function OpponentRoster({ selected, choose, dealer, setDealer, start, disabled, online, study, status }: Props) {
  const t = useTranslations('Live.roster')
  const bot = useTranslations('Bot')
  const launcher = useTranslations('Live.launcher')
  const common = useTranslations('Common')
  const locale = useLocale()
  const [summary, setSummary] = useState<ScorebookSummary>()
  const [practice, setPractice] = useState(false)
  const [last, setLast] = useState<ScorebookOpponent>('bento')
  useEffect(() => {
    let active = true
    listScorebook().then(matches => {
      if (active) setSummary(summarizeScorebook(matches))
    }).catch(() => undefined)
    return () => { active = false }
  }, [])
  const record = summary?.opponents[selected]
  const solved = selected === 'solver'
  const learning = solved && practice
  const label = bot(`kind.${selected}.label`)
  const pick = (kind: ScorebookOpponent) => {
    if (kind === 'solver' && !solved) setLast(selected)
    choose(kind)
  }
  return (
    <div className="mmc-slab ts-atlas-paper roster" data-testid="opponent-roster">
      <LanguagePicker variant="launcher" />
      <div className="mmc-eyebrow">Baixada</div>
      <h1 className="mmc-title">Truco</h1>
      <nav className="roster-modes">
        <button type="button" aria-label={t('play')} aria-pressed={!solved} onClick={() => solved && pick(last)}>{t('play')}<small>{t('local')}</small></button>
        <button type="button" aria-pressed={solved && !learning} data-testid="live-game-launcher-bot-option-solver" onClick={() => { setPractice(false); pick('solver') }}>{bot('kind.solver.label')}<small>{t('endgame')}</small></button>
        <button type="button" aria-pressed={learning} data-testid="launcher-learn" onClick={() => { setPractice(true); pick('solver') }}>{t('learn')}<small>{t('feedback')}</small></button>
      </nav>
      {solved ? <div className="roster-solution"><span>10 × 10</span><em>{learning ? t('learnTitle') : label}</em></div> :
        <div className="roster-players" role="group" aria-label={launcher('opponent')}>
          {PERSONAS.map(kind => <button key={kind} type="button" aria-pressed={kind === selected}
            data-testid={`live-game-launcher-bot-option-${kind}`} onClick={() => pick(kind)}>
            <img src={`/portraits/${kind}.png`} alt="" width="128" height="128" />
            <span>{bot(`kind.${kind}.label`)}</span>
          </button>)}
        </div>}
      <div className="roster-bio" aria-live="polite">
        <strong>{learning ? t('feedback') : solved ? t('online') : bot(`kind.${selected}.summary`)}</strong>
        <p>{learning ? t('learnBody') : bot(`kind.${selected}.description`)}</p>
      </div>
      <div className="roster-line">
        <span>{t('record')}</span>
        {record && record.winRate != null ? <div className="roster-result">
          {record.wins} – {record.losses} ({Math.round(record.winRate * 100)}%)
          <span className="roster-form">{record.lastFive.map((result, i) => <i key={i} className={result} />)}</span>
        </div> : <em>{t('none')}</em>}
      </div>
      <label className="roster-line">
        <span>{launcher('firstDealer')}</span>
        <select value={dealer} onChange={event => setDealer(event.target.value === 'random' ? 'random' : event.target.value === '1' ? 1 : 0)}>
          {NEW_MATCH_DEALER_OPTIONS.map(({ value }) => <option key={value} value={value}>{common(value === 'random' ? 'random' : value === 0 ? 'you' : 'them')}</option>)}
        </select>
      </label>
      <div className="roster-start">
        <button type="button" className="mmc-cta" aria-label={learning ? t('practice') : launcher('startAria')} data-testid="live-game-launcher-start-button" disabled={disabled} onClick={() => void start(learning)}>
          {learning ? t('practice') : solved ? launcher('start') : t('playName', { name: label })}
        </button>
      </div>
      <div className="roster-links">
        <a href={`/${locale}/history`} data-testid="live-game-launcher-history-link">{t('book')} →</a>
        {study && (online
          ? <a href={`/${locale}/lab/study`} data-testid="live-game-launcher-lab-link">{t('study')}</a>
          : <span aria-disabled="true">{t('study')}</span>)}
      </div>
      <div className="roster-status" data-testid="live-match-connection-note" role="status">{status}</div>
    </div>
  )

}
