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
import { isRival, ARCADE_RIVALS, type ArcadeRival, type DealerChoice } from '../../lib/live-bot-selection'
import { DrillHands } from './DrillHands'
import { allHands, parseRange, turnups, type Drill } from '../../lib/practice-drill'
import { manilhaRankFor } from '../../lib/study-link'
import { defaultOpening, isPracticeOpening, practiceOpenings } from '../../lib/practice-openings'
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
  start: (learn: boolean, practiceOpening?: string, drill?: Drill) => void | Promise<void>
  disabled: boolean
  study: boolean
  status: string | null
}

// Keep a draft across Scorebook round trips without touching the live match slot.
// The position already lives in the player's match setup preferences.
const setupKey = 'truco.practice.setup.v1'
function practiceSetup(recent: RecentLiveMatch | null) {
  const ranges: Record<string, string> = recent?.drill ? { [recent.drill.vira]: recent.drill.range } : {}
  try {
    const saved = JSON.parse(sessionStorage.getItem(setupKey) ?? 'null')
    if (isPracticeOpening(saved?.opening) && turnups.some(v => v.rank === saved.vira)) {
      for (const { rank } of turnups) {
        const range = saved.ranges?.[rank]
        if (typeof range === 'string' && parseRange(range, rank)) ranges[rank] = range
      }
      return { opening: saved.opening, vira: String(saved.vira), ranges }
    }
  } catch { /* Storage may be unavailable. */ }
  return { opening: recent?.practiceOpening ?? defaultOpening, vira: recent?.drill?.vira ?? '4', ranges }
}

export default function OpponentRoster({ chooseOpponent, recent, onResume, selected, choose: selectBot, arcadeRival, rememberRival, dealer, setDealer, start, disabled, online, study, status }: Props) {
  const t = useTranslations('Live.roster')
  const bot = useTranslations('Bot')
  const settings = useTranslations('Live.settings')
  const d = useTranslations('Live.drill')
  const [setup] = useState(() => practiceSetup(recent))
  const [opening, setOpening] = useState(setup.opening)
  const [repeat, setRepeat] = useState(true)
  const [vira, setVira] = useState(setup.vira)
  const [ranges, setRanges] = useState(setup.ranges)
  const [editing, setEditing] = useState(false)
  const range = ranges[vira] ?? allHands
  const position = dealer === 0 ? 0 : 1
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
        if (from === 'learn') setRepeat(hash.get('drill') === '1')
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
    if (!mode || editing) return
    const back = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role=alertdialog]')) setMode(null)
    }
    window.addEventListener('keydown', back)
    return () => window.removeEventListener('keydown', back)
  }, [mode, editing])
  const solved = mode !== 'play'
  const learning = mode === 'learn'
  const record = learning ? summary?.practice : summary?.opponents[selected]
  const locked = learning && repeat
  useEffect(() => {
    if (!learning) return
    try {
      sessionStorage.setItem(setupKey, JSON.stringify({ opening, vira, ranges }))
    } catch { /* In-memory settings still work. */ }
  }, [learning, opening, vira, ranges])
  const historyHash = '#rival=' + selected + (solved ? '&mode=' + mode : '') + (locked ? '&drill=1' : '')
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
      {!learning && <div className="roster-bio" aria-live="polite">
        <strong>{solved ? t('online') : selected === 'solver' ? t('solution') : bot(`kind.${selected}.summary`)}</strong>
        <p>{!solved && selected === 'solver' ? t('visitor') : bot(`kind.${selected}.description`)}</p>
      </div>}
      {learning && <>
        <label className="roster-line drill-repeat">
          <span>{d('repeat')}</span>
          <input type="checkbox" checked={repeat} onChange={event => setRepeat(event.target.checked)} />
        </label>
        {repeat && <label className="roster-line">
          <span>{d('vira')}</span>
          <select value={vira} aria-label={d('vira')} onChange={event => setVira(event.target.value)}>
            {turnups.map(({ rank }) => <option key={rank} value={rank}>{rank} → {d('manilha')} {manilhaRankFor(rank)}</option>)}
          </select>
        </label>}
        <label className="roster-line">
          <span>{d('position')}</span>
          <select value={position} onChange={event => setDealer(event.target.value === '0' ? 0 : 1)}>
            <option value="1">{d('lead')}</option>
            <option value="0">{d('deal')}</option>
          </select>
        </label>
        {repeat && <button className="roster-line drill-range" type="button" onClick={() => setEditing(true)}>
          <span>{d('hands')}</span>
          <b>{range === allHands ? d('all') : range}</b><i aria-hidden="true">›</i>
        </button>}
        {editing && <DrillHands vira={vira} range={range} cancel={() => setEditing(false)} apply={next => {
          setRanges(current => ({ ...current, [vira]: next }))
          setEditing(false)
        }} />}
      </>}
      <a className="roster-line rival-history" href={`/${locale}/history${historyHash}`}
        onClick={() => {
          window.history.replaceState(window.history.state, '', historyHash)
        }}>
        <span>{locked ? d('drills') : t('record')}</span>
        {locked ? <em>{d('deals', { n: summary?.drills.completed ?? 0 })}</em> : record && record.winRate != null ? <div className="roster-result">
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
      {solved && <div className="roster-start">
        <button type="button" autoFocus data-menu-start="" className="paper-action" aria-label={learning ? t('practice') : launcher('startAria')} data-testid="live-game-launcher-start-button" disabled={disabled || solved !== (selected === 'solver')} onClick={() => void start(learning, learning ? opening : undefined, locked ? { vira, dealer: position, range } : undefined)}>
          {learning ? t('practice') : launcher('start')}
        </button>
      </div>}
      <div className="roster-status" data-testid="live-match-connection-note" role="status">{disabled || (solved && !locked) ? status : !solved && selected === 'solver' ? t('endgame') : null}</div>
    </div>
  )

}
