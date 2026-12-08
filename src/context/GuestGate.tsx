import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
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
    show('action')
    return false
  }, [user, show])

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
      {open && isGuest && !onAuthPage && (
        <div
          className="overlay-fade fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Log in to Rifav"
        >
          <div className="card modal-pop relative w-full max-w-sm p-6 text-center">
            <button
              type="button"
              className="btn-ghost absolute right-2 top-2 !px-2"
              onClick={close}
              aria-label="Continue browsing without an account"
            >
              <X className="h-5 w-5" />
            </button>
            <img src="/logo.png" alt="" className="mx-auto h-14 w-14 rounded-2xl" />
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
                className="text-sm font-medium text-zinc-500 hover:underline"
                onClick={close}
              >
                Continue browsing
              </button>
            </div>
          </div>
        </div>
      )}
    </GuestGateContext.Provider>
  )
}
