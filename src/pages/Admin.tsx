import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, CheckCircle2, Flag, Search, ShieldAlert, Trash2, XCircle } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import type { Profile, Report, ReportStatus } from '../types/database'
import Avatar from '../components/Avatar'
import { sanitizeSearchQuery } from '../lib/text'
import VerifiedBadge from '../components/VerifiedBadge'

interface ReportRow extends Report {
  reporter: Profile | null
  reported_user: Profile | null
  post: { id: string; content: string; author_id: string } | null
  comment: { id: string; content: string; post_id: string; author_id: string } | null
  group: { id: string; name: string } | null
}

const FILTERS: { value: ReportStatus | 'all'; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'reviewed', label: 'Reviewed' },
  { value: 'actioned', label: 'Actioned' },
  { value: 'dismissed', label: 'Dismissed' },
  { value: 'all', label: 'All' },
]

const STATUS_STYLES: Record<ReportStatus, string> = {
  open: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  reviewed: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200',
  actioned: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  dismissed: 'bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300',
}

export default function Admin() {
  const { user, profile } = useAuth()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<ReportStatus | 'all'>('open')
  const [error, setError] = useState<string | null>(null)
  const [userSearch, setUserSearch] = useState('')

  const isAdmin = !!profile?.is_admin

  const userQuery = sanitizeSearchQuery(userSearch)
  const { data: userMatches, isLoading: usersLoading, isError: usersError, refetch: refetchUsers } = useQuery({
    queryKey: ['admin-users', userQuery],
    enabled: isAdmin && userQuery.length >= 2,
    queryFn: async () => {
      const { data, error: err } = await supabase
        .from('profiles')
        .select('*')
        .or(`username.ilike.%${userQuery}%,display_name.ilike.%${userQuery}%`)
        .order('followers_count', { ascending: false })
        .limit(20)
      if (err) throw err
      return (data ?? []) as unknown as Profile[]
    },
  })

  const toggleVerified = useMutation({
    mutationFn: async (target: Profile) => {
      const { error: err } = await supabase
        .from('profiles')
        .update({ is_verified: !target.is_verified })
        .eq('id', target.id)
      if (err) throw err
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin-users'] }),
    onError: (err: Error) => setError(err.message),
  })

  const { data: reports, isLoading, isError: reportsError, refetch: refetchReports } = useQuery({
    queryKey: ['admin-reports', filter],
    enabled: isAdmin,
    queryFn: async () => {
      let query = supabase
        .from('reports')
        .select(
          '*, reporter:profiles!reports_reporter_id_fkey(*), reported_user:profiles!reports_reported_user_id_fkey(*), ' +
          'post:posts!reports_post_id_fkey(id, content, author_id), comment:comments!reports_comment_id_fkey(id, content, post_id, author_id), ' +
          'group:groups!reports_group_id_fkey(id, name)',
        )
        .order('created_at', { ascending: false })
        .limit(100)
      if (filter !== 'all') query = query.eq('status', filter)
      const { data, error: err } = await query
      if (err) throw err
      return (data ?? []) as unknown as ReportRow[]
    },
  })

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['admin-reports'] })

  const setStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: ReportStatus }) => {
      const { error: err } = await supabase
        .from('reports')
        .update({ status, reviewed_by: user!.id })
        .eq('id', id)
      if (err) throw err
    },
    onSuccess: invalidate,
    onError: (err: Error) => setError(err.message),
  })

  const deleteContent = useMutation({
    mutationFn: async (report: ReportRow) => {
      // Deleting the post/comment also removes this report (ON DELETE CASCADE).
      if (report.post_id) {
        const { error: err } = await supabase.from('posts').delete().eq('id', report.post_id)
        if (err) throw err
      } else if (report.music_track_id || report.music_url) {
        const { error: err } = await supabase.rpc('admin_remove_music', {
          p_track_id: report.music_track_id, p_music_url: report.music_url,
        })
        if (err) throw err
      } else if (report.comment_id) {
        const { error: err } = await supabase.from('comments').delete().eq('id', report.comment_id)
        if (err) throw err
      }
    },
    onSuccess: () => {
      invalidate()
      void queryClient.invalidateQueries({ queryKey: ['feed'] })
      void queryClient.invalidateQueries({ queryKey: ['discover'] })
      void queryClient.invalidateQueries({ queryKey: ['comments'] })
    },
    onError: (err: Error) => setError(err.message),
  })

  if (!profile) {
    return (
      <div className="card mx-auto max-w-2xl space-y-3 p-6 text-center" role="status">
        <div className="skeleton mx-auto h-10 w-10 !rounded-full" aria-hidden />
        <p className="font-semibold">Loading moderation…</p>
      </div>
    )
  }
  if (!isAdmin) {
    return (
      <div className="card mx-auto max-w-2xl p-6 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-zinc-400" />
        <p className="mt-3 text-lg font-semibold">Admins only</p>
        <p className="mt-1 text-sm text-zinc-500">
          The moderation dashboard is only available to Rifav administrators.
        </p>
        <Link to="/" className="btn-brand mt-4">Back home</Link>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold">
        <Flag className="h-6 w-6 text-brand-pink" /> Moderation
      </h1>
      <p className="text-sm text-zinc-500">
        Review reports from the community. Deleting reported content removes the report with it;
        dismissing keeps the content and closes the report.
      </p>

      <section className="card space-y-3 p-4" aria-label="User verification">
        <h2 className="flex items-center gap-2 font-semibold">
          <BadgeCheck className="h-5 w-5 text-brand-pink" /> User verification
        </h2>
        <p className="text-sm text-zinc-500">
          Verified accounts show a pink check badge next to their name across Rifav.
          Search for a person, then grant or remove their badge.
        </p>
        <div>
          <label className="sr-only" htmlFor="admin-user-search">Search users by name or username</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              id="admin-user-search"
              className="input !pl-9"
              placeholder="Search by name or @username…"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              autoComplete="off"
            />
          </div>
        </div>
        {userQuery.length >= 2 && usersLoading && <div className="skeleton h-14 w-full" aria-hidden />}
        {userQuery.length >= 2 && usersError && (
          <p className="text-sm text-red-500" role="alert">User search couldn't load. <button type="button" className="font-semibold underline" onClick={() => void refetchUsers()}>Try again</button></p>
        )}
        {userQuery.length >= 2 && !usersLoading && !usersError && userMatches?.length === 0 && (
          <p className="break-words text-sm text-zinc-500">No users match “{userQuery}”.</p>
        )}
        {userMatches && userMatches.length > 0 && (
          <ul className="divide-y divide-zinc-200/70 dark:divide-zinc-800">
            {userMatches.map((person) => (
              <li key={person.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                <Avatar profile={person} size="sm" />
                <span className="min-w-[8rem] flex-1">
                  <span className="flex items-center gap-1 truncate text-sm font-semibold">
                    {person.display_name}
                    <VerifiedBadge profile={person} className="h-4 w-4" />
                  </span>
                  <span className="block truncate text-xs text-zinc-500">
                    @{person.username} · {person.followers_count} followers
                  </span>
                </span>
                <button
                  type="button"
                  disabled={toggleVerified.isPending}
                  onClick={() => toggleVerified.mutate(person)}
                  className={person.is_verified
                    ? 'btn-ghost border border-zinc-300 !px-3 !py-1.5 text-xs dark:border-zinc-700'
                    : 'btn-brand !px-3 !py-1.5 text-xs'}
                >
                  {person.is_verified ? 'Remove verification' : 'Verify'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter reports by status">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="tab"
            aria-selected={filter === f.value}
            onClick={() => setFilter(f.value)}
            className={`rounded-full px-4 py-2 text-sm font-medium transition ${
              filter === f.value ? 'bg-brand-gradient text-white' : 'bg-zinc-100 dark:bg-zinc-800'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="rounded-2xl bg-red-100 px-4 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-200">{error}</p>}
      {isLoading && <div className="skeleton h-28 w-full" aria-hidden />}
      {reportsError && !isLoading && (
        <div className="card p-6 text-center" role="alert">
          <p className="font-semibold">Reports couldn't load.</p>
          <button type="button" className="btn-brand mt-3 !px-4 !py-2 text-sm" onClick={() => void refetchReports()}>Try again</button>
        </div>
      )}
      {!reportsError && reports?.length === 0 && (
        <div className="card p-6 text-center">
          <p className="font-semibold">All clear 🎉</p>
          <p className="mt-1 text-sm text-zinc-500">No {filter === 'all' ? '' : `${filter} `}reports to review.</p>
        </div>
      )}

      <div className="space-y-3">
        {reports?.map((report) => (
          <article key={report.id} className="card space-y-3 p-4" aria-label="Report">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLES[report.status]}`}>
                {report.status}
              </span>
              <span className="text-zinc-500">
                {new Date(report.created_at).toLocaleString()}
              </span>
              {report.reporter && (
                <span className="flex items-center gap-1.5">
                  reported by
                  <Avatar profile={report.reporter} size="xs" />
                  <Link to={`/profile/${report.reporter.username}`} className="font-medium hover:underline">
                    {report.reporter.display_name}
                  </Link>
                </span>
              )}
            </div>

            <p className="break-words rounded-2xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
              <strong>Reason:</strong> {report.reason}
            </p>

            {report.post && (
              <div className="rounded-2xl border border-zinc-200 p-3 text-sm dark:border-zinc-800">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">Reported post</p>
                <p className="whitespace-pre-wrap break-words">{report.post.content || '(media post)'}</p>
              </div>
            )}
            {report.comment && (
              <div className="rounded-2xl border border-zinc-200 p-3 text-sm dark:border-zinc-800">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">Reported comment</p>
                <p className="whitespace-pre-wrap break-words">{report.comment.content}</p>
              </div>
            )}
            {report.reported_user && !report.post && !report.comment && (
              <p className="flex items-center gap-2 text-sm">
                Reported user:
                <Avatar profile={report.reported_user} size="xs" />
                <Link to={`/profile/${report.reported_user.username}`} className="font-medium hover:underline">
                  {report.reported_user.display_name} @{report.reported_user.username}
                </Link>
              </p>
            )}
            {(report.music_title || report.music_url) && (
              <div className="rounded-2xl border border-zinc-200 p-3 text-sm dark:border-zinc-800">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">Reported song</p>
                <p className="break-words font-semibold">{report.music_title ?? 'Unknown song'}</p>
                {report.music_url && <audio controls preload="none" src={report.music_url} className="mt-2 w-full" />}
              </div>
            )}
            {report.group && (
              <p className="break-words text-sm">Reported group: <strong>{report.group.name}</strong></p>
            )}

            <div className="flex flex-wrap gap-2">
              {(report.post_id || report.comment_id || report.music_track_id || report.music_url) && report.status !== 'actioned' && (
                <button
                  type="button"
                  className="min-h-[44px] rounded-full bg-red-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-600 disabled:opacity-50"
                  disabled={deleteContent.isPending}
                  onClick={() => {
                    const what = report.post_id ? 'this post' : report.music_track_id || report.music_url ? 'this song everywhere it is used' : 'this comment'
                    if (window.confirm(`Delete ${what}? This cannot be undone.`)) deleteContent.mutate(report)
                  }}
                >
                  <span className="flex items-center gap-1.5"><Trash2 className="h-4 w-4" /> Delete {report.post_id ? 'post' : report.music_track_id || report.music_url ? 'song everywhere' : 'comment'}</span>
                </button>
              )}
              {report.status === 'open' && (
                <button
                  type="button"
                  className="btn-ghost border border-zinc-300 !px-4 text-sm dark:border-zinc-700"
                  disabled={setStatus.isPending}
                  onClick={() => setStatus.mutate({ id: report.id, status: 'reviewed' })}
                >
                  <CheckCircle2 className="h-4 w-4" /> Mark reviewed
                </button>
              )}
              {report.status !== 'dismissed' && (
                <button
                  type="button"
                  className="btn-ghost border border-zinc-300 !px-4 text-sm dark:border-zinc-700"
                  disabled={setStatus.isPending}
                  onClick={() => setStatus.mutate({ id: report.id, status: 'dismissed' })}
                >
                  <XCircle className="h-4 w-4" /> Dismiss report
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}
