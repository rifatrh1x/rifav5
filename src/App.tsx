import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import { GuestGateProvider } from './context/GuestGate'
import { CallProvider } from './context/CallContext'
import CallOverlay from './components/CallOverlay'
import Layout from './components/Layout'
import { safeReturnPath } from './lib/text'
import AutoScrollPill from './components/AutoScrollPill'
import { PageSkeleton } from './components/Skeletons'

const Login = lazy(() => import('./pages/Login'))
const Signup = lazy(() => import('./pages/Signup'))
const Feed = lazy(() => import('./pages/Feed'))
const Discover = lazy(() => import('./pages/Discover'))
const ProfilePage = lazy(() => import('./pages/Profile'))
const Messages = lazy(() => import('./pages/Messages'))
const Calls = lazy(() => import('./pages/Calls'))
const Groups = lazy(() => import('./pages/Groups'))
const Notifications = lazy(() => import('./pages/Notifications'))
const Search = lazy(() => import('./pages/Search'))
const Bookmarks = lazy(() => import('./pages/Bookmarks'))
const Settings = lazy(() => import('./pages/Settings'))
const Admin = lazy(() => import('./pages/Admin'))
const Reels = lazy(() => import('./pages/Reels'))
const Milr = lazy(() => import('./pages/Milr'))
const InvitePage = lazy(() => import('./pages/Invite').then((m) => ({ default: m.InvitePage })))
const JoinPage = lazy(() => import('./pages/Invite').then((m) => ({ default: m.JoinPage })))
const TrendingPage = lazy(() => import('./pages/Trending').then((m) => ({ default: m.TrendingPage })))
const TagPage = lazy(() => import('./pages/Trending').then((m) => ({ default: m.TagPage })))
const PrivacyPolicy = lazy(() => import('./pages/Legal').then((m) => ({ default: m.PrivacyPolicy })))
const TermsOfService = lazy(() => import('./pages/Legal').then((m) => ({ default: m.TermsOfService })))
const CommunityGuidelines = lazy(() => import('./pages/Legal').then((m) => ({ default: m.CommunityGuidelines })))
const DeleteAccountPage = lazy(() => import('./pages/Legal').then((m) => ({ default: m.DeleteAccountPage })))
const CopyrightPage = lazy(() => import('./pages/Legal').then((m) => ({ default: m.CopyrightPage })))


/**
 * Chunk-load / render error boundary. After a deploy, a tab holding the
 * previous precached shell can request a lazy chunk that no longer
 * exists; without a boundary that blanked the whole app (Groups white
 * page, 2026-12-14). Auto-reload once for chunk errors, else show a
 * friendly retry — never a white page.
 */
class PageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) {
    const chunkError = /loading chunk|dynamically imported module|importing a module script failed|failed to fetch/i.test(error?.message ?? '')
      || error?.name === 'ChunkLoadError'
    if (chunkError && !sessionStorage.getItem('rifav_chunk_reload')) {
      sessionStorage.setItem('rifav_chunk_reload', '1')
      window.location.reload()
    }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="card mx-auto mt-4 max-w-md p-6 sm:p-8 text-center">
        <p className="text-lg font-extrabold">This page could not load</p>
        <p className="mt-1 text-sm text-zinc-500">A new version of Rifav may have just arrived. Reload to get it.</p>
        <button type="button" className="btn-brand mt-5 w-full"
          onClick={() => { sessionStorage.removeItem('rifav_chunk_reload'); window.location.reload() }}>
          Reload Rifav
        </button>
      </div>
    )
  }
}

/** Mounts only once the lazy page inside the same Suspense has actually
 *  resolved and rendered — clears the one-shot chunk-reload guard so a
 *  later deploy can auto-reload again, without risking a reload loop
 *  while the chunk is still failing. */
function ChunkGuardReset() {
  useEffect(() => { sessionStorage.removeItem('rifav_chunk_reload') }, [])
  return null
}

/**
 * Lazy page inside the mounted Layout: error boundary + Suspense with an
 * in-shell skeleton, keyed by pathname so a failed page's error state
 * never sticks when navigating to another route.
 * (Regression 2026-12-14: this component accidentally rendered ITSELF
 * instead of <Suspense>, infinitely recursing — every shell page hung /
 * blanked on the new deploy, Groups first noticed via Milr command.)
 */
