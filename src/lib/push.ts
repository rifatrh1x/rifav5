import { supabase } from './supabase'

/**
 * Browser push notifications (Web Push + VAPID).
 *
 * What works today, with zero configuration:
 *  - Feature detection and the in-app permission request (Settings page).
 *  - The service worker ships a `push` / `notificationclick` handler
 *    (public/push-handler.js, imported by the generated worker).
 *
 * What the app owner must configure before real pushes are delivered:
 *  1. Generate a free VAPID key pair: `npx web-push generate-vapid-keys`
 *  2. Put the PUBLIC key in `.env` as VITE_VAPID_PUBLIC_KEY and rebuild.
 *  3. Run a sender (e.g. a Supabase Edge Function using the `web-push`
 *     library + the PRIVATE key + the service-role key) that reads the
 *     `push_subscriptions` table and posts to each endpoint.
 *
 * Until step 2 is done, `enablePush()` reports "not configured" instead of
 * pretending a subscription exists.
 */

export type PushSupport =
  | 'unsupported'
  | 'not-configured'
  | 'ready'

export function pushSupport(): PushSupport {
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return 'unsupported'
  }
  if (!import.meta.env.VITE_VAPID_PUBLIC_KEY) return 'not-configured'
  return 'ready'
}

export function pushPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  return Notification.permission
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  const output = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i)
  return output
}

export interface EnablePushResult {
  ok: boolean
  message: string
}

/**
 * Ask for notification permission and, when VAPID is configured, create a
 * push subscription and store it in `push_subscriptions` for the sender.
 */
export async function enablePush(userId: string): Promise<EnablePushResult> {
  const support = pushSupport()
  if (support === 'unsupported') {
    return { ok: false, message: 'Push notifications are not supported in this browser.' }
  }

  let permission: NotificationPermission
  try {
    permission = await Notification.requestPermission()
  } catch {
    return { ok: false, message: 'Notification permission could not be requested in this browser.' }
  }
  if (permission !== 'granted') {
    return { ok: false, message: 'Notification permission was not granted. You can allow it later in your browser settings.' }
  }

  if (support === 'not-configured') {
    return {
      ok: true,
      message:
        'Permission granted. Push delivery activates once the app owner configures VAPID keys (see README → Push notifications). In-app notifications keep working meanwhile.',
    }
  }

  try {
    const registration = await navigator.serviceWorker.ready
    const existing = await registration.pushManager.getSubscription()
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(import.meta.env.VITE_VAPID_PUBLIC_KEY as string),
      }))
    const json = subscription.toJSON()
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: userId,
        endpoint: subscription.endpoint,
        subscription: json,
        user_agent: navigator.userAgent.slice(0, 200),
      },
      { onConflict: 'endpoint' },
    )
    if (error) throw error
    return { ok: true, message: 'Push notifications are on for this device.' }
  } catch (err) {
    return { ok: false, message: `Could not subscribe this device: ${err instanceof Error ? err.message : 'unknown error'}` }
  }
}

/** Remove this device's push subscription, if any. */
export async function disablePush(userId: string): Promise<boolean> {
  try {
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.getSubscription()
    if (subscription) {
      const { error } = await supabase.from('push_subscriptions')
        .delete().eq('endpoint', subscription.endpoint).eq('user_id', userId)
      if (error) return false
      await subscription.unsubscribe()
    }
    return true
  } catch {
    return false
  }
}

/** If permission is already granted, make sure this device is registered. */
export async function ensurePushSubscription(userId: string): Promise<void> {
  try {
    if (pushSupport() !== 'ready' || pushPermission() !== 'granted') return
    await enablePush(userId)
  } catch { /* silent: Settings button remains as manual path */ }
}
