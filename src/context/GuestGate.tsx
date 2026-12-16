import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useAuth } from './AuthContext'

/**
 * Guest mode plumbing.
 *
 * Logged-out visitors can browse public content freely. Any write action
 * calls `requireAuth()` first: when logged in it returns true and the action
 * proceeds; when a guest, it opens the friendly "Log in to continue" prompt
 * and returns false so the action stops before touching Supabase.
 *
 * Separately, a gentle reminder version of the prompt appears after ~2
 * minutes of guest browsing, and — once dismissed — at most every ~15
 * minutes after that (sessionStorage timestamps). It never appears for
 * logged-in users or on the /login and /signup pages.
 */

const FIRST_REMINDER_MS = 2 * 60_000
const REMINDER_INTERVAL_MS = 15 * 60_000
const SINCE_KEY = 'rifav-guest-since'
const SHOWN_KEY = 'rifav-guest-reminder-shown'

interface GuestGateState {
  requireAuth: () => boolean
  promptLogin: () => void
}

const GuestGateContext = createContext<GuestGateState>({
  requireAuth: () => true,
  promptLogin: () => undefined,
})

export function useGuestGate(): GuestGateState {
  return useContext(GuestGateContext)
}

function readTime(key: string): number {
  try {
    return Number(sessionStorage.getItem(key) ?? 0) || 0
  } catch {
    return 0
  }
}

function writeTime(key: string, value: number) {
  try {
    sessionStorage.setItem(key, String(value))
  } catch {
    /* storage unavailable (private mode) — reminders just won't persist */
  }
}

export function GuestGateProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState<'action' | 'reminder'>('action')
  const openRef = useRef(false)
  openRef.current = open

  const isGuest = !loading && !user
  const onAuthPage = location.pathname === '/login' || location.pathname === '/signup'

  const show = useCallback((why: 'action' | 'reminder') => {
    setReason(why)
    setOpen(true)
  }, [])

  const close = useCallback(() => {
    setOpen(false)
    // Seeing/dismissing any prompt restarts the reminder clock.
    writeTime(SHOWN_KEY, Date.now())
  }, [])

  const requireAuth = useCallback(() => {
    if (user) return true
    if (loading) return false // session still resolving — don't prompt yet
    show('action')
    return false
  }, [user, loading, show])

  const promptLogin = useCallback(() => {
    if (!user) show('reminder')
  }, [user, show])

  // Periodic gentle reminder while browsing as a guest.
  useEffect(() => {
    if (!isGuest || onAuthPage) return
    if (!readTime(SINCE_KEY)) writeTime(SINCE_KEY, Date.now())
    const timer = setInterval(() => {
      if (openRef.current) return
      const now = Date.now()
      const lastShown = readTime(SHOWN_KEY)
      if (lastShown === 0) {
        if (now - readTime(SINCE_KEY) >= FIRST_REMINDER_MS) show('reminder')
      } else if (now - lastShown >= REMINDER_INTERVAL_MS) {
        show('reminder')
      }
    }, 10_000)
    return () => clearInterval(timer)
  }, [isGuest, onAuthPage, show])

  useEffect(() => {
    if (!open) return
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    // Capture + stopPropagation: Escape closes only this prompt, not
    // the sheet underneath it.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, close])

  // Never leave the prompt hanging over the auth pages or after a login.
  useEffect(() => {
    if (user || onAuthPage) setOpen(false)
  }, [user, onAuthPage])

  const from = location.pathname + location.search

  function go(path: '/login' | '/signup') {
    setOpen(false)
    writeTime(SHOWN_KEY, Date.now())
    navigate(path, { state: { from } })
  }

  return (
    <GuestGateContext.Provider value={{ requireAuth, promptLogin }}>
      {children}
      {open && isGuest && !onAuthPage && createPortal(
        <div
          className="overlay-fade fixed inset-0 z-[115] flex items-end justify-center bg-black/50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Log in to Rifav"
          onClick={(e) => { if (e.target === e.currentTarget) close() }}
        >
          {/* No .card class: its content-visibility containment can clip
              dialog contents (same root cause as ReportDialog). */}
          <div className="modal-pop relative w-full max-w-sm rounded-3xl border border-zinc-200/80 bg-white p-6 text-center shadow-soft dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              className="btn-ghost absolute right-2 top-2 h-11 w-11 !p-0"
              onClick={close}
              aria-label="Continue browsing without an account"
            >
              <X className="h-5 w-5" />
            </button>
            <img src="/icons/icon-192.png" alt="" className="mx-auto h-14 w-14 rounded-2xl" />
            <h2 className="mt-3 text-xl font-extrabold">
              {reason === 'reminder' ? 'Enjoying Rifav?' : 'Log in to continue'}
            </h2>
            <p className="mt-1 text-sm text-zinc-500">
              {reason === 'reminder'
                ? 'You are browsing as a guest. Create a free account to post, like, comment and message your people.'
                : 'You need a free Rifav account to do that. It only takes a moment — then you can jump right back in.'}
            </p>
            <div className="mt-5 space-y-2">
              <button type="button" className="btn-brand w-full" onClick={() => go('/login')}>
                Log in
              </button>
              <button
                type="button"
                className="btn-ghost w-full border border-zinc-300 dark:border-zinc-700"
                onClick={() => go('/signup')}
              >
                Sign up free
              </button>
              <button
                type="button"
                className="min-h-[44px] px-3 text-sm font-medium text-zinc-500 hover:underline"
                onClick={close}
              >
                Continue browsing
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </GuestGateContext.Provider>
  )
}
