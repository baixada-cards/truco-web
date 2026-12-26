import { useTranslations } from 'next-intl'
import { useId, useLayoutEffect, useRef } from 'react'
import styles from './PaperConfirmation.module.css'

export function PaperConfirmation({ title, action, onConfirm, onCancel }: {
  title: string
  action: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const t = useTranslations('Live.newMatch')
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog ref={ref} className={styles.sheet + ' paper-menu'} aria-labelledby={titleId} onCancel={onCancel}>
      <h2 id={titleId}>{title}</h2>
      <button type="button" onClick={onCancel}>{t('cancelStart')}</button>
      <button type="button" onClick={onConfirm}>{action}</button>
    </dialog>
  )
}
