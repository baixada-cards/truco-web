import { useLocale, useTranslations } from 'next-intl'
import { historyStepLabel } from '../../lib/study-data'
import { recording } from '../../lib/hand-history'
import styles from './RecordedHand.module.css'

// A match can reach a position before the public chart export does.
// Render the recorded information without substituting another score.
export function RecordedHand({ text }: { text: string }) {
  const locale = useLocale()
  const t = useTranslations('Live.handLog')
  const roster = useTranslations('Live.roster')
  const data = recording(text)
  return <main className={styles.page}>
    <section className={styles.paper + ' ts-atlas-paper'}>
      <a href={'/' + locale + '/lab/study'}>← {roster('study')}</a>
      {data && <>
        <h1>{data.mao} × {data.pe}</h1>
        <p>Mão / Pé</p>
        <h2>{t('vira')} {data.viraRankLabel}</h2>
        {data.role && <div className={styles.holding}>
          <span>{data.role === 'mão' ? 'Mão' : 'Pé'}</span>
          {data.ranks.map((rank, i) => <strong key={i}>{rank}</strong>)}
        </div>}
        {data.steps.length ? <ol>{data.steps.map(({ seat, code }, i) => <li key={i}>
          <span>{seat === 0 ? 'Mão' : 'Pé'}</span>
          <b>{code === 31 || code === 33 ? t('accept') : code === 32 || code === 34 ? t('fold') :
            historyStepLabel(code, data.labels)}</b>
        </li>)}</ol> : <p>{t('noMoves')}</p>}
      </>}
      <footer>{t('uncharted')}</footer>
    </section>
  </main>
}
