'use client'

import { localVega } from './lib/vega/assets'
import { isLocalMatch } from './lib/offline-session'
import { AdjustedRate } from './components/live/MatchReview'
import { LearnReview } from './components/live/LearnFeedback'
import { retryComparison, type PracticeHand } from './lib/practice-review'
import { PaperConfirmation } from './components/live/PaperConfirmation'
import { useTranslations } from 'next-intl'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppLocale } from './i18n/locales'
import { decisionKind, ledger, replaySummary, type Decision } from './lib/replay'
import { canReview } from './lib/match-report'
import { ScorebookElo } from './ScorebookElo'
import { ScorebookReplay } from './ScorebookReplay'
import { clearStoredLastHandReview } from './lib/live-hand-review'
import { clearRecentLiveMatch, readRecentLiveMatch } from './lib/live-recent-match'
import { analysisEvent, listScorebook, readFrames, removeScorebookMatch, savePracticeHand } from './lib/offline-store'
import { ARCADE_RIVALS } from './lib/live-bot-selection'
import { useRivalName } from './lib/use-rival-name'
import { isFullGame, scorebookOpponent, summarizeMatches, summarizeScorebook, type OpponentSummary, type ScorebookMatch, type ScorebookOpponent } from './lib/scorebook'
import styles from './LocalHistory.module.css'

