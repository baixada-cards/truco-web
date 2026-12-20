'use client'

import { PaperConfirmation } from './components/live/PaperConfirmation'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import type { AppLocale } from './i18n/locales'
import { clearStoredLastHandReview } from './lib/live-hand-review'
import { clearRecentLiveMatch, readRecentLiveMatch } from './lib/live-recent-match'
import { listScorebook, readFrames, removeScorebookMatch, type Frame } from './lib/offline-store'
import { personaOpponents, summarizeMatches, summarizeScorebook, type OpponentSummary, type ScorebookMatch, type ScorebookOpponent } from './lib/scorebook'
import styles from './LocalHistory.module.css'

const copy = {
  en: {
    title: 'Scorebook', history: 'Match history', back: 'Main menu', archived: 'Unfinished', empty: 'No matches recorded yet.', waiting: 'Opening scorebook…',
    note: 'Your scorebook stays in this browser.', resume: 'Resume', remove: 'Delete', confirm: 'Delete this match and its replay?',
    error: 'Could not access the scorebook. Reload and try again.', replay: 'Replay',
    hero: 'You', bot: 'Opponent', step: 'Step', stake: 'Stake', previous: 'Previous', next: 'Next',
    rivals: 'At the table', form: 'Last five', winRate: 'Win rate', wins: 'Wins', losses: 'Losses', total: 'Matches',
    win: 'Win', loss: 'Loss', progress: 'In progress', record: 'Record', solver: 'The Solution', solverDetail: '10–10 challenge',
    all: 'All matches', others: 'Other opponents', noResults: 'Play a match to start your record.', noReplay: 'No replay recorded.',
    trend: 'Your form over time', rolling: 'Win rate over the last 10 completed matches', streak: 'Current streak', best: 'Best win streak',
    behavior: 'At play', calls: 'Truco calls', raiseAccept: 'Raises accepted', raised: 'Total raises', fold: 'Raises folded to', hidden: 'Cards played face down',
    observed: 'Based on recorded decisions.', none: '—', action: 'Your move',
    actions: { play_face_up: 'Played a card', play_face_down: 'Played face down', raise: 'Raised', accept_raise: 'Accepted raise', fold: 'Folded', accept_eleven: 'Played at eleven', concede_hand: 'Conceded hand', fold_eleven: 'Folded at eleven' },
  },
  'pt-BR': {
    title: 'Caderno de placares', history: 'Histórico de partidas', back: 'Menu principal', archived: 'Inacabada', empty: 'Nenhuma partida registrada ainda.', waiting: 'Abrindo o caderno…',
    note: 'Seu caderno fica neste navegador.', resume: 'Continuar', remove: 'Excluir', confirm: 'Excluir esta partida e seu replay?',
    error: 'Não foi possível acessar o caderno. Recarregue e tente novamente.', replay: 'Replay',
    hero: 'Você', bot: 'Adversário', step: 'Etapa', stake: 'Valor', previous: 'Anterior', next: 'Próxima',
    rivals: 'Na mesa', form: 'Últimas cinco', winRate: 'Taxa de vitórias', wins: 'Vitórias', losses: 'Derrotas', total: 'Partidas',
    win: 'Vitória', loss: 'Derrota', progress: 'Em andamento', record: 'Histórico', solver: 'A Solução', solverDetail: 'Desafio 10–10',
    all: 'Todas as partidas', others: 'Outros adversários', noResults: 'Jogue uma partida para começar seu registro.', noReplay: 'Nenhum replay registrado.',
    trend: 'Seu desempenho ao longo do tempo', rolling: 'Taxa de vitórias nas últimas 10 partidas concluídas', streak: 'Sequência atual', best: 'Maior sequência de vitórias',
    behavior: 'Seu estilo de jogo', calls: 'Pedidos de truco', raiseAccept: 'Aumentos aceitos', raised: 'Total de aumentos', fold: 'Aumentos recusados', hidden: 'Cartas jogadas cobertas',
    observed: 'Com base nas decisões registradas.', none: '—', action: 'Sua jogada',
    actions: { play_face_up: 'Jogou uma carta', play_face_down: 'Jogou coberta', raise: 'Aumentou', accept_raise: 'Aceitou aumento', fold: 'Correu', accept_eleven: 'Jogou a mão de onze', concede_hand: 'Entregou a mão', fold_eleven: 'Recusou a mão de onze' },
  },
  es: {
    title: 'Cuaderno de resultados', history: 'Historial de partidas', back: 'Menú principal', archived: 'Sin terminar', empty: 'Aún no hay partidas registradas.', waiting: 'Abriendo el cuaderno…',
    note: 'Tu cuaderno se guarda en este navegador.', resume: 'Continuar', remove: 'Eliminar', confirm: '¿Eliminar esta partida y su repetición?',
    error: 'No se pudo acceder al cuaderno. Recarga e inténtalo de nuevo.', replay: 'Repetición',
    hero: 'Tú', bot: 'Rival', step: 'Paso', stake: 'Valor', previous: 'Anterior', next: 'Siguiente',
    rivals: 'En la mesa', form: 'Últimas cinco', winRate: 'Tasa de victorias', wins: 'Victorias', losses: 'Derrotas', total: 'Partidas',
    win: 'Victoria', loss: 'Derrota', progress: 'En curso', record: 'Historial', solver: 'La Solución', solverDetail: 'Desafío 10–10',
    all: 'Todas las partidas', others: 'Otros rivales', noResults: 'Juega una partida para inaugurar tu registro.', noReplay: 'No hay repetición registrada.',
    trend: 'Tu rendimiento a lo largo del tiempo', rolling: 'Tasa de victorias en las últimas 10 partidas terminadas', streak: 'Racha actual', best: 'Mejor racha de victorias',
    behavior: 'Tu estilo de juego', calls: 'Cantos de truco', raiseAccept: 'Subidas aceptadas', raised: 'Total de subidas', fold: 'Subidas rechazadas', hidden: 'Cartas jugadas boca abajo',
    observed: 'Según las decisiones registradas.', none: '—', action: 'Tu jugada',
    actions: { play_face_up: 'Jugó una carta', play_face_down: 'Jugó boca abajo', raise: 'Subió', accept_raise: 'Aceptó la subida', fold: 'Se retiró', accept_eleven: 'Jugó a once', concede_hand: 'Cedió la mano', fold_eleven: 'Rechazó la mano de once' },
  },
}

