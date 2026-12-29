import { handHref, type HandEntry } from './hand-history'
import type { ReviewedMove } from './vega/performance'
import { STUDY_LAB_LINKS_ENABLED } from './study-enabled'
import { localVega } from './vega/assets'

export function studyLinks(locale: string, spot: HandEntry, hero: number, id: string, origin: number | ReviewedMove) {
  const params = new URLSearchParams({ review: id })
  if (typeof origin === 'number') {
    params.set('frame', String(origin))
  } else {
    params.set('hand', String(origin.hand))
    params.set('move', String(origin.number))
    params.set('fromReview', '1')
  }
  const role = hero === spot.dealer ? 'pe' : 'mao'
  return {
    lab: STUDY_LAB_LINKS_ENABLED ? handHref(locale, spot) + '&' + params : undefined,
    practice: localVega ? `/${locale}/?${params}#practice=${encodeURIComponent(spot.text)}&role=${role}` : undefined,
  }
}
