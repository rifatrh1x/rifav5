import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Bookmark, Check, ImagePlus, Music2, Pause, Play, Search, Upload, X } from 'lucide-react'
import { useSavedMusic } from '../lib/savedMusic'
import { publishSong, useCommunityTracks } from '../lib/musicTracks'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { MOODS, MUSIC_LIBRARY, type MusicTrack, type SelectedMusic } from '../lib/music'
import MusicCover from './MusicCover'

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
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const { saved, isSaved, toggle: toggleSaved } = useSavedMusic()
  const { data: community = [], isLoading: communityLoading } = useCommunityTracks()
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
  const songFileRef = useRef<HTMLInputElement>(null)
  const coverFileRef = useRef<HTMLInputElement>(null)

  useEffect(() => () => { audioRef.current?.pause() }, [])
  useEffect(() => () => { if (coverPreview) URL.revokeObjectURL(coverPreview) }, [coverPreview])

  // Lock page scroll + Escape to close while the sheet is open.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey) }
  }, [onClose])

  function preview(url: string, id: string) {
    if (playing === id) { audioRef.current?.pause(); setPlaying(null); return }
    audioRef.current?.pause()
    const a = new Audio(url)
    a.volume = 0.8
    a.onended = () => setPlaying(null)
    void a.play().catch(() => setPlaying(null))
    audioRef.current = a
    setPlaying(id)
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
    (t.title + ' ' + t.artist + ' ' + t.mood).toLowerCase().includes(query.toLowerCase()))

  async function publish() {
    if (!requireAuth() || !user) return
    if (!songFile) { setUploadError('Choose the song file first (MP3 or M4A).'); return }
    if (!songTitle.trim()) { setUploadError('Write the song title.'); return }
    if (!songArtist.trim()) { setUploadError('Write the artist name — this is the copyright credit everyone will see.'); return }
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
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal-pop max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 dark:bg-zinc-900 sm:rounded-3xl">
        <div className="mb-3 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-gradient text-white"><Music2 className="h-5 w-5" /></span>
          <div className="flex-1">
            <h2 className="font-bold leading-tight">Add music</h2>
            <p className="text-xs text-zinc-500">Rifav beats + songs from everyone — free to use</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close music picker" className="rounded-full bg-zinc-100 p-1.5 dark:bg-zinc-800"><X className="h-5 w-5" /></button>
        </div>

        <label className="flex items-center gap-2 rounded-full bg-zinc-100 px-3 py-2 dark:bg-zinc-800">
          <Search className="h-4 w-4 text-zinc-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search music, artist…" className="w-full bg-transparent text-sm outline-none" aria-label="Search music" />
        </label>

        <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1">
          {['All', 'Community', 'Saved', ...MOODS.slice(1)].map((m) => (
            <button key={m} type="button" onClick={() => setMood(m)}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${mood === m ? 'bg-brand-gradient text-white' : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800'}`}>{m}</button>
          ))}
        </div>

        <div className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
          {tracks.map((t) => {
            const selected = value?.url === t.url
            const owner = 'ownerUsername' in t ? (t as { ownerUsername?: string }).ownerUsername : undefined
            return (
              <div key={t.id} className="flex items-center gap-3 py-2.5">
                <button type="button" onClick={() => preview(t.url, t.id)} aria-label={`Preview ${t.title}`}
                  className="relative shrink-0 transition active:scale-95">
                  <MusicCover coverUrl={t.coverUrl} title={t.title} size={44} />
                  <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/35 text-white">
                    {playing === t.id ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                  </span>
                </button>
                <button type="button" className="min-w-0 flex-1 text-left"
                  onClick={() => onChange({ url: t.url, title: t.title, artist: t.artist, coverUrl: t.coverUrl, startSec: value?.startSec ?? 0, volume: value?.volume ?? 0.8 })}>
                  <span className="block truncate text-sm font-semibold">{t.title}</span>
                  <span className="block truncate text-xs text-zinc-500">
                    {t.artist}{owner ? ` · by @${owner}` : ''} · {t.mood}{t.durationSec ? ' · 0:30' : ''}
                  </span>
                </button>
                {selected && <Check className="h-5 w-5 shrink-0 text-emerald-500" />}
                <button type="button" onClick={() => toggleSaved({ url: t.url, title: t.title, artist: t.artist, coverUrl: t.coverUrl })}
                  aria-label={isSaved(t.url) ? `Remove ${t.title} from saved music` : `Save ${t.title}`}
                  aria-pressed={isSaved(t.url)} className="shrink-0 rounded-full p-1.5 transition active:scale-90">
                  <Bookmark className={`h-5 w-5 ${isSaved(t.url) ? 'fill-current text-brand-pink' : 'text-zinc-400'}`} />
                </button>
              </div>
            )
          })}
          {tracks.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-500">
              {mood === 'Saved'
                ? 'No saved music yet — tap the bookmark on any song to save it here.'
                : mood === 'Community'
                  ? (communityLoading ? 'Loading community songs…' : 'No community songs yet — upload yours below and everyone can use it.')
                  : 'No music found.'}
            </p>
          )}
        </div>

        {!showUpload ? (
          <>
            <button type="button" onClick={() => { if (requireAuth()) setShowUpload(true) }}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-full border border-dashed border-zinc-300 py-2.5 text-sm font-semibold dark:border-zinc-700">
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
              className="flex w-full items-center justify-center gap-2 rounded-full border border-dashed border-zinc-300 bg-white py-2.5 text-sm font-semibold dark:border-zinc-700 dark:bg-zinc-900">
              <Music2 className="h-4 w-4" /> {songFile ? songFile.name.slice(0, 34) : 'Choose song file (MP3 / M4A)'}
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
                onClick={() => setShowUpload(false)}>Cancel</button>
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
              <input type="range" min={0} max={25} step={1} value={value.startSec} className="w-full accent-pink-500"
                onChange={(e) => onChange({ ...value, startSec: Number(e.target.value) })} aria-label="Music start second" />
            </label>
            <label className="block text-xs font-medium text-zinc-500">Volume {Math.round(value.volume * 100)}%
              <input type="range" min={0} max={1} step={0.05} value={value.volume} className="w-full accent-pink-500"
                onChange={(e) => onChange({ ...value, volume: Number(e.target.value) })} aria-label="Music volume" />
            </label>
            <div className="flex gap-2">
              <button type="button" className="btn-brand flex-1 !py-2 text-sm" onClick={onClose}>Use this music</button>
              <button type="button" className="btn-ghost border border-zinc-300 text-sm dark:border-zinc-700" onClick={() => onChange(null)}>Remove</button>
            </div>
          </div>
        )}
      </div>
    </div>
    , document.body)
}