const copy = {
  en: {
    rivalsTab: 'Rivals', statistics: 'Statistics', options: 'Match options', hand: 'hand', hands: 'hands', points: '#-point hand', comeback: 'From', single: 'match', progression: 'Score by hand. You are the solid line.', fullGames: 'Full games', closeReplay: 'Close replay',
    title: 'Scorebook', history: 'Match history', back: 'Main menu', archived: 'Unfinished', empty: 'No matches recorded yet.', waiting: 'Opening scorebook…',
    note: 'Your scorebook stays in this browser.', resume: 'Resume', remove: 'Delete', confirm: 'Delete this match and its replay?',
    error: 'Could not access the scorebook. Reload and try again.', replay: 'Replay',
    hero: 'You', bot: 'Opponent', step: 'Play', decision: 'decision', stake: 'Stake', previous: 'Previous', next: 'Next',
    rivals: 'At the table', form: 'Last five', winRate: 'Win rate', wins: 'Wins', losses: 'Losses', total: 'Matches',
    win: 'Win', loss: 'Loss', progress: 'In progress', record: 'Record', solverDetail: '10–10 challenge',
    all: 'All matches', others: 'Other opponents', noResults: 'Play a match to start your record.', noReplay: 'No replay recorded.',
    trend: 'Your form over time', rolling: 'Win rate after each match, using up to 10 recent results', streak: 'Current streak', best: 'Best win streak',
    behavior: 'At play', calls: 'Truco calls', raiseAccept: 'Raises accepted', raised: 'Reraises', fold: 'Raises folded to', hidden: 'Cards played face down',
    observed: 'Select a count to review your decisions.', none: '—', action: 'Your move',
    actions: { play_face_up: 'Played a card', play_face_down: 'Played face down', raise: 'Raised', accept_raise: 'Accepted raise', fold: 'Folded', accept_eleven: 'Played at eleven', concede_hand: 'Conceded hand', fold_eleven: 'Folded at eleven' },
  },
  'pt-BR': {
    rivalsTab: 'Adversários', statistics: 'Estatísticas', options: 'Opções da partida', hand: 'mão', hands: 'mãos', points: 'Mão de #', comeback: 'Virou de', single: 'partida', progression: 'Placar por mão. Você é a linha contínua.', fullGames: 'Partidas completas', closeReplay: 'Fechar replay',
    title: 'Caderno de placares', history: 'Histórico de partidas', back: 'Menu principal', archived: 'Inacabada', empty: 'Nenhuma partida registrada ainda.', waiting: 'Abrindo o caderno…',
    note: 'Seu caderno fica neste navegador.', resume: 'Continuar', remove: 'Excluir', confirm: 'Excluir esta partida e seu replay?',
    error: 'Não foi possível acessar o caderno. Recarregue e tente novamente.', replay: 'Replay',
    hero: 'Você', bot: 'Adversário', step: 'Jogada', decision: 'decisão', stake: 'Valor', previous: 'Anterior', next: 'Próxima',
    rivals: 'Na mesa', form: 'Últimas cinco', winRate: 'Taxa de vitórias', wins: 'Vitórias', losses: 'Derrotas', total: 'Partidas',
    win: 'Vitória', loss: 'Derrota', progress: 'Em andamento', record: 'Histórico', solverDetail: 'Desafio 10–10',
    all: 'Todas as partidas', others: 'Outros adversários', noResults: 'Jogue uma partida para começar seu registro.', noReplay: 'Nenhum replay registrado.',
    trend: 'Seu desempenho ao longo do tempo', rolling: 'Taxa de vitórias após cada partida, com até 10 resultados recentes', streak: 'Sequência atual', best: 'Maior sequência de vitórias',
    behavior: 'Seu estilo de jogo', calls: 'Pedidos de truco', raiseAccept: 'Aumentos aceitos', raised: 'Repiques', fold: 'Aumentos recusados', hidden: 'Cartas jogadas cobertas',
    observed: 'Selecione um número para rever suas decisões.', none: '—', action: 'Sua jogada',
    actions: { play_face_up: 'Jogou uma carta', play_face_down: 'Jogou coberta', raise: 'Aumentou', accept_raise: 'Aceitou aumento', fold: 'Correu', accept_eleven: 'Jogou a mão de onze', concede_hand: 'Entregou a mão', fold_eleven: 'Recusou a mão de onze' },
  },
  es: {
    rivalsTab: 'Rivales', statistics: 'Estadísticas', options: 'Opciones de partida', hand: 'mano', hands: 'manos', points: 'Mano de #', comeback: 'Desde', single: 'partida', progression: 'Marcador por mano. Eres la línea continua.', fullGames: 'Partidas completas', closeReplay: 'Cerrar repetición',
    title: 'Cuaderno de resultados', history: 'Historial de partidas', back: 'Menú principal', archived: 'Sin terminar', empty: 'Aún no hay partidas registradas.', waiting: 'Abriendo el cuaderno…',
    note: 'Tu cuaderno se guarda en este navegador.', resume: 'Continuar', remove: 'Eliminar', confirm: '¿Eliminar esta partida y su repetición?',
    error: 'No se pudo acceder al cuaderno. Recarga e inténtalo de nuevo.', replay: 'Repetición',
    hero: 'Tú', bot: 'Rival', step: 'Jugada', decision: 'decisión', stake: 'Valor', previous: 'Anterior', next: 'Siguiente',
    rivals: 'En la mesa', form: 'Últimas cinco', winRate: 'Tasa de victorias', wins: 'Victorias', losses: 'Derrotas', total: 'Partidas',
    win: 'Victoria', loss: 'Derrota', progress: 'En curso', record: 'Historial', solverDetail: 'Desafío 10–10',
    all: 'Todas las partidas', others: 'Otros rivales', noResults: 'Juega una partida para inaugurar tu registro.', noReplay: 'No hay repetición registrada.',
    trend: 'Tu rendimiento a lo largo del tiempo', rolling: 'Tasa de victorias tras cada partida, con hasta 10 resultados recientes', streak: 'Racha actual', best: 'Mejor racha de victorias',
    behavior: 'Tu estilo de juego', calls: 'Cantos de truco', raiseAccept: 'Subidas aceptadas', raised: 'Resubidas', fold: 'Subidas rechazadas', hidden: 'Cartas jugadas boca abajo',
    observed: 'Selecciona una cifra para revisar tus decisiones.', none: '—', action: 'Tu jugada',
    actions: { play_face_up: 'Jugó una carta', play_face_down: 'Jugó boca abajo', raise: 'Subió', accept_raise: 'Aceptó la subida', fold: 'Se retiró', accept_eleven: 'Jugó a once', concede_hand: 'Cedió la mano', fold_eleven: 'Rechazó la mano de once' },
  },
}

export type Copy = typeof copy.en
function percent(rate: number | null, locale: AppLocale) {
  return rate == null ? '—' : rate.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 0 })
}

