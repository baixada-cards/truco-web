import { useTranslations } from 'next-intl'
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MatchStats } from './components/live/MatchReview'
import { useMatchReport } from './components/live/useMatchReport'
import { useMoveName } from './components/live/useMoveName'
import { recording } from './lib/hand-history'
import { DeckCard } from './components/farol/DeckCard'
import { OpponentPortrait } from './components/farol/OpponentPortrait'
import { Peg } from './components/farol/Peg'
import { MANILHA_SUIT_STRENGTH, nextManilhaRank, toFarolRank, toFarolSuit } from './components/farol/farol-card-utils'
import type { AppLocale } from './i18n/locales'
import type { Copy } from './LocalHistory'
import { cardLabel } from './lib/live-card-utils'
import { readLiveGamePreferences } from './lib/live-game-preferences'
import { readLiveSoundSettings } from './lib/live-sound-settings'
import { canReview, hasSavedGrades } from './lib/match-report'
import type { ReviewedMove } from './lib/vega/performance'
import { studyLinks } from './lib/replay-links'
import { replaySpot } from './lib/replay-spot'
import { readFrames } from './lib/offline-store'
import { ledger, playbackFrames, replayStats, scoreChange, type ReplayFrame } from './lib/replay'
import type { ScorebookMatch } from './lib/scorebook'
import type { TurnupCard } from './lib/session-api'
import { useTableSoundFx } from './lib/table-sound-fx'
import styles from './ScorebookReplay.module.css'

type Props = {
  match: ScorebookMatch
  locale: AppLocale
  opponent: string
  active: readonly (string | undefined)[]
  t: Copy
  matches: ScorebookMatch[]
  label: (match: ScorebookMatch) => string
  switchMatch: (id: string) => void
  initialIndex?: number
  initialFrame?: number
  initialReview?: boolean
  initialMove?: string
  onClose: () => void
}

export function ScorebookReplay(props: Props) {
  const { match, t, onClose } = props
  const [frames, setFrames] = useState<ReplayFrame[]>()
  const [failed, setFailed] = useState(false)
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = modal.current!
    dialog.showModal()
    let current = true
    readFrames(match.id).then(data => {
      if (current) setFrames(playbackFrames(data, match.humanPlayer))
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false; dialog.close() }
  }, [match.id, match.humanPlayer])
  return <dialog data-replay="" ref={modal} className={styles.viewer} aria-label={t.replay}
    onCancel={event => {
      event.preventDefault()
      onClose()
    }}>
    <article>
      {frames?.length ? <Playback {...props} frames={frames} /> : <>
        <header className={styles.bar}>
          <button aria-label={t.closeReplay} onClick={onClose}>← {t.title}</button>
          <h1>{t.replay}</h1>
        </header>
        {failed ? <p role="alert">{t.error}</p> : <p>{frames ? t.noReplay : t.waiting}</p>}
      </>}
    </article>
  </dialog>
}

function Paper({ title, close, children }: {
  title: string; close: () => void; children: ReactNode
}) {
  const common = useTranslations('Common')
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const sheet = ref.current!
    const trigger = document.activeElement
    sheet.showModal()
    const selected = sheet.querySelector<HTMLElement>('[aria-current]')
    selected?.focus({ preventScroll: true })
    selected?.scrollIntoView({ block: 'center' })
    return () => {
      sheet.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])
  return <dialog ref={ref} aria-label={title} className={styles.paper}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}
    onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div>
      <header className={styles.paperTitle}><h2>{title}</h2><button aria-label={common('close')} onClick={close}>×</button></header>
      {children}
    </div>
  </dialog>
}

