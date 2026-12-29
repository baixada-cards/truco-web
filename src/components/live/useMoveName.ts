import { useTranslations } from 'next-intl'

export function useMoveName(labels: string[]) {
  const t = useTranslations('Live.coach')
  return (c: number) => {
    if (c < 13) return labels[c]
    if (c < 26) return t('hidden', { card: labels[c - 13] })
    if (c === 26) return '↓'
    if (c === 31) return t('accept_raise')
    if (c === 32) return t('fold')
    if (c === 33) return t('accept_eleven')
    if (c === 34) return t('fold_eleven')
    if (c === 35) return t('concede_hand')
    return t('raise') + ' ' + [3, 6, 9, 12][c - 27]
  }
}
