'use client'

import { useSearchParams } from 'next/navigation'
import { playArrival } from '../../arrival/launch'
import { useRivalName } from '../../lib/use-rival-name'
import { menuDirection } from '../../lib/game-navigation'
import { FrenchCard } from '../farol/FrenchCard'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { RecentLiveMatch } from '../../lib/live-recent-match'
import { isLocalMatch } from '../../lib/offline-session'
import { isRival, ARCADE_RIVALS, type ArcadeRival, NEW_MATCH_DEALER_OPTIONS, type DealerChoice } from '../../lib/live-bot-selection'
import { defaultOpening, practiceOpenings } from '../../lib/practice-openings'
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
      {isRival(botKind) && <img alt="" src={`/portraits/${botKind}.png`} width="58" height="58" />}
      <span>{learn ? t('resumeLearn') : t('resume')}
        <small>{common('you')} {youScore} – {themScore} {bot(`kind.${botKind}.label`)}</small>
        {offline && <small>{t('offline')}</small>}
      </span>
    </button>
  )
}

interface Props extends ResumeProps {
  arcadeRival: ArcadeRival
  rememberRival: (id: ArcadeRival) => void
  chooseOpponent: boolean
  selected: ScorebookOpponent
  choose: (id: ScorebookOpponent) => void
  dealer: DealerChoice
  setDealer: (value: DealerChoice) => void
  start: (learn: boolean, practiceOpening?: string) => void | Promise<void>
  disabled: boolean
  study: boolean
  status: string | null
}

