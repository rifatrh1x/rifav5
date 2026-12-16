import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

// Google Identity Services (One Tap + in-app account chooser, like the
// "Choose an account to continue to Rifav" sheet) via Supabase
// signInWithIdToken. Needs VITE_GOOGLE_CLIENT_ID (the same Web client ID
// configured in Supabase Auth -> Google provider; its Authorized JavaScript
// origins must include https://rifav-app.vercel.app). Without it, or if GIS
// fails to load, we fall back to the classic OAuth redirect.
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (cfg: Record<string, unknown>) => void
          prompt: (cb?: (n: { isNotDisplayed: () => boolean; isSkippedMoment: () => boolean }) => void) => void
          renderButton: (el: HTMLElement, cfg: Record<string, unknown>) => void
          cancel: () => void
        }
      }
    }
  }
}

let gisPromise: Promise<boolean> | null = null
function loadGis(): Promise<boolean> {
  if (window.google?.accounts?.id) return Promise.resolve(true)
  gisPromise ??= new Promise((resolve) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve(!!window.google?.accounts?.id)
    s.onerror = () => { gisPromise = null; resolve(false) }
    document.head.appendChild(s)
  })
  return gisPromise
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export default function GoogleSignIn({ redirectTo, onError, onSuccess }: {
  redirectTo: string
  onError: (msg: string) => void
  onSuccess: () => void
}) {
  const btnRef = useRef<HTMLDivElement>(null)
  const [gisReady, setGisReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const cbRef = useRef({ onError, onSuccess })
  cbRef.current = { onError, onSuccess }

  useEffect(() => {
    if (!CLIENT_ID) return
    let cancelled = false
    void (async () => {
      try {
      if (!(await loadGis()) || cancelled || !window.google) return
      const rawNonce = crypto.randomUUID()
      const hashedNonce = await sha256Hex(rawNonce)
      if (cancelled) return
      window.google.accounts.id.initialize({
        client_id: CLIENT_ID,
        nonce: hashedNonce,
        use_fedcm_for_prompt: true,
        itp_support: true,
        callback: async (resp: { credential?: string }) => {
          if (!resp.credential) return
          setBusy(true)
          const { error } = await supabase.auth.signInWithIdToken({
            provider: 'google',
            token: resp.credential,
            nonce: rawNonce,
          })
          setBusy(false)
          if (error) cbRef.current.onError(error.message)
          else cbRef.current.onSuccess()
        },
      })
      if (btnRef.current) {
        window.google.accounts.id.renderButton(btnRef.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          logo_alignment: 'center',
          width: Math.min(btnRef.current.clientWidth || 320, 400),
        })
      }
      // Only hide the fallback once Google actually rendered a button;
      // a blank GIS container used to leave no way to sign in at all.
      if (btnRef.current && btnRef.current.childElementCount > 0) setGisReady(true)
      // One Tap prompt: the in-app account chooser sheet.
      window.google.accounts.id.prompt()
      } catch { /* fallback button stays visible */ }
    })()
    return () => { cancelled = true; window.google?.accounts.id.cancel() }
  }, [])

  async function oauthFallback() {
    if (busy) return
    setBusy(true)
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}${redirectTo}` },
      })
      if (error) { setBusy(false); onError(error.message) }
      // On success the browser navigates away; keep busy so a second
      // tap cannot start a competing redirect.
    } catch {
      setBusy(false)
      onError('Google sign-in could not start. Check your connection and try again.')
    }
  }

  return (
    <div className="flex w-full flex-col items-center gap-2">
      <div ref={btnRef} className={gisReady ? 'flex min-h-[44px] w-full justify-center [&>div]:w-full' : 'hidden'} aria-label="Continue with Google" />
      {!gisReady && (
        <button type="button" disabled={busy}
          className="btn-ghost flex w-full items-center justify-center gap-2 border border-zinc-300 dark:border-zinc-700"
          onClick={() => void oauthFallback()}>
          <GoogleG /> Continue with Google
        </button>
      )}
      {busy && <p className="text-sm text-zinc-500">Signing you in…</p>}
    </div>
  )
}

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C41 35.4 44 30.2 44 24c0-1.3-.1-2.6-.4-3.9z"/>
    </svg>
  )
}
