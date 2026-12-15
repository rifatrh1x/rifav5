import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, ImageOff, Loader2, X } from 'lucide-react'

/**
 * MediaLightbox (Part A, item 3) — Facebook-style full-screen photo/video
 * viewer. Part B integrates this into PostCard; nothing here knows about
 * posts, it only needs URLs.
 *
 * Usage:
 *   const [lightbox, setLightbox] = useState<number | null>(null)
 *   <img onClick={() => setLightbox(i)} … />
 *   <MediaLightbox
 *     open={lightbox !== null}
 *     items={post.media.map(m => ({ url: m.url, type: m.media_type }))}
 *     initialIndex={lightbox ?? 0}
 *     author={post.author}
 *     caption={post.content}
 *     onClose={() => setLightbox(null)}
 *   />
 *
 * Features: close (button / Esc / backdrop / swipe-down), prev/next
 * (buttons, arrow keys, horizontal swipe), counter, download (blob fetch
 * with open-in-new-tab fallback), optional author + caption overlay,
 * double-click/double-tap to zoom a photo, video playback with controls.
 * Rendered in a portal so page transforms can't break `fixed`.
 */

export interface MediaLightboxItem {
  url: string
  /** Defaults to 'image'; pass post_media.media_type straight through. */
  type?: 'image' | 'video'
  alt?: string
  /** Per-item caption; falls back to the lightbox-level caption. */
  caption?: string
}

export interface MediaLightboxAuthor {
  display_name?: string | null
  username?: string | null
  avatar_url?: string | null
}

export interface MediaLightboxProps {
  open: boolean
  items: MediaLightboxItem[]
  initialIndex?: number
  onClose: () => void
  onIndexChange?: (index: number) => void
  author?: MediaLightboxAuthor | null
  caption?: string | null
  /** Hide the download button (e.g. for private media). Default true. */
  allowDownload?: boolean
}

function fileNameFromUrl(url: string, fallback: string) {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')
    return name.includes('.') ? name : fallback
  } catch {
    return fallback
  }
}

