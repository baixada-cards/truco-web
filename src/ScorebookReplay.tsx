import { useEffect, useMemo, useRef, useState } from 'react'
import { DeckCard } from './components/farol/DeckCard'
import { OpponentPortrait } from './components/farol/OpponentPortrait'
import { Peg } from './components/farol/Peg'
import { MANILHA_SUIT_STRENGTH, nextManilhaRank, toFarolRank, toFarolSuit } from './components/farol/farol-card-utils'
import type { AppLocale } from './i18n/locales'
import type { Copy } from './LocalHistory'
import { cardLabel } from './lib/live-card-utils'
import { readLiveGamePreferences } from './lib/live-game-preferences'
import { readLiveSoundSettings } from './lib/live-sound-settings'
import { readFrames, type Frame } from './lib/offline-store'
import { ledger, scoreChange } from './lib/replay'
import type { ScorebookMatch } from './lib/scorebook'
import type { TurnupCard } from './lib/session-api'
import { useTableSoundFx } from './lib/table-sound-fx'
import styles from './ScorebookReplay.module.css'

type Props = {
  match: ScorebookMatch
  locale: AppLocale
  opponent: string
  resumable: boolean
  t: Copy
  initialIndex?: number
  onClose: () => void
}

export function ScorebookReplay(props: Props) {
  const { match, locale, resumable, t, onClose } = props
  const [frames, setFrames] = useState<Frame[]>()
  const [failed, setFailed] = useState(false)
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = modal.current!
    dialog.showModal()
    let current = true
    readFrames(match.id).then(data => {
      if (current) setFrames(data)
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false; dialog.close() }
  }, [match.id])
  return <dialog data-replay="" ref={modal} className={styles.viewer} aria-label={t.replay}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <article>
      <header className={styles.bar}>
        <button aria-label={t.closeReplay} onClick={onClose}>← {t.title}</button>
        <h1>{t.replay}</h1>
        {resumable && <a href={`/${locale}?match=${encodeURIComponent(match.id)}`}>{t.resume} <span aria-hidden="true">→</span></a>}
      </header>
      {failed ? <p role="alert">{t.error}</p> : !frames ? <p>{t.waiting}</p> :
        !frames.length ? <p>{t.noReplay}</p> : <Playback {...props} frames={frames} />}
    </article>
  </dialog>
}

