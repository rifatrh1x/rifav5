import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Bookmark, Check, ImagePlus, Music2, Pause, Play, Plus, Search, Trash2, Upload, X } from 'lucide-react'
import { useSavedMusic } from '../lib/savedMusic'
import { deleteTrack, publishSong, useCommunityTracks, type CommunityTrack } from '../lib/musicTracks'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { MOODS, MUSIC_LIBRARY, type MusicTrack, type SelectedMusic } from '../lib/music'
import MusicCover from './MusicCover'
import { claimMusicPlayback, releaseMusicPlayback } from '../lib/musicPlayback'

/**
 * FB/IG-style music picker: Rifav library + Community songs people uploaded
 * (public for everyone), Saved, search, preview, trim start, volume — and
 * "Upload your song" which publishes title + artist credit + cover art to
 * the public library so anyone can reuse it.
 */
export default function MusicPicker({ value, onChange, onClose }: {
  value: SelectedMusic | null
  onChange: (m: SelectedMusic | null) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [mood, setMood] = useState('All')
  const [playing, setPlaying] = useState<string | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const { saved, isSaved, toggle: toggleSaved } = useSavedMusic()
  const { data: community = [], isLoading: communityLoading, isError: communityError, refetch: refetchCommunity } = useCommunityTracks()
  const { user, profile } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()

  // Upload-your-song form
  const [showUpload, setShowUpload] = useState(false)
  const [songFile, setSongFile] = useState<File | null>(null)
  const [coverFile, setCoverFile] = useState<File | null>(null)
  const [coverPreview, setCoverPreview] = useState<string | null>(null)
  const [songTitle, setSongTitle] = useState('')
  const [songArtist, setSongArtist] = useState('')
  const [publishing, setPublishing] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const songFileRef = useRef<HTMLInputElement>(null)
  const coverFileRef = useRef<HTMLInputElement>(null)

  useEffect(() => () => { audioRef.current?.pause(); releaseMusicPlayback(audioRef.current) }, [])
  useEffect(() => () => { if (coverPreview) URL.revokeObjectURL(coverPreview) }, [coverPreview])

  // Lock page scroll + Escape to close while the sheet is open.
  // <html> is locked too (body-only is ignored by some mobile
  // browsers); previous values are restored for sheets underneath.
  // Closing is blocked while a song is publishing so the upload
  // result/error is never lost behind a closed sheet.
  const publishingRef = useRef(false)
  publishingRef.current = publishing
  const requestClose = () => { if (!publishingRef.current) onClose() }
  useEffect(() => {
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !publishingRef.current) onClose() }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  function preview(url: string, id: string) {
    if (playing === id) { audioRef.current?.pause(); releaseMusicPlayback(audioRef.current); setPlaying(null); return }
    audioRef.current?.pause()
    const a = new Audio(url)
    a.volume = 0.8
    // Identity guards: a late error/end from the previous preview must
    // not clear the song that replaced it.
    a.onended = () => { if (audioRef.current === a) setPlaying(null) }
    a.onerror = () => { if (audioRef.current === a) { setPlaying(null); setPreviewError('That song could not play — check your connection and try again.') } }
    setPreviewError(null)
    claimMusicPlayback(a, () => { if (audioRef.current === a) setPlaying(null) })
    audioRef.current = a
    setPlaying(id)
    void a.play().catch(() => { if (audioRef.current === a) { setPlaying(null); setPreviewError('That song could not play — check your connection and try again.') } })
  }

  const savedTracks: MusicTrack[] = saved.map((s) => ({
    id: `saved-${s.id}`, title: s.title, artist: s.artist, url: s.music_url,
    coverUrl: s.cover_url ?? undefined, mood: 'Saved', durationSec: 0,
  }))
  const seen = new Set<string>()
  const allTracks = [...community, ...MUSIC_LIBRARY].filter((t) => {
    if (seen.has(t.url)) return false
    seen.add(t.url)
    return true
  })
  const library = mood === 'Saved' ? savedTracks
    : mood === 'Community' ? community
    : mood === 'All' ? allTracks
    : MUSIC_LIBRARY
  const tracks = library.filter((t) =>
    (mood === 'All' || mood === 'Saved' || mood === 'Community' || t.mood === mood) &&
    (t.title + ' ' + t.artist + ' ' + t.mood).toLowerCase().includes(query.trim().toLowerCase()))

  async function removeOwnSong(t: CommunityTrack) {
    setDeletingId(t.trackId)
    setDeleteError(null)
    try {
      await deleteTrack(t.trackId)
      void queryClient.invalidateQueries({ queryKey: ['music-tracks'] })
      if (value?.url === t.url) onChange(null)
      setConfirmDeleteId(null)
    } catch {
      // Was silent: the song stayed with no explanation.
      setDeleteError(`Could not delete “${t.title}”. Please try again.`)
      setConfirmDeleteId(null)
    } finally { setDeletingId(null) }
  }

  function select(t: MusicTrack, close = false) {
    onChange({ url: t.url, title: t.title, artist: t.artist, coverUrl: t.coverUrl, startSec: value?.url === t.url ? value.startSec : 0, volume: value?.volume ?? 0.8 })
    if (close) onClose()
  }

  async function publish() {
    if (!requireAuth() || !user) return
    if (!songFile) { setUploadError('Choose the song file first (MP3 or M4A).'); return }
    if (!/\.(mp3|m4a|wav)$/i.test(songFile.name)) { setUploadError('Please choose an MP3, M4A or WAV song file.'); return }
    if (songFile.size > 25 * 1024 * 1024) { setUploadError('That song file is over 25 MB — please choose a smaller file.'); return }
    if (!songTitle.trim()) { setUploadError('Write the song title.'); return }
    if (!songArtist.trim()) { setUploadError('Write the artist name — this is the copyright credit everyone will see.'); return }
    if (!coverFile) { setUploadError('Add a cover image — it is shown everywhere your song is used.'); return }
    setPublishing(true)
    setUploadError(null)
    try {
      const track = await publishSong({
        userId: user.id, audioFile: songFile, title: songTitle, artist: songArtist, coverFile,
      })
      void queryClient.invalidateQueries({ queryKey: ['music-tracks'] })
      onChange({
        url: track.url, title: track.title, artist: track.artist,
        coverUrl: track.coverUrl, startSec: 0, volume: 0.8,
      })
      setShowUpload(false)
      setSongFile(null); setCoverFile(null); setCoverPreview(null)
      setSongTitle(''); setSongArtist(''); setUploadError(null)
      setMood('Community')
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed. Please try again.')
    } finally {
      setPublishing(false)
    }
  }

  // Portal to <body>: inside the page tree, an ancestor transform/animation
  // becomes the containing block for position:fixed and the sheet lands at
  // the bottom of the full page height — invisible on phones (dimmed screen,
  // no sheet). The portal guarantees true viewport positioning.
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 sm:items-center" role="dialog" aria-modal="true" aria-label="Add music"
      onClick={(e) => { if (e.target === e.currentTarget) requestClose() }}>
      <div className="modal-pop box-border max-h-[88dvh] w-full min-w-0 max-w-[100vw] overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-4 pb-0 dark:bg-zinc-900 sm:max-w-md sm:rounded-3xl">
        <div className="mb-3 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-gradient text-white"><Music2 className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-bold leading-tight">Add music</h2>
            <p className="truncate text-xs text-zinc-500">Rifav beats + songs from everyone — free to use</p>
          </div>
          <button type="button" onClick={requestClose} aria-label="Close music picker" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-800"><X className="h-5 w-5" /></button>
        </div>

        <label className="flex min-h-[44px] items-center gap-2 rounded-full bg-zinc-100 py-1 pl-3 pr-1 dark:bg-zinc-800">
          <Search className="h-4 w-4 shrink-0 text-zinc-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search music, artist…" className="min-w-0 w-full bg-transparent text-base outline-none sm:text-sm" aria-label="Search music" />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear music search"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-400">
              <X className="h-4 w-4" />
            </button>
          )}
        </label>

        <div className="no-scrollbar mt-3 flex max-w-full gap-1.5 overflow-x-auto pb-1">
          {['All', 'Community', 'Saved', ...MOODS.slice(1)].map((m) => (
            <button key={m} type="button" onClick={() => setMood(m)}
              className={`min-h-[40px] shrink-0 rounded-full px-3.5 py-2 text-xs font-semibold ${mood === m ? 'bg-brand-gradient text-white' : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800'}`} aria-pressed={mood === m}>{m}</button>
          ))}
        </div>

        <div className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
          {tracks.map((t) => {
            const selected = value?.url === t.url
            const community = 'trackId' in t ? (t as CommunityTrack) : null
            const owner = community?.ownerUsername
            const mine = !!community && !!user && community.ownerId === user.id
            return (
              <div key={t.id} className={`flex items-center gap-2 rounded-2xl px-2 py-2.5 ${selected ? 'bg-brand-gradient-soft ring-1 ring-brand-pink/40' : ''}`}>
                <button type="button" onClick={() => preview(t.url, t.id)} aria-label={`Preview ${t.title}`}
                  className="relative shrink-0 transition active:scale-95">
                  <MusicCover coverUrl={t.coverUrl} title={t.title} size={44} />
                  <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/35 text-white">
                    {playing === t.id ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                  </span>
                </button>
                <button type="button" className="min-h-[44px] min-w-0 flex-1 py-1 text-left" aria-pressed={selected}
                  onClick={() => (selected ? onChange(null) : select(t))}>
                  <span className="block truncate text-sm font-semibold">{t.title}</span>
                  <span className="block truncate text-xs text-zinc-500">
                    {t.artist}{owner ? ` · by @${owner}` : ''} · {t.mood}{t.durationSec ? ' · 0:30' : ''}
                  </span>
                </button>
                {mine && (confirmDeleteId === community!.trackId ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <button type="button" disabled={deletingId === community!.trackId}
                      onClick={() => void removeOwnSong(community!)}
                      className="min-h-[40px] rounded-full bg-red-500 px-3 py-2 text-xs font-bold text-white disabled:opacity-60">
                      {deletingId === community!.trackId ? '…' : 'Delete?'}
                    </button>
                    <button type="button" disabled={deletingId === community!.trackId}
                      onClick={() => setConfirmDeleteId(null)} aria-label="Cancel delete"
                      className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-400">
                      <X className="h-4 w-4" />
                    </button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setConfirmDeleteId(community!.trackId)}
                    aria-label={`Delete your song ${t.title}`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 transition active:scale-90">
                    <Trash2 className="h-[18px] w-[18px]" />
                  </button>
                ))}
                <button type="button" onClick={() => select(t, true)}
                  aria-label={selected ? `${t.title} selected — tap to add` : `Add ${t.title}`}
                  className={`flex min-h-[40px] shrink-0 items-center gap-1 rounded-full px-3 py-2 text-xs font-bold transition active:scale-95 ${selected ? 'bg-emerald-500 text-white' : 'bg-brand-gradient text-white'}`}>
                  {selected ? <><Check className="h-3.5 w-3.5" /> Added</> : <><Plus className="h-3.5 w-3.5" /> Add</>}
                </button>
                <button type="button" onClick={() => toggleSaved({ url: t.url, title: t.title, artist: t.artist, coverUrl: t.coverUrl })}
                  aria-label={isSaved(t.url) ? `Remove ${t.title} from saved music` : `Save ${t.title}`}
                  aria-pressed={isSaved(t.url)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-90">
                  <Bookmark className={`h-5 w-5 ${isSaved(t.url) ? 'fill-current text-brand-pink' : 'text-zinc-400'}`} />
                </button>
              </div>
            )
          })}
          {previewError && <p role="alert" className="px-1 pb-2 text-sm text-red-500">{previewError}</p>}
          {deleteError && <p role="alert" className="px-1 pb-2 text-sm text-red-500">{deleteError}</p>}
          {communityError && (mood === 'Community' || mood === 'All') && (
            <div className="px-1 pb-2 text-sm">
              <p className="font-medium text-red-500">Community songs couldn't load.</p>
              <button type="button" className="btn-brand mt-1 !px-3 !py-2.5 text-xs" onClick={() => void refetchCommunity()}>Try again</button>
            </div>
          )}
          {tracks.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-500">
              {mood === 'Saved'
                ? 'No saved music yet — tap the bookmark on any song to save it here.'
                : mood === 'Community'
                  ? (communityLoading ? 'Loading community songs…' : communityError ? 'Community songs are unavailable right now.' : 'No community songs yet — upload yours below and everyone can use it.')
                  : 'No music found.'}
            </p>
          )}
        </div>

        {!showUpload ? (
          <>
            <button type="button" onClick={() => { if (requireAuth()) setShowUpload(true) }}
              className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-dashed border-zinc-300 py-2.5 text-sm font-semibold dark:border-zinc-700">
              <Upload className="h-4 w-4" /> Upload your song
            </button>
            <p className="mt-1.5 text-center text-[11px] text-zinc-400">
              Your song joins the public library — everyone can use it, with the artist name credited.
            </p>
          </>
        ) : (
          <div className="mt-3 space-y-2.5 rounded-2xl bg-zinc-100 p-3 dark:bg-zinc-800">
            <p className="text-sm font-bold">Upload your song</p>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => coverFileRef.current?.click()} aria-label="Add cover image"
                className="relative shrink-0 transition active:scale-95">
                <MusicCover coverUrl={coverPreview} title={songTitle || 'Your song'} size={64} rounded="rounded-xl" />
                <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/35 text-white">
                  <ImagePlus className="h-5 w-5" />
                </span>
              </button>
              <div className="min-w-0 flex-1 space-y-2">
                <input className="input w-full" placeholder="Song title" maxLength={80} value={songTitle}
                  onChange={(e) => setSongTitle(e.target.value)} aria-label="Song title" />
                <input className="input w-full" placeholder="Artist name (copyright credit)" maxLength={80} value={songArtist}
                  onChange={(e) => setSongArtist(e.target.value)} aria-label="Artist name" />
              </div>
            </div>
            <input ref={coverFileRef} type="file" accept="image/*" hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) { setCoverFile(f); setCoverPreview(URL.createObjectURL(f)) }
                e.target.value = ''
              }} />
            <input ref={songFileRef} type="file" accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,.mp3,.m4a,.wav" hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) {
                  setSongFile(f)
                  if (!songTitle) setSongTitle(f.name.replace(/\.(mp3|m4a|wav)$/i, '').slice(0, 80))
                  if (!songArtist && profile) setSongArtist(profile.display_name)
                }
                e.target.value = ''
              }} />
            <button type="button" onClick={() => songFileRef.current?.click()}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-dashed border-zinc-300 bg-white px-3 py-2.5 text-sm font-semibold dark:border-zinc-700 dark:bg-zinc-900">
              <Music2 className="h-4 w-4" /> <span className="min-w-0 truncate">{songFile ? songFile.name : 'Choose song file (MP3 / M4A)'}</span>
            </button>
            <p className="text-[11px] leading-snug text-zinc-400">
              Only upload music you have the right to share. It becomes public in the Community
              library{profile ? <> as uploaded by @{profile.username}</> : null}, and the artist
              name above is shown as the credit everywhere the song is used.
            </p>
            {uploadError && <p role="alert" className="text-sm text-red-500">{uploadError}</p>}
            <div className="flex gap-2">
              <button type="button" className="btn-brand flex-1 !py-2 text-sm" disabled={publishing} onClick={() => void publish()}>
                {publishing ? 'Publishing…' : 'Publish song'}
              </button>
              <button type="button" className="btn-ghost border border-zinc-300 text-sm dark:border-zinc-700"
                disabled={publishing} onClick={() => setShowUpload(false)}>Cancel</button>
            </div>
          </div>
        )}

        {value && (
          <div className="mt-4 space-y-3 rounded-2xl bg-zinc-100 p-3 dark:bg-zinc-800">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <MusicCover coverUrl={value.coverUrl} title={value.title} size={32} />
              <span className="min-w-0 truncate">{value.title} · {value.artist}</span>
            </p>
            <label className="block text-xs font-medium text-zinc-500">Start at {value.startSec}s
              <input type="range" min={0} max={25} step={1} value={value.startSec} className="h-11 w-full accent-pink-500"
                onChange={(e) => onChange({ ...value, startSec: Number(e.target.value) })} aria-label="Music start second" />
            </label>
            <label className="block text-xs font-medium text-zinc-500">Volume {Math.round(value.volume * 100)}%
              <input type="range" min={0} max={1} step={0.05} value={value.volume} className="h-11 w-full accent-pink-500"
                onChange={(e) => onChange({ ...value, volume: Number(e.target.value) })} aria-label="Music volume" />
            </label>
          </div>
        )}

        {/* Sticky confirm bar: always reachable, no scrolling to find Add. */}
        <div className="sticky bottom-0 -mx-4 mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-100 bg-white/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/95">
          {value ? (
            <>
              <MusicCover coverUrl={value.coverUrl} title={value.title} size={36} />
              <span className="min-w-[6rem] flex-1">
                <span className="block truncate text-sm font-bold">{value.title}</span>
                <span className="block truncate text-xs text-zinc-500">{value.artist}</span>
              </span>
              <button type="button" onClick={() => onChange(null)} aria-label="Remove selected music"
                className="flex h-11 shrink-0 items-center gap-1 rounded-full border border-zinc-300 px-3 text-sm font-semibold dark:border-zinc-700">
                <X className="h-4 w-4" /> Remove
              </button>
              <button type="button" className="btn-brand shrink-0 !px-4 !py-2.5 text-sm" onClick={requestClose}>
                <Check className="h-4 w-4" /> Add music
              </button>
            </>
          ) : (
            <p className="w-full text-center text-sm text-zinc-500">Tap a song, then <b>Add</b> — or tap <b>Add</b> on the song directly.</p>
          )}
        </div>
      </div>
    </div>
    , document.body)
}
