import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Heart, MessageCircle, Pause, Play, Share2, Volume2, VolumeX, X } from 'lucide-react'

/**
 * VideoFeed (Part A, item 11) — Facebook/Instagram-style full-screen
 * vertical video feed: tap a video in the feed, land here, keep
 * scrolling through more videos. Part B wires the PostCard video click
 * to this; the Reels page keeps its own richer item (comments sheet,
 * follow) built on the same pattern.
 *
 * Usage:
 *   const [feedAt, setFeedAt] = useState<number | null>(null)
 *   <VideoFeed
 *     open={feedAt !== null}
 *     items={videoPosts.map(p => ({
 *       id: p.id,
 *       url: p.media.find(m => m.media_type === 'video')!.url,
 *       author: p.author, caption: p.content,
 *       likeCount: p.like_count, commentCount: p.comment_count,
 *       liked: …, onLike: () => …, onComment: () => …,
 *       shareUrl: `${location.origin}/profile/${p.author.username}`,
 *     }))}
 *     initialIndex={feedAt ?? 0}
 *     onClose={() => setFeedAt(null)}
 *   />
 *
 * Behaviour: snap-scroll, autoplay in view / pause out of view, shared
 * mute toggle, single-tap play/pause, double-tap to like (heart burst),
 * progress bar, author/caption overlay, right rail like/comment/share
 * (rail buttons render only when their handler or count is provided;
 * share falls back to navigator.share / clipboard via shareUrl).
 * Portal-rendered so page transforms can't break `fixed`.
 */

export interface VideoFeedAuthor {
  display_name?: string | null
  username?: string | null
  avatar_url?: string | null
}

export interface VideoFeedItem {
  id: string
  url: string
  poster?: string
  author?: VideoFeedAuthor | null
  caption?: string | null
  likeCount?: number
  commentCount?: number
  liked?: boolean
  onLike?: () => void
  onComment?: () => void
  /** Custom share; without it, shareUrl is shared/copied. */
  onShare?: () => void
  shareUrl?: string
  /** Fired once when the item first becomes the active (playing) one. */
  onActive?: () => void
}

export interface VideoFeedProps {
  open: boolean
  items: VideoFeedItem[]
  initialIndex?: number
  onClose: () => void
  title?: string
}

function formatCount(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return String(n)
}

export default function VideoFeed({ open, items, initialIndex = 0, onClose, title = 'Videos' }: VideoFeedProps) {
  const [muted, setMuted] = useState(true)
  const scrollerRef = useRef<HTMLDivElement>(null)

  // Jump to the tapped video on open; lock body scroll; Esc closes.
  useEffect(() => {
    if (!open) return
    const scroller = scrollerRef.current
    if (scroller) {
      scroller.scrollTo({ top: initialIndex * scroller.clientHeight, behavior: 'auto' })
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        scrollerRef.current?.scrollBy({
          top: (e.key === 'ArrowDown' ? 1 : -1) * (scrollerRef.current?.clientHeight ?? 0),
          behavior: 'smooth',
        })
      }
    }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    const prevHtmlOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      document.documentElement.style.overflow = prevHtmlOverflow
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open || items.length === 0) return null

  return createPortal(
    <div className="overlay-fade fixed inset-0 z-[90] bg-black" role="dialog" aria-modal="true" aria-label={title}>
      <div
        ref={scrollerRef}
        className="no-scrollbar mx-auto h-full w-full max-w-md snap-y snap-mandatory overflow-y-auto"
      >
        {items.map((item) => (
          <VideoFeedSlide key={item.id} item={item} muted={muted} onToggleMute={() => setMuted((m) => !m)} />
        ))}
      </div>
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 mx-auto flex w-full max-w-md items-center justify-between px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <span className="font-display text-lg font-bold text-white [text-shadow:0_1px_6px_rgba(0,0,0,.7)]">{title}</span>
        <button
          type="button"
          className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition hover:bg-black/70 active:scale-95"
          onClick={onClose}
          aria-label="Close video feed"
          autoFocus
        >
          <X className="h-5 w-5" />
        </button>
      </div>
    </div>,
    document.body,
  )
}