type Copy = typeof copy.en
const names: Record<ScorebookOpponent, string> = { bento: 'Augusto', zeca: 'Dante', lucia: 'Clara', helena: 'Helena', solver: 'Solver' }
const suits: Record<string, string> = { DIAMONDS: '♦', HEARTS: '♥', SPADES: '♠', CLUBS: '♣' }
function card({ rank, suit }: { rank: string; suit: string }) {
  return <b className={suit === 'HEARTS' || suit === 'DIAMONDS' ? styles.red : undefined}>{rank}{suits[suit]}</b>
}

function percent(rate: number | null, locale: AppLocale) {
  return rate == null ? '—' : rate.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 0 })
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

function RivalCard({ opponent, summary, t, locale, selected, onSelect }: {
  opponent: ScorebookOpponent; summary: OpponentSummary; t: Copy; locale: AppLocale; selected: boolean; onSelect: () => void
}) {
  return <button className={styles.rival} onClick={onSelect} aria-pressed={selected}>
    <div className={styles.rivalPortrait} aria-hidden="true" data-opponent={opponent}>
      {opponent === 'solver' ? <span className={styles.solverMark}>10<small>×</small>10</span> :
        <img alt="" src={`/portraits/${opponent}.png`} />}
    </div>
    <div className={styles.rivalDetails}>
      <h3>{opponent === 'solver' ? t.solver : names[opponent]}</h3>
      {opponent === 'solver' && <span>{t.solverDetail}</span>}
      <strong className={styles.rivalRate}>{percent(summary.winRate, locale)}</strong>
      <span>{summary.wins} {t.wins.toLowerCase()} · {summary.losses} {t.losses.toLowerCase()}</span>
      <Form summary={summary} t={t} />
    </div>
  </button>
}

function Trend({ summary, t, locale }: { summary: OpponentSummary; t: Copy; locale: AppLocale }) {
  const points = summary.rolling.slice(-40)
  const coords = points.map((point, i) => ({ ...point, x: points.length === 1 ? 310 : 44 + i * 532 / (points.length - 1), y: 24 + (1 - point.rate) * 132 }))
  const line = coords.map(point => `${point.x},${point.y}`).join(' ')
  return <div className={styles.chartPanel}>
    <h3>{t.trend}</h3>
    <p>{t.rolling}</p>
    <div className={styles.chart}>
      <svg viewBox="0 0 600 192" role="img" aria-label={t.rolling}>
        {[1, .5, 0].map(rate => <g key={rate}>
          <text x="34" y={28 + (1 - rate) * 132} textAnchor="end">{percent(rate, locale)}</text>
          <line x1="44" x2="584" y1={24 + (1 - rate) * 132} y2={24 + (1 - rate) * 132} strokeDasharray={rate === .5 ? '5 5' : undefined} />
        </g>)}
        {!!coords.length && <>
          <polygon points={`${coords[0].x},156 ${line} ${coords.at(-1)?.x},156`} className={styles.chartFill} />
          <polyline points={line} className={styles.chartLine} />
          {coords.map(point => <circle key={point.match} cx={point.x} cy={point.y} r="4" className={styles.chartPoint}><title>{t.total} {point.match}: {percent(point.rate, locale)}</title></circle>)}
          <text x="44" y="182">{points[0].match}</text>
          {points.length > 1 && <text x="576" textAnchor="end" y="182">{points.at(-1)?.match}</text>}
        </>}
      </svg>
      {!points.length && <span className={styles.chartEmpty}>{t.noResults}</span>}
    </div>
  </div>
}

