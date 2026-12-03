import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  // Guests who were prompted to log in mid-browse come back to where they were.
  const rawFrom = (location.state as { from?: string } | null)?.from
  const from = rawFrom && rawFrom.startsWith('/') && rawFrom !== '/login' && rawFrom !== '/signup' ? rawFrom : '/'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error: err } = await supabase.auth.signInWithPassword({ email, password })
    setBusy(false)
    if (err) setError(err.message)
    else navigate(from, { replace: true })
  }

  async function google() {
    setError(null)
    const { error: err } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}${from}` },
    })
    if (err) setError(err.message)
  }

  async function forgot() {
    if (!email) { setError('Enter your email first, then tap “Forgot password”.'); return }
    setError(null)
    const { error: err } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/settings`,
    })
    if (err) setError(err.message)
    else setNotice('Password reset email sent. Check your inbox.')
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-brand-gradient-soft px-4 py-10">
      <div className="card w-full max-w-md p-8">
        <div className="mb-6 text-center">
          <img src="/logo.png" alt="Rifav logo" className="mx-auto h-14 w-14 rounded-2xl" />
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
          {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-600">{notice}</p>}
          <button type="submit" className="btn-brand w-full" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        </form>
        <button type="button" className="btn-ghost mt-2 w-full border border-zinc-300 dark:border-zinc-700" onClick={() => void google()}>
          Continue with Google
        </button>
        <div className="mt-4 flex items-center justify-between text-sm">
          <button type="button" className="font-medium text-brand-pink hover:underline" onClick={() => void forgot()}>
            Forgot password?
          </button>
          <p className="text-zinc-500">
            New here?{' '}
            <Link to="/signup" state={{ from }} className="font-semibold text-brand-violet hover:underline">Sign up free</Link>
          </p>
        </div>
        <p className="mt-4 text-center text-sm">
          <Link to="/" className="font-medium text-zinc-500 hover:underline">← Continue browsing as a guest</Link>
        </p>
        <p className="mt-6 text-center text-xs text-zinc-400">
          <Link to="/privacy" className="hover:underline">Privacy Policy</Link>
          {' · '}
          <Link to="/terms" className="hover:underline">Terms of Service</Link>
          {' · '}
          <Link to="/guidelines" className="hover:underline">Community Guidelines</Link>
        </p>
      </div>
    </div>
  )
}