export default function OpponentRoster({ chooseOpponent, recent, onResume, selected, choose: selectBot, arcadeRival, rememberRival, dealer, setDealer, start, disabled, online, study, status }: Props) {
  const t = useTranslations('Live.roster')
  const bot = useTranslations('Bot')
  const settings = useTranslations('Live.settings')
  const [opening, setOpening] = useState(defaultOpening)
  const [you, vega] = opening.split('x')
  const [extrasOpen, setExtrasOpen] = useState(false)
  const launcher = useTranslations('Live.launcher')
  const common = useTranslations('Common')
  const locale = useLocale()
  const [summary, setSummary] = useState<ScorebookSummary>()
  const params = useSearchParams()
  const [mode, setMode] = useState<'play' | 'solution' | 'learn' | null>(() =>
    chooseOpponent ? 'play' : params.get('bot') === 'solver' ? 'solution' : null)
  const choose = useCallback((id: ArcadeRival) => {
    rememberRival(id)
    selectBot(id)
  }, [rememberRival, selectBot])
  const swipe = useRef<number | null>(null)
  const thumbs = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const rivals = ARCADE_RIVALS
  const index = rivals.findIndex(id => id === selected)
  const labelFor = useRivalName()

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1))
    const id = hash.get('rival')
    const from = hash.get('mode')
    const rival = rivals.find(kind => kind === id)
    if (rival) {
      if (rival === 'solver' && (from === 'learn' || from === 'solution')) {
        selectBot(rival)
        setMode(from)
      } else {
        choose(rival)
        setMode('play')
      }
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
  }, [choose, rivals, selectBot])

  useEffect(() => {
    if (mode === 'play') thumbs.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected, mode])

  useEffect(() => {
    const row = thumbs.current
    if (!row || rivals.length <= 5) return
    const sync = () => setEdges({
      left: row.scrollLeft > 1,
      right: row.scrollWidth - row.clientWidth - row.scrollLeft > 1,
    })
    const observer = new ResizeObserver(sync)
    observer.observe(row)
    row.addEventListener('scroll', sync)
    return () => {
      observer.disconnect()
      row.removeEventListener('scroll', sync)
    }
  }, [mode, rivals.length])

  function scrollRow(direction: number) {
    const row = thumbs.current
    if (row) row.scrollBy({ left: direction * row.clientWidth / 5 })
  }

  function move(delta: number) {
    const next = rivals[index + delta]
    if (next) choose(next)
  }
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
  const solved = mode !== 'play'
  const learning = mode === 'learn'
  const record = learning ? summary?.practice : summary?.opponents[selected]
  const historyHash = '#rival=' + selected + (solved ? '&mode=' + mode : '')
  const label = labelFor(selected)
  const openMode = (next: NonNullable<typeof mode>) => {
    selectBot(next === 'play' ? arcadeRival : 'solver')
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
      <h1 aria-label="Baixada Truco"><span>Baixada</span></h1>
      <nav className="home-menu ts-atlas-paper" aria-label={launcher('ariaLabel')}>
        <ResumeButton recent={recent} onResume={onResume} online={online} />
        <button type="button" aria-label={t('play')} data-testid="launcher-play" onClick={() => openMode('play')}>{t('play')}</button>
        <button type="button" data-testid="live-game-launcher-bot-option-solver" onClick={() => openMode('solution')}>{t('solution')}</button>
        <button type="button" data-testid="launcher-learn" onClick={() => openMode('learn')}>{t('learn')}</button>
      </nav>
      <div className="roster-links">
        <a href={`/${locale}/history`} data-testid="live-game-launcher-history-link">{t('book')} →</a>
        {study && (online
          ? <a href={`/${locale}/lab/study`} data-testid="live-game-launcher-lab-link">{t('study')}</a>
          : <span aria-disabled="true">{t('study')}</span>)}
        <button type="button" aria-expanded={extrasOpen} aria-controls="home-extras"
          onClick={() => setExtrasOpen(!extrasOpen)}>{settings('section.extras')}</button>
      </div>
      <div id="home-extras" hidden={!extrasOpen}>
        <button type="button" onClick={playArrival}>
          <span aria-hidden="true">▷ </span>{settings('arrival')} <small>0:20</small>
        </button>
      </div>
    </div>
  )

  return (
    <div className="mmc-slab ts-atlas-paper roster" data-testid="opponent-roster">
      <button type="button" className="roster-back" data-testid="launcher-back" onClick={() => setMode(null)}>← {t('menu')}</button>
      <h1 className="roster-heading">{learning ? t('learn') : solved ? t('solution') : t('choose')}</h1>
      {learning ? (
        <label className="roster-opening">
          <strong aria-hidden="true">{t('opening')}</strong>
          <span aria-hidden="true">{you}<em>{common('you')}</em></span>
          <i aria-hidden="true">×</i>
          <span aria-hidden="true">{vega}<em>{label}</em></span>
          <select aria-label={t('openingLabel')} value={opening} onChange={event => setOpening(event.target.value)}>
            {(['tied', 'you', 'vega'] as const).map(group => (
              <optgroup key={group} label={group === 'tied' ? t('tied') : t('atEleven', { name: group === 'you' ? common('you') : label })}>
                {practiceOpenings[group].map(score => (
                  <option key={score} value={score}>{score.replace('x', ' × ')}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      ) : solved ? <div className="roster-solution"><span>10 × 10</span><em>{label}</em></div> :
        <>
          <p className="rival-hint">{t('tapPortrait')}</p>
          <div className="rival-stage" onKeyDown={event => {
            if (event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing) return
            const direction = menuDirection(event.key)
            if (direction === 'left' || direction === 'right') {
              event.preventDefault()
              move(direction === 'left' ? -1 : 1)
              event.currentTarget.querySelector<HTMLButtonElement>('.rival-hero')?.focus()
            }
          }} onPointerDown={event => {
            swipe.current = event.clientX
            if (event.target instanceof Element) event.target.setPointerCapture(event.pointerId)
          }} onPointerCancel={() => { swipe.current = null }} onPointerUp={event => {
            if (swipe.current === null) return
            const delta = event.clientX - swipe.current
            if (Math.abs(delta) > 32) {
              swipe.current = null
              move(delta < 0 ? 1 : -1)
            }
          }} onClickCapture={event => {
            if (event.detail && swipe.current === null) event.stopPropagation()
          }}>
            <button type="button" aria-label={t('previousRival')} disabled={index <= 0} onClick={() => move(-1)}>‹</button>
            <button type="button" autoFocus data-menu-start="" className="rival-hero" aria-label={launcher('startAria')}
              data-testid="live-game-launcher-start-button" disabled={disabled} onClick={() => void start(false)}>
              <img src={`/portraits/${selected}.png`} alt="" draggable={false} width="180" height="180" />
              <span>{label}</span>
            </button>
            <button type="button" aria-label={t('nextRival')} disabled={index === rivals.length - 1} onClick={() => move(1)}>›</button>
          </div>
        </>}
      <div className="roster-bio" aria-live="polite">
        <strong>{learning ? t('feedback') : solved ? t('online') : selected === 'solver' ? t('solution') : bot(`kind.${selected}.summary`)}</strong>
        <p>{learning ? t('learnBody') : !solved && selected === 'solver' ? t('visitor') : bot(`kind.${selected}.description`)}</p>
      </div>
      <a className="roster-line rival-history" href={`/${locale}/history${historyHash}`}
        onClick={() => {
          window.history.replaceState(window.history.state, '', historyHash)
        }}>
        <span>{t('record')}</span>
        {record && record.winRate != null ? <div className="roster-result">
          {record.wins} – {record.losses} ({Math.round(record.winRate * 100)}%)
          <span className="roster-form">{record.lastFive.map((result, i) => <i key={i} className={result} />)}</span>
        </div> : <em>{t('none')}</em>}
        <span aria-hidden="true">›</span>
      </a>
      {!solved && <div className="rival-strip">
        {edges.left && <button className="rival-edge" type="button" aria-label={t('previousRival')} onClick={() => scrollRow(-1)}>‹</button>}
        <div className="roster-players" ref={thumbs} role="group" aria-label={launcher('opponent')}>
          {rivals.map(kind => <button key={kind} type="button" aria-pressed={kind === selected}
            data-testid={`live-game-launcher-bot-option-${kind}`} onClick={() => choose(kind)}>
            <img src={`/portraits/${kind}.png`} alt="" width="64" height="64" />
            <span>{labelFor(kind)}</span>
          </button>)}
        </div>
        {edges.right && <button className="rival-edge" type="button" aria-label={t('nextRival')} onClick={() => scrollRow(1)}>›</button>}
      </div>}
      {learning && <label className="roster-line">
        <span>{launcher('firstDealer')}</span>
        <select value={dealer} onChange={event => setDealer(event.target.value === 'random' ? 'random' : event.target.value === '1' ? 1 : 0)}>
          {NEW_MATCH_DEALER_OPTIONS.map(({ value }) => <option key={value} value={value}>{value === 1 ? label : common(value === 'random' ? 'random' : 'you')}</option>)}
        </select>
      </label>}
      {solved && <div className="roster-start">
        <button type="button" autoFocus data-menu-start="" className="paper-action" aria-label={learning ? t('practice') : launcher('startAria')} data-testid="live-game-launcher-start-button" disabled={disabled || solved !== (selected === 'solver')} onClick={() => void start(learning, learning ? opening : undefined)}>
          {learning ? t('practice') : launcher('start')}
        </button>
      </div>}
      <div className="roster-status" data-testid="live-match-connection-note" role="status">{disabled || solved ? status : selected === 'solver' ? t('endgame') : null}</div>
    </div>
  )

}