function SafeSuspense({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <PageErrorBoundary key={pathname}>
      <Suspense fallback={<PageSkeleton />}>
        <ChunkGuardReset />
        {children}
      </Suspense>
    </PageErrorBoundary>
  )
}

/**
 * Minimal premium splash (item 6) — only for the brief auth check on
 * login/signup routes. Public/account pages never block on it: they
 * render the Layout shell with a skeleton while auth resolves, so the
 * app feels instant instead of staring at a full-screen gradient.
 */
function Splash() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-white dark:bg-zinc-950" role="status" aria-label="Loading Rifav">
      <div className="splash-in flex flex-col items-center">
        <img src="/icons/icon-192.png" alt="" className="h-[72px] w-[72px] rounded-[22px] shadow-soft" />
        <p className="wordmark mt-4 text-3xl leading-none">Rifav</p>
        <div className="mt-6 h-1 w-24 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800" aria-hidden>
          <div className="splash-bar h-full w-1/3 rounded-full bg-gradient-to-r from-[#ff6402] to-[#f43f5e]" />
        </div>
      </div>
    </div>
  )
}

/** Light in-shell fallback while auth resolves — header/nav stay put. */
function ShellSkeleton() {
  return (
    <Layout>
      <PageSkeleton />
    </Layout>
  )
}

/** Pages anyone may browse — guests included. Content-level write actions
 *  are gated inside the pages/components themselves. */
function PublicShell({ children }: { children: ReactNode }) {
  const { loading } = useAuth()
  if (loading) return <ShellSkeleton />
  // Inner Suspense: a lazy page chunk loads inside the mounted Layout, so
  // the header/nav stay put and only the content area shows a skeleton.
  return (
    <Layout>
      <SafeSuspense>{children}</SafeSuspense>
    </Layout>
  )
}

function LoginGatePanel() {
  const location = useLocation()
  const navigate = useNavigate()
  const from = location.pathname + location.search
  return (
    <div className="card mx-auto mt-[6dvh] max-w-md p-6 text-center sm:p-8">
      <img src="/icons/icon-192.png" alt="" className="mx-auto h-14 w-14 rounded-2xl" />
      <h1 className="mt-3 text-xl font-extrabold">Log in to see this page</h1>
      <p className="mt-1 text-sm text-zinc-500">
        Messages, notifications, bookmarks and settings live inside your account.
        Log in to open them — or keep browsing the public feed as a guest.
      </p>
      <div className="mt-5 space-y-2">
        <button type="button" className="btn-brand w-full" onClick={() => navigate('/login', { state: { from } })}>
          Log in
        </button>
        <button
          type="button"
          className="btn-ghost w-full border border-zinc-300 dark:border-zinc-700"
          onClick={() => navigate('/signup', { state: { from } })}
        >
          Sign up free
        </button>
        <Link to="/" className="block pt-1 text-sm font-medium text-zinc-500 hover:underline">
          Continue browsing
        </Link>
      </div>
    </div>
  )
}

/** Pages that inherently need an account. Guests see the login gate in
 *  place of the content instead of being bounced to /login. */
function AccountOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  if (loading) return <ShellSkeleton />
  if (!user) {
    return (
      <Layout>
        <LoginGatePanel />
      </Layout>
    )
  }
  return (
    <Layout>
      <SafeSuspense>{children}</SafeSuspense>
    </Layout>
  )
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <Splash />
  if (user) {
    const from = (location.state as { from?: string } | null)?.from
    return <Navigate to={safeReturnPath(from)} replace />
  }
  return <>{children}</>
}

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Rifav — Share your vibe',
  '/login': 'Log in · Rifav',
  '/signup': 'Join Rifav',
  '/discover': 'Discover · Rifav',
  '/reels': 'Reels · Rifav',
  '/milr': 'Milr AI · Rifav',
  '/trending': 'Trending · Rifav',
  '/join': 'Join Rifav',
  '/invite': 'Invite friends · Rifav',
  '/messages': 'Messages · Rifav',
  '/calls': 'Calls · Rifav',
  '/groups': 'Groups · Rifav',
  '/notifications': 'Notifications · Rifav',
  '/search': 'Search · Rifav',
  '/bookmarks': 'Bookmarks · Rifav',
  '/settings': 'Settings · Rifav',
  '/admin': 'Moderation · Rifav',
  '/privacy': 'Privacy Policy · Rifav',
  '/terms': 'Terms of Service · Rifav',
  '/guidelines': 'Community Guidelines · Rifav',
  '/delete-account': 'Delete your account · Rifav',
  '/copyright': 'Copyright & takedown · Rifav',
}