export default function MediaLightbox({
  open,
  items,
  initialIndex = 0,
  onClose,
  onIndexChange,
  author,
  caption,
  allowDownload = true,
}: MediaLightboxProps) {
  const [index, setIndex] = useState(initialIndex)
  const [zoomed, setZoomed] = useState(false)
  const [zoomOrigin, setZoomOrigin] = useState('50% 50%')
  const [downloading, setDownloading] = useState(false)
  // Broken-media fallback (dead URL / offline): friendly tile + retry
  // instead of the browser's broken-image icon or a black void.
  const [mediaError, setMediaError] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  const [avatarError, setAvatarError] = useState(false)
  const touch = useRef<{ x: number; y: number; t: number } | null>(null)
  const lastTap = useRef(0)

  const count = items.length
  const item = items[Math.min(index, Math.max(count - 1, 0))]

  const go = useCallback(
    (next: number) => {
      if (count === 0) return
      const wrapped = ((next % count) + count) % count
      setIndex(wrapped)
      setZoomed(false)
      onIndexChange?.(wrapped)
    },
    [count, onIndexChange],
  )

  // Reset to the tapped photo each time the viewer opens.
  useEffect(() => {
    if (open) {
      setIndex(Math.min(Math.max(initialIndex, 0), Math.max(count - 1, 0)))
      setZoomed(false)
      setMediaError(false)
      setAvatarError(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialIndex])

  useEffect(() => { setMediaError(false) }, [index])

  // Preload the neighbouring photos so swiping feels instant.
  useEffect(() => {
    if (!open || count < 2) return
    for (const n of [index - 1, index + 1]) {
      const it = items[((n % count) + count) % count]
      if (it && it.type !== 'video') { const im = new Image(); im.src = it.url }
    }
  }, [open, index, count, items])

  // Keyboard + body scroll lock while open.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') go(index + 1)
      else if (e.key === 'ArrowLeft') go(index - 1)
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
  }, [open, index, go, onClose])

  if (!open || !item) return null

  const isVideo = item.type === 'video'
  const shownCaption = item.caption ?? caption

  async function download() {
    if (!item || downloading) return
    setDownloading(true)
    try {
      const res = await fetch(item.url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const objectUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = objectUrl
      a.download = fileNameFromUrl(item.url, isVideo ? 'rifav-video.mp4' : 'rifav-photo.jpg')
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)
    } catch {
      // CORS / network failure: let the browser handle it directly.
      window.open(item.url, '_blank', 'noopener,noreferrer')
    } finally {
      setDownloading(false)
    }
  }

  function toggleZoom(clientX: number, clientY: number, el: HTMLElement) {
    const rect = el.getBoundingClientRect()
    setZoomOrigin(
      `${(((clientX - rect.left) / rect.width) * 100).toFixed(1)}% ${(((clientY - rect.top) / rect.height) * 100).toFixed(1)}%`,
    )
    setZoomed((z) => !z)
  }

  const btnCls =
    'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition hover:bg-white/20 active:scale-95 disabled:opacity-50'

  return createPortal(
    <div
      className="overlay-fade fixed inset-0 z-[90] flex flex-col bg-black/95"
      role="dialog"
      aria-modal="true"
      aria-label="Media viewer"
      onTouchStart={(e) => {
        const t = e.touches[0]
        touch.current = { x: t.clientX, y: t.clientY, t: Date.now() }
      }}
      onTouchEnd={(e) => {
        const start = touch.current
        touch.current = null
        if (!start) return
        const t = e.changedTouches[0]
        const dx = t.clientX - start.x
        const dy = t.clientY - start.y
        if (zoomed) return
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          go(index + (dx < 0 ? 1 : -1))
        } else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.4) {
          onClose()
        }
      }}
    >
      {/* Top bar: author, counter, download, close */}
      <div className="relative z-10 flex items-center gap-2 px-[max(0.75rem,env(safe-area-inset-left))] pb-2 pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] text-white sm:gap-3 sm:px-5">
        {author && (author.display_name || author.username) ? (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {author.avatar_url && !avatarError ? (
              <img src={author.avatar_url} alt="" onError={() => setAvatarError(true)} className="h-9 w-9 shrink-0 rounded-full object-cover" />
            ) : (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-gradient text-xs font-bold">
                {(author.display_name || author.username || '?').slice(0, 2).toUpperCase()}
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold leading-tight">
                {author.display_name || author.username}
              </span>
              {author.username && (
                <span className="block truncate text-xs leading-tight text-white/60">@{author.username}</span>
              )}
            </span>
          </div>
        ) : (
          <span className="text-sm font-semibold">Rifav</span>
        )}
        <span className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium tabular-nums" aria-live="polite">
          {index + 1} / {count}
        </span>
        {allowDownload && (
          <button type="button" className={btnCls} onClick={() => void download()} aria-label="Download" disabled={downloading}>
            {downloading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Download className="h-5 w-5" />}
          </button>
        )}
        <button type="button" className={btnCls} onClick={onClose} aria-label="Close viewer" autoFocus>
          <X className="h-6 w-6" />
        </button>
      </div>

      {/* Stage */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose()
        }}
      >
        {mediaError ? (
          <div className="flex max-w-[calc(100vw-3rem)] flex-col items-center gap-2 px-6 text-center text-white" role="alert">
            <ImageOff className="h-10 w-10 text-white/60" aria-hidden />
            <p className="font-semibold">{isVideo ? "This video couldn't load" : "This photo couldn't load"}</p>
            <p className="text-sm text-white/60">Check your connection and try again.</p>
            <button type="button" className="btn-brand mt-2 !px-5 !py-2.5 text-sm"
              onClick={() => { setMediaError(false); setRetryKey((k) => k + 1) }}>
              Try again
            </button>
          </div>
        ) : isVideo ? (
          <video
            key={`${item.url}-${retryKey}`}
            src={item.url}
            className="max-h-full max-w-full"
            controls
            autoPlay
            playsInline
            onError={() => setMediaError(true)}
          />
        ) : (
          <img
            key={`${item.url}-${retryKey}`}
            onError={() => setMediaError(true)}
            src={item.url}
            alt={item.alt ?? shownCaption ?? 'Photo'}
            draggable={false}
            className={`max-h-full max-w-full select-none object-contain transition-transform duration-300 ${
              zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'
            }`}
            style={{ transform: zoomed ? 'scale(2)' : undefined, transformOrigin: zoomOrigin }}
            onDoubleClick={(e) => toggleZoom(e.clientX, e.clientY, e.currentTarget)}
            onClick={(e) => {
              // Double-tap zoom on touch (dblclick is unreliable there).
              const now = Date.now()
              if (now - lastTap.current < 300) toggleZoom(e.clientX, e.clientY, e.currentTarget)
              lastTap.current = now
            }}
          />
        )}

        {count > 1 && (
          <>
            <button
              type="button"
              className={`${btnCls} absolute left-2 top-1/2 -translate-y-1/2 sm:left-4`}
              onClick={() => go(index - 1)}
              aria-label="Previous"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
            <button
              type="button"
              className={`${btnCls} absolute right-2 top-1/2 -translate-y-1/2 sm:right-4`}
              onClick={() => go(index + 1)}
              aria-label="Next"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          </>
        )}
      </div>

      {/* Caption */}
      {shownCaption && (
        <p className="relative z-10 mx-auto max-h-[30dvh] w-full max-w-2xl overflow-y-auto overscroll-contain whitespace-pre-wrap break-words px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 text-center text-sm text-white/90">
          {shownCaption}
        </p>
      )}
    </div>,
    document.body,
  )
}
