import { useState } from 'react'
import { Flag, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'

export interface ReportTarget {
  postId?: string
  commentId?: string
  reportedUserId?: string
  groupId?: string
  musicTrackId?: string
  musicTitle?: string
  musicUrl?: string
}

const REASONS = [
  'Copyright / music rights',
  'Harassment or bullying',
  'Hate speech',
  'Sexual or inappropriate content',
  'Violence or dangerous content',
  'Spam or scam',
  'Impersonation',
  'Privacy violation',
  'Other',
] as const

/** Report a post / comment / user / group. Writes to public.reports,
 *  which admins review in the moderation dashboard (Admin.tsx).
 *  Required by Google Play's user-generated-content policy. */
export default function ReportDialog({
  target,
  label,
  onClose,
}: {
  target: ReportTarget
  label: string
  onClose: () => void
}) {
  const { user } = useAuth()
  const [reason, setReason] = useState<string>(REASONS[0])
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!user || busy) return
    setBusy(true)
    setError(null)
    const fullReason = details.trim() ? `${reason}: ${details.trim()}` : reason
    const { error: err } = await supabase.from('reports').insert({
      reporter_id: user.id,
      reported_user_id: target.reportedUserId ?? null,
      post_id: target.postId ?? null,
      comment_id: target.commentId ?? null,
      group_id: target.groupId ?? null,
      music_track_id: target.musicTrackId ?? null,
      music_title: target.musicTitle ?? null,
      music_url: target.musicUrl ?? null,
      reason: fullReason.slice(0, 500),
    })
    setBusy(false)
    if (err) { setError(err.message); return }
    setDone(true)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={`Report ${label}`}>
      <button type="button" aria-hidden tabIndex={-1} className="fixed inset-0 cursor-default" onClick={onClose} />
      <div className="card modal-pop relative max-h-[calc(100dvh-1.5rem)] w-full min-w-0 max-w-[min(28rem,100vw)] space-y-3 overflow-y-auto p-5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-bold"><Flag className="h-5 w-5 text-red-500" /> Report {label}</h2>
          <button type="button" className="btn-ghost !p-1.5" aria-label="Close report dialog" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>
        {done ? (
          <>
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              Thank you — your report was sent. Our moderators will review it and take action if it breaks the
              Community Guidelines.
            </p>
            <button type="button" className="btn-brand w-full" onClick={onClose}>Done</button>
          </>
        ) : (
          <>
            <p className="text-sm text-zinc-500">Why are you reporting this? Reports are private — the other person won't know it was you.</p>
            <div className="space-y-1" role="radiogroup" aria-label="Report reason">
              {REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={reason === r}
                  onClick={() => setReason(r)}
                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm ${reason === r ? 'bg-brand-gradient-soft font-semibold' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800'}`}
                >
                  <span className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${reason === r ? 'border-brand-pink bg-brand-pink' : 'border-zinc-300 dark:border-zinc-600'}`} aria-hidden />
                  {r}
                </button>
              ))}
            </div>
            <label className="sr-only" htmlFor="report-details">More details (optional)</label>
            <textarea
              id="report-details"
              className="input w-full"
              rows={2}
              maxLength={400}
              placeholder="More details (optional)"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
            {error && <p role="alert" className="text-sm text-red-500">Could not send report — {error}</p>}
            <div className="flex gap-2">
              <button type="button" className="flex-1 rounded-full bg-red-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                disabled={busy || !user} onClick={() => void submit()}>
                {busy ? 'Sending…' : 'Send report'}
              </button>
              <button type="button" className="btn-ghost flex-1 text-sm" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
