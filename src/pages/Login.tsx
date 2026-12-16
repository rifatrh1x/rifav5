import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import GoogleSignIn from '../components/GoogleSignIn'
import { safeReturnPath } from '../lib/text'

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  // Guests who were prompted to log in mid-browse come back to where they were.
  const rawFrom = (location.state as { from?: string } | null)?.from
  const from = safeReturnPath(rawFrom)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)
  const hashError = (() => {
    try {
      const params = new URLSearchParams(location.hash.replace(/^#/, ''))
      const desc = params.get('error_description')
      return desc ? desc.replace(/\+/g, ' ') : null
    } catch { return null }
  })()

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    setBusy(false)
    if (err) setError(err.message)
    else navigate(from, { replace: true })
  }

  async function forgot() {
    if (resetBusy) return
    if (!email.trim()) { setError('Enter your email first, then tap “Forgot password”.'); return }
    setError(null)
    setNotice(null)
    setResetBusy(true)
    try {
      const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/settings`,
      })
      if (err) setError(err.message)
      else setNotice('Password reset email sent. Check your inbox.')
    } finally {
      setResetBusy(false)
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-brand-gradient-soft px-3 py-4 sm:px-4 sm:py-6">
      <div className="card w-full min-w-0 max-w-md p-5 sm:p-8">
        <div className="mb-6 text-center">
          <img src="/icons/icon-192.png" alt="Rifav logo" className="mx-auto h-14 w-14 rounded-2xl" />
          <h1 className="text-gradient mt-3 text-3xl font-extrabold">Welcome back</h1>
          <p className="mt-1 text-sm text-zinc-500">Log in to Rifav and catch up with your people.</p>
        </div>
        <form onSubmit={onSubmit} className="space-y-3">
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="login-email">Email</label>
            <input id="login-email" type="email" required className="input" value={email}
              onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="login-password">Password</label>
            <input id="login-password" type="password" required className="input" value={password}
              onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="••••••••" />
          </div>
          {(error || hashError) && <p role="alert" className="break-words text-sm text-red-500">{error ?? hashError}</p>}
          {notice && <p role="status" className="text-sm text-emerald-600">{notice}</p>}
          <button type="submit" className="btn-brand w-full" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        </form>
        <div className="my-4 flex items-center gap-3 text-xs text-zinc-400"><span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-700" />or<span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-700" /></div>
        <GoogleSignIn redirectTo={from} onError={setError} onSuccess={() => navigate(from, { replace: true })} />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 text-sm">
          <button type="button" disabled={resetBusy} className="min-h-[44px] font-medium text-brand-pink hover:underline disabled:opacity-50" onClick={() => void forgot()}>
            {resetBusy ? 'Sending…' : 'Forgot password?'}
          </button>
          <p className="text-zinc-500">
            New here?{' '}
            <Link to="/signup" state={{ from }} className="font-semibold text-brand-violet hover:underline">Sign up free</Link>
          </p>
        </div>
        <p className="mt-4 text-center text-sm">
          <Link to="/" className="font-medium text-zinc-500 hover:underline">← Continue browsing as a guest</Link>
        </p>
        <p className="mt-4 text-center text-xs text-zinc-500 dark:text-zinc-400">New to Rifav? Continuing with Google creates an account — you confirm you're 13+ and agree to the terms below.</p>
        <p className="mt-3 text-center text-xs text-zinc-500 dark:text-zinc-400">
          <Link to="/privacy" className="hover:underline">Privacy Policy</Link>
          {' · '}
          <Link to="/terms" className="hover:underline">Terms of Service</Link>
          {' · '}
          <Link to="/guidelines" className="hover:underline">Community Guidelines</Link>
        </p>
      </div>
    </main>
  )
}
