import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell, Bookmark, Clapperboard, Compass, Home, LogIn, LogOut, MessageCircle, Moon, Phone, Search, Settings, ShieldCheck, Sparkles, Sun, TrendingUp, UserPlus, Users,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { installSoundUnlock, playPopSound } from '../lib/sound'
import { startPresence, stopPresence } from '../lib/presence'
import { useAuth } from '../context/AuthContext'
import { useCall } from '../context/CallContext'
import { useGroupCall } from '../context/GroupCallContext'
import Avatar from './Avatar'

type Theme = 'light' | 'dark' | 'system'

function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('rifav-theme') as Theme) || 'system')
  useEffect(() => {
    localStorage.setItem('rifav-theme', theme)
    applyTheme(theme)
  }, [theme])
  return { theme, setTheme }
}

const NAV = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/discover', label: 'Discover', icon: Compass },
  { to: '/reels', label: 'Reels', icon: Clapperboard },
  { to: '/milr', label: 'Milr AI', icon: Sparkles },
  { to: '/search', label: 'Search', icon: Search },
  { to: '/messages', label: 'Messages', icon: MessageCircle },
  { to: '/calls', label: 'Calls', icon: Phone },
  { to: '/groups', label: 'Groups', icon: Users },
  { to: '/notifications', label: 'Notifications', icon: Bell },
  { to: '/bookmarks', label: 'Bookmarks', icon: Bookmark },
  { to: '/trending', label: 'Trending', icon: TrendingUp },
  { to: '/invite', label: 'Invite', icon: UserPlus },
  { to: '/settings', label: 'Settings', icon: Settings },
]

/** Mobile bottom bar (round 8): five slots + profile. Reels takes the
 *  slot Search used to have; Search stays one tap away from the top of
 *  the Discover page and in the desktop sidebar. */
const MOBILE_NAV = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/discover', label: 'Discover', icon: Compass },
  { to: '/reels', label: 'Reels', icon: Clapperboard },
  { to: '/messages', label: 'Messages', icon: MessageCircle },
  { to: '/groups', label: 'Groups', icon: Users },
]