function MatchPicker({ rows, label, match, t, locale, switchMatch, active, close }: Props & { rows: ScorebookMatch[]; close: () => void }) {
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' })
  const groups = new Map<string, ScorebookMatch[]>()
  for (const row of rows) {
    const name = label(row)
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name)!.push(row)
  }
  const [filter, setFilter] = useState<string>()
  const roster = useTranslations('Live.roster')
  return <Paper title={t.history} close={close}>
    {groups.size > 1 && <div className={styles.filters}>
      {[undefined, ...groups.keys()].map(name => <button key={name ?? ''} aria-pressed={filter === name}
        onClick={() => setFilter(name)}>{name ?? t.all}</button>)}
    </div>}
    <div className={styles.matches} key={filter}>
      {[...groups].map(([name, entries]) => (!filter || filter === name) && <section key={name} aria-label={name}>
        <h3>{entries[0].opponent && <OpponentPortrait opponent={entries[0].opponent} className={styles.coin} />}{name}</h3>
        {entries.map(m => <button key={m.id} aria-current={match.id === m.id || undefined}
          onClick={() => match.id === m.id ? close() : switchMatch(m.id)}>
          <time dateTime={new Date(m.updatedAt).toISOString()}>{date.format(m.updatedAt)}
            <small>{time.format(m.updatedAt)}{m.practice && '  ' + roster('practiceRecord')}</small>
          </time>
          <span data-result={m.outcome}>{m.outcome ? t[m.outcome] : active.includes(m.id) ? t.progress : t.archived}</span>
          <b>{m.score.join(' – ')}</b>
          <span aria-hidden="true">{match.id === m.id ? '✓' : ''}</span>
        </button>)}
      </section>)}
    </div>
  </Paper>
}

const labels = {
  en: {
    lab: 'Lab', practice: 'Practice', lastMove: 'Before last move',
    stats: 'Match stats', won: 'Hands won', folds: 'Folds',
    prevHand: 'Previous hand', nextHand: 'Next hand', tie: 'Tied trick', third: 'Third trick', all: 'All hands', book: 'Match record', record: 'Hand record', points: 'Points won', rivalFold: 'folded', sweep: 'You won both tricks', swept: 'won both tricks', rivalPlay: 'played', rivalAccept: 'accepted', deal: 'Deal', last: 'Match point',
    play: 'Play', pause: 'Pause', speed: 'Speed', mute: 'Mute', sound: 'Turn on sound', hand: 'Hand', hands: 'Hands',
    dealer: 'Dealer', lead: 'Your turn', next: 'Your response', turn: 'to play', respond: 'to respond', accepted: 'You accepted', raised: 'You raised to', played: 'You played', folded: 'You folded', calls: 'raised to', raise: 'Raise', raises: 'Raises', decisions: 'Your decisions',
    timeline: 'Jump to', missing: 'Your cards weren’t recorded', complete: 'Hand over', finish: 'Match over', close: 'Close',
    atDeal: 'Opening score', noTable: 'No cards recorded for this step', noEvents: 'None recorded', space: 'Space', back: 'Face down', fold: 'Your folds',
  },
  'pt-BR': {
    lab: 'Lab', practice: 'Treino', lastMove: 'Antes da última jogada',
    stats: 'Estatísticas', won: 'Mãos ganhas', folds: 'Desistências',
    prevHand: 'Mão anterior', nextHand: 'Próxima mão', tie: 'Rodada empatada', third: 'Terceira rodada', all: 'Todas as mãos', book: 'Partida', record: 'Jogadas', points: 'Pontos ganhos', rivalFold: 'correu', sweep: 'Você ganhou as duas', swept: 'ganhou as duas', rivalPlay: 'jogou', rivalAccept: 'aceitou', deal: 'Distribuição', last: 'Ponto final',
    play: 'Reproduzir', pause: 'Pausar', speed: 'Velocidade', mute: 'Silenciar', sound: 'Ativar som', hand: 'Mão', hands: 'Mãos',
    dealer: 'Carteador', lead: 'Sua vez', next: 'Sua resposta', turn: 'joga', respond: 'responde', accepted: 'Você aceitou', raised: 'Você aumentou para', played: 'Você jogou', folded: 'Você correu', calls: 'aumentou para', raise: 'Aumento', raises: 'Aumentos', decisions: 'Suas decisões',
    timeline: 'Ir para', missing: 'Suas cartas não foram registradas', complete: 'Fim da mão', finish: 'Fim da partida', close: 'Fechar',
    atDeal: 'Placar inicial', noTable: 'Sem cartas registradas nesta etapa', noEvents: 'Nenhum registro', space: 'Espaço', back: 'Coberta', fold: 'Suas desistências',
  },
  es: {
    lab: 'Lab', practice: 'Práctica', lastMove: 'Antes de la última jugada',
    stats: 'Estadísticas', won: 'Manos ganadas', folds: 'Retiros',
    prevHand: 'Mano anterior', nextHand: 'Mano siguiente', tie: 'Baza empatada', third: 'Tercera baza', all: 'Todas las manos', book: 'Partida', record: 'Jugadas', points: 'Puntos ganados', rivalFold: 'se retiró', sweep: 'Ganaste ambas bazas', swept: 'ganó ambas bazas', rivalPlay: 'jugó', rivalAccept: 'aceptó', deal: 'Reparto', last: 'Punto final',
    play: 'Reproducir', pause: 'Pausa', speed: 'Velocidad', mute: 'Silenciar', sound: 'Activar sonido', hand: 'Mano', hands: 'Manos',
    dealer: 'Reparte', lead: 'Tu turno', next: 'Tu respuesta', turn: 'juega', respond: 'responde', accepted: 'Aceptaste', raised: 'Subiste a', played: 'Jugaste', folded: 'Te retiraste', calls: 'subió a', raise: 'Subida', raises: 'Subidas', decisions: 'Tus decisiones',
    timeline: 'Ir a', missing: 'No se guardaron tus cartas', complete: 'Fin de la mano', finish: 'Fin de la partida', close: 'Cerrar',
    atDeal: 'Marcador inicial', noTable: 'Sin cartas registradas en este paso', noEvents: 'Sin registros', space: 'Espacio', back: 'Boca abajo', fold: 'Tus retiros',
  },
}

