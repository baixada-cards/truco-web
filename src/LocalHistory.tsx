'use client'

import { useTranslations } from 'next-intl'
import { clearStoredLastHandReview } from './lib/live-hand-review'
import { useEffect, useState } from 'react'
import type { AppLocale } from './i18n/locales'
import { clearRecentLiveMatch, readRecentLiveMatch } from './lib/live-recent-match'
import { commitSave, listSaves, readFrames, type Frame, type Save } from './lib/offline-store'
import styles from './LocalHistory.module.css'

const copy = {
  en: {
    title: 'Match history', back: 'Back to table', empty: 'No matches saved here yet.',
    note: 'Saved in this browser. Clearing site data removes these games.',
    resume: 'Resume', remove: 'Delete', confirm: 'Delete this match and its replay?',
    error: 'Could not access the save. Reload and try again.', replay: 'Replay',
    hero: 'You', bot: 'Opponent', step: 'Step', stake: 'Stake', previous: 'Previous', next: 'Next',
  },
  'pt-BR': {
    title: 'Histórico de partidas', back: 'Voltar à mesa', empty: 'Nenhuma partida salva aqui ainda.',
    note: 'Salvo neste navegador. Limpar os dados do site apaga as partidas.',
    resume: 'Continuar', remove: 'Excluir', confirm: 'Excluir esta partida e seu replay?',
    error: 'Não foi possível acessar a partida. Recarregue e tente novamente.', replay: 'Replay',
    hero: 'Você', bot: 'Adversário', step: 'Etapa', stake: 'Valor', previous: 'Anterior', next: 'Próxima',
  },
  es: {
    title: 'Historial de partidas', back: 'Volver a la mesa', empty: 'Aún no hay partidas guardadas aquí.',
    note: 'Guardado en este navegador. Si borras los datos del sitio, perderás estas partidas.',
    resume: 'Continuar', remove: 'Eliminar', confirm: '¿Eliminar esta partida y su repetición?',
    error: 'No se pudo acceder a la partida. Recarga e inténtalo de nuevo.', replay: 'Repetición',
    hero: 'Tú', bot: 'Rival', step: 'Paso', stake: 'Valor', previous: 'Anterior', next: 'Siguiente',
  },
}

const suits: Record<string, string> = { DIAMONDS: '♦', HEARTS: '♥', SPADES: '♠', CLUBS: '♣' }
function card({ rank, suit }: { rank: string; suit: string }) {
  return <b className={suit === 'HEARTS' || suit === 'DIAMONDS' ? styles.red : undefined}>{rank}{suits[suit]}</b>
}

function Replay({ frames, hero, t }: { frames: Frame[]; hero: 0 | 1; t: typeof copy.en }) {
  const [index, setIndex] = useState(0)
  const frame = frames[index]
  if (!frame) return null
  return <section className={styles.replay} aria-label={t.replay}>
    <div aria-live="polite">
      {t.step} {index + 1} / {frames.length} &nbsp; {t.stake} {frame.stake} &nbsp; Vira {frame.turnup && card(frame.turnup)}
      {([hero, hero === 0 ? 1 : 0] as const).map(player =>
        <div key={player} className={styles.row}>
          <span>{player === hero ? t.hero : t.bot} ({frame.score[player]})</span>
          {frame.rounds.map((plays, i) => {
            const play = plays.find(p => p.player === player)
            return <span key={i}>{play && (play.visibility === 'up' ? card(play.card) : <b>▧</b>)}</span>
          })}
        </div>
      )}
    </div>
    <button disabled={!index} onClick={() => setIndex(index - 1)}>← {t.previous}</button>
    <button disabled={index === frames.length - 1} onClick={() => setIndex(index + 1)}>{t.next} →</button>
  </section>
}

export default function LocalHistory({ locale }: { locale: AppLocale }) {
  const t = copy[locale]
  const bot = useTranslations('Bot')
  const [saves, setSaves] = useState<Save[]>()
  const [error, setError] = useState(false)
  const [replay, setReplay] = useState<{ id: string; frames: Frame[] }>()
  useEffect(() => {
    listSaves().then(rows => setSaves(rows.sort((a, b) => b.updatedAt - a.updatedAt))).catch(() => setError(true))
  }, [])

  async function remove(id: string, revision: number) {
    if (!window.confirm(t.confirm)) return
    try {
      await commitSave(id, revision)
      clearStoredLastHandReview(id)
      if (readRecentLiveMatch()?.matchId === id) clearRecentLiveMatch()
      setSaves(rows => rows?.filter(row => row.record.session.matchId !== id))
    } catch { setError(true) }
  }

  return <main className={styles.history}>
    <div>
      <a href={`/${locale}`}>← {t.back}</a>
      <h1>{t.title}</h1>
      <p>{t.note}</p>
      {error && <p role="alert">{t.error}</p>}
      {saves?.length === 0 && <p>{t.empty}</p>}
      {saves?.map(({ record: { session }, updatedAt, revision }) => {
        const { matchId: id, publicView: { score, winner }, humanPlayer, botPlayer } = session
        return <article key={id}>
          <time>{new Date(updatedAt).toLocaleString(locale)}</time>
          <h2>{t.hero} {score[humanPlayer]} – {score[botPlayer]} {bot(`kind.${session.botKind}.label`)}
            {session.botKind === 'heuristic' && session.botProfile && ' (' + bot(`profile.${session.botProfile}.label`) + ')'}</h2>
          {winner == null && <a href={`/${locale}?match=${encodeURIComponent(id)}`}>{t.resume}</a>}
          <button aria-expanded={replay?.id === id} onClick={() => {
            if (replay?.id === id) setReplay(undefined)
            else readFrames(id).then(frames => setReplay({ id, frames })).catch(() => setError(true))
          }}>{t.replay}</button>
          <button onClick={() => remove(id, revision)}>{t.remove}</button>
          {replay?.id === id && <Replay frames={replay.frames} hero={humanPlayer} t={t} />}
        </article>
      })}
    </div>
  </main>
}
