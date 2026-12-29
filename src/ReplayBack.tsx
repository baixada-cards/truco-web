'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { reviewSource } from './lib/review-source'

export function ReplayBack({ className }: { className?: string }) {
  const locale = useLocale()
  const t = useTranslations('Live.analysis')
  const [source, setSource] = useState<ReturnType<typeof reviewSource>>()
  useEffect(() => { setSource(reviewSource(window.location.search)) }, [])
  return source ? <a className={className} href={`/${locale}/history#${source.hash}`}>
    ← {t('backToReplay')}
  </a> : null
}
