import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import type { Profile } from '../types/database'
import { disablePush, ensurePushSubscription } from '../lib/push'
import { stopMusicPlayback } from '../lib/musicPlayback'

interface AuthState {
  user: User | null
  session: Session | null
  profile: Profile | null
  loading: boolean
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthState>({
  user: null,
  session: null,
  profile: null,
  loading: true,
  signOut: async () => undefined,
  refreshProfile: async () => undefined,
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const queryClient = useQueryClient()
  // Monotonic token: a profile fetch that resolves after sign-out (or
  // after a different account signed in) must not resurrect the old
  // profile — badges, presence and the avatar key off `profile`, so a
  // stale one showed the previous user as still signed in.
  const authSeq = useRef(0)
  const currentUserId = useRef<string | null>(null)

  async function loadProfile(userId: string, seq: number, attempt = 0) {
    try {
      const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).single()
      if (error) throw error
      if (authSeq.current !== seq || currentUserId.current !== userId) return
      setProfile((data as Profile | null) ?? null)
    } catch {
      if (authSeq.current !== seq || currentUserId.current !== userId) return
      // One retry: a transient failure used to leave a signed-in user
      // with no profile (broken avatar/composer) until reload.
      if (attempt < 1) {
        await new Promise((r) => setTimeout(r, 1200))
        if (authSeq.current === seq && currentUserId.current === userId) {
          await loadProfile(userId, seq, attempt + 1)
        }
        return
      }
      setProfile(null)
    }
  }

  useEffect(() => {
    let active = true

    async function applySession(next: Session | null, event?: string) {
      if (!active) return
      const seq = ++authSeq.current
      const nextUser = next?.user ?? null
      const userChanged = currentUserId.current !== (nextUser?.id ?? null)
      // Hourly token refresh for the same user: update the session only.
      // Reloading the profile + re-registering push every refresh caused
      // avatar flicker and needless writes.
      if (event === 'TOKEN_REFRESHED' && !userChanged && nextUser) {
        setSession(next)
        setUser(nextUser)
        setLoading(false)
        return
      }
      currentUserId.current = nextUser?.id ?? null
      setSession(next)
      setUser(nextUser)
      if (userChanged) {
        // Never let the previous account's cached queries (messages,
        // notifications, badges) leak into the next account/guest view.
        queryClient.clear()
        setProfile(null)
      }
      try {
        if (nextUser) {
          await loadProfile(nextUser.id, seq)
          if (authSeq.current === seq) void ensurePushSubscription(nextUser.id)
        }
      } finally {
        // Loading must always resolve — a failed session/profile fetch
        // used to leave login/signup stuck on the splash forever.
        if (active && authSeq.current === seq) setLoading(false)
      }
    }

    supabase.auth.getSession()
      .then(({ data }) => applySession(data.session))
      .catch(() => applySession(null))

    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      // Supabase warns against awaiting other Supabase calls inside this
      // callback (it can deadlock the auth lock); defer to a macrotask.
      window.setTimeout(() => { void applySession(next, event) }, 0)
    })
    return () => {
      active = false
      authSeq.current += 1
      listener.subscription.unsubscribe()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function signOut() {
    stopMusicPlayback()
    // This device must stop receiving the previous account's pushes
    // (shared phones). Best-effort + time-boxed so sign-out never hangs;
    // signing back in re-registers automatically.
    if (currentUserId.current) {
      const uid = currentUserId.current
      await Promise.race([
        disablePush(uid).catch(() => false),
        new Promise((r) => setTimeout(r, 2500)),
      ])
    }
    const { error } = await supabase.auth.signOut()
    if (error) {
      // Local sign-out as a fallback so the UI never sits half-signed-in
      // (user set, profile gone: no avatar, no Log in button either).
      await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
    }
    authSeq.current += 1
    currentUserId.current = null
    setProfile(null)
    setUser(null)
    setSession(null)
    queryClient.clear()
  }

  async function refreshProfile() {
    if (user) await loadProfile(user.id, authSeq.current)
  }

  return (
    <AuthContext.Provider value={{ user, session, profile, loading, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthState {
  return useContext(AuthContext)
}
