import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Flag, ShieldAlert, Trash2, XCircle } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import type { Profile, Report, ReportStatus } from '../types/database'
import Avatar from '../components/Avatar'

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

  const isAdmin = !!profile?.is_admin

  const { data: reports, isLoading } = useQuery({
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

  if (profile && !isAdmin) {
    return (
      <div className="card mx-auto max-w-2xl p-8 text-center">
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
      {reports?.length === 0 && (
        <div className="card p-8 text-center">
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

            <p className="rounded-2xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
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
            {report.group && (
              <p className="text-sm">Reported group: <strong>{report.group.name}</strong></p>
            )}

            <div className="flex flex-wrap gap-2">
              {(report.post_id || report.comment_id) && report.status !== 'actioned' && (
                <button
                  type="button"
                  className="rounded-full bg-red-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-600 disabled:opacity-50"
                  disabled={deleteContent.isPending}
                  onClick={() => deleteContent.mutate(report)}
                >
                  <span className="flex items-center gap-1.5"><Trash2 className="h-4 w-4" /> Delete {report.post_id ? 'post' : 'comment'}</span>
                </button>
              )}
              {report.status === 'open' && (
                <button
                  type="button"
                  className="btn-ghost border border-zinc-300 !px-4 text-sm dark:border-zinc-700"
                  onClick={() => setStatus.mutate({ id: report.id, status: 'reviewed' })}
                >
                  <CheckCircle2 className="h-4 w-4" /> Mark reviewed
                </button>
              )}
              {report.status !== 'dismissed' && (
                <button
                  type="button"
                  className="btn-ghost border border-zinc-300 !px-4 text-sm dark:border-zinc-700"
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