type Jump = 'hands' | 'raises' | 'decisions' | 'fold'

function lossLabel(move: ReviewedMove, locale: string) {
  return '−' + move.cost.toLocaleString(locale, { maximumFractionDigits: 2 }) + ' pp'
}

function useMoveLabels(move?: ReviewedMove) {
  const name = useMoveName(move ? recording(move.spot.text)?.labels ?? [] : [])
  return move && { chosen: name(move.code), better: move.alternatives.map(name).join(', ') }
}

function Comparison({ move, locale }: { move: ReviewedMove; locale: string }) {
  const t = useTranslations('Live.analysis')
  const coach = useTranslations('Live.coach')
  const labels = useMoveLabels(move)!
  const win = (value: number) => value.toLocaleString(locale, {
    style: 'percent', maximumFractionDigits: move.cost < 0.1 ? 2 : 1,
  })
  return <span className={styles.comparison}>
    <span>{t('alternatives')} <strong>{labels.better}</strong></span>
    {move.bestWin === undefined ? <small>{t('costNote')}</small> : <span>{t('winChance')}
      <span>{win(Math.max(0, move.bestWin - move.cost / 100))} → {win(move.bestWin)}</span>
    </span>}
    {move.conditional && <small>{t('conditionalLoss')}</small>}
    {move.proof && <small>{move.proof.offPath && coach('offPathDetail') + ' '}{t('proof')}</small>}
  </span>
}

