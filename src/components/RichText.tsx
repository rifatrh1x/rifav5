import { Link } from 'react-router-dom'

// Extracted from PostCard (2026-12-15 performance pass) so Messages and
// Reels no longer pull the whole 65KB PostCard chunk just for text
// rendering and count formatting.

/** Render text with highlighted #hashtags and @mentions.
 *  Hashtags open the hashtag feed, mentions open the profile.
 *  `className`/`linkClassName` let comments and chat bubbles reuse it. */
export function RichText({
  text,
  className = 'whitespace-pre-wrap break-words text-[15px] leading-relaxed',
  linkClassName,
}: {
  text: string
  className?: string
  linkClassName?: string
}) {
  const parts = text.split(/(#[\p{L}\p{N}_]+|@[\p{L}\p{N}_.]+)/gu)
  return (
    <p className={className}>
      {parts.map((part, i) => {
        if (part.startsWith('#')) {
          return (
            <Link key={i} to={`/tag/${encodeURIComponent(part.slice(1).toLowerCase())}`} className={linkClassName ?? 'font-medium text-brand-pink hover:underline'}>
              {part}
            </Link>
          )
        }
        if (part.startsWith('@')) {
          // Usernames are lowercase [a-z0-9_.]; a trailing dot is usually
          // sentence punctuation ("thanks @rifat.") — keep it out of the link.
          const username = part.slice(1).toLowerCase().replace(/\.+$/, '')
          if (username.length < 3) return <span key={i}>{part}</span>
          return (
            <Link key={i} to={`/profile/${username}`} className={linkClassName ?? 'font-medium text-brand-violet hover:underline'}>
              {part}
            </Link>
          )
        }
        return <span key={i}>{part}</span>
      })}
    </p>
  )
}

export function formatCount(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}
