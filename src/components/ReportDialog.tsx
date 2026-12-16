import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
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
  /** No story/highlight column in reports yet — carried in the reason
   *  text so moderators can find the exact story that was reported. */
  storyId?: string
  context?: string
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
  const [reason, setReason] = useState<string>(
    target.musicTrackId || target.musicUrl ? REASONS[0] : 'Harassment or bullying',
  )
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Escape closes + body scroll-lock while open (FB/IG sheet basics).
  // Locks <html> too: body-only overflow is ignored by some mobile
  // browsers. Previous values are restored so a sheet underneath
  // (e.g. AudioSheet) stays locked when this dialog closes.
  useEffect(() => {
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (!busy) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onClose, busy])

  async function submit() {
    if (!user || busy) return
    setBusy(true)
    setError(null)
    const context = [
      target.storyId ? `Story ID: ${target.storyId}` : null,
      target.context ?? null,
    ].filter(Boolean).join(' · ')
    const fullReason = [
      details.trim() ? `${reason}: ${details.trim()}` : reason,
      context ? `(${context})` : null,
    ].filter(Boolean).join(' ')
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

  // Portal to document.body: rendered in place, the dialog sits inside a
  // post card whose content-visibility paint containment clips the fixed
  // overlay to the card — options cut off, Submit/Cancel unreachable
  // (Rifat's screenshot, 2026-12-15). Same fix as StoryViewer/AnchoredMenu.
  // Layout: header and Cancel/Send footer are pinned (shrink-0); only the
  // reasons/details middle scrolls, so the buttons are always reachable
  // on desktop and phone, even with the keyboard open.
  return createPortal(
    <div className="overlay-fade fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]" role="dialog" aria-modal="true" aria-label={`Report ${label}`}>
      <button type="button" aria-hidden tabIndex={-1} className="fixed inset-0 cursor-default" disabled={busy} onClick={onClose} />
      {/* No .card class here: it carries content-visibility:auto, which
          would re-introduce containment/clipping on the dialog itself. */}
      <div className="modal-pop relative flex max-h-full w-full min-w-0 max-w-[min(28rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-3xl border border-zinc-200/80 bg-white shadow-soft dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex shrink-0 items-center justify-between px-5 pt-4">
          <h2 className="flex min-w-0 items-center gap-2 font-bold"><Flag className="h-5 w-5 shrink-0 text-red-500" /> <span className="truncate">Report {label}</span></h2>
          <button type="button" className="btn-ghost h-11 w-11 shrink-0 !p-0 disabled:opacity-50" aria-label="Close report dialog" disabled={busy} onClick={onClose} autoFocus>
            <X className="h-5 w-5" />
          </button>
        </div>
        {done ? (
          <div className="space-y-3 px-5 pb-5 pt-2">
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              Thank you — your report was sent. Our moderators will review it and take action if it breaks the
              Community Guidelines.
            </p>
            <button type="button" className="btn-brand w-full" onClick={onClose}>Done</button>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto overscroll-contain px-5 pb-3 pt-2">
              <p className="text-sm text-zinc-500">Why are you reporting this? Reports are private — the other person won't know it was you.</p>
              <div className="space-y-1" role="radiogroup" aria-label="Report reason">
                {REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={reason === r}
                    onClick={() => setReason(r)}
                    className={`flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm ${reason === r ? 'bg-brand-gradient-soft font-semibold' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800'}`}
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
              {error && <p role="alert" className="break-words text-sm text-red-500">Could not send report — {error}</p>}
              {!user && <p className="text-sm text-zinc-500">Log in to send a report — reports are tied to your account so moderators can follow up.</p>}
            </div>
            <div className="flex shrink-0 gap-2 border-t border-zinc-100 px-5 py-3 dark:border-zinc-800">
              <button type="button" className="btn-ghost flex-1 text-sm disabled:opacity-50" disabled={busy} onClick={onClose}>Cancel</button>
              <button type="button" className="min-h-[44px] flex-1 rounded-full bg-red-500 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                disabled={busy || !user} onClick={() => void submit()}>
                {busy ? 'Sending…' : 'Send report'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
