import { useTranslations } from 'next-intl'
import type { ScorebookOpponent } from './scorebook'

export function useRivalName() {
  const bot = useTranslations('Bot')
  return (id: ScorebookOpponent) => bot(`kind.${id}.label`)
}
