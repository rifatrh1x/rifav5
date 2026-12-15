import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, BellRing, Download, Eye, EyeOff, FileText, KeyRound, Lock, LogOut, Moon, Settings as SettingsIcon, Trash2, UserPlus, VolumeX } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { disablePush, enablePush, pushPermission, pushSupport } from '../lib/push'
import { playPopSound, setSoundEnabled, soundEnabled } from '../lib/sound'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../components/Layout'
import type { Profile } from '../types/database'
import Avatar from '../components/Avatar'

export default function Settings() {
  const { user, profile, signOut, refreshProfile } = useAuth()
  const { theme, setTheme } = useTheme()
  const queryClient = useQueryClient()
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [mutedWord, setMutedWord] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pushBusy, setPushBusy] = useState(false)
  const [permission, setPermission] = useState(() => pushPermission())
  const [soundOn, setSoundOn] = useState(() => soundEnabled())

  const { data: blocked } = useQuery({
    queryKey: ['blocked', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from('blocks')
        .select('blocked_id, profile:profiles!blocks_blocked_id_fkey(*)')
        .eq('blocker_id', user!.id)
      return ((data ?? []) as unknown as { blocked_id: string; profile: Profile }[])
    },
  })

  const { data: mutes } = useQuery({
    queryKey: ['mutes', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from('mutes').select('id, muted_word, muted_user_id')
        .eq('user_id', user!.id)
      return (data ?? []) as unknown as { id: string; muted_word: string | null; muted_user_id: string | null }[]
    },
  })

  async function patchProfile(patch: Partial<Profile>, note: string) {
    if (!user) return
    setError(null)
    const { error: err } = await supabase.from('profiles').update(patch).eq('id', user.id)
    if (err) { setError(err.message); return }
    await refreshProfile()
    setMessage(note)
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (newPassword.length < 6) { setError('New password must be at least 6 characters.'); return }
    const { error: err } = await supabase.auth.updateUser({ password: newPassword })
    if (err) setError(err.message)
    else { setNewPassword(''); setMessage('Password updated.') }
  }

  const addMute = useMutation({
    mutationFn: async () => {
      if (!user || !mutedWord.trim()) return
      const { error: err } = await supabase.from('mutes').insert({ user_id: user.id, muted_word: mutedWord.trim().toLowerCase() })
      if (err) throw err
    },
    onSuccess: () => { setMutedWord(''); void queryClient.invalidateQueries({ queryKey: ['mutes'] }) },
  })

  async function unblock(blockedId: string) {
    if (!user) return
    await supabase.from('blocks').delete().eq('blocker_id', user.id).eq('blocked_id', blockedId)
    void queryClient.invalidateQueries({ queryKey: ['blocked'] })
  }

  async function downloadData() {
    if (!user) return
    const [{ data: myProfile }, { data: myPosts }, { data: myComments }] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).single(),
      supabase.from('posts').select('*').eq('author_id', user.id),
      supabase.from('comments').select('*').eq('author_id', user.id),
    ])
    const blob = new Blob(
      [JSON.stringify({ exported_at: new Date().toISOString(), profile: myProfile, posts: myPosts, comments: myComments }, null, 2)],
      { type: 'application/json' },
    )
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'rifav-my-data.json'
    a.click()
    URL.revokeObjectURL(url)
    setMessage('Your data download has started.')
  }

  const [deleting, setDeleting] = useState(false)

  async function deleteAccount() {
    if (!user || deleting) return
    setDeleting(true)
    setError(null)
    // Play Store requirement: in-app account deletion must delete the
    // account AND its data. delete_my_account() (play-store-compliance.sql)
    // is a SECURITY DEFINER function that deletes the auth user row, which
    // cascades to the profile and everything the user created.
    // Delete the user's uploaded files first: every upload lives under
    // `<bucket>/<userId>/…`. Best-effort per bucket — a storage hiccup
    // must not block deleting the account itself.
    const buckets = ['avatars', 'covers', 'post-media', 'stories', 'voice', 'music', 'message-media']
    await Promise.all(buckets.map(async (bucket) => {
      try {
        const { data: files } = await supabase.storage.from(bucket).list(user.id, { limit: 1000 })
        if (files?.length) {
          await supabase.storage.from(bucket).remove(files.map((f) => `${user.id}/${f.name}`))
        }
      } catch { /* account deletion continues regardless */ }
    }))
    const { error: rpcError } = await supabase.rpc('delete_my_account')
    if (rpcError) {
      // Fallback until the SQL is applied: deleting the profile row
      // cascades to posts/comments/messages/etc., then sign out.
      const { error: profileError } = await supabase.from('profiles').delete().eq('id', user.id)
      if (profileError) {
        setDeleting(false)
        setError(`Could not delete your account: ${profileError.message}. Email rifathosen24x@gmail.com and we will delete it for you.`)
        return
      }
    }
    await signOut()
  }

  if (!profile) return <div className="card mx-auto max-w-md space-y-3 p-6 text-center"><p className="font-semibold">Your profile couldn't load.</p><p className="text-sm text-zinc-500">Check your connection and try again.</p><button type="button" className="btn-brand" onClick={() => window.location.reload()}>Try again</button></div>
  const words = (mutes ?? []).filter((m) => m.muted_word)

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold"><SettingsIcon className="h-6 w-6 text-brand-violet" /> Settings</h1>
      {message && <p role="status" className="rounded-2xl bg-emerald-100 px-4 py-2 text-sm text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">{message}</p>}
      {error && <p role="alert" className="rounded-2xl bg-red-100 px-4 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-200">{error}</p>}

      <section className="card space-y-3 p-5" aria-label="Invite friends">
        <h2 className="flex items-center gap-2 font-semibold"><UserPlus className="h-5 w-5" /> Invite friends</h2>
        <p className="text-sm text-zinc-500">
          Your personal invite link is <span className="font-medium text-zinc-700 dark:text-zinc-200">{window.location.origin}/join?ref={profile.username}</span>.
          Friends who sign up through it see you first in their follow suggestions.
        </p>
        <Link to="/invite" className="btn-brand !px-4 !py-2 text-sm">Get my invite link</Link>
      </section>

      <section className="card space-y-4 p-5" aria-label="Appearance">
        <h2 className="flex items-center gap-2 font-semibold"><Moon className="h-5 w-5" /> Appearance</h2>
        <div className="flex gap-2" role="radiogroup" aria-label="Theme">
          {(['light', 'dark', 'system'] as const).map((t) => (
            <button key={t} type="button" role="radio" aria-checked={theme === t}
              className={`rounded-full px-4 py-2 text-sm font-medium capitalize ${theme === t ? 'bg-brand-gradient text-white' : 'bg-zinc-100 dark:bg-zinc-800'}`}
              onClick={() => setTheme(t)}>
              {t}
            </button>
          ))}
        </div>
      </section>

      <section className="card space-y-4 p-5" aria-label="Privacy and wellbeing">
        <h2 className="flex items-center gap-2 font-semibold"><Eye className="h-5 w-5" /> Privacy &amp; wellbeing</h2>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            <strong className="flex items-center gap-1.5"><Lock className="h-4 w-4" /> Lock profile</strong>
            <span className="text-zinc-500">
              When your profile is locked, only followers you approve can see your posts, photos, videos and
              follower lists. People who don't follow you only see your name, profile photo and bio, and new
              followers must send a request that you accept first. People who already follow you keep their access.
            </span>
          </span>
          <input type="checkbox" className="h-5 w-5 shrink-0 accent-pink-500" checked={profile.is_private}
            aria-label="Lock profile"
            onChange={(e) => void patchProfile(
              { is_private: e.target.checked },
              e.target.checked
                ? 'Profile locked 🔒 Only approved followers can see your posts, photos and videos now.'
                : 'Profile unlocked. Anyone can see your public posts again.',
            )} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span><strong>Hide follower counts (Only me)</strong><br /><span className="text-zinc-500">Only you can see how many followers you have and how many people you follow. Other people visiting your profile won't see these counts.</span></span>
          <input type="checkbox" className="h-5 w-5 accent-pink-500" checked={profile.hide_follow_counts}
            onChange={(e) => void patchProfile({ hide_follow_counts: e.target.checked }, 'Follower count privacy updated.')} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span><strong>Focus Mode</strong><br /><span className="text-zinc-500">Hide like and follower counts for a calmer Rifav.</span></span>
          <input type="checkbox" className="h-5 w-5 accent-pink-500" checked={profile.focus_mode}
            onChange={(e) => void patchProfile({ focus_mode: e.target.checked }, 'Focus Mode updated.')} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span><strong>Notification sound</strong><br /><span className="text-zinc-500">Messenger-style pop when a message or notification arrives while Rifav is open.</span></span>
          <input type="checkbox" className="h-5 w-5 accent-pink-500" checked={soundOn}
            onChange={(e) => {
              setSoundOn(e.target.checked)
              setSoundEnabled(e.target.checked)
              if (e.target.checked) playPopSound()
            }} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span><strong>Quiet Hours</strong><br /><span className="text-zinc-500">Pause notifications on a schedule.</span></span>
          <input type="checkbox" className="h-5 w-5 accent-pink-500" checked={profile.quiet_hours_enabled}
            onChange={(e) => void patchProfile({ quiet_hours_enabled: e.target.checked }, 'Quiet Hours updated.')} />
        </label>
        {profile.quiet_hours_enabled && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label>From <input type="time" className="input !w-32" value={profile.quiet_hours_start ?? '22:00'}
              onChange={(e) => void patchProfile({ quiet_hours_start: e.target.value }, 'Quiet Hours saved.')} /></label>
            <label>Until <input type="time" className="input !w-32" value={profile.quiet_hours_end ?? '07:00'}
              onChange={(e) => void patchProfile({ quiet_hours_end: e.target.value }, 'Quiet Hours saved.')} /></label>
          </div>
        )}
      </section>

      <section className="card space-y-3 p-5" aria-label="Push notifications">
        <h2 className="flex items-center gap-2 font-semibold"><BellRing className="h-5 w-5" /> Push notifications</h2>
        <p className="text-sm text-zinc-500">
          Get browser push notifications for new likes, comments, follows and messages — even when Rifav is closed.
        </p>
        {pushSupport() === 'unsupported' ? (
          <p className="text-sm text-zinc-500">This browser does not support push notifications. In-app notifications still work.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn-brand !px-4 !py-2 text-sm"
              disabled={pushBusy}
              onClick={async () => {
                if (!user) return
                setPushBusy(true)
                setError(null)
                const result = await enablePush(user.id)
                setPermission(pushPermission())
                setPushBusy(false)
                if (result.ok) setMessage(result.message)
                else setError(result.message)
              }}
            >
              {pushBusy ? 'Working…' : permission === 'granted' ? 'Refresh this device’s subscription' : 'Enable push on this device'}
            </button>
            {permission === 'granted' && (
              <button
                type="button"
                className="btn-ghost border border-zinc-300 text-sm dark:border-zinc-700"
                onClick={async () => {
                  if (!user) return
                  await disablePush(user.id)
                  setMessage('Push subscription removed for this device. Browser permission can be revoked in your browser settings.')
                }}
              >
                Disable on this device
              </button>
            )}
            <span className="text-xs text-zinc-500">
              Browser permission: <strong>{permission}</strong>
              {pushSupport() === 'not-configured' && ' · Server keys not configured yet (owner setup — see README)'}
            </span>
          </div>
        )}
      </section>

      <section className="card space-y-3 p-5" aria-label="Blocked users">
        <h2 className="flex items-center gap-2 font-semibold"><Ban className="h-5 w-5" /> Blocked users</h2>
        {blocked?.length === 0 && <p className="text-sm text-zinc-500">You haven't blocked anyone.</p>}
        {blocked?.map((b) => (
          <div key={b.blocked_id} className="flex items-center gap-3">
            <Avatar profile={b.profile} size="sm" />
            <span className="flex-1 text-sm font-medium">{b.profile.display_name} <span className="text-zinc-500">@{b.profile.username}</span></span>
            <button type="button" className="btn-ghost text-sm" onClick={() => void unblock(b.blocked_id)}>Unblock</button>
          </div>
        ))}
      </section>

      <section className="card space-y-3 p-5" aria-label="Muted words">
        <h2 className="flex items-center gap-2 font-semibold"><VolumeX className="h-5 w-5" /> Muted words</h2>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); addMute.mutate() }}>
          <label className="sr-only" htmlFor="mute-word">Word to mute</label>
          <input id="mute-word" className="input flex-1" placeholder="Add a word to mute" value={mutedWord}
            onChange={(e) => setMutedWord(e.target.value)} maxLength={60} />
          <button type="submit" className="btn-brand !px-4 text-sm" disabled={!mutedWord.trim()}>Mute</button>
        </form>
        <div className="flex flex-wrap gap-2">
          {words.map((m) => (
            <button key={m.id} type="button" title="Tap to remove"
              className="rounded-full bg-zinc-100 px-3 py-1 text-sm dark:bg-zinc-800"
              onClick={async () => {
                await supabase.from('mutes').delete().eq('id', m.id)
                void queryClient.invalidateQueries({ queryKey: ['mutes'] })
              }}>
              {m.muted_word} ✕
            </button>
          ))}
        </div>
      </section>

      <section className="card space-y-3 p-5" aria-label="Account">
        <h2 className="flex items-center gap-2 font-semibold"><KeyRound className="h-5 w-5" /> Account</h2>
        <form onSubmit={changePassword} className="flex flex-wrap gap-2">
          <label className="sr-only" htmlFor="new-password">New password</label>
          <input id="new-password" type="password" className="input flex-1" placeholder="New password"
            value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" />
          <button type="submit" className="btn-brand !px-4 text-sm">Change password</button>
        </form>
        <button type="button" className="btn-ghost border border-zinc-300 dark:border-zinc-700" onClick={() => void downloadData()}>
          <Download className="h-4 w-4" /> Download my data
        </button>
        <div>
          <button type="button" className="btn-ghost border border-zinc-300 !px-4 text-sm font-semibold dark:border-zinc-700" onClick={() => void signOut()}>
            <LogOut className="h-4 w-4" /> Log out
          </button>
          <p className="mt-1.5 text-xs text-zinc-500">You can log back in anytime with your email or Google account.</p>
        </div>
        <div className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
          {!confirmDelete ? (
            <button type="button" className="flex items-center gap-2 font-medium text-red-500" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-4 w-4" /> Delete my account
            </button>
          ) : (
            <div className="space-y-2">
              <p className="flex items-center gap-2 text-sm font-medium text-red-500">
                <EyeOff className="h-4 w-4" /> This permanently deletes your profile, posts, comments, messages and uploaded files. Are you sure?
              </p>
              <div className="flex gap-2">
                <button type="button" disabled={deleting} className="rounded-full bg-red-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60" onClick={() => void deleteAccount()}>
                  {deleting ? 'Deleting…' : 'Yes, delete everything'}
                </button>
                <button type="button" className="btn-ghost text-sm" onClick={() => setConfirmDelete(false)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="card space-y-2 p-5" aria-label="About and legal">
        <h2 className="flex items-center gap-2 font-semibold"><FileText className="h-5 w-5" /> About &amp; legal</h2>
        <nav className="flex flex-col gap-1 text-sm font-medium" aria-label="Legal pages">
          <Link to="/privacy" className="rounded-xl px-2 py-1.5 text-brand-violet hover:bg-zinc-100 hover:underline dark:hover:bg-zinc-800">Privacy Policy</Link>
          <Link to="/terms" className="rounded-xl px-2 py-1.5 text-brand-violet hover:bg-zinc-100 hover:underline dark:hover:bg-zinc-800">Terms of Service</Link>
          <Link to="/guidelines" className="rounded-xl px-2 py-1.5 text-brand-violet hover:bg-zinc-100 hover:underline dark:hover:bg-zinc-800">Community Guidelines</Link>
          <Link to="/delete-account" className="rounded-xl px-2 py-1.5 text-brand-violet hover:bg-zinc-100 hover:underline dark:hover:bg-zinc-800">Delete your account</Link>
          {profile.is_admin && (
            <Link to="/admin" className="rounded-xl px-2 py-1.5 text-brand-violet hover:bg-zinc-100 hover:underline dark:hover:bg-zinc-800">Moderation dashboard</Link>
          )}
        </nav>
      </section>
    </div>
  )
}