const labels = {
  en: {
    tie: 'Tied trick', third: 'Third trick', all: 'All hands', book: 'Match record', record: 'Hand record', points: 'Points won', rivalFold: 'folded', sweep: 'You won both tricks', swept: 'won both tricks', rivalPlay: 'played', rivalAccept: 'accepted', deal: 'Deal', last: 'Match point',
    play: 'Play', pause: 'Pause', speed: 'Speed', mute: 'Mute', sound: 'Turn on sound', hand: 'Hand', hands: 'Hands',
    dealer: 'Dealer', lead: 'Your turn', next: 'Your response', turn: 'to play', respond: 'to respond', accepted: 'You accepted', raised: 'You raised', played: 'You played', folded: 'You folded', calls: 'raised to', raise: 'Raise', raises: 'Raises', decisions: 'Your decisions',
    timeline: 'Jump to', missing: 'Your cards weren’t recorded', complete: 'Hand over', finish: 'Match over', close: 'Close',
    atDeal: 'Opening score', noTable: 'No cards recorded for this step', noEvents: 'None recorded', space: 'Space', back: 'Face down', fold: 'Your folds',
  },
  'pt-BR': {
    tie: 'Rodada empatada', third: 'Terceira rodada', all: 'Todas as mãos', book: 'Partida', record: 'Jogadas', points: 'Pontos ganhos', rivalFold: 'correu', sweep: 'Você ganhou as duas', swept: 'ganhou as duas', rivalPlay: 'jogou', rivalAccept: 'aceitou', deal: 'Distribuição', last: 'Ponto final',
    play: 'Reproduzir', pause: 'Pausar', speed: 'Velocidade', mute: 'Silenciar', sound: 'Ativar som', hand: 'Mão', hands: 'Mãos',
    dealer: 'Carteador', lead: 'Sua vez', next: 'Sua resposta', turn: 'joga', respond: 'responde', accepted: 'Você aceitou', raised: 'Você aumentou', played: 'Você jogou', folded: 'Você correu', calls: 'aumentou para', raise: 'Aumento', raises: 'Aumentos', decisions: 'Suas decisões',
    timeline: 'Ir para', missing: 'Suas cartas não foram registradas', complete: 'Fim da mão', finish: 'Fim da partida', close: 'Fechar',
    atDeal: 'Placar inicial', noTable: 'Sem cartas registradas nesta etapa', noEvents: 'Nenhum registro', space: 'Espaço', back: 'Coberta', fold: 'Suas desistências',
  },
  es: {
    tie: 'Baza empatada', third: 'Tercera baza', all: 'Todas las manos', book: 'Partida', record: 'Jugadas', points: 'Puntos ganados', rivalFold: 'se retiró', sweep: 'Ganaste ambas bazas', swept: 'ganó ambas bazas', rivalPlay: 'jugó', rivalAccept: 'aceptó', deal: 'Reparto', last: 'Punto final',
    play: 'Reproducir', pause: 'Pausa', speed: 'Velocidad', mute: 'Silenciar', sound: 'Activar sonido', hand: 'Mano', hands: 'Manos',
    dealer: 'Reparte', lead: 'Tu turno', next: 'Tu respuesta', turn: 'juega', respond: 'responde', accepted: 'Aceptaste', raised: 'Subiste', played: 'Jugaste', folded: 'Te retiraste', calls: 'subió a', raise: 'Subida', raises: 'Subidas', decisions: 'Tus decisiones',
    timeline: 'Ir a', missing: 'No se guardaron tus cartas', complete: 'Fin de la mano', finish: 'Fin de la partida', close: 'Cerrar',
    atDeal: 'Marcador inicial', noTable: 'Sin cartas registradas en este paso', noEvents: 'Sin registros', space: 'Espacio', back: 'Boca abajo', fold: 'Tus retiros',
  },
}

type Jump = 'hands' | 'raises' | 'decisions' | 'fold'

