'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

const SHELL_READY_EVENT = 'truco:offline-shell-ready'
const CACHE_PREFIX = 'truco-offline-shell-'

export default function OfflineShell() {
  const pathname = usePathname()

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
    if (!pathname.startsWith('/en/lab/study/guide')) return
    const cacheGuide = () => {
      if (navigator.onLine) navigator.serviceWorker.controller?.postMessage({ type: 'TRUCO_OFFLINE_SHELL_VISIT_GUIDE', path: pathname })
    }
    cacheGuide()
    window.addEventListener(SHELL_READY_EVENT, cacheGuide)
    return () => window.removeEventListener(SHELL_READY_EVENT, cacheGuide)
  }, [pathname])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) {
      document.documentElement.dataset.offlineShell = 'unavailable'
      return
    }
    const workers = navigator.serviceWorker
    if (process.env.NODE_ENV !== 'production') {
      // A development server can reuse an origin previously used by next start.
      // Remove only this app's worker and shell caches in that case.
      void workers.getRegistrations().then(async (registrations) => {
        await Promise.all(registrations.filter((registration) => {
          const script = registration.active?.scriptURL ?? registration.waiting?.scriptURL ?? registration.installing?.scriptURL
          return script && new URL(script).pathname === '/sw.js'
        }).map((registration) => registration.unregister()))
        const names = await caches.keys()
        await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)))
      }).catch(() => undefined)
      return
    }

    let disposed = false
    let reportedController: ServiceWorker | null = null
    const root = document.documentElement
    const reportStatus = () => {
      const controller = workers.controller
      if (disposed || !controller || reportedController === controller) return
      const channel = new MessageChannel()
      const timer = window.setTimeout(() => channel.port1.close(), 4000)
      channel.port1.onmessage = (event) => {
        window.clearTimeout(timer)
        channel.port1.close()
        if (disposed || workers.controller !== controller) return
        if (event.data?.ready !== true) {
          root.dataset.offlineShell = 'unavailable'
          return
        }
        reportedController = controller
        root.dataset.offlineShell = 'ready'
        root.dataset.offlineShellBuild = String(event.data.buildId)
        window.dispatchEvent(new CustomEvent(SHELL_READY_EVENT, { detail: { buildId: event.data.buildId } }))
        if (navigator.onLine) controller.postMessage({ type: 'TRUCO_OFFLINE_SHELL_WARM_OPTIONAL' })
      }
      controller.postMessage({ type: 'TRUCO_OFFLINE_SHELL_STATUS' }, [channel.port2])
    }

    root.dataset.offlineShell = 'installing'
    workers.addEventListener('controllerchange', reportStatus)
    // Already-controlled offline reloads work even if updating the worker
    // cannot reach the network. A newly installed worker claims the page.
    reportStatus()
    void workers.register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        const observe = () => {
          const installing = registration.installing
          installing?.addEventListener('statechange', () => {
            if (!disposed && installing.state === 'redundant' && !workers.controller) {
              root.dataset.offlineShell = 'unavailable'
            }
          })
        }
        registration.addEventListener('updatefound', observe)
        observe()
        return workers.ready
      })
      .then(reportStatus)
      .catch(() => {
        if (!disposed && !workers.controller) root.dataset.offlineShell = 'unavailable'
      })

    return () => {
      disposed = true
      workers.removeEventListener('controllerchange', reportStatus)
    }
  }, [])

  return null
}
