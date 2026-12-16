import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Video,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useCall } from '../context/CallContext'
import { formatCallDuration, peerFromProfile } from '../lib/calls'
import type { CallRow, Profile } from '../types/database'
import Avatar from '../components/Avatar'
import VerifiedBadge from '../components/VerifiedBadge'
import EmptyState from '../components/EmptyState'
import { RowSkeleton } from '../components/Skeletons'

interface CallWithPeers extends CallRow {
  caller: Profile
  callee: Profile
}

function formatWhen(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (d.toDateString() === now.toDateString()) return `Today, ${time}`
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`
  if (now.getTime() - d.getTime() >= 0 && now.getTime() - d.getTime() < 7 * 86400_000) {
    return `${d.toLocaleDateString(undefined, { weekday: 'long' })}, ${time}`
  }
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}, ${time}`
}

/** Call history with missed calls (Messenger-style Calls tab). */
export default function Calls() {
  const { user } = useAuth()
  const { startCall, phase } = useCall()
  const [filter, setFilter] = useState<'all' | 'missed'>('all')
  const queryClient = useQueryClient()
  const markCallsSeen = () => {
    if (!user) return
    try { localStorage.setItem(`rifav-calls-seen-${user.id}`, new Date().toISOString()) } catch { /* private mode */ }
    void queryClient.invalidateQueries({ queryKey: ['missed-calls'] })
  }

  const { data: calls, isLoading, isError, refetch } = useQuery({
    queryKey: ['calls', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('calls')
        .select('*, caller:profiles!calls_caller_id_fkey(*), callee:profiles!calls_callee_id_fkey(*)')
        .or(`caller_id.eq.${user!.id},callee_id.eq.${user!.id}`)
        .order('created_at', { ascending: false })
        .limit(100)
      if (error) throw error
      return (data ?? []) as unknown as CallWithPeers[]
    },
  })

  // Opening Calls (once history loaded) clears the missed-call badge;
  // keep it cleared while viewing so a call missed on this page does
  // not re-badge the nav after leaving. A failed load keeps the badge.
  useEffect(() => {
    if (!user || isLoading || isError) return
    markCallsSeen()
    const timer = window.setInterval(markCallsSeen, 15_000)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, isLoading, isError, calls?.length])

  if (!user) return null

  const visible = (calls ?? []).filter((call) => {
    if (filter === 'all') return true
    return call.callee_id === user.id
      && (call.status === 'missed' || call.status === 'cancelled')
  })

  return (
    <div className="mx-auto w-full max-w-2xl">
      <div className="card p-4 sm:p-5">
        <h1 className="flex items-center gap-2 text-2xl font-extrabold">
          <Phone className="h-6 w-6 text-brand-pink" /> Calls
        </h1>
        <p className="mt-1 text-sm text-zinc-500">
          Free voice and video calls with anyone on Rifav. Calls go directly
          between phones — nothing is recorded or stored.
        </p>

        <div className="mt-4 flex gap-2" role="tablist" aria-label="Call history filter">
          {(['all', 'missed'] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={`min-h-[44px] rounded-full px-4 py-1.5 text-sm font-semibold capitalize transition ${
                filter === f
                  ? 'bg-brand-gradient text-white'
                  : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        {isLoading && (
          <div className="mt-4 space-y-2" aria-label="Loading call history">
            <RowSkeleton /><RowSkeleton /><RowSkeleton />
          </div>
        )}

        {isError && (
          <div className="mt-6 text-center">
            <p className="font-medium">Call history couldn't load.</p>
            <p className="mt-1 text-sm text-zinc-500">
              If calling was just added, the database update may still be pending.
            </p>
            <button type="button" className="btn-brand mt-4 !px-4 !py-2 text-sm" onClick={() => void refetch()}>
              Try again
            </button>
          </div>
        )}

        {!isLoading && !isError && visible.length === 0 && (
          <EmptyState
            bare
            icon={PhoneMissed}
            title={filter === 'missed' ? 'No missed calls' : 'No calls yet'}
            subtitle={
              filter === 'missed'
                ? 'Missed calls will appear here so you can call back.'
                : 'Open a chat or a profile and tap the phone or video icon to call.'
            }
            action={(
              <Link to="/messages" className="btn-brand !px-4 !py-2 text-sm">
                <Phone className="h-4 w-4" /> Go to messages
              </Link>
            )}
          />
        )}

        <ul className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
          {visible.map((call) => {
            const outgoing = call.caller_id === user.id
            const peerProfile = outgoing ? call.callee : call.caller
            const missed = !outgoing && (call.status === 'missed' || call.status === 'cancelled')
            const label =
              missed ? 'Missed'
              : call.status === 'declined' ? (outgoing ? 'Declined' : 'You declined')
              : call.status === 'busy' ? 'Busy'
              : call.status === 'failed' ? 'Failed to connect'
              : call.status === 'cancelled' ? 'Cancelled'
              : call.duration_sec > 0 ? formatCallDuration(call.duration_sec)
              : outgoing ? 'Outgoing' : 'Incoming'
            if (!peerProfile) return null
            const DirectionIcon = missed ? PhoneMissed : outgoing ? PhoneOutgoing : PhoneIncoming
            return (
              <li key={call.id} className="flex items-center gap-3 py-3">
                <Link to={`/profile/${peerProfile.username}`} className="shrink-0" aria-label={`${peerProfile.display_name}'s profile`}>
                  <Avatar profile={peerProfile} size="md" />
                </Link>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1 font-semibold leading-tight">
                    <span className={`truncate ${missed ? 'text-red-500' : ''}`}>
                      {peerProfile.display_name}
                    </span>
                    <VerifiedBadge profile={peerProfile} className="h-4 w-4" />
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-500">
                    <DirectionIcon className={`h-3.5 w-3.5 ${missed ? 'text-red-500' : 'text-emerald-500'}`} aria-hidden />
                    <span className={missed ? 'font-semibold text-red-500' : ''}>{label}</span>
                    <span aria-hidden>·</span>
                    <span>{call.kind === 'video' ? 'Video' : 'Voice'}</span>
                    <span aria-hidden>·</span>
                    <span>{formatWhen(call.created_at)}</span>
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-ghost shrink-0 !p-2.5 text-brand-pink"
                  aria-label={`Voice call ${peerProfile.display_name}`}
                  title="Voice call"
                  disabled={phase !== 'idle'}
                  onClick={() => void startCall(peerFromProfile(peerProfile), 'voice')}
                >
                  <Phone className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  className="btn-ghost shrink-0 !p-2.5 text-brand-pink"
                  aria-label={`Video call ${peerProfile.display_name}`}
                  title="Video call"
                  disabled={phase !== 'idle'}
                  onClick={() => void startCall(peerFromProfile(peerProfile), 'video')}
                >
                  <Video className="h-5 w-5" />
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
