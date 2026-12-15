import { useEffect, useRef, useState } from 'react'
import { Music2, Pause, Play } from 'lucide-react'

/** Instagram-style music sticker: tap to play/pause, shows song + artist. */
export default function MusicSticker({ url, title, artist, startSec = 0, volume = 0.8, dark = false, autoPlay = false }: {
  url: string; title: string; artist: string; startSec?: number; volume?: number; dark?: boolean; autoPlay?: boolean
}) {
  const [playing, setPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    const a = new Audio(url)
    a.loop = true
    a.volume = volume
    a.preload = 'metadata'
    audioRef.current = a
    if (autoPlay) {
      a.currentTime = startSec
      void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
    }
    return () => { a.pause(); audioRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url])

  function toggle() {
    const a = audioRef.current
    if (!a) return
    if (playing) { a.pause(); setPlaying(false) }
    else {
      if (a.currentTime < startSec) a.currentTime = startSec
      a.volume = volume
      void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
    }
  }

  return (
    <button type="button" onClick={toggle} aria-label={`${playing ? 'Pause' : 'Play'} music ${title} by ${artist}`} aria-pressed={playing}
      className={`inline-flex max-w-full items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-left shadow-soft backdrop-blur transition active:scale-95 ${
        dark ? 'bg-black/55 text-white' : 'bg-zinc-900/85 text-white'}`}>
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-gradient ${playing ? 'animate-spin [animation-duration:3s]' : ''}`}>
        {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1 truncate text-xs font-bold leading-tight"><Music2 className="h-3 w-3 shrink-0" />{title}</span>
        <span className="block truncate text-[10px] leading-tight text-white/75">{artist}</span>
      </span>
      {playing && (
        <span className="flex items-end gap-0.5" aria-hidden>
          {[6, 10, 8, 12].map((h, i) => <span key={i} className="w-0.5 animate-pulse rounded bg-white" style={{ height: h }} />)}
        </span>
      )}
    </button>
  )
}