function Playback({ match, locale, opponent, t, frames, initialIndex }: Props & { frames: Frame[] }) {
  const l = labels[locale]
  const [deck] = useState(() => readLiveGamePreferences().deckSystem)
  const [audio] = useState(readLiveSoundSettings)
  const [audible, setAudible] = useState(audio.soundEnabled && audio.soundVolume > 0)
  const { playSound, primeSound } = useTableSoundFx({
    enabled: audible, volume: audio.soundVolume || audio.soundLastAudibleVolume, themeId: audio.soundTheme,
  })
  const [index, setIndex] = useState(Math.min(initialIndex ?? 0, frames.length - 1))
  const [speed, setSpeed] = useState(1)
  const [running, setRunning] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [jump, setJump] = useState<Jump>('hands')
  const [record, setRecord] = useState(initialIndex != null)
  const [animate, setAnimate] = useState(false)
  const hands = useMemo(() => ledger(frames, match.humanPlayer), [frames, match.humanPlayer])
  const handIndex = hands.findIndex(hand => hand.end >= index)
  const hand = hands[handIndex]
  const frame = frames[index]
  const finalFrame = frames[hand.end]
  const revealed = match.source === 'local' && finalFrame.inProgress === false ? finalFrame.rounds : undefined
  const previous = frames[index - 1]
  const last = frames.length - 1
  const hero = match.humanPlayer
  const rival = hero === 0 ? 1 : 0
  const name = (player: number) => player === hero ? t.hero : opponent
  const award = scoreChange(frame, previous)
  const finished = index === last && match.outcome != null
  const status = finished ? l.finish : frame.inProgress === false ? l.complete :
    frame.currentPlayer == null ? '' : frame.currentPlayer === hero ? (frame.pendingRaise ? l.next : l.lead) :
      opponent + ' ' + (frame.pendingRaise ? l.respond : l.turn)
  const step = `${t.step} ${index + 1} / ${frames.length}`
  const turned = frame.turnup
  const played = frame.rounds.flat()
  const previousCount = index === hand.start ? 0 : previous.rounds.flat().length
  const newPlays = played.slice(previousCount)
  const cue = index === hand.start ? 'deal' : frame.pendingRaise || frame.action === 'raise' ? 'raise' :
    frame.action === 'fold' || frame.action === 'fold_eleven' || frame.action === 'concede_hand' ? 'decline' :
      frame.action === 'accept_raise' ? 'accept' : frame.action === 'play_face_down' ? 'card_hide' :
        newPlays.length ? 'card_play' : award ? 'score' : undefined

  const current = useRef<HTMLButtonElement>(null)
  const scrub = useRef<HTMLInputElement>(null)
  useEffect(() => { scrub.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    const target = current.current
    if (target && target.offsetParent) target.scrollIntoView({ block: 'nearest' })
  }, [handIndex, drawer, jump, index, record])
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 841px) and (min-height: 556px)')
    const close = () => setDrawer(false)
    desktop.addEventListener('change', close)
    return () => desktop.removeEventListener('change', close)
  }, [])
  useEffect(() => {
    if (animate && cue) playSound(cue, { stake: frame.pendingRaise ?? frame.stake })
  }, [animate, cue, frame, playSound])
  const duration = 1450 + (award ? 500 : 0) + 650 * Math.max(0, narration(index).length - 1)
  useEffect(() => {
    if (!running) return
    const timer = window.setTimeout(() => {
      setAnimate(true)
      setIndex(index + 1)
      if (index + 1 === last) setRunning(false)
    }, duration / speed)
    return () => window.clearTimeout(timer)
  }, [running, index, speed, last, duration])

  function seek(to: number, forward = false) {
    setRunning(false)
    setAnimate(forward && to === index + 1)
    if (forward) primeSound()
    setIndex(Math.min(last, Math.max(0, to)))
  }
  function toggle() {
    if (!last) return
    primeSound()
    if (index === last) seek(0)
    setRunning(!running)
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
      if (drawer) {
        if (event.key === 'Escape') { event.preventDefault(); setDrawer(false) }
        return
      }
      if (event.target instanceof HTMLSelectElement) return
      switch (event.key) {
        case 'a': case 'A': case 'ArrowLeft': seek(event.shiftKey ? hands[Math.max(0, handIndex - 1)].start : index - 1); break
        case 'd': case 'D': case 'ArrowRight': seek(event.shiftKey ? hands[handIndex + 1]?.start ?? last : index + 1, !event.shiftKey && index < last); break
        case 'Home': seek(0); break
        case 'End': seek(last); break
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
    const lines: string[] = []
    if (f.action === 'raise') {
      lines.push(l.raised + (f.raiseTo ? ' ' + f.raiseTo : ''))
      if (f.raiseTo && f.stake === f.raiseTo && !f.pendingRaise) lines.push(opponent + ' ' + l.rivalAccept + ' ' + f.raiseTo)
      if (at === hand.end && hand.rivalFold) lines.push(opponent + ' ' + l.rivalFold)
    } else if (f.action === 'accept_raise') {
      lines.push(l.accepted + (before?.pendingRaise ? ' ' + before.pendingRaise : ''))
    } else if (f.action === 'fold') lines.push(l.folded)
    else if (f.action && !f.action.startsWith('play_')) lines.push(t.actions[f.action])
    const plays = f.rounds.flat().slice(at === hand.start ? 0 : before.rounds.flat().length)
    for (const play of plays) {
      const who = play.player === hero ? l.played : opponent + ' ' + l.rivalPlay
      lines.push(who + ' ' + (play.visibility === 'up' && play.card ? cardLabel(play.card, deck) : l.back))
    }
    if (f.action?.startsWith('play_') && !plays.some(p => p.player === hero)) lines.unshift(t.actions[f.action])
    if (f.pendingRaise) lines.push((f.raisedBy == null ? l.raise : name(f.raisedBy) + ' ' + l.calls) + ' ' + f.pendingRaise)
    return lines
  }

  const lines = narration(index)
  const message = award ? name(award.player) + ' +' + award.points : lines.at(-1)
  const context = (award ? lines : lines.slice(0, -1)).join(' → ')
  const jumps = hands.flatMap(h => (jump === 'hands' ? [h.start] : h[jump]).map(at => ({ at, h })))
  function go(at: number) {
    seek(at)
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
    if (h.raises.length) return l.raise + ' ' + (end.stake ?? '')
    return end.inProgress === false ? l.complete : l.deal
  }
  return <section className={styles.playback} aria-label={t.replay}>
    <div className={styles.stage}>
      <div className={styles.compactScore}>{playerScore}</div>
      <div className={styles.portrait}>
        {match.opponent && match.opponent !== 'solver' && <OpponentPortrait opponent={match.opponent}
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
      {frame.stake != null && <div className={styles.peg}><Peg value={frame.stake} size={52} />
        <span>{t.stake}</span></div>}
      {!played.length ? <div className={styles.deal}>
        <span>{finished ? l.finish : l.hand + ' ' + (handIndex + 1)}</span>
        <strong>{turned ? status || message : frame.score[hero] + ' – ' + frame.score[rival]}</strong>
        {!turned && <small>{l.noTable}</small>}
        {turned && frame.dealer != null && <small>{l.dealer} {name(frame.dealer)}</small>}
      </div> : <div className={styles.tricks} key={hand.start}>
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
      <button className={styles.open} aria-expanded={drawer} onClick={() => { setRunning(false); setDrawer(!drawer) }}>
        <small>{l.book}</small>{l.hand} {handIndex + 1} / {hands.length} ▴
      </button>
      <div>
        {message && <strong>{message}</strong>}
        {context && <span>{context}</span>}
        {!!played.length && !context && <span>{status}</span>}
      </div>
    </div>
    {drawer && <div className={styles.dismiss} onClick={() => setDrawer(false)} />}
    <aside className={styles.sheet} data-open={drawer}>
      <button className={styles.close} aria-label={l.close} onClick={() => setDrawer(false)}>×</button>
      <div className={styles.heading}>
        {record ? <button onClick={() => { setJump('hands'); setRecord(false) }}>‹ {l.all}</button> : l.book}
        <span>{l.hand} {hand.number} / {hands.length}</span>
      </div>
      <div className={styles.tally}>{t.hero} {frame.score[hero]} – {frame.score[rival]} {opponent}</div>
      {frame.dealer != null && <div className={styles.dealer}>{l.dealer} <b>{name(frame.dealer)}</b></div>}
      <div className={styles.heading}>
        {record ? l.record : l[jump]}
        <span>{record ? t.step + ' ' + (index + 1) : jump === 'hands' ? l.points : t.step}</span>
      </div>
      <div className={styles.list}>
        {record ? frames.slice(hand.start, hand.end + 1).map((_, i) => {
          const at = hand.start + i
          const actions = narration(at)
          return <button key={at} ref={index === at ? current : undefined} aria-current={index === at || undefined}
            onClick={() => go(at)}>
            <span>{actions[0] || (i ? l.complete : l.deal)}
              {actions.slice(1).map((line, n) => <small key={n}>↳ {line}</small>)}
            </span><small>{at + 1}</small>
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
              <small>{t.step} {at + 1}</small>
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
    </aside>
    <div className={styles.controls}>
      <div className={styles.progress}>
        <span>{step}</span>
        <div className={styles.track}>
          <div>
            <b style={{ width: (last ? index / last : 0) * 100 + '%' }} />
            {last > 0 && hands.map(h => <i key={h.start} data-win={h.award && h.award.player === hero}
              style={{ left: h.start / last * 100 + '%', width: (Math.min(last, h.end + 1) - h.start) / last * 100 + '%' }} />)}
          </div>
          <input type="range" min={0} max={last} value={index} ref={scrub} aria-label={t.step} aria-valuetext={step}
            onChange={event => seek(Number(event.target.value))} />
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
        <div className={styles.keys} aria-hidden="true"><span>←</span><span>{l.space}</span><span>→</span></div>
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
}
