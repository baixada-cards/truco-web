import { useState } from 'react'
import { useTranslations } from 'next-intl'

import {
  N_CLASSES, displayActionsForRow, remainingHand, roleOrder,
  type ActionRole, type ChartRow, type ClassInfo,
} from '../../lib/study-data'
import { ClassMark, ROLE_COLORS } from './ChartCells'
import styles from './HandVariations.module.css'

const ranks = Array.from({ length: N_CLASSES }, (_, i) => N_CLASSES - i - 1)

/** Only one slot can differ. In particular, don't re-sort after a replacement:
 * that would make a change of card look like a change of strategy. */
export function HandVariations({
  selected, rows, removed, infos, filter, locked, possible, weak, onPick, actionLabel,
}: {
  selected: ChartRow
  rows: readonly ChartRow[]
  removed: readonly number[]
  infos: ClassInfo[]
  filter: ActionRole | null
  locked: boolean
  possible: (rem: readonly number[]) => boolean
  weak: (row: ChartRow) => boolean
  onPick: (slot: number, card: number) => void
  actionLabel: (code: number) => string
}) {
  const t = useTranslations('Study.lab')
  const [hover, setHover] = useState<{ slot: number; rank: number } | null>(null)
  const hand = remainingHand(selected.hand, removed)
  const slots = hand.length === 3
    ? [t('slotHighest'), t('slotMiddle'), t('slotLowest')]
    : [t('slotHigher'), t('slotLower')]

  function measure(row: ChartRow, rem: number[]) {
    const mix = displayActionsForRow(row, removed, { published: true })
      .filter(({ p }) => p > 0)
      .sort((a, b) => roleOrder(a.role) - roleOrder(b.role))
    const uncertain = !row.w || mix.length === 0 || weak(row)
    return { rem, mix, uncertain }
  }

  type Entry = ReturnType<typeof measure>
  const current = measure(selected, hand)
  const bands = hand.map((rank) => new Map<number, Entry>([[rank, current]]))
  for (const row of rows) {
    const rem = remainingHand(row.hand, removed)
    const slot = rem.findIndex((rank, i) => rank !== hand[i])
    if (slot < 0 || rem.some((rank, i) => i !== slot && rank !== hand[i]) || !possible(rem)) continue
    bands[slot].set(rem[slot], measure(row, rem))
  }

  function percent(p: number) {
    if (p < 0.0005) return '<0.1%'
    if (p > 0.9995 && p < 1) return '>99.9%'
    return `${Number((100 * p).toFixed(1))}%`
  }
  const describe = ({ action, p }: Entry['mix'][number]) => `${actionLabel(action.c)} ${percent(p)}`
  const preview = hover && bands[hover.slot]?.get(hover.rank)
  return (
    <div className={styles.chart} role="group" aria-label={t('varyHand')} data-testid="hand-variations">
      {bands.map((band, slot) => (
        <div className={styles.band} key={slot} role="group" aria-label={slots[slot]}>
          <div className={styles.label}>{slots[slot]} <b><ClassMark info={infos[hand[slot]]} /></b></div>
          {ranks.map((rank) => {
            const entry = band.get(rank)
            if (!entry) return <span key={rank} className={styles.absent} />
            const here = hand[slot] === rank
            const details = entry.uncertain ? t('cellUntrained') : entry.mix.map(describe).join(', ')
            return (
              <button type="button" key={rank}
                aria-label={`${infos[rank].label}, ${details}`}
                aria-pressed={here} aria-disabled={locked}
                onMouseEnter={() => setHover({ slot, rank })}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover({ slot, rank })}
                onBlur={() => setHover(null)}
                onClick={() => {
                  if (!locked && !here) onPick(slot, rank)
                }}>
                <span className={styles.bar}>
                  {entry.uncertain ? '≈' : entry.mix.map(({ role, action, p }) => (
                    <span key={action.c} style={{
                      height: `${100 * p}%`,
                      background: filter && filter !== role ? 'transparent' : ROLE_COLORS[role],
                    }} />
                  ))}
                </span>
                <span className={styles.rank}><ClassMark info={infos[rank]} /></span>
              </button>
            )
          })}
        </div>
      ))}
      <div className={styles.readout}>
        {preview ? (
          <>
            <b>{preview.rem.map((c) => infos[c].label).join('  ')}</b>
            {preview.uncertain ? t('cellUntrained') : preview.mix.map((a) => (
              <span key={a.action.c}>{describe(a)}</span>
            ))}
          </>
        ) : locked ? t('pinnedUnpinToEdit') : t('varyHintShort')}
      </div>
    </div>
  )
}