export default function Layout({ children }: { children: ReactNode }) {
  const { user, profile, signOut } = useAuth()
  const { phase: callPhase } = useCall()
  const { phase: groupCallPhase } = useGroupCall()
  const incomingCall = callPhase === 'incoming' || groupCallPhase === 'incoming'
  const nav = profile?.is_admin
    ? [...NAV, { to: '/admin', label: 'Moderation', icon: ShieldCheck }]
    : NAV
  const { theme, setTheme } = useTheme()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [location.pathname])
  const [headerQuery, setHeaderQuery] = useState('')

  function submitHeaderSearch(e: FormEvent) {
    e.preventDefault()
    const q = headerQuery.trim()
    navigate(q ? `/search?q=${encodeURIComponent(q)}` : '/search')
  }

  const { data: unread = 0 } = useQuery({
    queryKey: ['unread-notifications', profile?.id],
    enabled: !!profile,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { count } = await supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', profile!.id)
        .eq('is_read', false)
      return count ?? 0
    },
  })


  // Unread messages badge (Messenger-style count on Messages nav).
  const { data: unreadMessages = 0 } = useQuery({
    queryKey: ['unread-messages', profile?.id],
    enabled: !!profile,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data: memberships } = await supabase
        .from('conversation_members')
        .select('conversation_id, last_read_at')
        .eq('user_id', profile!.id)
      const rows = (memberships ?? []) as { conversation_id: string; last_read_at: string }[]
      const counts = await Promise.all(rows.map(async (m) => {
        const { count } = await supabase
          .from('messages')
          .select('id', { count: 'exact', head: true })
          .eq('conversation_id', m.conversation_id)
          .neq('sender_id', profile!.id)
          .eq('is_deleted', false)
          .gt('created_at', m.last_read_at)
        return count ?? 0
      }))
      return counts.reduce((a, b) => a + b, 0)
    },
  })

  // Missed-call badge: incoming missed/cancelled calls since the Calls
  // page was last opened (timestamp kept per user on this device).
  const { data: missedCalls = 0 } = useQuery({
    queryKey: ['missed-calls', profile?.id],
    enabled: !!profile,
    refetchInterval: 30_000,
    queryFn: async () => {
      const key = `rifav-calls-seen-${profile!.id}`
      let seen = localStorage.getItem(key)
      if (!seen) {
        // First run: only surface the last day's missed calls.
        seen = new Date(Date.now() - 86400_000).toISOString()
        localStorage.setItem(key, seen)
      }
      const { count } = await supabase
        .from('calls')
        .select('id', { count: 'exact', head: true })
        .eq('callee_id', profile!.id)
        .in('status', ['missed', 'cancelled'])
        .gt('created_at', seen)
      return count ?? 0
    },
  })
  const callsBadge = missedCalls + (incomingCall ? 1 : 0)
  // Mobile has no Calls slot, so Messages carries messages + calls.
  const messagesBadge = unreadMessages + callsBadge

  // Messenger-style pop sound: unlock audio on first interaction.
  useEffect(() => { installSoundUnlock() }, [])

  // Online presence (powers "Active now" + delivered ticks in Messages).
  useEffect(() => {
    if (profile) startPresence(profile.id)
    else stopPresence()
  }, [profile?.id])

  // Live badge updates while the app is open + pop sound on arrival.
  useEffect(() => {
    if (!profile) return
    const channel = supabase
      .channel(`layout-badges-${profile.id}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${profile.id}` },
        (payload) => {
          void queryClient.invalidateQueries({ queryKey: ['unread-notifications'] })
          const row = payload.new as { actor_id?: string | null }
          // Pop only while the app is visible (push handles the rest)
          // and never for my own actions.
          if (!document.hidden && row.actor_id !== profile.id) playPopSound()
        })
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        () => { void queryClient.invalidateQueries({ queryKey: ['unread-messages'] }) })
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'conversation_members', filter: `user_id=eq.${profile.id}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['unread-messages'] }) })
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'calls', filter: `callee_id=eq.${profile.id}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['missed-calls'] }) })
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [profile?.id, queryClient])

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 rounded-2xl px-4 py-2.5 font-medium transition ${
      isActive
        ? 'bg-brand-gradient-soft text-zinc-900 dark:text-white'
        : 'text-zinc-600 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800'
    }`

  return (
    <div className="min-h-screen w-full">
      {/* Sticky top header (Facebook-style): logo + search, always one tap away */}
      <header className="glass sticky top-0 z-50 border-b border-zinc-200/80 pt-[env(safe-area-inset-top)] dark:border-zinc-800">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-3 px-3 sm:px-5">
          <Link to="/" className="flex shrink-0 items-center gap-2" aria-label="Rifav home">
            <img src="/logo.png" alt="" className="h-9 w-9 rounded-xl" />
            <span className="wordmark hidden text-[26px] leading-none min-[380px]:block">Rifav</span>
          </Link>
          {/* Compact search pinned to one side (item 2): an icon button on
              phones, a small pill from sm up — never full-width. */}
          <div className="flex-1" />
          <Link
            to="/search"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-600 transition active:scale-95 dark:bg-zinc-800 dark:text-zinc-300 sm:hidden"
            aria-label="Search Rifav"
          >
            <Search className="h-5 w-5" />
          </Link>
          <form onSubmit={submitHeaderSearch} className="hidden w-44 shrink-0 sm:block md:w-52 lg:w-60" role="search">
            <label className="sr-only" htmlFor="header-search">Search Rifav</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
              <input
                id="header-search"
                type="search"
                className="w-full rounded-full bg-zinc-100 py-2 pl-9 pr-3 text-sm outline-none transition placeholder:text-zinc-400 focus:ring-2 focus:ring-brand-pink/50 dark:bg-zinc-800"
                placeholder="Search"
                value={headerQuery}
                onChange={(e) => setHeaderQuery(e.target.value)}
              />
            </div>
          </form>
          {profile && (
            <Link
              to="/notifications"
              className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-600 transition active:scale-95 dark:bg-zinc-800 dark:text-zinc-300 md:hidden"
              aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
            >
              <Bell className="h-5 w-5" />
              {unread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-pink px-1 text-[10px] font-bold text-white">
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </Link>
          )}
          <NavLink
            to="/milr"
            className={({ isActive }) =>
              `flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-bold text-white shadow-soft transition active:scale-95 ${
                isActive ? 'bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] ring-2 ring-[#ff6402]/40' : 'bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] hover:opacity-95'
              }`
            }
            aria-label="Chat with Milr, Rifav's AI"
          >
            <Sparkles className="h-4 w-4" />
            Milr
          </NavLink>
          {profile ? (
            <Link to={`/profile/${profile.username}`} className="shrink-0" aria-label="Your profile">
              <Avatar profile={profile} size="sm" />
            </Link>
          ) : (
            <Link to="/login" className="btn-brand shrink-0 !px-4 !py-2 text-sm">Log in</Link>
          )}
        </div>
      </header>

    <div className="mx-auto flex w-full max-w-7xl">
      {/* Desktop / tablet sidebar */}
      <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-64 shrink-0 flex-col gap-1 border-r border-zinc-200/70 p-4 dark:border-zinc-800 md:flex">
        <Link to="/" className="mb-4 flex items-center gap-2 px-2" aria-label="Rifav home">
          <img src="/logo.png" alt="" className="h-9 w-9 rounded-xl" />
          <span className="wordmark text-[26px] leading-none">Rifav</span>
        </Link>
        <nav className="flex flex-col gap-1" aria-label="Main">
          {nav.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === '/'} className={linkCls}>
              <span className="relative">
                <Icon className="h-5 w-5" />
                {(() => {
                  const n = to === '/notifications' ? unread
                    : to === '/messages' ? unreadMessages
                    : to === '/calls' ? callsBadge : 0
                  return n > 0 ? (
                    <span className={`absolute -right-2 -top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-pink px-1 text-[10px] font-bold text-white ${to === '/calls' && incomingCall ? 'animate-pulse' : ''}`}>
                      {n > 99 ? '99+' : n}
                    </span>
                  ) : null
                })()}
              </span>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-2">
          <button
            type="button"
            className="btn-ghost justify-start"
            onClick={() => setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark')}
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
            Theme: {theme}
          </button>
          {!user && (
            <div className="flex flex-col gap-2">
              <p className="px-2 text-xs text-zinc-500">You are browsing as a guest.</p>
              <Link to="/login" className="btn-brand justify-center">Log in</Link>
              <Link to="/signup" className="btn-ghost justify-center border border-zinc-300 dark:border-zinc-700">
                Sign up free
              </Link>
            </div>
          )}
          {profile && (
            <div className="flex items-center gap-2 rounded-2xl p-2">
              <Link to={`/profile/${profile.username}`} className="flex min-w-0 flex-1 items-center gap-2">
                <Avatar profile={profile} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{profile.display_name}</span>
                  <span className="block truncate text-xs text-zinc-500">@{profile.username}</span>
                </span>
              </Link>
              <button type="button" className="btn-ghost !px-2" onClick={() => void signOut()} aria-label="Log out">
                <LogOut className="h-5 w-5" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main column */}
      <main className="min-w-0 flex-1 px-2.5 pb-20 pt-3 sm:px-5 md:pb-8">
        {/* Keyed by route so each page gently fades/slides in on mount. */}
        <div key={location.pathname} className="page-enter">{children}</div>
      </main>

      {/* Mobile bottom tab bar */}
      <nav
        className="glass fixed inset-x-0 bottom-0 z-40 flex items-stretch justify-around border-t border-zinc-200/80 pb-[env(safe-area-inset-bottom)] dark:border-zinc-800 md:hidden"
        aria-label="Mobile"
      >
        {MOBILE_NAV.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              `relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium ${
                isActive ? 'text-brand-pink' : 'text-zinc-500 dark:text-zinc-400'
              }`
            }
          >
            <Icon className="h-6 w-6" />
            {label}
            {to === '/messages' && messagesBadge > 0 && (
              <span
                aria-label={`${unreadMessages} unread messages${missedCalls ? `, ${missedCalls} missed calls` : ''}${incomingCall ? ', incoming call' : ''}`}
                className={`absolute right-1/2 top-0.5 flex h-[18px] min-w-[18px] translate-x-5 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white ring-2 ring-white dark:ring-zinc-900 ${incomingCall ? 'animate-pulse' : ''}`}
              >
                {messagesBadge > 99 ? '99+' : messagesBadge}
              </span>
            )}
          </NavLink>
        ))}
        {profile ? (
          <Link
            to={`/profile/${profile.username}`}
            className="flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium text-zinc-500 dark:text-zinc-400"
          >
            <Avatar profile={profile} size="xs" />
            You
          </Link>
        ) : (
          !user && (
            <Link
              to="/login"
              className="flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium text-zinc-500 dark:text-zinc-400"
            >
              <LogIn className="h-6 w-6" />
              Log in
            </Link>
          )
        )}
      </nav>
    </div>
    </div>
  )
}
