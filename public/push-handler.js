/* Rifav push handler — imported by the generated service worker via
 * workbox `importScripts` (see vite.config.ts). The app's own worker handles
 * caching/offline; this file only adds Web Push behaviour.
 *
 * Expected push payload (JSON sent by the owner's push sender, e.g. a
 * Supabase Edge Function using the `web-push` library):
 *   { "title": "Rifav", "body": "Alex liked your post", "url": "/notifications",
 *     "icon": "/icons/icon-192.png", "tag": "rifav-notification" }
 */

self.addEventListener('push', (event) => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch (e) {
    payload = { body: event.data ? event.data.text() : '' }
  }

  const title = payload.title || 'Rifav'
  const options = {
    body: payload.body || 'You have a new notification.',
    icon: payload.icon || '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: payload.tag || 'rifav-notification',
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