function countResult(count: number, outcome: 'win' | 'loss', t: Copy) {
  const plural = outcome === 'win' ? t.wins : t.losses
  return `${count} ${(count === 1 ? t[outcome] : plural).toLowerCase()}`
}

function Form({ summary, t }: { summary: OpponentSummary; t: Copy }) {
  return <div className={styles.form} aria-label={t.form}>
    {Array.from({ length: 5 }, (_, i) => {
      const result = summary.lastFive[i - (5 - summary.lastFive.length)]
      return <span key={i} className={styles.formMark} data-result={result} title={result ? t[result] : undefined} aria-label={result ? t[result] : undefined} aria-hidden={result ? undefined : true}>
        {result === 'win' ? '✓' : result === 'loss' ? '×' : '·'}
      </span>
    })}
  </div>
}

function RivalCard({ opponent, summary, t, locale, onSelect }: {
  opponent: ScorebookOpponent; summary: OpponentSummary; t: Copy; locale: AppLocale; onSelect: () => void
}) {
  const rivalName = useRivalName()
  return <button className={styles.rival} onClick={onSelect}>
    <div className={styles.rivalPortrait} aria-hidden="true" data-opponent={opponent}>
      <img alt="" src={`/portraits/${opponent}.png`} />
    </div>
    <div className={styles.rivalDetails}>
      <h3>{rivalName(opponent)}</h3>
      <span>{opponent === 'solver' && !localVega ? t.solverDetail : t.fullGames}</span>
      <strong className={styles.rivalRate}>{summary.wins}–{summary.losses}</strong>
      {summary.winRate != null && <span>{percent(summary.winRate, locale)}</span>}
      <span>{countResult(summary.wins, 'win', t)}, {countResult(summary.losses, 'loss', t)}</span>
      <Form summary={summary} t={t} />
      <span className={styles.seeMatches}>{t.total} →</span>
    </div>
  </button>
}

function Trend({ summary, t, locale }: { summary: OpponentSummary; t: Copy; locale: AppLocale }) {
  const points = summary.rolling.slice(-40)
  const coords = points.map((point, i) => ({ ...point, x: 56 + i * 520 / (points.length - 1), y: 24 + (1 - point.rate) * 132 }))
  const line = coords.map(point => `${point.x},${point.y}`).join(' ')
  return <div className={styles.chartPanel}>
    <h3>{t.trend}</h3>
    <p>{t.rolling}</p>
    <div className={styles.chart}>
      <svg viewBox="0 0 600 192" role="img" aria-label={t.rolling}>
        {[1, .5, 0].map(rate => <g key={rate}>
          <text x="46" y={28 + (1 - rate) * 132} textAnchor="end">{percent(rate, locale)}</text>
          <line x1="56" x2="584" y1={24 + (1 - rate) * 132} y2={24 + (1 - rate) * 132} strokeDasharray={rate === .5 ? '5 5' : undefined} />
        </g>)}
        <polygon points={`${coords[0].x},156 ${line} ${coords.at(-1)?.x},156`} className={styles.chartFill} />
        <polyline points={line} className={styles.chartLine} />
        {coords.map(point => <circle key={point.match} cx={point.x} cy={point.y} r="4" className={styles.chartPoint}><title>{t.total} {point.match}: {percent(point.rate, locale)}</title></circle>)}
        <text x="56" y="182">{points[0].match}</text>
        <text x="576" textAnchor="end" y="182">{points.at(-1)?.match}</text>
      </svg>
    </div>
  </div>
}

function traceData(frames: Parameters<typeof ledger>[0], hero: 0 | 1) {
  const hands = ledger(frames, hero)
  const { comeback } = replaySummary(frames, hero)
  const highlight = hands.reduce((best, h) => (h.award?.points ?? 0) > (best.award?.points ?? 0) ? h : best)
  return { hands, highlight, comeback, opening: [frames[0].score[hero], frames[0].score[hero === 0 ? 1 : 0]] }
}

