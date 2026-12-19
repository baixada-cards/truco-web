/* The build-generated manifest lists the exact deploy's static files. */
importScripts('/offline/shell-manifest.js')

const manifest = self.TRUCO_OFFLINE_SHELL
const CACHE_PREFIX = 'truco-offline-shell-'
const CACHE_NAME = CACHE_PREFIX + manifest.buildId
const assetPaths = new Set(manifest.assets)
const pagePaths = new Set(manifest.pages)
const optionalPagePaths = new Set(manifest.optionalPages)
const optionalReadyKey = new URL('/offline/shell-optional-ready', self.location.origin).href
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;0,700;1,400;1,500;1,600&family=Kalam:wght@400;700&family=Inter:wght@400;500;600&display=swap'

function assetKey(path) {
  return new URL(path, self.location.origin).href
}

async function cacheAsset(cache, path) {
  const url = assetKey(path)
  const response = await fetch(url, { credentials: 'omit', cache: 'reload' })
  if (!response.ok || response.redirected) throw new Error(`Unable to cache ${path}`)
  await cache.put(url, response)
}

async function cachePage(cache, path) {
  // Request only known public, canonical app shells without browser identity.
  // Build fresh response headers so navigating from an offline copy cannot
  // replay cookies issued by the localization middleware during prefetch.
  const url = assetKey(path)
  const response = await fetch(url, { credentials: 'omit', cache: 'reload', headers: { Accept: 'text/html' } })
  if (!response.ok || response.redirected || !response.headers.get('content-type')?.includes('text/html')) {
    throw new Error(`Unable to cache shell ${path}`)
  }
  const headers = new Headers(response.headers)
  headers.delete('set-cookie')
  headers.delete('content-length')
  headers.delete('content-encoding')
  headers.set('cache-control', 'no-store')
  await cache.put(url, new Response(await response.arrayBuffer(), { status: 200, headers }))
}

async function runBatches(items, fn) {
  for (let offset = 0; offset < items.length; offset += 8) {
    await Promise.all(items.slice(offset, offset + 8).map(fn))
  }
}

async function cacheFonts(cache) {
  try {
    const css = await cache.match(FONT_CSS, { ignoreVary: true }) ?? await fetch(FONT_CSS, { mode: 'cors', credentials: 'omit', signal: AbortSignal.timeout(5000) })
    if (!css.ok) return
    const text = await css.clone().text()
    await cache.put(FONT_CSS, css)
    // Only Latin subsets are used by the currently supported locales.
    const latin = [...text.matchAll(/\/\* latin(?:-ext)? \*\/\s*@font-face\s*\{[^}]+\}/g)].map((match) => match[0]).join('\n') || text
    const fonts = [...new Set([...latin.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((match) => match[1]))]
    await runBatches(fonts, async (url) => {
      try {
        if (await cache.match(url, { ignoreVary: true })) return
        const response = await fetch(url, { mode: 'cors', credentials: 'omit', signal: AbortSignal.timeout(5000) })
        if (response.ok) await cache.put(url, response)
      } catch { /* Fonts have local fallbacks. */ }
    })
  } catch { /* Fonts have local fallbacks. */ }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME)
    try {
      await runBatches(manifest.assets, (path) => cacheAsset(cache, path))
      await runBatches(manifest.pages, (path) => cachePage(cache, path))
    } catch (error) {
      await caches.delete(CACHE_NAME)
      throw error
    }
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map((name) => caches.delete(name)))
    await self.clients.claim()
  })())
})

let optionalWarmup
self.addEventListener('message', (event) => {
  if (event.data?.type === 'TRUCO_OFFLINE_SHELL_STATUS') {
    event.waitUntil((async () => {
      const cache = await caches.open(CACHE_NAME)
      const keys = new Set((await cache.keys()).map((request) => request.url))
      const ready = [...manifest.assets, ...manifest.pages].every((path) => keys.has(assetKey(path)))
      event.ports[0]?.postMessage({ ready, buildId: manifest.buildId })
    })())
  }
  if (event.data?.type === 'TRUCO_OFFLINE_SHELL_WARM_OPTIONAL') {
    optionalWarmup ??= (async () => {
      const cache = await caches.open(CACHE_NAME)
      if (await cache.match(optionalReadyKey)) return
      await cacheFonts(cache)
      // Warm only the guide landing page. The chapters are cached if visited
      // online, without pulling an entire optional book onto every device.
      try { await cachePage(cache, '/en/lab/study/guide') } catch { /* Guide may be disabled. */ }
      await cache.put(optionalReadyKey, new Response('1'))
    })().catch(() => { optionalWarmup = undefined })
    event.waitUntil(optionalWarmup)
  }
  if (event.data?.type === 'TRUCO_OFFLINE_SHELL_VISIT_GUIDE' && optionalPagePaths.has(event.data.path)) {
    event.waitUntil(cacheVisitedGuide(event.data.path))
  }
})

