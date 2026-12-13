import { lazy, Suspense, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import { GuestGateProvider } from './context/GuestGate'
import Layout from './components/Layout'
import { PageSkeleton } from './components/Skeletons'

const Login = lazy(() => import('./pages/Login'))
const Signup = lazy(() => import('./pages/Signup'))
const Feed = lazy(() => import('./pages/Feed'))
const Discover = lazy(() => import('./pages/Discover'))
const ProfilePage = lazy(() => import('./pages/Profile'))
const Messages = lazy(() => import('./pages/Messages'))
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

function Splash() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-brand-gradient">
      <img src="/logo.png" alt="Rifav" className="h-20 w-20 rounded-3xl shadow-soft" />
      <p className="text-xl font-bold text-white">Rifav</p>
      <p className="text-sm text-white/80">Loading your vibe…</p>
    </div>
  )
}

/** Pages anyone may browse — guests included. Content-level write actions
 *  are gated inside the pages/components themselves. */
function PublicShell({ children }: { children: ReactNode }) {
  const { loading } = useAuth()
  if (loading) return <Splash />
  // Inner Suspense: a lazy page chunk loads inside the mounted Layout, so
  // the header/nav stay put and only the content area shows a skeleton.
  return (
    <Layout>
      <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
    </Layout>
  )
}

function LoginGatePanel() {
  const location = useLocation()
  const navigate = useNavigate()
  const from = location.pathname + location.search
  return (
    <div className="card mx-auto max-w-md p-8 text-center">
      <img src="/logo.png" alt="" className="mx-auto h-14 w-14 rounded-2xl" />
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
  if (loading) return <Splash />
  if (!user) {
    return (
      <Layout>
        <LoginGatePanel />
      </Layout>
    )
  }
  return (
    <Layout>
      <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
    </Layout>
  )
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <Splash />
  if (user) {
    const from = (location.state as { from?: string } | null)?.from
    const target = from && from !== '/login' && from !== '/signup' ? from : '/'
    return <Navigate to={target} replace />
  }
  return <>{children}</>
}

export default function App() {
  return (
    <GuestGateProvider>
      <Suspense fallback={<Splash />}>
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
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </GuestGateProvider>
  )
}