function VideoFeedSlide({
  item,
  muted,
  onToggleMute,
}: {
  item: VideoFeedItem
  muted: boolean
  onToggleMute: () => void
}) {
  const sectionRef = useRef<HTMLElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const tapTimer = useRef<number | null>(null)
  const firedActive = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [flash, setFlash] = useState<'play' | 'pause' | 'heart' | null>(null)
  const [progress, setProgress] = useState(0)
  const [shareNote, setShareNote] = useState<string | null>(null)

  useEffect(() => {
    const section = sectionRef.current
    const vid = videoRef.current
    if (!section || !vid) return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            void vid.play().catch(() => undefined)
            if (!firedActive.current) {
              firedActive.current = true
              item.onActive?.()
            }
          } else {
            vid.pause()
          }
        }
      },
      { threshold: 0.6 },
    )
    observer.observe(section)
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id])

  useEffect(() => () => {
    if (tapTimer.current) window.clearTimeout(tapTimer.current)
  }, [])

  function showFlash(kind: 'play' | 'pause' | 'heart') {
    setFlash(kind)
    window.setTimeout(() => setFlash((f) => (f === kind ? null : f)), 700)
  }

  function handleTap() {
    const vid = videoRef.current
    if (!vid) return
    if (tapTimer.current) {
      // Second tap inside the window: double-tap like.
      window.clearTimeout(tapTimer.current)
      tapTimer.current = null
      if (item.onLike && !item.liked) item.onLike()
      showFlash('heart')
      return
    }
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = null
      if (vid.paused) {
        void vid.play().catch(() => undefined)
        showFlash('play')
      } else {
        vid.pause()
        showFlash('pause')
      }
    }, 260)
  }

  async function share() {
    if (item.onShare) {
      item.onShare()
      return
    }
    const url = item.shareUrl ?? window.location.href
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Rifav', text: item.caption ?? undefined, url })
        return
      }
      throw new Error('no native share')
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return
      try {
        await navigator.clipboard.writeText(url)
        setShareNote('Link copied')
      } catch {
        setShareNote(url)
      }
      window.setTimeout(() => setShareNote(null), 2500)
    }
  }

  const railBtn =
    'flex flex-col items-center gap-1 text-white transition active:scale-90'
  const railIcon = 'rounded-full bg-black/50 p-3 backdrop-blur transition hover:bg-black/70'
  const railCount = 'text-xs font-semibold [text-shadow:0_1px_4px_rgba(0,0,0,.8)]'

  return (
    <section
      ref={sectionRef}
      className="relative h-full snap-start snap-always overflow-hidden bg-black"
      aria-label={item.author?.display_name ? `Video by ${item.author.display_name}` : 'Video'}
    >
      <video
        ref={videoRef}
        src={item.url}
        poster={item.poster}
        className="h-full w-full object-cover"
        loop
        muted={muted}
        playsInline
        preload="metadata"
        onClick={handleTap}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget
          if (v.duration > 0) setProgress(v.currentTime / v.duration)
        }}
      />

      {flash && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden>
          {flash === 'heart' ? (
            <Heart className="heart-burst h-24 w-24 fill-white text-white drop-shadow-[0_4px_16px_rgba(0,0,0,.5)]" />
          ) : (
            <span className="tap-flash rounded-full bg-black/50 p-5 text-white">
              {flash === 'play' ? <Play className="h-10 w-10 fill-white" /> : <Pause className="h-10 w-10 fill-white" />}
            </span>
          )}
        </div>
      )}
      {!playing && !flash && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden>
          <span className="rounded-full bg-black/40 p-5 text-white">
            <Play className="h-10 w-10 fill-white" />
          </span>
        </div>
      )}

      <button
        type="button"
        className="absolute right-3 top-16 rounded-full bg-black/50 p-2.5 text-white backdrop-blur transition hover:bg-black/70"
        onClick={onToggleMute}
        aria-label={muted ? 'Unmute videos' : 'Mute videos'}
      >
        {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
      </button>

      {/* Right action rail */}
      <div className="absolute bottom-24 right-3 flex flex-col items-center gap-4">
        {(item.onLike || item.likeCount !== undefined) && (
          <button type="button" className={railBtn} onClick={item.onLike} aria-label={item.liked ? 'Unlike' : 'Like'} aria-pressed={!!item.liked}>
            <span className={railIcon}>
              <Heart className={`h-6 w-6 ${item.liked ? 'fill-brand-pink text-brand-pink' : ''}`} />
            </span>
            {item.likeCount !== undefined && <span className={railCount}>{formatCount(item.likeCount)}</span>}
          </button>
        )}
        {(item.onComment || item.commentCount !== undefined) && (
          <button type="button" className={railBtn} onClick={item.onComment} aria-label="Comments">
            <span className={railIcon}>
              <MessageCircle className="h-6 w-6" />
            </span>
            {item.commentCount !== undefined && <span className={railCount}>{formatCount(item.commentCount)}</span>}
          </button>
        )}
        <button type="button" className={railBtn} onClick={() => void share()} aria-label="Share">
          <span className={railIcon}>
            <Share2 className="h-6 w-6" />
          </span>
          <span className={railCount}>Share</span>
        </button>
      </div>
      {shareNote && (
        <p className="absolute bottom-24 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-xs font-medium text-white" role="status">
          {shareNote}
        </p>
      )}

      {/* Author + caption */}
      {(item.author || item.caption) && (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-4 pb-6 pr-20 text-white">
          {item.author && (item.author.display_name || item.author.username) && (
            <div className="flex items-center gap-2">
              {item.author.avatar_url ? (
                <img src={item.author.avatar_url} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-white/70" />
              ) : (
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-gradient text-xs font-bold">
                  {(item.author.display_name || item.author.username || '?').slice(0, 2).toUpperCase()}
                </span>
              )}
              <span className="min-w-0">
                <span className="block truncate font-semibold leading-tight">
                  {item.author.display_name || item.author.username}
                </span>
                {item.author.username && (
                  <span className="block truncate text-xs leading-tight text-white/70">@{item.author.username}</span>
                )}
              </span>
            </div>
          )}
          {item.caption && <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-sm">{item.caption}</p>}
        </div>
      )}

      {/* Progress */}
      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20" aria-hidden>
        <div
          className="h-full bg-gradient-to-r from-[#ff6402] to-[#f43f5e] transition-[width] duration-150 ease-linear"
          style={{ width: `${Math.min(progress * 100, 100)}%` }}
        />
      </div>
    </section>
  )
}
