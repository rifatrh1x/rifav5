import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ChevronsDown, Minus, Plus, RotateCcw, Square, X } from 'lucide-react'
import {
  adjustAutoScrollSpeed,
  dismissAutoScrollEnd,
  getAutoScrollState,
  handleAutoScrollRoute,
  resumeAutoScroll,
  startAutoScroll,
  stopAutoScroll,
  subscribeAutoScroll,
  type AutoScrollState,
} from '../lib/autoScroll'

/**
 * Floating auto-scroll control (Milr command "ফিড স্ক্রল করো").
 * Mounted once in App: consumes a pending request when Home arrives,
 * stops scrolling on any route change away from Home, and shows
 * "Auto-scrolling · Stop" with speed +/- while active.
 * English UI.
 */
export default function AutoScrollPill() {
  const { pathname } = useLocation()
  const [s, setS] = useState<AutoScrollState>(getAutoScrollState)

  useEffect(() => subscribeAutoScroll(setS), [])

  // Route guard: auto-scroll belongs to the Home feed only. A pending
  // request (made on /milr or via the floating mic) SURVIVES until Home
  // mounts — only active scrolling stops when leaving Home.
  useEffect(() => {
    if (handleAutoScrollRoute(pathname) !== 'start') return
    // Give the feed a moment to mount/render, start from the top.
    const t = window.setTimeout(() => {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
      startAutoScroll()
    }, 700)
    return () => window.clearTimeout(t)
  }, [pathname, s.pending])

  // "Reached the end" note fades away on its own.
  useEffect(() => {
    if (!s.ended) return
    const t = window.setTimeout(dismissAutoScrollEnd, 8000)
    return () => window.clearTimeout(t)
  }, [s.ended])

  if (pathname !== '/' || (!s.running && !s.pending && !s.paused && !s.ended)) return null

  return (
    <div
      data-autoscroll-pill
      className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-1/2 z-50 flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-1 rounded-full bg-zinc-900/90 py-1 pl-3 pr-1 text-white shadow-soft backdrop-blur dark:bg-white/90 dark:text-zinc-900 sm:gap-1.5 sm:py-1.5 sm:pl-4 sm:pr-1.5 md:bottom-6"
      role="status"
      aria-label={s.running || s.pending ? 'Auto-scrolling the feed' : 'Reached the end of the feed'}
    >
      {s.paused ? (
        <>
          <span className="whitespace-nowrap text-[13px] font-semibold">Paused</span>
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-3.5 py-2 text-[13px] font-bold text-white transition active:scale-95"
            onClick={() => resumeAutoScroll()}
          >
            ▶ Resume
          </button>
          <button
            type="button"
            aria-label="Stop auto-scroll"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 transition active:scale-90 dark:bg-zinc-900/10"
            onClick={() => stopAutoScroll('manual')}
          >
            <X className="h-4 w-4" />
          </button>
        </>
      ) : s.running || s.pending ? (
        <>
          <ChevronsDown className="h-4 w-4 animate-bounce text-[#ff8a3d]" aria-hidden />
          <span className="hidden whitespace-nowrap text-[13px] font-semibold sm:inline">
            {s.running ? 'Auto-scrolling' : 'Starting…'}
          </span>
          <button
            type="button"
            aria-label="Slower"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 transition active:scale-90 dark:bg-zinc-900/10"
            onClick={() => adjustAutoScrollSpeed('slower')}
          >
            <Minus className="h-4 w-4" />
          </button>
          <span className="min-w-12 text-center text-[11px] font-medium opacity-70">
            {s.speed} px/s
          </span>
          <button
            type="button"
            aria-label="Faster"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 transition active:scale-90 dark:bg-zinc-900/10"
            onClick={() => adjustAutoScrollSpeed('faster')}
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-3.5 py-2 text-[13px] font-bold text-white transition active:scale-95"
            onClick={() => stopAutoScroll('manual')}
          >
            <Square className="h-3.5 w-3.5" /> Stop
          </button>
        </>
      ) : (
        <>
          <span className="whitespace-nowrap text-[13px] font-semibold">Reached the end</span>
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-3.5 py-2 text-[13px] font-bold text-white transition active:scale-95"
            onClick={() => {
              window.scrollTo({ top: 0, behavior: 'smooth' })
              window.setTimeout(() => startAutoScroll({ force: true }), 600)
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Restart
          </button>
          <button
            type="button"
            aria-label="Dismiss"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 transition active:scale-90 dark:bg-zinc-900/10"
            onClick={dismissAutoScrollEnd}
          >
            <X className="h-4 w-4" />
          </button>
        </>
      )}
    </div>
  )
}
