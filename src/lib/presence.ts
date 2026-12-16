import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from './supabase'

// App-wide online presence (Supabase Realtime presence on one shared
// channel). The app shell starts it after login; the Messages screen
// reads it to show "Active now" and the delivered ✓✓ tick.
// Singleton: Layout and Messages must share one channel object —
// two channels with the same topic in one client conflict.

let channel: RealtimeChannel | null = null
let currentUserId: string | null = null
let online = new Set<string>()
const listeners = new Set<(online: Set<string>) => void>()

function emit() {
  for (const listener of listeners) listener(new Set(online))
}

/** Start tracking presence for the signed-in user (safe to call repeatedly). */
export function startPresence(userId: string) {
  if (channel && currentUserId === userId) return
  stopPresence()
  currentUserId = userId
  const mine = supabase.channel('rifav-presence', {
    config: { presence: { key: userId } },
  })
  channel = mine
  mine
    .on('presence', { event: 'sync' }, () => {
      // Ignore events from a channel replaced by a newer sign-in.
      if (channel !== mine) return
      online = new Set(Object.keys(mine.presenceState()))
      emit()
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED' && channel === mine) {
        void mine.track({ user_id: userId, online_at: new Date().toISOString() })
      }
    })
}

export function stopPresence() {
  if (channel) {
    void supabase.removeChannel(channel)
    channel = null
  }
  currentUserId = null
  online = new Set()
  emit()
}

/** Subscribe to online-user changes; returns an unsubscribe function. */
export function onPresenceChange(listener: (online: Set<string>) => void): () => void {
  listeners.add(listener)
  listener(new Set(online))
  return () => {
    listeners.delete(listener)
  }
}
