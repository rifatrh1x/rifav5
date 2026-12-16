import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Bookmark, Flag, Heart, Music2, Pause, Play, X } from 'lucide-react'
import ReportDialog from './ReportDialog'
import { supabase } from '../lib/supabase'
import { POST_SELECT, type PostWithAuthor } from '../types/database'
import { useSavedMusic, type MusicRef } from '../lib/savedMusic'
import { useGuestGate } from '../context/GuestGate'
import Avatar from './Avatar'
import MusicCover from './MusicCover'
import { fetchTrackByUrl } from '../lib/musicTracks'
import { claimMusicPlayback, releaseMusicPlayback } from '../lib/musicPlayback'

/**
 * Instagram-style audio page (bottom sheet): the song, how many posts used
 * it, the posts/reels using it, Save, and "Use this audio" which opens the
 * composer with this music pre-attached. Works for library tracks and for
 * user-uploaded original audio alike — anyone can reuse it from here.
 */
export default function AudioSheet({ track, onClose }: { track: MusicRef; onClose: () => void }) {
  const navigate = useNavigate()
  const { requireAuth } = useGuestGate()
  const { isSaved, toggle } = useSavedMusic()
  const [playing, setPlaying] = useState(false)
  const [playError, setPlayError] = useState<string | null>(null)
  const [reporting, setReporting] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => () => { audioRef.current?.pause(); releaseMusicPlayback(audioRef.current) }, [])

  // Escape closes + body scroll-lock while the sheet is open. When the
  // nested ReportDialog is open, Escape closes only that dialog (its
  // own handler does the same), not the whole audio page.
  useEffect(() => {
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (reporting) setReporting(false)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose, reporting])

  function preview() {
    if (playing) { audioRef.current?.pause(); releaseMusicPlayback(audioRef.current); setPlaying(false); return }
    const a = audioRef.current ?? new Audio(track.url)
    a.loop = true
    a.onpause = () => setPlaying(false)
    a.onerror = () => { setPlaying(false); setPlayError('This song could not play — check your connection and try again.') }
    audioRef.current = a
    setPlayError(null)
    claimMusicPlayback(a, () => setPlaying(false))
    void a.play().then(() => setPlaying(true)).catch(() => { setPlaying(false); setPlayError('This song could not play — check your connection and try again.') })
  }

  const { data, isLoading, isError: usesError, refetch: refetchUses } = useQuery({
    queryKey: ['audio-uses', track.url],
    queryFn: async () => {
      const [{ data: posts, error }, { count, error: countError }] = await Promise.all([
        supabase.from('posts').select(POST_SELECT)
          .eq('music_url', track.url).neq('kind', 'repost')
          .order('created_at', { ascending: false }).limit(30),
        supabase.from('posts').select('id', { count: 'exact', head: true })
          .eq('music_url', track.url).neq('kind', 'repost'),
      ])
      if (error) throw error
      // Was ignored: a failed count showed "0 posts used this audio"
      // directly above the list of posts using it.
      if (countError) throw countError
      return { posts: (posts ?? []) as unknown as PostWithAuthor[], count: count ?? posts?.length ?? 0 }
    },
  })

  const { data: registered } = useQuery({
    queryKey: ['music-track', track.url],
    queryFn: () => fetchTrackByUrl(track.url),
  })
  const coverUrl = track.coverUrl ?? registered?.coverUrl

  // Original audio uploaded by a user: credit the first person who posted it.
  const isOriginal = track.artist === 'Your upload' || track.artist.startsWith('@')
  const firstAuthor = data?.posts.length
    ? [...data.posts].sort((a, b) => a.created_at.localeCompare(b.created_at))[0].author
    : null
  const credit = registered
    ? (registered.ownerUsername
        ? (registered.source === 'video'
            ? `${registered.artist} · Original audio by @${registered.ownerUsername}`
            : `${registered.artist} · Uploaded by @${registered.ownerUsername}`)
        : registered.artist)
    : isOriginal
      ? (track.artist.startsWith('@') ? `Original audio by ${track.artist}` : firstAuthor ? `Original audio by @${firstAuthor.username}` : 'Original audio')
      : track.artist

  function useThisAudio() {
    if (!requireAuth()) return
    audioRef.current?.pause()
    try {
      sessionStorage.setItem('rifav-use-music', JSON.stringify({
        url: track.url, title: registered?.title ?? track.title,
        artist: registered?.artist ?? track.artist, coverUrl, startSec: 0, volume: 0.8,
      }))
    } catch { /* private mode: the event below still reaches a mounted composer */ }
    onClose()
    navigate('/')
    // If the composer is already mounted (same page), tell it directly.
    window.dispatchEvent(new CustomEvent('rifav:use-music'))
  }

  const saved = isSaved(track.url)

  // Portal to <body> for true viewport positioning (see MusicPicker).
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 sm:items-center" role="dialog" aria-modal="true" aria-label={`Audio: ${track.title}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal-pop box-border max-h-[88dvh] w-full min-w-0 max-w-[100vw] overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] dark:bg-zinc-900 sm:max-w-md sm:rounded-3xl">
        <div className="flex items-center gap-3">
          <button type="button" onClick={preview} aria-label={`${playing ? 'Pause' : 'Play'} ${track.title}`} aria-pressed={playing}
            className="relative shrink-0 transition active:scale-95">
            <span className={`block ${playing ? 'animate-spin [animation-duration:4s]' : ''}`}>
              <MusicCover coverUrl={coverUrl} title={track.title} size={56} rounded="rounded-full" />
            </span>
            <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/35 text-white">
              {playing ? <Pause className="h-6 w-6" /> : <Play className="h-6 w-6" />}
            </span>
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-1.5 truncate font-bold"><Music2 className="h-4 w-4 shrink-0 text-brand-pink" />{track.title}</h2>
            <p className="truncate text-sm text-zinc-500">{credit}</p>
            <p className="text-xs text-zinc-400">
              {isLoading ? 'Counting posts…' : usesError ? 'Post count unavailable' : `${data?.count ?? 0} ${(data?.count ?? 0) === 1 ? 'post' : 'posts'} used this audio`}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close audio page" autoFocus className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-800"><X className="h-5 w-5" /></button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="btn-brand min-w-[9rem] flex-1 !py-2.5 text-sm" onClick={useThisAudio}>Use this audio</button>
          <button type="button" onClick={() => toggle({ ...track, coverUrl })} aria-pressed={saved}
            className={`flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border px-4 py-2.5 text-sm font-semibold ${saved ? 'border-brand-pink text-brand-pink' : 'border-zinc-300 dark:border-zinc-700'}`}>
            <Bookmark className={`h-4 w-4 ${saved ? 'fill-current' : ''}`} /> {saved ? 'Saved' : 'Save'}
          </button>
          <button type="button" aria-label={`Report song ${track.title}`}
            onClick={() => { if (requireAuth()) setReporting(true) }}
            className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-500 dark:border-zinc-700">
            <Flag className="h-4 w-4" /> Report
          </button>
        </div>
        {reporting && (
          <ReportDialog label="song" onClose={() => setReporting(false)}
            target={{ musicTrackId: registered?.trackId, musicTitle: registered?.title ?? track.title, musicUrl: track.url, reportedUserId: registered?.ownerId }} />
        )}

        <h3 className="mt-5 text-sm font-bold">Posts using this audio</h3>
        <div className="mt-2 space-y-2">
          {playError && <p role="alert" className="pb-2 text-sm text-red-500">{playError}</p>}
          {isLoading && <p className="py-4 text-center text-sm text-zinc-500">Loading…</p>}
          {usesError && (
            <div className="py-4 text-center text-sm">
              <p className="font-medium">Posts using this audio couldn't load.</p>
              <button type="button" className="btn-brand mt-2 !px-4 !py-2.5 text-xs" onClick={() => void refetchUses()}>Try again</button>
            </div>
          )}
          {!isLoading && !usesError && (data?.posts.length ?? 0) === 0 && (
            <p className="py-4 text-center text-sm text-zinc-500">No posts yet — be the first to use this audio.</p>
          )}
          {data?.posts.map((post) => {
            const media = post.media?.[0]
            return (
              <Link key={post.id} to={`/?post=${post.id}`} onClick={onClose} aria-label={`Open ${post.author.display_name}'s post using this audio`}
                className="flex min-h-[56px] items-center gap-3 rounded-2xl bg-zinc-100 p-2.5 dark:bg-zinc-800">
                {media?.media_type === 'image'
                  ? <img src={media.url} alt="" loading="lazy" onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }} className="h-12 w-12 shrink-0 rounded-xl bg-zinc-200 object-cover dark:bg-zinc-700" />
                  : media?.media_type === 'video'
                    ? <video src={media.url} muted playsInline preload="metadata" onError={(e) => { e.currentTarget.removeAttribute('src'); e.currentTarget.load() }} className="h-12 w-12 shrink-0 rounded-xl bg-zinc-200 object-cover dark:bg-zinc-700" />
                    : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-gradient-soft text-brand-pink"><Music2 className="h-5 w-5" /></span>}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    <Avatar profile={post.author} size="sm" />
                    <span className="truncate">{post.author.display_name}</span>
                    <span className="truncate text-xs font-normal text-zinc-500">@{post.author.username}</span>
                  </span>
                  <span className="block truncate text-xs text-zinc-500">{post.content || 'Used this audio'}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-xs text-zinc-500"><Heart className="h-3.5 w-3.5" />{post.like_count}</span>
              </Link>
            )
          })}
        </div>
      </div>
    </div>
    , document.body)
}
