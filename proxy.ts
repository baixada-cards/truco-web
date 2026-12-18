import createMiddleware from 'next-intl/middleware'
import type { NextRequest } from 'next/server'

import { isAppLocale } from './src/i18n/locales'
import { routing } from './src/i18n/routing'
import { resolveAnonymousSubject, setAnonymousSubjectCookie } from './src/server/anonymous-subject'

const localize = createMiddleware(routing)

export default function proxy(request: NextRequest) {
  const response = localize(request)
  const [, locale, ...segments] = request.nextUrl.pathname.split('/')
  const path = segments.join('/').replace(/\/$/, '')
  // A lost response to the first deal must not also lose its browser identity.
  if (request.method === 'GET' && isAppLocale(locale) && (path === '' || path === 'lab/study')) {
    const owner = resolveAnonymousSubject(request)
    if (owner.isFresh) {
      setAnonymousSubjectCookie(response, owner.subject)
      response.headers.set('Cache-Control', 'private, no-store')
    }
  }
  return response
}

export const config = {
  matcher: '/((?!api|atlas|_next|_vercel|.*\\..*).*)',
}
