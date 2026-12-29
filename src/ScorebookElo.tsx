import { useMemo } from 'react'
import type { AppLocale } from './i18n/locales'
import type { ScorebookMatch } from './lib/scorebook'
import { estimateElo } from './lib/truco-elo'
import { useRivalName } from './lib/use-rival-name'
import { localVega } from './lib/vega/assets'
import styles from './LocalHistory.module.css'

const labels = {
  en: {
    title: 'Your Truco Elo', range: '95% range', details: 'How Elo works',
    start: 'Finish a full match against a rated rival to see your estimate.',
    earlier: '20 matches ago',
    method: 'Only wins and losses in full matches count. A win against a stronger rival usually earns more. After 80 more rated matches, a result counts half as much.',
    scale: 'The range estimates your level across all five rivals. Playing different rivals helps narrow it.',
    record: 'Wins / losses', rival: 'Rival', next: 'Try', first: 'First match', unchanged: 'No change', win: 'after beating', loss: 'after losing to',
    sample: (n: number) => n === 1 ? '1 rated match' : n + ' rated matches',
    only: (name: string) => 'All against ' + name,
    mostly: (name: string) => 'Mostly against ' + name,
  },
  'pt-BR': {
    title: 'Seu Elo no truco', range: 'Faixa de 95%', details: 'Como funciona o Elo',
    start: 'Termine uma partida completa contra um adversário com Elo para ver sua estimativa.',
    earlier: 'Há 20 partidas',
    method: 'Só contam vitórias e derrotas em partidas completas. Vencer um adversário mais forte costuma render mais pontos. Depois de mais 80 partidas válidas, um resultado passa a valer metade.',
    scale: 'A faixa estima seu nível contra os cinco adversários. Jogar contra adversários diferentes ajuda a diminuir a incerteza.',
    record: 'Vitórias / derrotas', rival: 'Adversário', next: 'Jogar contra', first: 'Primeira partida', unchanged: 'Sem mudança', win: 'por vencer', loss: 'por perder para',
    sample: (n: number) => n === 1 ? '1 partida válida' : n + ' partidas válidas',
    only: (name: string) => 'Todas contra ' + name,
    mostly: (name: string) => 'Maioria contra ' + name,
  },
  es: {
    title: 'Tu Elo de truco', range: 'Rango del 95%', details: 'Cómo funciona el Elo',
    start: 'Termina una partida completa contra un rival con Elo para ver tu estimación.',
    earlier: 'Hace 20 partidas',
    method: 'Solo cuentan las victorias y derrotas en partidas completas. Ganar a un rival más fuerte suele dar más puntos. Tras otras 80 partidas válidas, un resultado pesa la mitad.',
    scale: 'El rango estima tu nivel frente a los cinco rivales. Jugar contra distintos rivales ayuda a reducir la incertidumbre.',
    record: 'Victorias / derrotas', rival: 'Rival', next: 'Jugar contra', first: 'Primera partida', unchanged: 'Sin cambios', win: 'al ganar a', loss: 'tras perder contra',
    sample: (n: number) => n === 1 ? '1 partida válida' : n + ' partidas válidas',
    only: (name: string) => 'Todas contra ' + name,
    mostly: (name: string) => 'Mayoría contra ' + name,
  },
}

export function ScorebookElo({ locale, matches }: { locale: AppLocale; matches: ScorebookMatch[] }) {
  const t = labels[locale]
  const rivalName = useRivalName()
  const elo = useMemo(() => estimateElo(matches), [matches])
  const majority = elo?.games.find(g => (g.wins + g.losses) * 2 > elo.count)
  const next = elo?.suggestions.find(id => id !== 'solver' || localVega)
  return <section className={styles.elo} aria-label={t.title}>
    <div className={styles.eloHeading}>
      <h2>{t.title}</h2>
      {elo && <span>{t.sample(elo.count)}</span>}
    </div>
    {!elo ? <p>{t.start}</p> : <>
      <div className={styles.eloEstimate}>
        <strong>{elo.rating}</strong>
        <div>
          {elo.change === null ? t.first : elo.change === 0 ? t.unchanged : <>
            <b data-sign={Math.sign(elo.change)}>{elo.change > 0 ? '+' : ''}{String(elo.change).replace('-', '−')}</b>
            {' '}{t[elo.lastOutcome]} {rivalName(elo.lastOpponent)}
          </>}
          <span>{t.range} {elo.low}–{elo.high}</span>
        </div>
        <div className={styles.eloNext}>
          {majority && elo.count > 1 && <span>
            {(majority.wins + majority.losses === elo.count ? t.only : t.mostly)(rivalName(majority.opponent))}
          </span>}
          {next && <a href={`/${locale}#rival=${next}&mode=play`}>{t.next} {rivalName(next)} →</a>}
        </div>
      </div>
      <details>
        <summary>{t.details}</summary>
        {elo.twentyAgo !== null && <p>{t.earlier} <b>{elo.twentyAgo} → {elo.rating}</b></p>}
        <p>{t.method}</p>
        <table>
          <thead><tr><th>{t.rival}</th><th>Elo</th><th>{t.record}</th></tr></thead>
          <tbody>{elo.games.map(({ opponent, rating, wins, losses }) => <tr key={opponent}>
            <th scope="row">{rivalName(opponent)}</th><td>{rating}</td><td>{wins + losses ? wins + '–' + losses : '—'}</td>
          </tr>)}</tbody>
        </table>
        <p>{t.scale}</p>
      </details>
    </>}
  </section>
}
