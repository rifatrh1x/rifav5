/* Rifav push handler — imported by the generated service worker via
 * workbox `importScripts` (see vite.config.ts). The app's own worker handles
 * caching/offline; this file only adds Web Push behaviour.
 *
 * Expected push payload (JSON sent by the send-push Edge Function):
 *   { "title": "Rifav", "body": "Alex liked your post", "url": "/notifications",
 *     "icon": "https://rifav-app.vercel.app/icons/icon-192.png",
 *     "badge": "https://rifav-app.vercel.app/icons/badge-96.png",
 *     "tag": "rifav-notification" }
 *
 * Dec 10 update: icon/badge are resolved to ABSOLUTE urls from this
 * worker's own origin. Relative icon paths are dropped by some Android
 * browsers, which made notifications show a generic bell instead of the
 * Rifav logo. `silent: false` + a short vibrate pattern keep the OS
 * notification sound on (the ding itself is the OS default sound).
 */

self.addEventListener('push', (event) => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch (e) {
    payload = { body: event.data ? event.data.text() : '' }
  }

  const origin = self.location.origin
  const logo = origin + '/icons/icon-192.png'
  // Badge must be a monochrome silhouette (white "r" on transparent):
  // Android silhouettes the badge, so the full-colour logo showed as a
  // plain grey square in the status bar / notification header.
  const badge = origin + '/icons/badge-96.png'
  const title = payload.title || 'Rifav'
  const options = {
    body: payload.body || 'You have a new notification.',
    icon: payload.icon || logo,
    badge: payload.badge || badge,
    tag: (payload.tag || 'rifav-notification') + '-' + Date.now(),
    renotify: true,
    silent: false,
    vibrate: [80, 40, 80],
    timestamp: Date.now(),
    data: { url: payload.url || '/notifications' },
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = (event.notification.data && event.notification.data.url) || '/notifications'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          if ('navigate' in client) client.navigate(target)
          return client.focus()
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target)
      return undefined
    }),
  )
})
