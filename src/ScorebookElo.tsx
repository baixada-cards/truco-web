import { useMemo } from 'react'
import type { AppLocale } from './i18n/locales'
import type { ScorebookMatch } from './lib/scorebook'
import { eloRivals, estimateElo, maxElo } from './lib/truco-elo'
import { useRivalName } from './lib/use-rival-name'
import styles from './LocalHistory.module.css'

const labels = {
  en: {
    title: 'Your Truco Elo', range: '95% estimate range', details: 'How Elo works',
    start: 'Finish a full match against a rated rival to see your estimate.',
    method: 'Your estimate starts near 1500. Beating stronger rivals counts more. Only completed full matches against these five rivals count. The range shows how uncertain your rating is.',
    scale: 'This scale uses 68,000 simulated matches. Each rating is specific to Baixada Truco. A 400-point gap here predicts about a 58% win rate.',
    sample: (n: number) => n === 1 ? '1 rated match' : n + ' rated matches',
  },
  'pt-BR': {
    title: 'Seu Elo no truco', range: 'Intervalo estimado de 95%', details: 'Como funciona o Elo',
    start: 'Termine uma partida completa contra um adversário com Elo para ver sua estimativa.',
    method: 'Sua estimativa começa perto de 1500. Vencer adversários mais fortes vale mais. Só entram as partidas completas que você terminou contra estes cinco adversários. O intervalo mostra a incerteza da estimativa.',
    scale: 'A escala do Baixada Truco usa 68.000 partidas simuladas. Uma vantagem de 400 pontos aqui indica cerca de 58% de chance de vitória.',
    sample: (n: number) => n === 1 ? '1 partida válida' : n + ' partidas válidas',
  },
  es: {
    title: 'Tu Elo de truco', range: 'Intervalo estimado del 95%', details: 'Cómo funciona el Elo',
    start: 'Termina una partida completa contra un rival con Elo para ver tu estimación.',
    method: 'Tu estimación empieza cerca de 1500. Ganar a rivales más fuertes vale más. Solo cuentan las partidas completas que termines contra estos cinco rivales. El intervalo indica la incertidumbre de tu puntuación.',
    scale: 'La escala de Baixada Truco se basa en 68.000 partidas simuladas. Una ventaja de 400 puntos aquí indica alrededor de un 58% de probabilidad de ganar.',
    sample: (n: number) => n === 1 ? '1 partida válida' : n + ' partidas válidas',
  },
}

const position = (rating: number) => 100 * rating / maxElo + '%'

export function ScorebookElo({ locale, matches }: { locale: AppLocale; matches: readonly ScorebookMatch[] }) {
  const t = labels[locale]
  const rivalName = useRivalName()
  const elo = useMemo(() => estimateElo(matches), [matches])
  return <section className={styles.elo} aria-label={t.title}>
    <div className={styles.eloHeading}>
      <h2>{t.title}</h2>
      {elo && <span>{t.sample(elo.count)}</span>}
    </div>
    {elo ? <div className={styles.eloEstimate}>
      <strong>{elo.rating}</strong>
      <div>
        <span>{t.range} <b>{elo.low}–{elo.high}</b></span>
        <div className={styles.eloScale} aria-hidden="true">
          <span style={{ left: position(elo.low), width: position(elo.high - elo.low) }} />
          <i style={{ left: position(elo.rating) }} />
        </div>
      </div>
    </div> : <p>{t.start}</p>}
    <details>
      <summary>{t.details}</summary>
      <p>{t.method}</p>
      <dl>{eloRivals.map(({ opponent, rating }) => <div key={opponent}>
        <dt>{rivalName(opponent)}</dt><dd>{rating}</dd>
      </div>)}</dl>
      <p>{t.scale}</p>
    </details>
  </section>
}