function Replay({ frames, hero, t }: { frames: Frame[]; hero: 0 | 1; t: Copy }) {
  const [index, setIndex] = useState(0)
  const frame = frames[index]
  if (!frame) return <p>{t.noReplay}</p>
  return <section className={styles.replay} aria-label={t.replay}>
    <div aria-live="polite">
      <div className={styles.replayHeader}><strong>{t.step} {index + 1} / {frames.length}</strong>
        {frame.stake != null && <span>{t.stake} {frame.stake}</span>}
        {frame.turnup && <span>Vira {card(frame.turnup)}</span>}
      </div>
      {([hero, hero === 0 ? 1 : 0] as const).map(player =>
        <div key={player} className={styles.row}>
          <span>{player === hero ? t.hero : t.bot} <strong>{frame.score[player]}</strong></span>
          {frame.rounds.map((plays, i) => {
            const play = plays.find(p => p.player === player)
            return <span key={i}>{play && (play.visibility === 'up' && play.card ? card(play.card) : <b className={styles.cardBack}>▧</b>)}</span>
          })}
        </div>
      )}
      {frame.action && <p>{t.action}: {t.actions[frame.action]}</p>}
    </div>
    <div className={styles.replayControls}>
      <button disabled={!index} onClick={() => setIndex(index - 1)}>← {t.previous}</button>
      <input type="range" min={0} max={frames.length - 1} value={index} onChange={event => setIndex(Number(event.target.value))} aria-label={t.step} />
      <button disabled={index === frames.length - 1} onClick={() => setIndex(index + 1)}>{t.next} →</button>
    </div>
  </section>
}

type Filter = 'all' | 'other' | ScorebookOpponent