function MatchTrace({ match, t, opponent, open }: {
  match: ScorebookMatch; t: Copy; opponent: string; open: (index: number) => void
}) {
  const node = useRef<HTMLDivElement>(null)
  const [summary, setSummary] = useState<ReturnType<typeof traceData>>()
  const [hover, setHover] = useState<number>()
  // Histories can span years. Read only visible rows, retain just the trace.
  useEffect(() => {
    let current = true
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      readFrames(match.id).then(frames => {
        if (current && frames.length) setSummary(traceData(frames, match.humanPlayer))
      }).catch(() => { /* The result can still be read without a replay. */ })
    }, { rootMargin: '120px' })
    observer.observe(node.current!)
    return () => { current = false; observer.disconnect() }
  }, [match.id, match.humanPlayer, match.frameCount])
  const hands = summary?.hands ?? []
  const scores = hands.map(h => h.score)
  if (summary) scores.unshift(summary.opening)
  const h = hover == null ? summary?.highlight : hands[hover]
  return <div className={styles.trace} ref={node}>
    {scores.length > 1 && <svg viewBox="0 0 118 36" aria-label={t.progression} role="img"
      onPointerMove={event => {
        const rect = event.currentTarget.getBoundingClientRect()
        setHover(Math.max(0, Math.min(hands.length - 1, Math.round(((event.clientX - rect.left) / rect.width * 118 - 3) * hands.length / 112) - 1)))
      }}
      onPointerLeave={() => setHover(undefined)}
      onClick={() => { if (h) open(h.start) }}>
      {hover != null && <path d={'M' + (3 + 112 * (hover + 1) / hands.length) + ' 0v36'} stroke="currentColor" />}
      {[1, 0].map(player => {
        const points = scores.map((score, i) => [3 + 112 * i / (scores.length - 1), 33 - score[player] * 2.5])
        return <g key={player} style={{ color: player ? 'var(--red)' : 'var(--green)' }}>

          <polyline points={points.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeDasharray={player ? '3 2' : undefined} />
          <circle cx="115" cy={points.at(-1)![1]} r="2.5" fill="currentColor" />
        </g>
      })}
    </svg>}
    {summary && h && <span>{hover == null ? <>{hands.length} {hands.length === 1 ? t.hand : t.hands}
      {match.outcome === 'win' && summary.comeback && <> / {t.comeback} {summary.comeback.join('–')}</>}</> :
      <>{t.hand} {h.number} / {h.score.join('–')}</>}
      {h.award && (hover != null || h.award.points >= 3) && <button onClick={() => open(h.start)}>
        {h.award.player === match.humanPlayer ? t.hero : opponent} +{h.award.points}, {t.hand} {h.number} ›
      </button>}</span>}
  </div>
}

function counts(b: ScorebookMatch['behavior']) {
  return { calls: b.trucoCalls, raised: b.raises - b.trucoCalls, raiseAccept: b.accepted, fold: b.folded, hidden: b.hiddenPlays }
}

function Positions({ match, kind, t, title, open }: {
  match: ScorebookMatch; kind: Decision; t: Copy; title: string; open: (index: number) => void
}) {
  const [entries, setEntries] = useState<{ hand: number; at: number; decision: number; stake?: number; target?: number }[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    readFrames(match.id).then(frames => {
      if (active) setEntries(ledger(frames, match.humanPlayer).flatMap(h => h.decisions
        .map((at, i) => ({ hand: h.number, at, decision: i + 1, target: frames[at + 1].raiseTo, stake: frames[at].pendingRaise ?? frames[at].stake }))
        .filter(({ at }) => decisionKind(frames[at + 1]) === kind)))
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [kind, match.id, match.humanPlayer, match.frameCount])
  return <div className={styles.positions}>
    <strong>{title}</strong>
    {failed ? t.error : !entries ? t.waiting : !entries.length ? t.noReplay : entries.map(({ hand, at, decision, stake, target }) =>
      <button key={at} onClick={() => open(at)}>{t.hand} {hand}, {t.decision} {decision}{stake ? ' / ' + t.stake + ' ' + stake : ''}{target && ' → ' + target} ›</button>)}
  </div>
}

function MatchMenu({ t, onDelete }: { t: Copy; onDelete: () => void }) {
  const menu = useRef<HTMLDetailsElement>(null)
  return <details ref={menu} className={styles.menu + ' paper-menu'}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false }}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.currentTarget.open = false
        event.currentTarget.querySelector('summary')?.focus()
      }
    }}>
    <summary aria-label={t.options}>•••</summary>
    <button onMouseDown={event => event.preventDefault()} onClick={() => {
      menu.current!.open = false
      menu.current!.querySelector('summary')?.focus()
      onDelete()
    }}>{t.remove}</button>
  </details>
}

