// ============================================================================
// Rifav — send-push Edge Function (round 8)
//
// Sends a Web Push notification whenever a row is inserted into
// public.notifications. The database calls this function through a pg_net
// trigger (see supabase/fix-round-8.sql) with a JSON body shaped as:
//   { "record": { ...the new notifications row... } }
//
// It also accepts a direct POST of the same shape (used by the Supabase
// dashboard "Test" button and by Database Webhooks, if the owner ever
// switches the trigger over).
//
// Deploy with "Verify JWT" turned OFF (the database trigger has no user
// JWT to present); the anti-spoof row check below keeps that safe.
//
// Required secrets (Supabase → Edge Functions → send-push → Secrets):
//   VAPID_PUBLIC_KEY   — the app's VAPID public key
//   VAPID_PRIVATE_KEY  — the matching private key (owner-only, see
//                        rifav-vapid-keys.txt outside the repo)
//   VAPID_SUBJECT      — optional, defaults to the site admin email
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected automatically.
//
// Dead subscriptions (push service answers 404/410) are deleted so the
// push_subscriptions table cleans itself up.
// ============================================================================

// @ts-ignore — npm: specifier resolved by the Supabase Edge runtime (Deno).
import webpush from 'npm:web-push@3.6.7'
// @ts-ignore — remote ESM import resolved by the Supabase Edge runtime (Deno).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

interface NotificationRecord {
  id: string
  user_id: string
  actor_id: string | null
  type: string
  post_id: string | null
  group_id: string | null
  conversation_id: string | null
}

const TEXT: Record<string, (name: string) => string> = {
  like: (n) => `${n} liked your post`,
  comment: (n) => `${n} commented on your post`,
  reply: (n) => `${n} replied to your comment`,
  follow: (n) => `${n} started following you`,
  follow_request: (n) => `${n} wants to follow you`,
  mention: (n) => `${n} mentioned you`,
  repost: (n) => `${n} reposted your post`,
  group_invite: (n) => `${n} invited you to a group`,
  message: (n) => `${n} sent you a message`,
  badge: () => 'You earned a new badge! 🎉',
  call: (n) => `${n} is calling you on Rifav`,
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY') ?? ''
  const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY') ?? ''
  if (!vapidPublic || !vapidPrivate) {
    // Misconfiguration is reported but never retried by pg_net, so a missing
    // secret cannot break notification inserts — pushes just don't send.
    console.error('send-push: VAPID secrets are not set')
    return new Response('VAPID secrets not configured', { status: 500 })
  }
  webpush.setVapidDetails(
    Deno.env.get('VAPID_SUBJECT') ?? 'mailto:rifathosen24x@gmail.com',
    vapidPublic,
    vapidPrivate,
  )

  let record: NotificationRecord
  try {
    const body = await req.json()
    record = (body.record ?? body) as NotificationRecord
    if (!record?.user_id || !record?.type) throw new Error('bad payload')
  } catch {
    return new Response('Bad request', { status: 400 })
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  )

  // Anti-spoof check: the database trigger calls this function without a
  // user JWT (deploy it with "Verify JWT" OFF), so before sending anything
  // we re-read the notification with the service role and confirm the row
  // really exists and matches the payload. A forged POST can therefore
  // only ever re-send a push for a notification that genuinely happened.
  const { data: real } = await supabase
    .from('notifications')
    .select('id, user_id, type')
    .eq('id', record.id)
    .maybeSingle()
  if (!real || real.user_id !== record.user_id || real.type !== record.type) {
    return new Response(JSON.stringify({ sent: 0, ignored: true }), {
      headers: { 'Content-Type': 'application/json' },
    })
  }

  // Who acted (for the message text and the tap-through target)?
  let actorName = 'Someone'
  let actorUsername: string | null = null
  if (record.actor_id) {
    const { data: actor } = await supabase
      .from('profiles')
      .select('display_name, username')
      .eq('id', record.actor_id)
      .maybeSingle()
    if (actor) {
      actorName = actor.display_name
      actorUsername = actor.username
    }
  }

  const url =
    record.type === 'call'
      ? '/calls'
      : (record.type === 'message' || record.type === 'mention') && record.conversation_id
      ? `/messages/${record.conversation_id}`
      : (record.type === 'follow' || record.type === 'follow_request') && actorUsername
        ? `/profile/${actorUsername}`
        : record.group_id
          ? '/groups'
          : '/notifications'

  // Absolute icon/badge urls: relative paths get dropped by some Android
  // browsers and the notification shows a generic bell instead of the
  // Rifav logo (Dec 10 fix; push-handler.js also defaults to these).
  // The badge is a monochrome silhouette (white "r" on transparent):
  // Android silhouettes it, so the full-colour logo showed as a grey blob.
  const LOGO = 'https://rifav-app.vercel.app/icons/icon-192.png'
  const BADGE = 'https://rifav-app.vercel.app/icons/badge-96.png'
  const payload = JSON.stringify({
    title: 'Rifav',
    body: TEXT[record.type]?.(actorName) ?? 'New activity on Rifav',
    url,
    icon: LOGO,
    badge: BADGE,
    tag: `rifav-${record.type}`,
  })

  // Subscriptions are stored with the full PushSubscription JSON in the
  // `subscription` jsonb column (see push.ts / schema) — the delivery keys
  // live inside it, there are no flat p256dh/auth columns.
  const { data: subs, error } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, subscription')
    .eq('user_id', record.user_id)
  if (error) {
    console.error('send-push: subscription lookup failed', error.message)
    return new Response('Lookup failed', { status: 500 })
  }
  if (!subs || subs.length === 0) {
    return new Response(JSON.stringify({ sent: 0 }), {
      headers: { 'Content-Type': 'application/json' },
    })
  }

  let sent = 0
  await Promise.all(
    subs.map(async (sub) => {
      try {
        const subJson =
          typeof sub.subscription === 'string'
            ? JSON.parse(sub.subscription)
            : sub.subscription
        await webpush.sendNotification(
          {
            endpoint: subJson?.endpoint ?? sub.endpoint,
            keys: {
              p256dh: subJson?.keys?.p256dh,
              auth: subJson?.keys?.auth,
            },
          },
          payload,
          { TTL: record.type === 'call' ? 60 : 60 * 60 * 12, urgency: record.type === 'call' ? 'high' : 'normal' },
        )
        sent++
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode
        if (status === 404 || status === 410) {
          // Browser gone / unsubscribed — remove the dead row.
          await supabase.from('push_subscriptions').delete().eq('id', sub.id)
        } else {
          console.error('send-push: send failed', status, String(err))
        }
      }
    }),
  )

  return new Response(JSON.stringify({ sent }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