async function cacheVisitedGuide(path) {
  try {
    const cache = await caches.open(CACHE_NAME)
    if (!await cache.match(assetKey(path), { ignoreVary: true })) await cachePage(cache, path)
  } catch { /* Guide content is optional and may be disabled. */ }
}

function publicShellPath(url) {
  if (pagePaths.has(url.pathname) || optionalPagePaths.has(url.pathname)) return url.pathname
  return undefined
}

function canUseShell(url) {
  if (!url.search) return true
  const keys = [...url.searchParams.keys()]
  // Both local and hosted match links can use the same public shell. The
  // app resolves local state or shows an offline warning for hosted games.
  // No request-specific HTML, match identifier or API response is cached.
  return keys.length === 1 && keys[0] === 'match'
}

async function navigateRoot(event) {
  try {
    return await fetch(event.request)
  } catch {
    const client = event.clientId ? await self.clients.get(event.clientId) : undefined
    const homePaths = manifest.pages.filter((path) => path.split('/').length === 2)
    const previous = client && `/${new URL(client.url).pathname.split('/')[1]}`
    const language = self.navigator.language.toLowerCase()
    const locale = homePaths.find((path) => path === previous)
      ?? homePaths.find((path) => path.slice(1).toLowerCase() === language)
      ?? homePaths.find((path) => path.slice(1).split('-')[0] === language.split('-')[0])
      ?? '/en'
    const url = new URL(event.request.url)
    return Response.redirect(assetKey(locale + (canUseShell(url) ? url.search : '')), 302)
  }
}

async function navigate(request, path) {
  // A local bookmark can reopen instantly even on a stalled connection.
  // Ordinary visits still check for a newer site build.
  if (new URL(request.url).searchParams.get('match')?.startsWith('local-')) {
    const cache = await caches.open(CACHE_NAME)
    const cached = await cache.match(assetKey(path), { ignoreVary: true })
    if (cached) return cached
  }
  try {
    const response = await fetch(request)
    if (response.status < 500) return response
    const cache = await caches.open(CACHE_NAME)
    return await cache.match(assetKey(path), { ignoreVary: true }) ?? response
  } catch (error) {
    const cache = await caches.open(CACHE_NAME)
    const cached = await cache.match(assetKey(path), { ignoreVary: true })
    if (cached) return cached
    throw error
  }
}

async function cachedAsset(request, key, font = false) {
  const cache = await caches.open(CACHE_NAME)
  const cached = await cache.match(key, { ignoreVary: true })
  if (cached) return cached
  const response = await fetch(request)
  // Only known static assets or font resources can reach this branch.
  if ((response.ok || (font && response.type === 'opaque')) && !response.redirected && !request.headers.has('range')) {
    await cache.put(key, response.clone()).catch(() => undefined)
  }
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate') {
      if (url.pathname === '/') {
        event.respondWith(navigateRoot(event))
        return
      }
      const path = publicShellPath(url)
      if (path && canUseShell(url)) event.respondWith(navigate(request, path))
      return
    }
    // A cached response drops the URL fragment used to bootstrap the
    // online Study worker. The local engine still uses /offline/worker.js.
    if (url.pathname.startsWith('/_next/static/chunks/turbopack-worker-')) return
    if (assetPaths.has(url.pathname) && !request.headers.has('range')) {
      event.respondWith(cachedAsset(request, assetKey(url.pathname)))
    }
    return
  }
  if (url.href === FONT_CSS || url.origin === 'https://fonts.gstatic.com') {
    event.respondWith(cachedAsset(request, url.href, true))
  }
})
