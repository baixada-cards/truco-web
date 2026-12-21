'use client'

import { useLayoutEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import type { LiveShortcutAction, LiveShortcutMap } from '../../lib/live-keyboard-shortcuts'
import './ShortcutSheet.css'

const positions = [1, 2, 3] as const

export function ShortcutSheet({ shortcuts, immediate, onClose }: {
  shortcuts: LiveShortcutMap
  immediate: boolean
  onClose: () => void
}) {
  const t = useTranslations('Live.settings.shortcuts')
  const common = useTranslations('Common')
  const live = useTranslations('Live')
  const ref = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  const key = (action: LiveShortcutAction) => shortcuts[action]
    ? <kbd>{shortcuts[action]}</kbd>
    : <span aria-label={t('unassigned')}>—</span>
  const row = (action: LiveShortcutAction, label = t(`action.${action}`)) => (
    <div className="sheet-row" key={action}>
      <dt>{label}</dt>
      <dd>{key(action)}</dd>
    </div>
  )

  return (
    <dialog
      className="key-sheet"
      ref={ref}
      aria-labelledby="sheet-heading"
      onCancel={onClose}
      onClick={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="key-sheet-paper">
        <button type="button" aria-label={common('close')} onClick={onClose}>×</button>
        <h2 id="sheet-heading">{t('title')}</h2>
        <table>
          <thead>
            <tr>
              <th scope="col">{t('card')}</th>
              {positions.map(n => <th key={n} scope="col">{n}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">{t('play')}</th>
              {positions.map(n => <td key={n}>{key(`play_card_${n}`)}</td>)}
            </tr>
            <tr>
              <th scope="row">{t(immediate ? 'down' : 'flip')}</th>
              {positions.map(n => <td key={n}>{key(`hide_card_${n}`)}</td>)}
            </tr>
          </tbody>
        </table>
        <dl>
          {row('raise_stake')}
          {row('accept_raise')}
          {row('decline_raise', live('actions.foldTitle'))}
        </dl>
        <dl>
          {row('toggle_strength_guide', live('strengthGuide.title'))}
          {row('toggle_shortcuts')}
          <div className="sheet-row"><dt>{common('close')}</dt><dd><kbd>Esc</kbd></dd></div>
        </dl>
        <dl>
          <div className="sheet-row"><dt>{live('result.rematch')}</dt><dd><kbd>{live('result.space')}</kbd></dd></div>
        </dl>
        <footer>{t('customize')}</footer>
      </div>
    </dialog>
  )
}
