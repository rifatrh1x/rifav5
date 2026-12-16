import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'

const MOODS = ['😊', '😌', '🤩', '😴', '🥰', '🤔', '😎', '🌧️']
const NOTE_MAX = 60

/**
 * Instagram-style profile Note/mood bubble. Lives ONLY on the profile
 * (removed from the composer/feed at Rifat's order). Own profile: tap
 * the bubble to set/edit/clear; other profiles just show it.
 */
export default function MoodNote({ profileId, isOwn }: { profileId: string; isOwn: boolean }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [emoji, setEmoji] = useState('😊')
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const syncedRef = useRef<string | null | undefined>(undefined)
  // A typed-but-unsaved draft must never be overwritten by a refetch
  // (note expiring / changed on another device) or lost on close.
  const dirtyRef = useRef(false)

  const { data: mood, isLoading, isError, refetch } = useQuery({
    queryKey: ['profile-mood', profileId],
    queryFn: async () => {
      const { data, error: err } = await supabase.from('mood_statuses').select('*')
        .eq('user_id', profileId).gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (err) throw err
      return data
    },
    // A note expires after 24h; without this an open profile kept
    // showing it past expiry until the page was reloaded.
    refetchInterval: 60_000,
  })

  useEffect(() => {
    if (!open || mood === undefined) return
    const id = mood?.id ?? null
    if (syncedRef.current === id) return
    syncedRef.current = id
    if (dirtyRef.current) return
    setEmoji(mood?.emoji || '😊')
    setText(mood?.text ?? '')
  }, [open, mood])

  const save = useMutation({
    mutationFn: async (clear: boolean) => {
      if (!user) throw new Error('You must be logged in.')
      if (clear) {
        const { error: delError } = await supabase.from('mood_statuses').delete().eq('user_id', user.id)
        if (delError) throw delError
        return
      }
      // Insert the new note FIRST, then remove the old rows: the old
      // delete-then-insert order lost the existing note entirely when
      // the insert failed (network/RLS).
      const { data: inserted, error: err } = await supabase.from('mood_statuses')
        .insert({ user_id: user.id, emoji, text: text.trim() }).select('id').single()
      if (err) throw err
      await supabase.from('mood_statuses').delete()
        .eq('user_id', user.id).neq('id', (inserted as { id: string }).id)
    },
    onSuccess: () => {
      setError(null); setOpen(false); syncedRef.current = undefined; dirtyRef.current = false
      void queryClient.invalidateQueries({ queryKey: ['profile-mood'] })
      void queryClient.invalidateQueries({ queryKey: ['mood-notes'] })
    },
    onError: (err: Error) => setError(err.message),
  })

  const close = () => {
    if (save.isPending) return
    setOpen(false)
    setError(null)
    if (!dirtyRef.current) syncedRef.current = undefined
  }

  // Escape closes + page behind does not scroll (desktop + phone sheet).
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, save.isPending])

  if (!isOwn && !mood) return null

  return (
    <>
      {isOwn ? (
        <button type="button" onClick={() => setOpen(true)}
          aria-label={mood ? 'Edit your note' : 'Add a note'}
          className="mt-2 inline-flex max-w-full items-center gap-2 rounded-full bg-brand-gradient-soft px-3 py-1 text-sm transition active:scale-95">
          <span aria-hidden>{mood?.emoji ?? '💭'}</span>
          <span className="min-w-0 truncate">{mood ? (mood.text || 'Feeling this today') : 'Add a note…'}</span>
        </button>
      ) : mood && (
        <p className="mt-2 inline-flex max-w-full items-center gap-2 rounded-full bg-brand-gradient-soft px-3 py-1 text-sm">
          <span aria-hidden>{mood.emoji}</span>
          <span className="min-w-0 truncate">{mood.text || 'Feeling this today'}</span>
        </p>
      )}

      {open && isOwn && createPortal(
        <div className="fixed inset-0 z-[95] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
          role="dialog" aria-modal="true" aria-label="Your note"
          onClick={close}>
          <div className="max-h-[88dvh] w-full min-w-0 max-w-md overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-soft dark:bg-zinc-900 sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <p className="flex-1 font-bold">Your note</p>
              <button type="button" aria-label="Close" onClick={close} disabled={save.isPending}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-800">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-0.5 text-xs text-zinc-500">Shows on your profile for 24 hours, like Instagram.</p>
            <div className="mt-3 flex flex-wrap items-center gap-1" role="group" aria-label="Pick your mood">
              {MOODS.map((m) => (
                <button key={m} type="button" aria-label={`Mood ${m}`} aria-pressed={emoji === m}
                  className={`rounded-full p-1.5 text-2xl transition hover:scale-125 ${emoji === m ? 'bg-brand-gradient-soft' : ''}`}
                  disabled={isLoading || save.isPending} onClick={() => { dirtyRef.current = true; setEmoji(m) }}>{m}</button>
              ))}
            </div>
            <label className="sr-only" htmlFor="profile-note-text">Write a short note</label>
            <input id="profile-note-text" className="input mt-2 w-full"
              placeholder={isLoading ? 'Loading your current note…' : 'Write a short note…'}
              maxLength={NOTE_MAX} value={text} disabled={isLoading || isError || save.isPending}
              onChange={(e) => { dirtyRef.current = true; setText(e.target.value) }} />
            {isError && (
              <p role="alert" className="mt-2 text-sm text-red-500">
                Couldn't load your current note, so saving is paused.{' '}
                <button type="button" className="font-semibold underline" onClick={() => void refetch()}>Retry</button>
              </p>
            )}
            {error && <p role="alert" className="mt-2 text-sm text-red-500">Could not save: {error}</p>}
            <div className="mt-3 flex items-center gap-2">
              <span className="text-xs text-zinc-400">{text.length}/{NOTE_MAX}</span>
              {mood && (
                <button type="button" disabled={save.isPending}
                  className="rounded-full px-3 py-2 text-sm font-semibold text-red-500"
                  onClick={() => save.mutate(true)}>Clear note</button>
              )}
              <button type="button" disabled={save.isPending || isLoading || isError}
                className="btn-brand ml-auto !px-5 !py-2 text-sm"
                onClick={() => save.mutate(false)}>
                {save.isPending ? 'Saving…' : mood ? 'Update note' : 'Set note'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
