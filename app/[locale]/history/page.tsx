import GameSurface from '../../../src/components/GameSurface'
import { setRequestLocale } from 'next-intl/server'
import LocalHistory from '../../../src/LocalHistory'
import { isAppLocale } from '../../../src/i18n/locales'

export default async function HistoryPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  setRequestLocale(locale)
  return (
    <GameSurface>
      <LocalHistory locale={isAppLocale(locale) ? locale : 'en'} />
    </GameSurface>
  )
}