/** Every route gets its own document title (screen-reader page
 *  identification, browser history/tabs, share sheets) instead of the
 *  static index.html title on all routes. */
function RouteTitle() {
  const { pathname } = useLocation()
  useEffect(() => {
    const profile = pathname.match(/^\/profile\/([^/]+)/)
    const tag = pathname.match(/^\/tag\/([^/]+)/)
    document.title = ROUTE_TITLES[pathname]
      ?? (pathname.startsWith('/messages/') ? 'Messages · Rifav'
        : profile ? `@${decodeURIComponent(profile[1])} · Rifav`
        : tag ? `#${decodeURIComponent(tag[1])} · Rifav`
        : 'Page not found · Rifav')
  }, [pathname])
  return null
}

export default function App() {
  return (
    <GuestGateProvider>
      <RouteTitle />
      <CallProvider>
      <PageErrorBoundary>
      <Suspense fallback={<div className="mx-auto w-full max-w-2xl px-3 pt-4"><PageSkeleton /></div>}>
        <Routes>
          <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
          <Route path="/signup" element={<GuestOnly><Signup /></GuestOnly>} />
          <Route path="/" element={<PublicShell><Feed /></PublicShell>} />
          <Route path="/discover" element={<PublicShell><Discover /></PublicShell>} />
          <Route path="/reels" element={<PublicShell><Reels /></PublicShell>} />
          <Route path="/milr" element={<PublicShell><Milr /></PublicShell>} />
          <Route path="/trending" element={<PublicShell><TrendingPage /></PublicShell>} />
          <Route path="/tag/:tag" element={<PublicShell><TagPage /></PublicShell>} />
          <Route path="/join" element={<PublicShell><JoinPage /></PublicShell>} />
          <Route path="/invite" element={<AccountOnly><InvitePage /></AccountOnly>} />
          <Route path="/profile/:username" element={<PublicShell><ProfilePage /></PublicShell>} />
          <Route path="/messages" element={<AccountOnly><Messages /></AccountOnly>} />
          <Route path="/messages/:conversationId" element={<AccountOnly><Messages /></AccountOnly>} />
          <Route path="/calls" element={<AccountOnly><Calls /></AccountOnly>} />
          <Route path="/groups" element={<PublicShell><Groups /></PublicShell>} />
          <Route path="/notifications" element={<AccountOnly><Notifications /></AccountOnly>} />
          <Route path="/search" element={<PublicShell><Search /></PublicShell>} />
          <Route path="/bookmarks" element={<AccountOnly><Bookmarks /></AccountOnly>} />
          <Route path="/settings" element={<AccountOnly><Settings /></AccountOnly>} />
          <Route path="/admin" element={<AccountOnly><Admin /></AccountOnly>} />
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="/terms" element={<TermsOfService />} />
          <Route path="/guidelines" element={<CommunityGuidelines />} />
          <Route path="/delete-account" element={<DeleteAccountPage />} />
          <Route path="/copyright" element={<CopyrightPage />} />
          <Route path="*" element={(
            <PublicShell>
              <div className="card mx-auto mt-4 max-w-md p-6 sm:p-8 text-center">
                <p className="text-lg font-extrabold">Page not found</p>
                <p className="mt-1 text-sm text-zinc-500">That link may be old or mistyped.</p>
                <Link to="/" className="btn-brand mt-5 w-full">Back to Rifav home</Link>
              </div>
            </PublicShell>
          )} />
        </Routes>
      </Suspense>
      </PageErrorBoundary>
      <AutoScrollPill />
      <CallOverlay />
      </CallProvider>
    </GuestGateProvider>
  )
}