function Playback(props: Props & { frames: ReplayFrame[] }) {
  const { match, locale, opponent, t, frames, initialIndex, active, onClose } = props
  const tTable = useTranslations('Live.table')
  const analysis = useTranslations('Live.analysis')
  const reviewable = canReview(match)
  const [requested, request] = useState(() => !!props.initialReview || hasSavedGrades(match))
  const review = useMatchReport(match.id, reviewable && requested)
  const [selection, select] = useState(props.initialReview && reviewable ? props.initialMove ?? 'first' : undefined)
  const resumable = !match.outcome && active.includes(match.id)
  const [panel, setPanel] = useState<'matches' | 'stats'>()
  const rows = useMemo(() => props.matches.filter(m => m.frameCount || m.id === match.id), [props.matches, match.id])
  const l = labels[locale]
  const [deck] = useState(() => readLiveGamePreferences().deckSystem)
  const [audio] = useState(readLiveSoundSettings)
  const [audible, setAudible] = useState(audio.soundEnabled && audio.soundVolume > 0)
  const { playSound, primeSound } = useTableSoundFx({
    enabled: audible, volume: audio.soundVolume || audio.soundLastAudibleVolume, themeId: audio.soundTheme,
  })
  const [cursor, setCursor] = useState(() => {
    if (props.initialFrame != null) return Math.min(props.initialFrame, frames.length - 1)
    if (initialIndex == null) return 0
    const at = frames.findIndex(f => f.checkpoint === initialIndex)
    return at < 0 ? frames.length - 1 : at
  })
  const [speed, setSpeed] = useState(1)
  const [running, setRunning] = useState(false)
  function show(panel: 'matches' | 'stats') {
    if (panel === 'stats') request(true)
    setRunning(false)
    setDrawer(false)
    setPanel(panel)
  }
  const [drawer, setDrawer] = useState(false)
  const [jump, setJump] = useState<Jump>('hands')
  const [record, setRecord] = useState(initialIndex != null || props.initialFrame != null || !!props.initialReview)
  const [animate, setAnimate] = useState(false)
  const hands = useMemo(() => ledger(frames, match.humanPlayer), [frames, match.humanPlayer])
  // The record names the action at before + 1. Study the position just
  // before it, while the player still has the cards and the choice.
  const mistakes = useMemo(() => review.report?.moves.flatMap(move => {
    const before = hands[move.hand - 1]?.decisions[move.number - 1]
    return before == null ? [] : [{ before, move, key: move.hand + '/' + move.number }]
  }) ?? [], [hands, review.report])
  const rank = selection === 'first' ? 0 : mistakes.findIndex(m => m.key === selection)
  const focus = mistakes[rank]
  const labelsForMove = useMoveLabels(focus?.move)
  const index = focus?.before ?? cursor
  const handIndex = hands.findIndex(hand => hand.end >= index)
  const hand = hands[handIndex]
  const frame = frames[index]
  const finalFrame = frames[hand.end]
  const revealed = match.source === 'local' && finalFrame.inProgress === false ? finalFrame.rounds : undefined
  const previous = frames[index - 1]
  const last = frames.length - 1
  const hero = match.humanPlayer
  const spot = useMemo(() => replaySpot(frames, hand.start, index, hero), [frames, hand.start, index, hero])
  const links = focus ? studyLinks(locale, focus.move.spot, hero, match.id, focus.move)
    : spot && studyLinks(locale, spot, hero, match.id, index)
  const rival = hero === 0 ? 1 : 0
  const name = (player: number) => player === hero ? t.hero : opponent
  const award = scoreChange(frame, previous)
  const finished = index === last && match.outcome != null
  const status = finished ? l.finish : frame.inProgress === false ? l.complete :
    frame.currentPlayer == null ? '' : frame.currentPlayer === hero ? (frame.pendingRaise ? l.next : l.lead) :
      opponent + ' ' + (frame.pendingRaise ? l.respond : l.turn)
  const handTitle = l.hand + ' ' + hand.number + ' / ' + hands.length
  const span = hand.end - hand.start
  const offset = index - hand.start
  const turned = frame.turnup
  const played = frame.rounds.flat()
  const previousCount = index === hand.start ? 0 : previous.rounds.flat().length
  const newPlays = played.slice(previousCount)
  const cue = index === hand.start ? 'deal' : frame.pendingRaise || frame.action === 'raise' ? 'raise' :
    frame.reply?.startsWith('fold') || frame.action === 'fold' || frame.action === 'fold_eleven' || frame.action === 'concede_hand' ? 'decline' :
      frame.reply?.startsWith('accept') || frame.action === 'accept_raise' ? 'accept' : frame.action === 'play_face_down' ? 'card_hide' :
        newPlays.length ? 'card_play' : award ? 'score' : undefined

  const current = useRef<HTMLButtonElement>(null)
  const scrub = useRef<HTMLInputElement>(null)
  useEffect(() => {
    scrub.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    const target = current.current
    if (target && target.offsetParent) target.scrollIntoView({ block: 'nearest' })
  }, [handIndex, drawer, jump, index, record, focus])
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 841px) and (min-height: 556px)')
    const close = () => setDrawer(false)
    desktop.addEventListener('change', close)
    return () => desktop.removeEventListener('change', close)
  }, [])
  useEffect(() => {
    if (animate && cue) playSound(cue, { stake: frame.pendingRaise ?? frame.stake })
  }, [animate, cue, frame, playSound])
  const duration = 1450 + (award ? 500 : 0)
  useEffect(() => {
    if (!running || panel) return
    const timer = window.setTimeout(() => {
      setAnimate(true)
      setCursor(index + 1)
      if (index + 1 === last) setRunning(false)
    }, duration / speed)
    return () => window.clearTimeout(timer)
  }, [running, index, speed, last, duration, panel])

  function seek(to: number, forward = false) {
    select(undefined)
    setRunning(false)
    setAnimate(forward && to === index + 1)
    if (forward) primeSound()
    setCursor(Math.min(last, Math.max(0, to)))
  }
  function toggle() {
    if (!last) return
    primeSound()
    if (selection) seek(index)
    if (index === last) seek(hand.start === last ? 0 : hand.start)
    setRunning(!running)
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (panel || event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
      if (drawer) {
        if (event.key === 'Escape') { event.preventDefault(); setDrawer(false) }
        return
      }
      if (event.target instanceof HTMLSelectElement) return
      switch (event.key) {
        case 'a': case 'A': case 'ArrowLeft': seek(event.shiftKey ? hands[Math.max(0, handIndex - 1)].start : index - 1); break
        case 'd': case 'D': case 'ArrowRight': seek(event.shiftKey ? hands[handIndex + 1]?.start ?? last : index + 1, !event.shiftKey && index < last); break
        case '[':
          if (rank <= 0) return
          inspect(rank - 1)
          break
        case ']':
          if (rank + 1 >= mistakes.length) return
          inspect(rank + 1)
          break
        case 'Home': seek(hand.start); break
        case 'End': seek(hand.end); break
        case 'Enter':
        case ' ':
          if (event.target instanceof Element && event.target.closest('button, a')) return
          if (!event.repeat) toggle()
          break
        default: return
      }
      event.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function card(value?: TurnupCard, highlight = false, lost = false, wasDown = false) {
    const manilha = !!value && !!turned && highlight && value.rank === nextManilhaRank(turned.rank)
    return <span className={styles.card} role="img" aria-label={value ? cardLabel(value, deck) + (wasDown ? ', ' + l.back : '') : l.back}>
      <DeckCard system={deck} faceDown={!value} lost={lost} isManilha={manilha}
        manilhaSuitStrength={manilha ? MANILHA_SUIT_STRENGTH[value.suit] : undefined}
        rank={value ? toFarolRank(value.rank) : 1} suit={value ? toFarolSuit(value.suit) : 'oros'} />
      {wasDown && value && <span className={styles.wasDown}>{l.back}</span>}
    </span>
  }
  const playerScore = <div className={styles.score}>
    <div>{t.hero}<strong>{frame.score[hero]}</strong></div>
    <span>–</span>
    <div>{opponent}<strong>{frame.score[rival]}</strong></div>
  </div>
  function narration(at: number) {
    const f = frames[at]
    const before = frames[at - 1]
    if (f.reply === 'raise') return opponent + ' ' + l.calls + ' ' + f.pendingRaise
    if (f.reply === 'accept' || f.reply === 'accept_eleven') return opponent + ' ' + l.rivalAccept + ' ' + f.stake
    if (f.reply === 'fold' || f.reply === 'fold_eleven') return opponent + ' ' + l.rivalFold
    if (f.action === 'raise') return f.raiseTo ? l.raised + ' ' + f.raiseTo : t.actions.raise
    if (f.action === 'accept_raise') return l.accepted + (before?.pendingRaise ? ' ' + before.pendingRaise : '')
    if (f.action === 'fold' || f.action === 'fold_eleven' || f.action === 'concede_hand') return l.folded
    if (f.action && !f.action.startsWith('play_')) return t.actions[f.action]
    if (at === hand.start) return l.deal
    const play = f.rounds.flat()[before.rounds.flat().length]
    if (!play) return f.action ? t.actions[f.action] : l.complete
    const who = play.player === hero ? l.played : opponent + ' ' + l.rivalPlay
    return who + ' ' + (play.visibility === 'up' && play.card ? cardLabel(play.card, deck) : l.back)
  }

  const message = narration(index)
  const context = award ? name(award.player) + ' +' + award.points : ''
  const bid = frame.pendingRaise ?? (frame.action === 'raise' ? frame.raiseTo : undefined)
  const pin = bid ?? frame.stake
  const announcement = !!played.length && !!(frame.reply || (frame.action && !frame.action.startsWith('play_')))
  const headline = index === hand.start ? status || message : message
  const jumps = hands.flatMap(h => (jump === 'hands' ? [h.start] : h[jump]).map(at => ({ at, h })))
  function go(at: number) {
    seek(at, at === index + 1)
    setDrawer(false)
    scrub.current?.focus({ preventScroll: true })
  }
  function result(h: typeof hand) {
    return h.award ? name(h.award.player) + ' +' + h.award.points : frames[h.end].inProgress === false ? l.complete : t.progress
  }
  function summary(h: typeof hand) {
    if (h.fold.length) return l.folded
    if (h.rivalFold) return opponent + ' ' + l.rivalFold
    if (h.end === last && match.outcome) return l.last
    if (h.swept) return h.award?.player === hero ? l.sweep : opponent + ' ' + l.swept
    const end = frames[h.end]
    if (end.winners?.includes(null)) return l.tie
    if (end.winners?.length === 3) return l.third
    const raised = h.raises.at(-1)
    if (raised != null) {
      const offer = frames[raised].pendingRaise ?? frames[raised].raiseTo
      return offer ? l.raise + ' ' + offer : l.raise
    }
    return end.inProgress === false ? l.complete : l.deal
  }
  function inspect(position: number) {
    setRunning(false)
    setAnimate(false)
    request(true)
    select(mistakes[position]?.key ?? 'first')
    setRecord(true)
    if (!drawer) scrub.current?.focus({ preventScroll: true })
  }
  const reviewStatus = !review.report ? 'waiting' : review.report.moves.length ? 'incompleteHistory' :
    review.report.graded ? 'noLoss' : 'noQuality'
  const mistakeLabel = analysis('mistake', { n: rank + 1, total: mistakes.length })
  const header = <>
    <header className={styles.bar}>
      <button aria-label={t.closeReplay} onClick={onClose}>← {t.title}</button>
      <h1>{rows.length < 2 ? t.replay : <button className={styles.picker} aria-haspopup="dialog"
        aria-label={t.history} onClick={() => show('matches')}>{t.total}<span aria-hidden="true" /></button>}</h1>
      <div>
        {reviewable && !selection && (!review.report || mistakes.length > 0) &&
          <button onClick={() => inspect(0)}>{analysis(review.report ? 'biggest' : 'review')}</button>}
        <button aria-haspopup="dialog" onClick={() => show('stats')}>{l.stats}</button>
        {resumable && <a href={`/${locale}?match=${encodeURIComponent(match.id)}`}>{t.resume} <span aria-hidden="true">→</span></a>}
      </div>
    </header>
    {panel === 'matches' && <MatchPicker {...props} rows={rows} close={() => setPanel(undefined)} />}
    {panel === 'stats' && <Paper title={l.stats} close={() => setPanel(undefined)}>
      <table className={styles.stats}>
        <thead><tr><th>{l.book}</th><th>{t.hero}</th><th>{opponent}</th></tr></thead>
        <tbody>
          <tr><th scope="row">{match.outcome ? t[match.outcome] : resumable ? t.progress : t.archived}</th>
            <td>{match.score[0]}</td><td>{match.score[1]}</td></tr>
          {replayStats(frames, hero).map(({ key, us, them }) => <tr key={key}>
            <th scope="row">{l[key]}</th><td>{us}</td><td>{them}</td>
          </tr>)}
        </tbody>
      </table>
      {reviewable && <MatchStats {...review} replayHand={handIndex}/>}
    </Paper>}
  </>
  const table = <section className={styles.playback} aria-label={t.replay}>
    <div className={styles.stage}>
      <div className={styles.compactScore}>{playerScore}</div>
      <div className={styles.portrait}>
        {match.opponent && <OpponentPortrait opponent={match.opponent}
          result={finished ? match.outcome === 'win' ? 'cracked' : 'glint' : undefined} animate={animate} className={styles.medallion} />}
        <span>{opponent}</span>
      </div>
      <div className={styles.opponentCards} aria-hidden="true">
        {turned && Array.from({ length: 3 - played.filter(p => p.player === rival).length }, (_, i) =>
          <span key={i}>{card()}</span>)}
      </div>
      {turned && <div className={styles.deck}>
        <div>{card(turned)}</div>
        <div aria-hidden="true">{card()}</div>
      </div>}
      {pin != null && <div className={styles.peg}>
        <div key={index} data-from={frame.raisedBy === hero ? 'hero' : 'rival'}
          className={animate && bid ? styles.toss : undefined}>
          <Peg value={pin} state={bid ? 'pending' : 'idle'} size={52} />
        </div>
        <span>{tTable(bid ? 'offered' : 'stake')}</span>
      </div>}
      {!played.length ? <div className={styles.deal} aria-live={running ? 'off' : 'polite'}>
        <span>{finished ? l.finish : l.hand + ' ' + hand.number}</span>
        <strong>{!turned ? frame.score[hero] + ' – ' + frame.score[rival] : headline}</strong>
        {!turned ? <small>{l.noTable}</small> : context ? <small>{context}</small> :
          index === hand.start && frame.dealer != null && <small>{l.dealer} {name(frame.dealer)}</small>}
      </div> : <div className={styles.tricks} key={hand.start} data-announce={announcement}>
        {announcement && <strong className={styles.announcement} aria-live={running ? 'off' : 'polite'}>{message}</strong>}
        {['I', 'II', 'III'].map((round, i) => <div className={styles.trick} key={round}>
          <span>{round}</span>
          {frame.rounds[i]?.map(play => {
            const delay = newPlays.indexOf(play)
            const down = play.visibility === 'down'
            const value = down ? revealed?.[i]?.find(p => p.player === play.player && p.visibility === 'down')?.card : play.card
            return <div key={play.player} data-side={play.player === hero ? 'hero' : 'rival'}
              className={animate && delay >= 0 ? styles.arrive : undefined} style={{ animationDelay: Math.max(0, delay) * 130 + 'ms' }}>
              {card(value, !down, frame.winners?.[i] != null && frame.winners[i] !== play.player, down)}
            </div>
          })}
        </div>)}
      </div>}
      <div className={styles.heroCards} data-hand="hero" aria-label={t.hero}>
        {frame.remaining ? frame.remaining.map(value => <span key={value.suit + value.rank}>{card(value, true)}</span>) :
          turned && played.filter(play => play.player === hero).length < 3 && <i>{l.missing}</i>}
      </div>
    </div>
    <div className={styles.caption} aria-live={running ? 'off' : 'polite'}>
      {focus && labelsForMove ? <nav className={styles.mistakes} aria-label={mistakeLabel}>
        <button aria-label={analysis('previousMistake')} aria-keyshortcuts="[" disabled={!rank} onClick={() => inspect(rank - 1)}>‹</button>
        <span>{mistakeLabel}</span>
        <button className={styles.open} aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>
          <small>{mistakeLabel} ▴</small>
          {labelsForMove.chosen} → {labelsForMove.better}
        </button>
        <button aria-label={analysis('nextMistake')} aria-keyshortcuts="]" disabled={rank === mistakes.length - 1} onClick={() => inspect(rank + 1)}>›</button>
      </nav> : <>
        <button className={styles.open} aria-expanded={drawer} onClick={() => { setRunning(false); setDrawer(!drawer) }}>
          {l.book} ▴
        </button>
        {selection ? review.failed ? <button onClick={review.retry}>{analysis('retry')}</button> :
          <span>{analysis(reviewStatus)}</span> :
          <div>
            {(!turned || (!!played.length && !announcement)) && <strong>{message}</strong>}
            {!!played.length && <span>{context || (!announcement && status)}</span>}
          </div>}
      </>}
    </div>
    {drawer && <div className={styles.dismiss} onClick={() => setDrawer(false)} />}
    <aside className={styles.sheet} data-open={drawer}>
      <button className={styles.close} aria-label={l.close} onClick={() => setDrawer(false)}>×</button>
      <div className={styles.heading}>
        {record ? <button onClick={() => { seek(index); setJump('hands'); setRecord(false) }}>‹ {l.all}</button> : l.book}
        <span>{l.hand} {hand.number} / {hands.length}</span>
      </div>
      <div className={styles.tally}>{t.hero} {frame.score[hero]} – {frame.score[rival]} {opponent}</div>
      {frame.dealer != null && <div className={styles.dealer}>{l.dealer} <b>{name(frame.dealer)}</b></div>}
      <div className={styles.heading}>
        {record ? l.record : l[jump]}
        {record && mistakes.some(m => m.move.hand === hand.number) && <span title={analysis('costNote')}>{analysis('lossLabel')}</span>}
        {!record && jump === 'hands' && <span>{l.points}</span>}
      </div>
      <div className={styles.list + ' paper-menu'}>
        {record ? frames.slice(hand.start, hand.end + 1).map((_, i) => {
          const at = hand.start + i
          const position = mistakes.findIndex(m => m.before + 1 === at)
          const move = mistakes[position]?.move
          const expanded = !!move && move === focus?.move
          const selected = focus ? expanded : at === index
          return <button key={at} ref={selected ? current : undefined} aria-current={selected || undefined}
            aria-expanded={move ? expanded : undefined} className={move ? styles.graded : undefined}
            onClick={() => move && !expanded ? inspect(position) : go(at)}>
            <span>{narration(at)}</span>
            {move && <b title={analysis('costNote')} data-costly={move.cost >= 1}>{lossLabel(move, locale)}</b>}
            {expanded && <Comparison move={move} locale={locale}/>}
          </button>
        }) : jumps.map(({ at, h }) => {
          const overview = jump === 'hands'
          const selected = overview ? h === hand : at === index
          const f = frames[at]
          return <button key={at} ref={selected ? current : undefined} aria-current={selected || undefined}
            aria-label={overview ? [l.hand, h.number, summary(h), result(h), h.score.join('–')].join(' ') : undefined}
            onClick={() => {
              if (!overview) return go(at)
              seek(at)
              setRecord(true)
              if (!drawer) scrub.current?.focus({ preventScroll: true })
            }}>
            {overview ? <>
              <span>{h.number}. {summary(h)}<small>{h.score.join(' – ')}</small></span>
              <b data-win={h.award && h.award.player === hero}>{result(h)}</b>
            </> : <>
              <span>{l.hand} {h.number}<small>{f.pendingRaise ? l.raise + ' ' + f.pendingRaise :
                jump === 'decisions' ? l.lead : jump === 'fold' ? l.folded : l.raised + ' ' + (f.raiseTo ?? '')}</small></span>
              <small>{at === h.start ? l.deal : t.step + ' ' + (at - h.start)}</small>
            </>}
          </button>
        })}
        {!record && !jumps.length && <p>{l.noEvents}</p>}
      </div>
      {record ? <button className={styles.result} onClick={() => go(hand.end)}>
        {result(hand)} <span>{hand.score.join(' – ')}</span>
      </button> : <label>{l.timeline}
        <select aria-label={l.timeline} value={jump} onChange={e => setJump(e.target.value as Jump)}>
          {(['hands', 'decisions', 'raises', 'fold'] as const).map(k => <option key={k} value={k}>{l[k]}</option>)}
        </select>
      </label>}
      {links && (links.lab || links.practice) && <nav className={styles.study}>
        {frame.inProgress === false && <small>{l.lastMove}</small>}
        {links.lab && <a href={links.lab}
          onClick={() => setRunning(false)}>{l.lab}</a>}
        {links.practice && <a href={links.practice}
          onClick={() => setRunning(false)}>{l.practice}</a>}
      </nav>}
    </aside>
    <div className={styles.controls}>
      <div className={styles.progress}>
        <div className={styles.handNav}>
          <button disabled={!handIndex} aria-label={l.prevHand} onClick={() => seek(hands[handIndex - 1].start)}>‹</button>
          <span>{handTitle}</span>
          <button disabled={handIndex === hands.length - 1} aria-label={l.nextHand} onClick={() => seek(hands[handIndex + 1].start)}>›</button>
        </div>
        <div className={styles.track}>
          <div>
            <b style={{ width: (span ? offset / span : 0) * 100 + '%' }} />
            {Array.from({length:span + 1}, (_, i) => <i key={i} style={{left:(span ? i / span : 0)*100 + '%'}} />)}
          </div>
          <input type="range" min={0} max={span} value={offset} ref={scrub} aria-label={handTitle} aria-valuetext={message}
            onChange={event => seek(hand.start + Number(event.target.value))} />
        </div>
      </div>
      <div className={styles.buttons}>
        <button disabled={!index} aria-keyshortcuts="ArrowLeft" aria-label={t.previous} title={t.previous + ' (←)'} onClick={() => seek(index - 1)}>
          <svg viewBox="0 0 24 24"><path d="M5 4h2v16H5zm14 0v16L8 12z" /></svg>
        </button>
        <button disabled={!last} aria-keyshortcuts="Space Enter" aria-label={running ? l.pause : l.play} title={(running ? l.pause : l.play) + ' (' + l.space + ')'} onClick={toggle}>
          <svg viewBox="0 0 24 24"><path d={running ? 'M5 4h5v16H5zm9 0h5v16h-5z' : 'M6 3v18l14-9z'} /></svg>
        </button>
        <button disabled={index === last} aria-keyshortcuts="ArrowRight" aria-label={t.next} title={t.next + ' (→)'} onClick={() => seek(index + 1, true)}>
          <svg viewBox="0 0 24 24"><path d="M17 4h2v16h-2zM5 4v16l11-8z" /></svg>
        </button>
      </div>
      <div className={styles.extras}>
        <button aria-label={audible ? l.mute : l.sound} title={audible ? l.mute : l.sound} onClick={() => setAudible(!audible)}>
          <svg viewBox="0 0 24 24"><path d="M2 9h4l6-5v16l-6-5H2z"/>
            <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" d={audible ? 'M15 8q4 4 0 8m3-11q7 7 0 14' : 'm16 9 6 6m-6 0 6-6'}/>
          </svg>
        </button>
        <select aria-label={l.speed} value={speed} onChange={e => setSpeed(Number(e.target.value))}>
          {[.5, 1, 1.5, 2].map(rate => <option key={rate} value={rate}>{rate.toLocaleString(locale)}×</option>)}
        </select>
      </div>
    </div>
  </section>
  return <>{header}{table}</>
}
