'use client'

import { useSearchParams } from 'next/navigation'
import { DECK_SYSTEMS, type DeckSystem } from '../../lib/deck-system'
import { FrenchCard } from '../farol/FrenchCard'
import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { RecentLiveMatch } from '../../lib/live-recent-match'
import { isLocalMatch } from '../../lib/offline-session'
import { isPersona, PERSONAS, NEW_MATCH_DEALER_OPTIONS, type DealerChoice } from '../../lib/live-bot-selection'
import { listScorebook } from '../../lib/offline-store'
import { summarizeScorebook, type ScorebookOpponent, type ScorebookSummary } from '../../lib/scorebook'
import { LanguagePicker } from './LanguagePicker'
import './OpponentRoster.css'

export interface ResumeProps {
  recent: RecentLiveMatch | null
  onResume: (id: string) => void
  online: boolean
}

export function ResumeButton({ recent, onResume, online }: ResumeProps) {
  const t = useTranslations('Live.roster')
  const common = useTranslations('Common')
  const bot = useTranslations('Bot')
  if (!recent) return null
  const { matchId, botKind, youScore, themScore, learn } = recent
  const offline = !online && !isLocalMatch(matchId)
  return (
    <button type="button" className="resume-match" data-testid="launcher-resume"
      disabled={offline} onClick={() => onResume(matchId)}>
      {isPersona(botKind) && <img alt="" src={`/portraits/${botKind}.png`} width="58" height="58" />}
      <span>{learn ? t('resumeLearn') : t('resume')}
        <small>{common('you')} {youScore} – {themScore} {bot(`kind.${botKind}.label`)}</small>
        {offline && <small>{t('offline')}</small>}
      </span>
    </button>
  )
}

interface Props extends ResumeProps {
  deckSystem: DeckSystem
  setDeck: (deck: DeckSystem) => void
  chooseOpponent: boolean
  selected: ScorebookOpponent
  choose: (id: ScorebookOpponent) => void
  dealer: DealerChoice
  setDealer: (value: DealerChoice) => void
  start: (learn: boolean) => void | Promise<void>
  disabled: boolean
  study: boolean
  status: string | null
}

export default function OpponentRoster({ deckSystem, setDeck, chooseOpponent, recent, onResume, selected, choose, dealer, setDealer, start, disabled, online, study, status }: Props) {
  const t = useTranslations('Live.roster')
  const deck = useTranslations('Live.deck')
  const bot = useTranslations('Bot')
  const launcher = useTranslations('Live.launcher')
  const common = useTranslations('Common')
  const locale = useLocale()
  const [summary, setSummary] = useState<ScorebookSummary>()
  const params = useSearchParams()
  const [mode, setMode] = useState<'play' | 'solution' | 'learn' | null>(() =>
    chooseOpponent ? 'play' : params.get('bot') === 'solver' ? 'solution' : null)
  const [last, setLast] = useState<ScorebookOpponent>('bento')
  useEffect(() => {
    if (!mode || summary) return
    let active = true
    listScorebook().then(matches => {
      if (active) setSummary(summarizeScorebook(matches))
    }).catch(() => undefined)
    return () => { active = false }
  }, [mode, summary])
  useEffect(() => {
    if (!mode) return
    const back = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role=alertdialog]')) setMode(null)
    }
    window.addEventListener('keydown', back)
    return () => window.removeEventListener('keydown', back)
  }, [mode])
  const record = summary?.opponents[selected]
  const solved = mode !== 'play'
  const learning = mode === 'learn'
  const label = bot(`kind.${selected}.label`)
  const openMode = (next: NonNullable<typeof mode>) => {
    if (next === 'play') {
      if (selected === 'solver') choose(last)
    } else if (selected !== 'solver') {
      setLast(selected)
      choose('solver')
    }
    setMode(next)
  }

  if (!mode) return (
    <div className={recent ? 'truco-home has-resume' : 'truco-home'} data-testid="truco-home">
      <LanguagePicker variant="launcher" />
      <div className="home-fan" aria-hidden="true">
        <FrenchCard rank={7} suit="copas" />
        <FrenchCard rank={1} suit="espadas" />
        <FrenchCard rank={4} suit="paus" />
      </div>
      <h1><span>Baixada</span>Truco</h1>
      <nav className="home-menu ts-atlas-paper" aria-label={launcher('ariaLabel')}>
        <ResumeButton recent={recent} onResume={onResume} online={online} />
        <button type="button" aria-label={t('play')} data-testid="launcher-play" onClick={() => openMode('play')}>{t('play')}</button>
        <button type="button" data-testid="live-game-launcher-bot-option-solver" onClick={() => openMode('solution')}>{bot('kind.solver.label')}</button>
        <button type="button" data-testid="launcher-learn" onClick={() => openMode('learn')}>{t('learn')}</button>
      </nav>
      <div className="roster-links">
        <a href={`/${locale}/history`} data-testid="live-game-launcher-history-link">{t('book')} →</a>
        {study && (online
          ? <a href={`/${locale}/lab/study`} data-testid="live-game-launcher-lab-link">{t('study')}</a>
          : <span aria-disabled="true">{t('study')}</span>)}
      </div>
    </div>
  )

  return (
    <div className="mmc-slab ts-atlas-paper roster" data-testid="opponent-roster">
      <button type="button" className="roster-back" data-testid="launcher-back" onClick={() => setMode(null)}>← {t('menu')}</button>
      <h1 className="roster-heading">{learning ? t('learn') : solved ? bot('kind.solver.label') : t('choose')}</h1>
      {solved ? <div className="roster-solution"><span>10 × 10</span>{learning && <em>{t('learnTitle')}</em>}</div> :
        <div className="roster-players" role="group" aria-label={launcher('opponent')}>
          {PERSONAS.map(kind => <button key={kind} type="button" aria-pressed={kind === selected}
            data-testid={`live-game-launcher-bot-option-${kind}`} onClick={() => choose(kind)}>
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
      <div className="roster-line">
        <span>{deck('title')}</span>
        <div className="roster-deck" role="group" aria-label={deck('title')}>
          {DECK_SYSTEMS.map(system => <button key={system} type="button" aria-pressed={deckSystem === system}
            data-testid={`roster-deck-${system}`} onClick={() => setDeck(system)}>
            {deck(`${system}.name`)}
          </button>)}
        </div>
      </div>
      <div className="roster-start">
        <button type="button" className="paper-action" aria-label={learning ? t('practice') : launcher('startAria')} data-testid="live-game-launcher-start-button" disabled={disabled || solved !== (selected === 'solver')} onClick={() => void start(learning)}>
          {learning ? t('practice') : solved ? launcher('start') : t('playName', { name: label })}
        </button>
      </div>
      <div className="roster-status" data-testid="live-match-connection-note" role="status">{status}</div>
    </div>
  )

}
