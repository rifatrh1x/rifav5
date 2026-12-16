import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, CheckCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import type { NotificationWithActor } from '../types/database'
import Avatar from '../components/Avatar'
import VerifiedBadge from '../components/VerifiedBadge'
import EmptyState from '../components/EmptyState'
import { ListSkeleton } from '../components/Skeletons'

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
  call: (n) => `${n} called you`,
}

function timeAgo(iso: string): string {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

export default function Notifications() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [actionError, setActionError] = useState<string | null>(null)
  const answeringRef = useRef(new Set<string>())
  const [answering, setAnswering] = useState<ReadonlySet<string>>(new Set())
  const [markingAll, setMarkingAll] = useState(false)

  const { data: notifications, isLoading, isError, refetch } = useQuery({
    queryKey: ['notifications', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('notifications')
        .select('*, actor:profiles!notifications_actor_id_fkey(*)')
        .eq('user_id', user!.id).order('created_at', { ascending: false }).limit(60)
      if (error) throw error
      return (data ?? []) as unknown as NotificationWithActor[]
    },
  })

  const { data: requests, isError: requestsError, refetch: refetchRequests } = useQuery({
    queryKey: ['follow-requests', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('follow_requests')
        .select('*, requester:profiles!follow_requests_requester_id_fkey(*)')
        .eq('target_id', user!.id).eq('status', 'pending')
        .order('created_at', { ascending: false }).limit(50)
      if (error) throw error
      return (data ?? []) as unknown as { requester_id: string; requester: NotificationWithActor['actor'] }[]
    },
  })

  // Realtime: refresh the list as notifications arrive.
  useEffect(() => {
    if (!user) return
    const channel = supabase.channel(`notifications-${user.id}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['notifications'] })
          void queryClient.invalidateQueries({ queryKey: ['unread-notifications'] })
        })
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'follow_requests', filter: `target_id=eq.${user.id}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['follow-requests'] }) })
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [user, queryClient])

  async function markAllRead() {
    if (!user || markingAll) return
    setMarkingAll(true)
    try {
    const { error } = await supabase.from('notifications').update({ is_read: true }).eq('user_id', user.id).eq('is_read', false)
    if (error) { setActionError(`Could not mark notifications read: ${error.message}`); return }
    setActionError(null)
    void queryClient.invalidateQueries({ queryKey: ['notifications'] })
    void queryClient.invalidateQueries({ queryKey: ['unread-notifications'] })
    } finally { setMarkingAll(false) }
  }

  /** Tapping a notification marks just that one read (optimistic). */
  function markRead(n: NotificationWithActor) {
    if (!user || n.is_read) return
    queryClient.setQueryData<NotificationWithActor[]>(['notifications', user.id], (old) =>
      old?.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)))
    queryClient.setQueryData<number>(['unread-notifications', user.id], (old) =>
      Math.max(0, (old ?? 1) - 1))
    void supabase.from('notifications').update({ is_read: true }).eq('id', n.id).eq('user_id', user.id)
      .then(({ error }) => {
        if (error) {
          void queryClient.invalidateQueries({ queryKey: ['notifications'] })
          void queryClient.invalidateQueries({ queryKey: ['unread-notifications'] })
        }
      })
  }

  async function answerRequest(requesterId: string, accept: boolean) {
    if (!user || answeringRef.current.has(requesterId)) return
    answeringRef.current.add(requesterId); setAnswering(new Set(answeringRef.current))
    try { await answerRequestInner(requesterId, accept) }
    finally { answeringRef.current.delete(requesterId); setAnswering(new Set(answeringRef.current)) }
  }
  async function answerRequestInner(requesterId: string, accept: boolean) {
    if (!user) return
    setActionError(null)
    if (accept) {
      // Create the follow row for the requester. A dedicated RLS policy
      // (follows_insert_for_request_accept) allows the request target to do
      // this; ignoreDuplicates makes a double-tap harmless.
      const { error: followErr } = await supabase.from('follows')
        .upsert(
          { follower_id: requesterId, following_id: user.id },
          { onConflict: 'follower_id,following_id', ignoreDuplicates: true },
        )
      if (followErr) { setActionError(`Could not accept the request: ${followErr.message}`); return }
      const { error: reqErr } = await supabase.from('follow_requests').update({ status: 'accepted' })
        .eq('requester_id', requesterId).eq('target_id', user.id)
      if (reqErr) { setActionError(reqErr.message); return }
    } else {
      const { error: reqErr } = await supabase.from('follow_requests').update({ status: 'rejected' })
        .eq('requester_id', requesterId).eq('target_id', user.id)
      if (reqErr) { setActionError(reqErr.message); return }
    }
    // The follow_request notification has done its job — mark it read
    // so the badge does not keep counting an answered request.
    await supabase.from('notifications').update({ is_read: true })
      .eq('user_id', user.id).eq('actor_id', requesterId).eq('type', 'follow_request').eq('is_read', false)
    void queryClient.invalidateQueries({ queryKey: ['follow-requests'] })
    void queryClient.invalidateQueries({ queryKey: ['notifications'] })
    void queryClient.invalidateQueries({ queryKey: ['unread-notifications'] })
  }

  function hrefFor(n: NotificationWithActor): string {
    // Mentions land where they happened: chat, post, or the actor.
    if ((n.type === 'message' || n.type === 'mention') && n.conversation_id) return `/messages/${n.conversation_id}`
    if (n.post_id) return `/?post=${n.post_id}`
    if ((n.type === 'follow' || n.type === 'follow_request' || n.type === 'mention') && n.actor) return `/profile/${n.actor.username}`
    if (n.type === 'call') return '/calls'
    if (n.group_id) return '/groups'
    if (n.actor) return `/profile/${n.actor.username}`
    return '/discover'
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h1 className="flex min-w-0 items-center gap-2 text-2xl font-extrabold"><Bell className="h-6 w-6 shrink-0 text-brand-pink" /> <span className="truncate">Notifications</span></h1>
        <button type="button" className="btn-ghost shrink-0 !px-3 text-sm" disabled={markingAll || !notifications?.some((n) => !n.is_read)} onClick={() => void markAllRead()}>
          <CheckCheck className="h-4 w-4 shrink-0" /> {markingAll ? 'Marking…' : 'Mark all read'}
        </button>
      </div>

      {actionError && (
        <p role="alert" className="rounded-2xl bg-red-100 px-4 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-200">{actionError}</p>
      )}

      {requestsError && (
        <div className="card p-4 text-center text-sm">
          <p className="font-medium">Follow requests couldn't load.</p>
          <button type="button" className="btn-brand mt-2 !px-4 !py-1.5 text-xs" onClick={() => void refetchRequests()}>Try again</button>
        </div>
      )}
      {requests && requests.length > 0 && (
        <section className="card p-4" aria-label="Follow requests">
          <h2 className="mb-3 font-semibold">Follow requests</h2>
          <ul className="space-y-3">
            {requests.map((r) => r.requester && (
              <li key={r.requester_id} className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Avatar profile={r.requester} size="sm" />
                <span className="min-w-[8rem] flex-1 truncate text-sm">
                  <strong>{r.requester.display_name}</strong><VerifiedBadge profile={r.requester} className="ml-1 h-3.5 w-3.5" /> wants to follow you
                </span>
                <button type="button" className="btn-brand !px-3 !py-1.5 text-xs" disabled={answering.has(r.requester_id)} onClick={() => void answerRequest(r.requester_id, true)}>Accept</button>
                <button type="button" className="btn-ghost !px-3 !py-1.5 text-xs" disabled={answering.has(r.requester_id)} onClick={() => void answerRequest(r.requester_id, false)}>Decline</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {isLoading && <ListSkeleton rows={4} label="Loading notifications" />}
      {isError && (
        <div className="card p-6 text-center">
          <p className="font-medium">Notifications couldn't load.</p>
          <button type="button" className="btn-brand mt-3" onClick={() => void refetch()}>Try again</button>
        </div>
      )}
      {notifications?.length === 0 && (
        <EmptyState
          icon={CheckCheck}
          title="You're all caught up"
          subtitle="Likes, comments, follows and messages will show up here in real time."
        />
      )}
      {notifications && notifications.length > 0 && (
      <ul className="card divide-y divide-zinc-200/70 overflow-hidden dark:divide-zinc-800">
        {notifications.map((n) => (
          <li key={n.id}>
            <Link to={hrefFor(n)} onClick={() => markRead(n)} className={`flex items-center gap-3 px-3.5 py-3 transition hover:bg-zinc-50 dark:hover:bg-zinc-800/60 ${n.is_read ? '' : 'bg-brand-gradient-soft'}`}>
              <Avatar profile={n.actor} size="sm" />
              <span className="min-w-0 flex-1 break-words text-sm">
                {TEXT[n.type]?.(n.actor?.display_name ?? 'Someone') ?? 'New activity on Rifav'}
              </span>
              <span className="shrink-0 text-xs text-zinc-400">{timeAgo(n.created_at)}</span>
              {!n.is_read && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-brand-pink" aria-label="Unread" />}
            </Link>
          </li>
        ))}
      </ul>
      )}
    </div>
  )
}
