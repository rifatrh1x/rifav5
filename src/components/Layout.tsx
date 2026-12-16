import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell, Bookmark, Clapperboard, Compass, Hash, Home, LogIn, LogOut, MessageCircle, Moon, Phone, Search, Settings, ShieldCheck, Sparkles, Sun, TrendingUp, UserPlus, Users,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { installSoundUnlock, playPopSound } from '../lib/sound'
import { startPresence, stopPresence } from '../lib/presence'
import { useAuth } from '../context/AuthContext'
import { useCall } from '../context/CallContext'
import Avatar from './Avatar'
import { extractHashtags } from '../lib/hashtags'

type Theme = 'light' | 'dark' | 'system'

function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
}

const THEME_EVENT = 'rifav-theme-change'
function storedTheme(): Theme {
  try {
    const v = localStorage.getItem('rifav-theme')
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system'
  } catch { return 'system' }
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(storedTheme)
  // Layout and Settings each mount useTheme; keep them in sync instead
  // of each holding its own copy (changing theme in Settings left the
  // sidebar label stale, and vice versa).
  const setTheme = (t: Theme) => {
    setThemeState(t)
    try { localStorage.setItem('rifav-theme', t) } catch { /* private mode */ }
    applyTheme(t)
    window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: t }))
  }
  useEffect(() => {
    applyTheme(theme)
    const onChange = (e: Event) => {
      const t = (e as CustomEvent<Theme>).detail
      if (t && t !== theme) setThemeState(t)
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onOsChange = () => { if (storedTheme() === 'system') applyTheme('system') }
    window.addEventListener(THEME_EVENT, onChange)
    mq.addEventListener?.('change', onOsChange)
    return () => {
      window.removeEventListener(THEME_EVENT, onChange)
      mq.removeEventListener?.('change', onOsChange)
    }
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


/**
 * Desktop right rail (xl only): pages are a readable max-w-2xl column,
 * which left a ~300px empty column beside them inside the 7xl shell.
 * The rail fills it with trending hashtags + shortcuts, Facebook-style.
 * Not shown on Home (Feed has its own suggestions rail), Messages /
 * Groups / Reels / Milr (full-width or own layout), or Admin (wide).
 * Only mounted at xl widths so phones never pay for its query.
 */
function RightRail({ pathname }: { pathname: string }) {
  const [isXl, setIsXl] = useState(() => window.matchMedia('(min-width: 1280px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1280px)')
    const onChange = () => setIsXl(mq.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])
  const showTrending = !/^\/(trending|tag|discover|search)/.test(pathname)
  const { data: tags } = useQuery({
    queryKey: ['trending-tags'],
    enabled: isXl && showTrending,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('posts')
        .select('content, published_at')
        .eq('visibility', 'public')
        .neq('kind', 'repost')
        .is('group_id', null)
        .lte('published_at', new Date().toISOString())
        .order('published_at', { ascending: false })
        .limit(300)
      if (error) throw error
      const stats = new Map<string, { tag: string; count: number; latest: string }>()
      for (const row of (data ?? []) as { content: string; published_at: string }[]) {
        for (const tag of extractHashtags(row.content ?? '')) {
          const cur = stats.get(tag)
          if (cur) { cur.count += 1; if (row.published_at > cur.latest) cur.latest = row.published_at }
          else stats.set(tag, { tag, count: 1, latest: row.published_at })
        }
      }
      return [...stats.values()]
        .sort((a, b) => b.count - a.count || b.latest.localeCompare(a.latest))
        .slice(0, 5)
    },
  })
  if (!isXl) return null
  const shortcutCls = 'flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-medium text-zinc-600 transition hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800'
  return (
    <aside className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-72 shrink-0 overflow-y-auto overscroll-contain py-3 pr-5 xl:block" aria-label="Trending and shortcuts">
      <div className="space-y-3">
        {showTrending && tags && tags.length > 0 && (
          <section className="card p-4" aria-label="Trending hashtags">
            <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-zinc-500">
              <TrendingUp className="h-4 w-4 text-brand-pink" /> Trending now
            </h2>
            <ul className="space-y-1">
              {tags.map((t) => (
                <li key={t.tag}>
                  <Link to={`/tag/${encodeURIComponent(t.tag)}`} className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm transition hover:bg-zinc-100 dark:hover:bg-zinc-800">
                    <Hash className="h-4 w-4 shrink-0 text-brand-pink" />
                    <span className="min-w-0 flex-1 truncate font-medium">{t.tag}</span>
                    <span className="shrink-0 text-xs text-zinc-500">{t.count.toLocaleString()} {t.count === 1 ? 'post' : 'posts'}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <Link to="/trending" className="mt-1 block px-2 text-sm font-medium text-brand-violet hover:underline">See all trending</Link>
          </section>
        )}
        <section className="card bg-brand-gradient-soft p-4" aria-label="Milr AI">
          <h2 className="flex items-center gap-1.5 font-semibold"><Sparkles className="h-4 w-4 text-[#ff6402]" /> Ask Milr</h2>
          <p className="mt-1 text-sm text-zinc-500">Rifav's own AI — ask anything, or say it and Milr does it.</p>
          <Link to="/milr" className="btn-brand mt-3 !px-4 !py-2 text-sm">Chat with Milr</Link>
        </section>
        <nav className="card p-2" aria-label="Shortcuts">
          <Link to="/reels" className={shortcutCls}><Clapperboard className="h-5 w-5 text-brand-pink" /> Watch Reels</Link>
          <Link to="/groups" className={shortcutCls}><Users className="h-5 w-5 text-brand-violet" /> Find a group</Link>
          <Link to="/invite" className={shortcutCls}><UserPlus className="h-5 w-5 text-brand-orange" /> Invite friends</Link>
          <Link to="/bookmarks" className={shortcutCls}><Bookmark className="h-5 w-5 text-brand-orange" /> Your bookmarks</Link>
        </nav>
        <p className="px-2 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
          <Link to="/privacy" className="hover:underline">Privacy</Link>{' · '}
          <Link to="/terms" className="hover:underline">Terms</Link>{' · '}
          <Link to="/guidelines" className="hover:underline">Guidelines</Link>{' · '}
          <Link to="/copyright" className="hover:underline">Copyright</Link>
          <br />Rifav — free &amp; friendly, for everyone.
        </p>
      </div>
    </aside>
  )
}

export default function Layout({ children }: { children: ReactNode }) {
  const { user, profile, signOut } = useAuth()
  const { phase: callPhase } = useCall()
  const incomingCall = callPhase === 'incoming'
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
      const { count, error } = await supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', profile!.id)
        .eq('is_read', false)
      if (error) throw error
      return count ?? 0
    },
  })


  // Unread messages badge (Messenger-style count on Messages nav).
  const { data: unreadMessages = 0 } = useQuery({
    queryKey: ['unread-messages', profile?.id],
    enabled: !!profile,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data: memberships, error: memberErr } = await supabase
        .from('conversation_members')
        .select('conversation_id, last_read_at')
        .eq('user_id', profile!.id)
        .limit(100)
      if (memberErr) throw memberErr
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
      const { count, error } = await supabase
        .from('calls')
        .select('id', { count: 'exact', head: true })
        .eq('callee_id', profile!.id)
        .in('status', ['missed', 'cancelled'])
        .gt('created_at', seen)
      if (error) throw error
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
    return () => stopPresence()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id])

  // Live badge updates while the app is open + pop sound on arrival.
  useEffect(() => {
    if (!profile) return
    const channel = supabase
      .channel(`layout-badges-${profile.id}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${profile.id}` },
        (payload) => {
          void queryClient.invalidateQueries({ queryKey: ['unread-notifications'] })
          const row = payload.new as { actor_id?: string | null }
          if (payload.eventType !== 'INSERT') return
          // Pop only while the app is visible (push handles the rest)
          // and never for my own actions.
          if (!document.hidden && row.actor_id !== profile.id) playPopSound()
        })
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'messages' },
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
    `flex min-h-[44px] items-center gap-3 rounded-2xl px-4 py-2.5 font-medium transition ${
      isActive
        ? 'bg-brand-gradient-soft text-zinc-900 dark:text-white'
        : 'text-zinc-600 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800'
    }`

  return (
    <div className="min-h-screen w-full">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-[200] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:font-semibold focus:text-zinc-900 focus:shadow-soft dark:focus:bg-zinc-900 dark:focus:text-white"
      >
        Skip to content
      </a>
      {/* Sticky top header (Facebook-style): logo + search, always one tap away */}
      <header className="glass sticky top-0 z-50 border-b border-zinc-200/80 pt-[env(safe-area-inset-top)] dark:border-zinc-800">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-2 px-3 sm:gap-3 sm:px-5">
          <Link to="/" className="flex min-h-[44px] shrink-0 items-center gap-2" aria-label="Rifav home">
            <img src="/icons/icon-192.png" alt="" className="h-9 w-9 rounded-xl" />
            <span className="wordmark hidden text-[26px] leading-none min-[380px]:block">Rifav</span>
          </Link>
          {/* Compact search pinned to one side (item 2): an icon button on
              phones, a small pill from sm up — never full-width. */}
          <div className="flex-1" />
          <Link
            to="/search"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-600 transition active:scale-95 dark:bg-zinc-800 dark:text-zinc-300 sm:hidden"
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
              className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-600 transition active:scale-95 dark:bg-zinc-800 dark:text-zinc-300 md:hidden"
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
              `flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-bold text-white shadow-soft transition active:scale-95 ${
                isActive ? 'bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] ring-2 ring-[#ff6402]/40' : 'bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] hover:opacity-95'
              }`
            }
            aria-label="Chat with Milr, Rifav's AI"
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="hidden min-[440px]:inline">Milr</span>
          </NavLink>
          {profile ? (
            <Link to={`/profile/${profile.username}`} className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center" aria-label="Your profile">
              <Avatar profile={profile} size="sm" />
            </Link>
          ) : user ? (
            <span className="skeleton h-9 w-9 shrink-0 !rounded-full" aria-label="Loading your profile" />
          ) : (
            <Link to="/login" className="btn-brand shrink-0 !px-3 !py-2 text-sm sm:!px-4">Log in</Link>
          )}
        </div>
      </header>

    <div className="mx-auto flex w-full max-w-7xl">
      {/* Desktop / tablet sidebar */}
      <aside className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-64 shrink-0 flex-col gap-1 overflow-y-auto overscroll-contain border-r border-zinc-200/70 p-4 dark:border-zinc-800 md:flex">
        <Link to="/" className="mb-4 flex items-center gap-2 px-2" aria-label="Rifav home">
          <img src="/icons/icon-192.png" alt="" className="h-9 w-9 rounded-xl" />
          <span className="wordmark text-[26px] leading-none">Rifav</span>
        </Link>
        <nav className="flex shrink-0 flex-col gap-1" aria-label="Main">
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
        <div className="mt-auto flex shrink-0 flex-col gap-2 pt-2">
          {/* Fills the empty middle of the sidebar on tall screens only;
              hidden when the viewport is short so nav never squeezes. */}
          <div className="card mb-1 hidden bg-brand-gradient-soft p-4 [@media(min-height:920px)]:block">
            <p className="flex items-center gap-1.5 font-semibold"><UserPlus className="h-4 w-4 text-brand-pink" /> Invite friends</p>
            <p className="mt-1 text-sm text-zinc-500">Rifav is better with your people here.</p>
            <Link to="/invite" className="btn-brand mt-3 !px-4 !py-2 text-sm">Get my invite link</Link>
          </div>
          <button
            type="button"
            className="btn-ghost justify-start"
            onClick={() => setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark')}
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
              <button type="button" className="btn-ghost min-w-[44px] !px-2" onClick={() => void signOut()} aria-label="Log out">
                <LogOut className="h-5 w-5" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main column */}
      <main id="main-content" tabIndex={-1} className={`min-w-0 flex-1 px-2.5 pt-3 outline-none sm:px-5 md:pb-8 ${location.pathname === '/reels' ? 'pb-0' : 'pb-[calc(4.5rem+env(safe-area-inset-bottom))]'}`}>
        {/* Keyed by route so each page gently fades/slides in on mount. */}
        <div key={location.pathname} className="page-enter">{children}</div>
      </main>

      {!['/', '/reels', '/milr', '/admin'].includes(location.pathname)
        && !location.pathname.startsWith('/messages') && (
        <RightRail pathname={location.pathname} />
      )}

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
            aria-label={to === '/messages' && messagesBadge > 0
              ? `Messages, ${unreadMessages} unread${missedCalls ? `, ${missedCalls} missed calls` : ''}${incomingCall ? ', incoming call' : ''}`
              : undefined}
            className={({ isActive }) =>
              `relative flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 py-2 text-[11px] font-medium ${
                isActive ? 'text-brand-pink' : 'text-zinc-500 dark:text-zinc-400'
              }`
            }
          >
            <Icon className="h-6 w-6 shrink-0" />
            <span className="max-w-full truncate">{label}</span>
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
            className="flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 py-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
          >
            <Avatar profile={profile} size="xs" />
            <span className="max-w-full truncate">You</span>
          </Link>
        ) : user ? (
          <span className="flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 py-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400" aria-label="Loading your profile">
            <span className="skeleton h-6 w-6 !rounded-full" />
            <span className="max-w-full truncate">You</span>
          </span>
        ) : (
            <Link
              to="/login"
              className="flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 py-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
            >
              <LogIn className="h-6 w-6 shrink-0" />
              <span className="max-w-full truncate">Log in</span>
            </Link>
        )}
      </nav>
    </div>
    </div>
  )
}
