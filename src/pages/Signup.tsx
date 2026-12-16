import { useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import GoogleSignIn from '../components/GoogleSignIn'
import { safeReturnPath } from '../lib/text'

const INTERESTS = ['Music', 'Travel', 'Food', 'Sports', 'Tech', 'Art', 'Books', 'Gaming', 'Fashion', 'Nature', 'Movies', 'Fitness']

export default function Signup() {
  const navigate = useNavigate()
  const location = useLocation()
  // Guests who were prompted to sign up mid-browse come back to where they were.
  const rawFrom = (location.state as { from?: string } | null)?.from
  const from = safeReturnPath(rawFrom)
  const [step, setStep] = useState(1)
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [interests, setInterests] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [ageConfirmed, setAgeConfirmed] = useState(false)
  const [usernameState, setUsernameState] = useState<'idle' | 'checking' | 'free' | 'taken'>('idle')

  const usernameCheckSeq = useRef(0)
  async function checkUsername(raw: string): Promise<boolean> {
    const clean = raw.trim().toLowerCase()
    const seq = ++usernameCheckSeq.current
    if (!/^[a-z0-9_.]{3,24}$/.test(clean) || /^[._]|[._]$|\.\./.test(clean)) {
      setUsernameState('idle')
      return false
    }
    setUsernameState('checking')
    const { data, error: checkErr } = await supabase
      .from('profiles').select('id').eq('username', clean).maybeSingle()
    if (checkErr) {
      if (usernameCheckSeq.current === seq) setUsernameState('idle')
      return true // DB unique constraint is the backstop
    }
    if (usernameCheckSeq.current === seq) setUsernameState(data ? 'taken' : 'free')
    return !data
  }

  function toggleInterest(name: string) {
    setInterests((prev) => (prev.includes(name) ? prev.filter((i) => i !== name) : [...prev, name]))
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    const cleanUsername = username.trim().toLowerCase()
    if (!/^[a-z0-9_.]{3,24}$/.test(cleanUsername) || /^[._]|[._]$|\.\./.test(cleanUsername)) {
      setError('Username must be 3–24 characters: lowercase letters, numbers, dots or underscores, and cannot start or end with a dot/underscore.')
      return
    }
    if (displayName.trim().length > 60) { setError('Display name must be 60 characters or less.'); return }
    if (password.length < 6) { setError('Password must be at least 6 characters.'); return }
    if (!ageConfirmed) { setError('👆 Just tick "I\'m 13 or older" above, then tap Create again.'); return }
    setBusy(true)
    // One username = one person: check before creating the account so
    // nobody silently ends up with a different (suffixed) username.
    if (!(await checkUsername(cleanUsername))) {
      setBusy(false)
      setError(`@${cleanUsername} is already taken — try a different username.`)
      return
    }
    const { data, error: err } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: window.location.origin,
        data: { username: cleanUsername, display_name: displayName.trim() || cleanUsername },
      },
    })
    if (err) { setBusy(false); setError(err.message); return }

    // If email confirmation is off, a session exists right away: save interests as the bio seed.
    if (data.session && data.user) {
      await supabase.from('profiles').update({
        bio: interests.length ? `Into: ${interests.join(' · ')}` : '',
      }).eq('id', data.user.id)
      setBusy(false)
      navigate(from, { replace: true })
      return
    }
    setBusy(false)
    if (data.user && (data.user.identities?.length ?? 0) === 0) {
      setError('That email already has a Rifav account. Log in instead, or use “Forgot password” on the login page.')
      return
    }
    setNotice('Account created! Check your email to verify your address, then log in.')
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-brand-gradient-soft px-3 py-4 sm:px-4 sm:py-6">
      <div className="card w-full min-w-0 max-w-md p-5 sm:p-8">
        <div className="mb-6 text-center">
          <img src="/icons/icon-192.png" alt="Rifav logo" className="mx-auto h-14 w-14 rounded-2xl" />
          <h1 className="text-gradient mt-3 text-3xl font-extrabold">Join Rifav</h1>
          <p className="mt-1 text-sm text-zinc-500">Free forever. Your people, your vibe.</p>
        </div>

        {step === 1 && (
          <div>
            <GoogleSignIn redirectTo={from} onError={setError} onSuccess={() => navigate(from, { replace: true })} />
            <p className="mt-2 text-center text-xs text-zinc-500 dark:text-zinc-400">Fastest way in — one tap, no password.</p>
            <p className="mt-2 text-center text-xs text-zinc-500 dark:text-zinc-400">
              By continuing with Google you confirm you're 13+ and agree to Rifav's{' '}
              <Link to="/terms" className="font-medium text-brand-violet hover:underline">Terms</Link>,{' '}
              <Link to="/privacy" className="font-medium text-brand-violet hover:underline">Privacy Policy</Link> and{' '}
              <Link to="/guidelines" className="font-medium text-brand-violet hover:underline">Community Guidelines</Link>.
            </p>
            {error && <p role="alert" className="mt-2 text-center text-sm text-red-500">{error}</p>}
            <div className="my-5 flex items-center gap-3 text-xs text-zinc-400"><span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-700" />or sign up with email<span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-700" /></div>
            <p className="mb-3 text-sm font-medium">Pick a few interests (you can skip this):</p>
            <div className="flex flex-wrap gap-2">
              {INTERESTS.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={interests.includes(name)}
                  onClick={() => toggleInterest(name)}
                  className={`min-h-[44px] rounded-full px-4 py-2 text-sm font-medium transition ${
                    interests.includes(name)
                      ? 'bg-brand-gradient text-white'
                      : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>
            <button type="button" className="btn-brand mt-5 w-full" onClick={() => setStep(2)}>Continue</button>
            <p className="mt-3 text-center text-sm">
              <Link to="/" className="font-medium text-zinc-500 hover:underline">← Continue browsing as a guest</Link>
            </p>
            <p className="mt-4 text-center text-sm text-zinc-500">
              Already have an account?{' '}
              <Link to="/login" state={{ from }} className="font-semibold text-brand-violet hover:underline">Log in</Link>
            </p>
          </div>
        )}

        {step === 2 && (
          <form onSubmit={onSubmit} className="space-y-3">
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="su-name">Display name</label>
              <input id="su-name" className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="name" placeholder="Your name" maxLength={60} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="su-username">Username</label>
              <input id="su-username" required className="input" value={username}
                onChange={(e) => { setUsername(e.target.value.toLowerCase().replace(/\s/g, '')); setUsernameState('idle') }}
                onBlur={() => void checkUsername(username)}
                autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={24} placeholder="yourname" />
              {usernameState === 'checking' && <p className="mt-1 text-xs text-zinc-500">Checking availability…</p>}
              {usernameState === 'free' && <p className="mt-1 text-xs font-medium text-emerald-600">✓ @{username.trim().toLowerCase()} is available</p>}
              {usernameState === 'taken' && <p className="mt-1 text-xs font-medium text-red-500">@{username.trim().toLowerCase()} is already taken — try another.</p>}
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="su-email">Email</label>
              <input id="su-email" type="email" required className="input" value={email}
                onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="su-password">Password</label>
              <input id="su-password" type="password" required className="input" value={password}
                onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" placeholder="At least 6 characters" />
            </div>
            <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
              <input type="checkbox" checked={ageConfirmed} onChange={(e) => { setAgeConfirmed(e.target.checked); if (e.target.checked) setError(null) }}
                className="h-5 w-5 shrink-0 accent-violet-600" />
              <span>I'm 13 or older</span>
            </label>
            {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
            {notice && <p role="status" className="text-sm text-emerald-600">{notice}</p>}
            <button type="submit" className="btn-brand w-full" disabled={busy}>{busy ? 'Creating…' : 'Create free account'}</button>
            <div className="flex items-center gap-3 text-xs text-zinc-400"><span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-700" />or<span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-700" /></div>
            <GoogleSignIn redirectTo={from} onError={setError} onSuccess={() => navigate(from, { replace: true })} />
            <button type="button" className="w-full text-sm text-zinc-500 hover:underline" onClick={() => setStep(1)}>
              ← Back to interests
            </button>
            <p className="text-center text-xs text-zinc-500 dark:text-zinc-400">
              By signing up you confirm you're 13+ and agree to Rifav's{' '}
              <Link to="/terms" className="font-medium text-brand-violet hover:underline">Terms of Service</Link>,{' '}
              <Link to="/privacy" className="font-medium text-brand-violet hover:underline">Privacy Policy</Link> and{' '}
              <Link to="/guidelines" className="font-medium text-brand-violet hover:underline">Community Guidelines</Link>.
            </p>
          </form>
        )}
      </div>
    </main>
  )
}