type Section = 'matches' | 'rivalsTab' | 'statistics'
type Filter = 'all' | 'other' | 'practice' | 'drills' | ScorebookOpponent

export default function LocalHistory({ locale }: { locale: AppLocale }) {
  const t = copy[locale]
  const bot = useTranslations('Bot')
  const roster = useTranslations('Live.roster')
  const drill = useTranslations('Live.drill')
  const coach = useTranslations('Live.coach')
  const analysis = useTranslations('Live.analysis')
  const [opened, setOpened] = useState<{ match: string; hand: string }>()
  const [deleting, setDeleting] = useState<string>()
  const [active, setActive] = useState<(string | undefined)[]>([])
  const [matches, setMatches] = useState<ScorebookMatch[]>()
  const [error, setError] = useState(false)
  const [origin, setOrigin] = useState<{ rival: ScorebookOpponent; mode?: 'learn'; drills?: boolean }>()
  const [filter, setFilter] = useState<Filter>('all')
  const [section, setSection] = useState<Section>('matches')
  const [kind, setKind] = useState<Decision>()
  const [limit, setLimit] = useState(8)
  const [start, setStart] = useState<{
    initialIndex?: number; initialFrame?: number; initialReview?: boolean; initialMove?: string
  }>({})
  const [replayId, setReplayId] = useState<string>()
  // A fragment opens a local replay without changing the cached offline route.
  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1))
    const rival = scorebookOpponent(hash.get('rival'))
    const mode = hash.get('mode')
    if (rival) {
      const source = rival === 'solver' && mode === 'learn' ? mode : undefined
      const drills = source === 'learn' && hash.get('drill') === '1'
      setOrigin({ rival, mode: source, drills })
      setFilter(drills ? 'drills' : source === 'learn' ? 'practice' : rival)
    }
    const syncReplay = () => {
      const params = new URLSearchParams(window.location.hash.slice(1))
      const id = params.get('match')
      const step = Number(params.get('step'))
      const frame = Number(params.get('frame'))
      const hand = Number(params.get('hand'))
      const move = Number(params.get('move'))
      setStart({
        initialIndex: Number.isSafeInteger(step) && step > 0 ? step - 1 : undefined,
        initialFrame: Number.isSafeInteger(frame) && frame >= 0 && params.has('frame') ? frame : undefined,
        initialReview: params.get('review') === '1',
        initialMove: hand > 0 && move > 0 ? hand + '/' + move : undefined,
      })
      setReplayId(id || undefined)
    }
    syncReplay()
    window.addEventListener('hashchange', syncReplay)
    return () => window.removeEventListener('hashchange', syncReplay)
  }, [])

  function openReplay(id?: string, at?: number, review = false) {
    setStart({ initialIndex: at, initialReview: review })
    if (id) {
      const hash = '#match=' + encodeURIComponent(id) + (at == null ? '' : '&step=' + (at + 1)) + (review ? '&review=1' : '')
      window.history.pushState({ fromScorebook: true }, '', hash)
    } else if (window.history.state?.fromScorebook) {
      window.history.back()
      return
    } else {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
    setReplayId(id)
  }

  function changeView(next: Section, opponent: Filter = filter) {
    if (replayId) openReplay()
    setKind(undefined)
    setLimit(8)
    setSection(next)
    setFilter(opponent)
  }

  useEffect(() => {
    const refresh = () => {
      setActive([readRecentLiveMatch()?.matchId, readRecentLiveMatch(true)?.matchId])
      listScorebook().then(setMatches).catch(() => setError(true))
    }
    refresh()
    window.addEventListener('storage', refresh)
    window.addEventListener('pageshow', refresh)
    window.addEventListener(analysisEvent, refresh)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener('pageshow', refresh)
      window.removeEventListener(analysisEvent, refresh)
    }
  }, [])
  const rivalName = useRivalName()
  const rivals: readonly ScorebookOpponent[] = filter === 'helena' || matches?.some(match => match.opponent === 'helena')
    ? [...ARCADE_RIVALS, 'helena'] : ARCADE_RIVALS
  const summary = useMemo(() => summarizeScorebook(matches ?? []), [matches])
  const visible = (matches ?? []).filter(match => {
    if (filter === 'all') return true
    if (filter === 'drills') return !!match.drill
    if (filter === 'practice') return match.practice && !match.drill
    return !match.practice && (filter === 'other' ? !match.opponent : match.opponent === filter)
  })
  const selected = filter === 'all' ? summary.overall
    : filter === 'practice' ? summary.practice
    : filter === 'drills' ? summarizeMatches([])
    : filter === 'other' ? summarizeMatches(visible) : summary.opponents[filter]
  const backHash = origin ? '#rival=' + origin.rival + (origin.mode ? '&mode=' + origin.mode : '') + (origin.drills ? '&drill=1' : '') : ''
  const backLabel = origin ? roster(origin.mode ?? 'choose') : t.back
  const saved = matches?.find(m => m.id === opened?.match)?.reviews?.find(h => h.id === opened?.hand)
  function changeReview(matchId: string, hand: PracticeHand) {
    setMatches(list => list?.map(m => m.id === matchId
      ? { ...m, reviews: m.reviews?.map(h => h.id === hand.id ? hand : h) } : m))
    void savePracticeHand(matchId, hand).catch(() => undefined)
  }
  const replay = matches?.find(match => match.id === replayId)
  const replayKey = [replayId, start.initialIndex, start.initialFrame, start.initialReview, start.initialMove].join('/')
  const dates = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
  const times = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' })
  const behavior = selected.behavior
  const stats = section === 'statistics'
  const streak = selected.currentStreak
  const showChart = selected.rolling.length >= 10
  const relevant = kind ? visible.filter(m => (filter !== 'all' || isFullGame(m)) && counts(m.behavior)[kind]) : []

  async function remove(id: string) {
    setDeleting(undefined)
    try {
      await removeScorebookMatch(id)
      if (replayId === id) openReplay()
      clearStoredLastHandReview(id)
      for (const learn of [false, true]) {
        if (readRecentLiveMatch(learn)?.matchId === id) clearRecentLiveMatch(learn)
      }
      setMatches(rows => rows?.filter(row => row.id !== id))
    } catch { setError(true) }
  }

  function label(match: ScorebookMatch) {
    if (match.opponent) return rivalName(match.opponent)
    if (!match.botKind) return t.bot
    const legacy = bot(`kind.${match.botKind}.label`)
    return match.botKind === 'heuristic' && match.botProfile ? `${legacy} (${bot(`profile.${match.botProfile}.label`)})` : legacy
  }

  return <main data-game-menu="" className={styles.history}>
    <div className={styles.wrap}>
      <a className={styles.back} href={`/${locale}${backHash}`}>← {backLabel}</a>
      <div className={styles.book}>
        <header className={styles.header}>
          <h1>{t.title}</h1>
          <nav className={styles.tabs} aria-label={t.title}>
            {(['matches', 'rivalsTab', 'statistics'] as const).map(view =>
              <button type="button" key={view} aria-pressed={section === view} onClick={() => {
                if (section !== view) changeView(view)
              }}>{view === 'matches' ? t.total : t[view]}</button>)}
          </nav>
        </header>
        {error && <p role="alert" className={styles.error}>{t.error}</p>}
        {section === 'rivalsTab' ? <section className={styles.personas} aria-label={t.rivals}>
          <div className={styles.sectionTitle}><h2>{t.rivals}</h2><span>{t.form}</span></div>
          <div className={styles.rivals}>{rivals.map(opponent => <RivalCard key={opponent} opponent={opponent} t={t} locale={locale} summary={summary.opponents[opponent]} onSelect={() => changeView('matches', opponent)} />)}</div>
        </section> : <section className={styles.matches} aria-label={stats ? t.statistics : t.history}>
          <div className={styles.sectionTitle}>
            {filter === 'drills' ? <h2>{drill('deals', { n: summary.drills.completed })}</h2>
              : stats ? <h2>{t.record}</h2> : <div className={styles.record}>
              <strong>{filter === 'all' && visible.some(m => !isFullGame(m))
                ? t.fullGames : `${visible.length} ${visible.length === 1 ? t.single : t.total.toLocaleLowerCase(locale)}`}</strong>
              <span>{countResult(selected.wins, 'win', t)}</span>
              <span>{countResult(selected.losses, 'loss', t)}</span>
            </div>}
            <select aria-label={t.bot} value={filter} onChange={event => changeView(section, event.target.value as Filter)}>
              <option value="all">{stats ? t.fullGames : t.all}</option>
              {rivals.map(opponent => <option key={opponent} value={opponent}>{rivalName(opponent)}</option>)}
              <option value="drills">{drill('drills')}</option>
              <option value="practice">{rivalName('solver')} ({roster('practiceRecord')})</option>
              {(matches?.some(match => !match.opponent) || filter === 'other') && <option value="other">{t.others}</option>}
            </select>
          </div>
          {!matches && !error && <p>{t.waiting}</p>}
          {stats && filter === 'drills' ? <div className={styles.headStats}>
            <div><strong>{summary.drills.completed}</strong><span>{drill('completed')}</span></div>
            <div><strong>{summary.drills.rated}</strong><span>{drill('rated')}</span></div>
            <div><strong>{summary.drills.losses}</strong><span>{drill('costly')}</span></div>
          </div> : stats ? <>
            <div className={styles.headStats}>
              <div><strong>{selected.wins + selected.losses}</strong><span>{t.total}</span></div>
              <div><strong>{selected.wins}–{selected.losses}</strong><span>{t.wins} / {t.losses}</span></div>
              <div><strong>{percent(selected.winRate, locale)}</strong><span>{t.winRate}</span></div>
            </div>
            {matches && filter === 'all' && <ScorebookElo locale={locale} matches={matches} />}
            {selected.rolling.length > 0 && <AdjustedRate sample={selected.adjusted} total={selected.rolling.length}/>}
            {matches && !selected.rolling.length && <p className={styles.empty}>{t.noResults}</p>}
            {behavior.actions > 0 && <section className={styles.behavior} aria-label={t.behavior}>
              <div className={styles.sectionTitle}><h2>{t.behavior}</h2><span>{t.observed}</span></div>
              <div className={styles.metrics}>
                {(Object.keys(counts(behavior)) as Decision[]).map(key => {
                  const count = counts(behavior)[key]
                  return <button key={key} disabled={!count} aria-pressed={key === kind}
                    onClick={() => { setKind(key === kind ? undefined : key); setLimit(8) }}>
                    <strong>{count}{key === 'hidden' && ' / ' + behavior.cardsPlayed}</strong>
                    <span>{t[key]}{count > 0 && (key === kind ? ' ▴' : ' ▾')}</span>
                  </button>
                })}
              </div>
              {kind && relevant.slice(0, limit).map(m => <Positions key={kind + m.id} match={m} kind={kind} t={t}
                title={label(m) + '  ' + m.score.join('–') + ' / ' + dates.format(m.updatedAt) + ' ' + times.format(m.updatedAt)}
                open={at => openReplay(m.id, at)} />)}
              {limit < relevant.length && <button onClick={() => setLimit(limit + 8)}>{t.next} →</button>}
            </section>}
            {selected.rolling.length > 0 && <div className={styles.insights}>
              {showChart && <Trend summary={selected} t={t} locale={locale} />}
              <div className={styles.streakPanel}>
                <div><span>{t.streak}</span><strong>{streak ? countResult(streak.count, streak.outcome, t) : t.none}</strong></div>
                <div><span>{t.best}</span><strong>{selected.bestWinStreak || t.none}</strong></div>
                <div><span>{t.form}</span><Form summary={selected} t={t} /></div>
              </div>
            </div>}
          </> : <>
            {visible.length > 0 && <div className={styles.legend}><span>{t.hero}</span><span>{t.bot}</span></div>}
            {matches && !visible.length && <p className={styles.empty}>{t.empty}</p>}
            {visible.map((match, i) => <article key={match.id} className={styles.match}>
              {(!i || dates.format(match.updatedAt) !== dates.format(visible[i - 1].updatedAt)) &&
                <h3 className={styles.date}>{dates.format(match.updatedAt)}</h3>}
              <div className={styles.matchEntry} onClick={event => {
                if (!(event.target as Element).closest('button,a,details,svg')) openReplay(match.id)
              }}>
                <div className={styles.matchDescription}>
                  {match.opponent && <img src={`/portraits/${match.opponent}.png`} alt="" loading="lazy" />}
                  <div><h2>{label(match)}</h2><time dateTime={new Date(match.updatedAt).toISOString()}>{times.format(match.updatedAt)}{match.opponent === 'solver' && `   ${match.drill ? drill('drills') : match.practice ? roster('practiceRecord') : isLocalMatch(match.id) ? roster('full') : t.solverDetail}`}</time></div>
                </div>
                <div className={styles.matchSummary}>
                  <div className={styles.matchResult} data-result={match.outcome ?? 'progress'}>{match.drill?.complete ? drill('doneDeal') : match.outcome ? t[match.outcome] : active.includes(match.id) ? t.progress : t.archived}</div>
                  <div className={styles.matchScore} aria-label={`${t.hero} ${match.score[0]}, ${label(match)} ${match.score[1]}`}>{match.score[0]} <span>–</span> {match.score[1]}</div>
                </div>
                {match.drill ? <div>{drill('vira')} {match.drill.vira} / {match.drill.dealer === 0 ? 'Pé' : 'Mão'}</div> :
                  <MatchTrace match={match} t={t} opponent={label(match)} open={at => openReplay(match.id, at)} />}
                <div className={styles.matchActions}>
                  {!match.outcome && active.includes(match.id) && <a href={`/${locale}?match=${encodeURIComponent(match.id)}`}>{t.resume}</a>}
                  {canReview(match) && <button className={styles.review} onClick={() => openReplay(match.id, undefined, true)}>
                    {analysis('review')}
                  </button>}
                  <button className={styles.watch} onClick={() => openReplay(match.id)} aria-label={t.replay}>
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M3 1.5 14 8 3 14.5Z"/></svg>
                    <span>{t.replay}</span>
                  </button>
                  <MatchMenu t={t} onDelete={() => setDeleting(match.id)} />
                </div>
              </div>
              {match.practice && !!match.reviews?.length && <div className={styles.reviews}>
                {match.reviews.map((hand, index) => <button key={hand.id} type="button"
                  onClick={() => setOpened({ match: match.id, hand: hand.id })}>
                  {coach('review')} {index + 1} &nbsp; {hand.score.join('–')}
                </button>)}
              </div>}
            </article>)}
          </>}
        </section>}
        <footer className={styles.note}>{t.note}</footer>
      </div>
    </div>
    {opened && saved && <LearnReview archived decisions={saved.decisions}
      manifestUrl={process.env.NEXT_PUBLIC_STUDY_MANIFEST_URL || '/study/manifest.json'}
      close={() => setOpened(undefined)}
      retry={item => void retryComparison(item, next => {
        changeReview(opened.match, { ...saved, decisions: saved.decisions.map(d => d.id === next.id ? next : d) })
      })} />}
    {replay && <ScorebookReplay {...start} key={replayKey} match={replay} locale={locale} opponent={label(replay)} t={t}
      matches={matches ?? []} label={label} switchMatch={id => {
        window.history.replaceState(window.history.state, '', '#match=' + encodeURIComponent(id))
        setStart({})
        setReplayId(id)
      }}
      active={active} onClose={() => openReplay()} />}
    {deleting && <PaperConfirmation
      title={t.confirm}
      action={t.remove}
      onConfirm={() => void remove(deleting)}
      onCancel={() => setDeleting(undefined)}
    />}
  </main>
}
