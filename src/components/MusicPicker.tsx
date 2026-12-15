import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bookmark, Check, Music2, Pause, Play, Search, Upload, X } from 'lucide-react'
import { useSavedMusic } from '../lib/savedMusic'
import { MOODS, MUSIC_LIBRARY, type SelectedMusic } from '../lib/music'

export default function MusicPicker({ value, onChange, onClose }: {
  value: SelectedMusic | null
  onChange: (m: SelectedMusic | null) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [mood, setMood] = useState('All')
  const [playing, setPlaying] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const { saved, isSaved, toggle: toggleSaved } = useSavedMusic()

  useEffect(() => () => { audioRef.current?.pause() }, [])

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

  const savedTracks = saved.map((s) => ({
    id: `saved-${s.id}`, title: s.title, artist: s.artist, url: s.music_url, mood: 'Saved', durationSec: 30,
  }))
  const library = mood === 'Saved' ? savedTracks : MUSIC_LIBRARY
  const tracks = library.filter((t) =>
    (mood === 'All' || mood === 'Saved' || t.mood === mood) &&
    (t.title + t.artist + t.mood).toLowerCase().includes(query.toLowerCase()))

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
            <p className="text-xs text-zinc-500">Original Rifav beats — free for everyone</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close music picker" className="rounded-full bg-zinc-100 p-1.5 dark:bg-zinc-800"><X className="h-5 w-5" /></button>
        </div>

        <label className="flex items-center gap-2 rounded-full bg-zinc-100 px-3 py-2 dark:bg-zinc-800">
          <Search className="h-4 w-4 text-zinc-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search music…" className="w-full bg-transparent text-sm outline-none" aria-label="Search music" />
        </label>

        <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1">
          {['All', 'Saved', ...MOODS.slice(1)].map((m) => (
            <button key={m} type="button" onClick={() => setMood(m)}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${mood === m ? 'bg-brand-gradient text-white' : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800'}`}>{m}</button>
          ))}
        </div>

        <div className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
          {tracks.map((t) => {
            const selected = value?.url === t.url
            return (
              <div key={t.id} className="flex items-center gap-3 py-2.5">
                <button type="button" onClick={() => preview(t.url, t.id)} aria-label={`Preview ${t.title}`}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-gradient-soft text-brand-pink">
                  {playing === t.id ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                </button>
                <button type="button" className="min-w-0 flex-1 text-left"
                  onClick={() => onChange({ url: t.url, title: t.title, artist: t.artist, startSec: value?.startSec ?? 0, volume: value?.volume ?? 0.8 })}>
                  <span className="block truncate text-sm font-semibold">{t.title}</span>
                  <span className="block text-xs text-zinc-500">{t.artist} · {t.mood} · 0:30</span>
                </button>
                {selected && <Check className="h-5 w-5 shrink-0 text-emerald-500" />}
                <button type="button" onClick={() => toggleSaved({ url: t.url, title: t.title, artist: t.artist })}
                  aria-label={isSaved(t.url) ? `Remove ${t.title} from saved music` : `Save ${t.title}`}
                  aria-pressed={isSaved(t.url)} className="shrink-0 rounded-full p-1.5 transition active:scale-90">
                  <Bookmark className={`h-5 w-5 ${isSaved(t.url) ? 'fill-current text-brand-pink' : 'text-zinc-400'}`} />
                </button>
              </div>
            )
          })}
          {tracks.length === 0 && <p className="py-6 text-center text-sm text-zinc-500">{mood === 'Saved' ? 'No saved music yet — tap the bookmark on any song to save it here.' : 'No music found.'}</p>}
        </div>

        <input ref={fileRef} type="file" accept="audio/mpeg,audio/mp4,audio/x-m4a,.mp3,.m4a" hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) onChange({ url: URL.createObjectURL(f), title: f.name.replace(/\.(mp3|m4a)$/i, '').slice(0, 60), artist: 'Your upload', startSec: 0, volume: 0.8, file: f })
            e.target.value = ''
          }} />
        <button type="button" onClick={() => fileRef.current?.click()}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-full border border-dashed border-zinc-300 py-2.5 text-sm font-semibold dark:border-zinc-700">
          <Upload className="h-4 w-4" /> Upload your own audio
        </button>
        <p className="mt-1.5 text-center text-[11px] text-zinc-400">Only upload music you have the right to share.</p>

        {value && (
          <div className="mt-4 space-y-3 rounded-2xl bg-zinc-100 p-3 dark:bg-zinc-800">
            <p className="flex items-center gap-2 text-sm font-semibold"><Music2 className="h-4 w-4 text-brand-pink" /> {value.title} · {value.artist}</p>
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
