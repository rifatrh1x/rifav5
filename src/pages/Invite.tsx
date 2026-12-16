import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Check, Copy, Facebook, Link2, MessageCircle, UserPlus } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

/**
 * Invite system (round 8). Every user gets a personal link —
 * /join?ref=<username>. Opening it stores the inviter in localStorage;
 * after signup, the feed's "Suggested for you" panel pins the inviter
 * first. Attribution only — no rewards or payouts are promised.
 */
export function InvitePage() {
  const { user, profile } = useAuth()
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)

  if (!user || !profile) {
    return (
      <div className="card mx-auto mt-[8dvh] w-full max-w-md p-6 text-center sm:p-8">
        <UserPlus className="mx-auto h-10 w-10 text-brand-pink" />
        <p className="mt-2 font-semibold">Log in to get your invite link</p>
        <p className="mt-1 text-sm text-zinc-500">Your personal link appears here once you are signed in.</p>
        <Link to="/login" className="btn-brand mt-4">Log in</Link>
      </div>
    )
  }

  const link = `${window.location.origin}/join?ref=${encodeURIComponent(profile.username)}`
  const shareText = `Join me on Rifav — a friendly new social app! Sign up with my link: ${link}`

  async function copyLink() {
    setCopyError(null)
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      // Clipboard API is blocked in some in-app browsers: fall back to a
      // selectable prompt instead of failing silently.
      setCopied(false)
      setCopyError('Copy was blocked by this browser — long-press the link above to copy it manually.')
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold">
        <UserPlus className="h-6 w-6 text-brand-pink" /> Invite friends
      </h1>
      <section className="card space-y-4 p-5">
        <p className="text-sm text-zinc-500">
          Share your personal link. When a friend signs up through it, you appear first in their
          follow suggestions — the easiest way to find each other on Rifav.
        </p>
        <div className="flex items-center gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-zinc-100 px-4 py-2.5 text-sm dark:bg-zinc-800">
            <Link2 className="h-4 w-4 shrink-0 text-zinc-400" />
            <span className="truncate font-medium">{link}</span>
          </span>
          <button type="button" className="btn-brand shrink-0 !px-4 !py-2 text-sm" onClick={() => void copyLink()}>
            {copied ? <><Check className="h-4 w-4" /> Copied</> : <><Copy className="h-4 w-4" /> Copy</>}
          </button>
        </div>
        {copyError && <p role="alert" className="text-sm text-red-500">{copyError}</p>}
        <div className="flex flex-wrap gap-2">
          <a
            className="btn-ghost border border-zinc-300 !px-4 !py-2 text-sm dark:border-zinc-700"
            href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle className="h-4 w-4 text-emerald-500" /> WhatsApp
          </a>
          <a
            className="btn-ghost !px-4 !py-2 text-sm"
            href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`}
            target="_blank"
            rel="noreferrer"
          >
            <Facebook className="h-4 w-4 text-blue-600" /> Facebook
          </a>
          {typeof navigator !== 'undefined' && 'share' in navigator && (
            <button
              type="button"
              className="btn-ghost !px-4 !py-2 text-sm"
              onClick={() => { void navigator.share({ title: 'Join Rifav', text: shareText, url: link }).catch(() => undefined) }}
            >
              More options…
            </button>
          )}
        </div>
      </section>
      <section className="card space-y-3 p-5" aria-label="How inviting works">
        <h2 className="font-semibold">How it works</h2>
        <ol className="space-y-2.5 text-sm text-zinc-500">
          <li><strong className="text-zinc-700 dark:text-zinc-200">1. Share your link</strong> — send it to friends anywhere, or post it where your people are.</li>
          <li><strong className="text-zinc-700 dark:text-zinc-200">2. They sign up</strong> — opening your link remembers you as their inviter.</li>
          <li><strong className="text-zinc-700 dark:text-zinc-200">3. You find each other</strong> — you appear first in their follow suggestions, so connecting takes one tap.</li>
        </ol>
        <p className="text-sm text-zinc-500">
          Rifav grows friend by friend — every invite makes the feed, groups and calls
          better for everyone already here.
        </p>
      </section>
    </div>
  )
}

/**
 * Landing route for invite links. Stores the inviter, then sends the
 * visitor to signup (or home when already signed in — the suggestions
 * panel reads the stored inviter either way).
 */
export function JoinPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user, loading } = useAuth()

  useEffect(() => {
    const ref = searchParams.get('ref')?.trim().toLowerCase()
    try {
      if (ref && /^[a-z0-9_.]{3,24}$/.test(ref)) localStorage.setItem('rifav-inviter', ref)
      else if (ref) localStorage.removeItem('rifav-inviter')
    } catch { /* private mode */ }
    if (!loading) navigate(user ? '/' : '/signup', { replace: true })
  }, [searchParams, navigate, user, loading])

  return (
    <div className="card mx-auto mt-[12dvh] w-full max-w-md p-6 text-center" aria-label="Joining Rifav">
      <p className="font-semibold">Taking you to Rifav…</p>
    </div>
  )
}