export default function LocalHistory({ locale }: { locale: AppLocale }) {
  const t = copy[locale]
  const bot = useTranslations('Bot')
  const [deleting, setDeleting] = useState<string>()
  const [active, setActive] = useState<string>()
  const [matches, setMatches] = useState<ScorebookMatch[]>()
  const [error, setError] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [replay, setReplay] = useState<{ id: string; frames: Frame[] }>()
  useEffect(() => {
    const refresh = () => {
      setActive(readRecentLiveMatch()?.matchId)
      listScorebook().then(setMatches).catch(() => setError(true))
    }
    refresh()
    window.addEventListener('storage', refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }, [])
  const summary = summarizeScorebook(matches ?? [])
  const selected = filter === 'all' ? summary.overall : filter === 'other' ? summarizeMatches((matches ?? []).filter(match => !match.opponent)) : summary.opponents[filter]
  const visible = (matches ?? []).filter(match => filter === 'all' || (filter === 'other' ? !match.opponent : match.opponent === filter))
  const behavior = selected.behavior
  const raiseResponses = behavior.accepted + behavior.folded
  const select = (opponent: ScorebookOpponent) => setFilter(current => current === opponent ? 'all' : opponent)

  async function remove(id: string) {
    setDeleting(undefined)
    try {
      await removeScorebookMatch(id)
      clearStoredLastHandReview(id)
      if (readRecentLiveMatch()?.matchId === id) clearRecentLiveMatch()
      setMatches(rows => rows?.filter(row => row.id !== id))
    } catch { setError(true) }
  }

  function label(match: ScorebookMatch) {
    if (match.opponent === 'solver') return t.solver
    if (match.opponent) return names[match.opponent]
    if (!match.botKind) return t.bot
    const legacy = bot(`kind.${match.botKind}.label`)
    return match.botKind === 'heuristic' && match.botProfile ? `${legacy} (${bot(`profile.${match.botProfile}.label`)})` : legacy
  }

  return <main className={styles.history}>
    <div className={styles.wrap}>
      <a className={styles.back} href={`/${locale}`}>← {t.back}</a>
      <div className={styles.book}>
        <header className={styles.header}>
          <div><h1>{t.title}</h1><p>{t.note}</p></div>
          <div className={styles.headStats}>
            <div><strong>{summary.overall.wins + summary.overall.losses}</strong><span>{t.total}</span></div>
            <div><strong>{summary.overall.wins}</strong><span>{t.wins}</span></div>
            <div><strong>{percent(summary.overall.winRate, locale)}</strong><span>{t.winRate}</span></div>
          </div>
        </header>
        {error && <p role="alert" className={styles.error}>{t.error}</p>}
        <section className={styles.personas} aria-label={t.rivals}>
          <div className={styles.sectionTitle}><h2>{t.rivals}</h2><span>{t.form}</span></div>
          <div className={styles.rivals}>{personaOpponents.map(opponent => <RivalCard key={opponent} opponent={opponent} t={t} locale={locale} summary={summary.opponents[opponent]} selected={filter === opponent} onSelect={() => select(opponent)} />)}</div>
          <div className={styles.solver}><RivalCard opponent="solver" t={t} locale={locale} summary={summary.opponents.solver} selected={filter === 'solver'} onSelect={() => select('solver')} /></div>
        </section>
        <div className={styles.insights}>
          <Trend summary={selected} t={t} locale={locale} />
          <div className={styles.streakPanel}>
            <div><span>{t.streak}</span><strong>{selected.currentStreak ? `${selected.currentStreak.count} ${t[selected.currentStreak.outcome === 'win' ? 'wins' : 'losses'].toLowerCase()}` : t.none}</strong></div>
            <div><span>{t.best}</span><strong>{selected.bestWinStreak || t.none}</strong></div>
            <div><span>{t.record}</span><strong>{selected.wins}–{selected.losses}</strong></div>
          </div>
        </div>
        <section className={styles.behavior} aria-label={t.behavior}>
          <div className={styles.sectionTitle}><h2>{t.behavior}</h2><span>{t.observed}</span></div>
          <dl>
            <div><dt>{t.calls}</dt><dd>{behavior.actions ? behavior.trucoCalls : t.none}</dd></div>
            <div><dt>{t.raiseAccept}</dt><dd>{percent(raiseResponses ? behavior.accepted / raiseResponses : null, locale)}</dd></div>
            <div><dt>{t.raised}</dt><dd>{behavior.actions ? behavior.raises : t.none}</dd></div>
            <div><dt>{t.fold}</dt><dd>{behavior.actions ? behavior.folded : t.none}</dd></div>
            <div><dt>{t.hidden}</dt><dd>{percent(behavior.cardsPlayed ? behavior.hiddenPlays / behavior.cardsPlayed : null, locale)}</dd></div>
          </dl>
        </section>
        <section className={styles.matches} aria-label={t.history}>
          <div className={styles.sectionTitle}><h2>{t.history}</h2><label><select aria-label={t.bot} value={filter} onChange={event => setFilter(event.target.value as Filter)}>
            <option value="all">{t.all}</option>{personaOpponents.map(opponent => <option key={opponent} value={opponent}>{names[opponent]}</option>)}<option value="solver">{t.solver}</option><option value="other">{t.others}</option>
          </select></label></div>
          {!matches && !error && <p>{t.waiting}</p>}
          {matches && !visible.length && <p className={styles.empty}>{t.empty}</p>}
          {visible.map(match => <article key={match.id} className={styles.match}>
            <div className={styles.matchEntry}>
              <div className={styles.matchResult} data-result={match.outcome ?? 'progress'}>{match.outcome ? t[match.outcome] : active === match.id ? t.progress : t.archived}</div>
              <div className={styles.matchDescription}><h2>{label(match)}</h2><time>{new Date(match.updatedAt).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })}</time></div>
              <div className={styles.matchScore} aria-label={`${t.hero} ${match.score[0]}, ${label(match)} ${match.score[1]}`}>{match.score[0]} <span>–</span> {match.score[1]}</div>
              <div className={styles.matchActions}>
                {!match.outcome && active === match.id && <a href={`/${locale}?match=${encodeURIComponent(match.id)}`}>{t.resume}</a>}
                <button aria-expanded={replay?.id === match.id} onClick={() => {
                  if (replay?.id === match.id) setReplay(undefined)
                  else readFrames(match.id).then(frames => setReplay({ id: match.id, frames })).catch(() => setError(true))
                }}>{t.replay}</button>
                <button className={styles.delete} onClick={() => setDeleting(match.id)}>{t.remove}</button>
              </div>
            </div>
            {replay?.id === match.id && <Replay key={match.id} frames={replay.frames} hero={match.humanPlayer} t={t} />}
          </article>)}
        </section>
      </div>
    </div>
    {deleting && <PaperConfirmation
      title={t.confirm}
      action={t.remove}
      onConfirm={() => void remove(deleting)}
      onCancel={() => setDeleting(undefined)}
    />}
  </main>
}
