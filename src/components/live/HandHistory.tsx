import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { handHref, handRanks, handList, type HandEntry } from '../../lib/hand-history'
import { readHandFrames } from '../../lib/offline-store'
import type { SessionPayload } from '../../lib/session-api'
import styles from './HandHistory.module.css'

type Props = { edit?:()=>void; session: SessionPayload; online: boolean; close: () => void; unlock?: () => void }

export function HandHistory({ session, online, close, unlock, edit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const t = useTranslations('Live.handLog')
  const coach = useTranslations('Live.coach')
  const common = useTranslations('Common')
  const locale = useLocale()
  const [entries, setEntries] = useState<HandEntry[]>()
  useEffect(() => {
    const sheet = dialog.current!
    sheet.showModal()
    return () => sheet.close()
  }, [])
  useEffect(() => {
    let active = true
    readHandFrames(session.matchId).catch(() => []).then(frames => {
      if (active) setEntries(handList(frames, session))
    })
    return () => { active = false }
  }, [session])
  return <dialog ref={dialog} className={styles.sheet + ' ts-atlas-paper'} aria-label={t('hands')}
    onCancel={event => { event.preventDefault(); close() }}>
    <header><h2>{t('hands')}</h2><button type="button" aria-label={common('close')} onClick={close}>×</button></header>
    {edit && <footer className="paper-menu"><button type="button" onClick={edit}>{coach('change')} →</button></footer>}
    {!online && <p>{t('offline')}</p>}
    {entries?.length === 0 && <p>{t('empty')}</p>}
    <div className={styles.list + ' paper-menu'}>
      {entries?.map((entry, i) => {
        const current = i === entries.length - 1 && session.publicView.hand_in_progress
        const title = current ? t('current') : t('number', { n: i + 1 })
        return <a key={i} href={online ? handHref(locale, entry) : undefined} target="_blank" rel="noreferrer"
          aria-disabled={!online} data-current={current}>
          <span>{title}<small>{entry.score.join(' × ')} / {t('vira')} {entry.vira} / {entry.dealer === session.humanPlayer ? 'Pé' : 'Mão'}</small></span>
          <strong>{handRanks(entry.text).join(' ')}</strong>
          {online && <span className={styles.open}>{t('open')} ↗{entry.openingOnly && <small>{t('opening')}</small>}</span>}
        </a>
      }).reverse()}
    </div>
    {unlock && <footer className="paper-menu"><button type="button" onClick={unlock}>{t('unlock')} →</button><small>{t('hint')}</small></footer>}
  </dialog>
}
