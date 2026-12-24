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

  const arrows: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }
  const key = (action: LiveShortcutAction) => shortcuts[action]
    ? <kbd>{arrows[shortcuts[action]] ?? shortcuts[action]}</kbd>
    : <span aria-label={t('unassigned')}>—</span>
  const pair = (action: LiveShortcutAction, alternate: LiveShortcutAction) =>
    (shortcuts[action] || shortcuts[alternate]) && (
      <div className="sheet-row">
        <dt>{t(`action.${action}`)}</dt>
        <dd>{shortcuts[action] && key(action)} {shortcuts[alternate] && key(alternate)}</dd>
      </div>
    )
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
        {(shortcuts.select_left || shortcuts.select_right || shortcuts.arrow_left || shortcuts.arrow_right ||
          shortcuts.play_selected || shortcuts.play_primary || shortcuts.hide_selected || shortcuts.hide_primary) && (
          <section>
            <dl>
              {pair('select_left', 'arrow_left')}
              {pair('select_right', 'arrow_right')}
              {pair('select_up', 'arrow_up')}
              {pair('select_down', 'arrow_down')}
              {pair('play_primary', 'confirm_alternate')}
              {shortcuts.play_selected && row('play_selected')}
              {pair('hide_selected', 'hide_primary')}
            </dl>
            {shortcuts.hide_primary === 'Shift+Space' && <p>{t('preview')}</p>}
          </section>
        )}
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
        {shortcuts.select_up && shortcuts.select_down && (
          <p>{t('navigate', { up: shortcuts.select_up, down: shortcuts.select_down })}</p>
        )}
        {(shortcuts.raise_stake || shortcuts.accept_raise || shortcuts.decline_raise) && (
          <dl>
            {shortcuts.raise_stake && row('raise_stake')}
            {shortcuts.accept_raise && row('accept_raise')}
            {shortcuts.decline_raise && row('decline_raise', live('actions.foldTitle'))}
          </dl>
        )}
        <dl>
          {row('toggle_strength_guide', live('strengthGuide.title'))}
          {row('toggle_shortcuts')}
          <div className="sheet-row"><dt>{common('close')}</dt><dd><kbd>Esc</kbd></dd></div>
        </dl>
        <footer>{t('customize')}</footer>
      </div>
    </dialog>
  )
}
