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

  if (!user || !profile) {
    return (
      <div className="card mx-auto w-full max-w-md p-8 text-center">
        <UserPlus className="mx-auto h-10 w-10 text-brand-pink" />
        <p className="mt-2 font-semibold">Log in to get your invite link</p>
        <p className="mt-1 text-sm text-zinc-500">Your personal link appears here once you are signed in.</p>
        <Link to="/login" className="btn-brand mt-4">Log in</Link>
      </div>
    )
  }

  const link = `${window.location.origin}/join?ref=${profile.username}`
  const shareText = `Join me on Rifav — a friendly new social app! Sign up with my link: ${link}`

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      setCopied(false)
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
        <div className="flex flex-wrap gap-2">
          <a
            className="btn-ghost !px-4 !py-2 text-sm"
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
    if (ref) localStorage.setItem('rifav-inviter', ref)
    if (!loading) navigate(user ? '/' : '/signup', { replace: true })
  }, [searchParams, navigate, user, loading])

  return (
    <div className="card mx-auto w-full max-w-md p-8 text-center" aria-label="Joining Rifav">
      <p className="font-semibold">Taking you to Rifav…</p>
    </div>
  )
}
