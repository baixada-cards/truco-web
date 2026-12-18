import { setRequestLocale } from 'next-intl/server'
import LocalHistory from '../../../src/LocalHistory'
import { isAppLocale } from '../../../src/i18n/locales'

export default async function HistoryPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  setRequestLocale(locale)
  return <LocalHistory locale={isAppLocale(locale) ? locale : 'en'} />
}
