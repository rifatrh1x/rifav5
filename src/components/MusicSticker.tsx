import { useEffect, useRef, useState } from 'react'
import { Bookmark, Music2, Pause, Play } from 'lucide-react'
import AudioSheet from './AudioSheet'
import MusicCover from './MusicCover'
import { useSavedMusic } from '../lib/savedMusic'
import { claimMusicPlayback, releaseMusicPlayback } from '../lib/musicPlayback'

/**
 * Instagram-style music sticker: disc tap plays/pauses, tapping the song
 * name opens the audio page (uses, Save, "Use this audio"), and the
 * bookmark saves the song. `showActions={false}` in the composer preview.
 */
export default function MusicSticker({ url, title, artist, coverUrl, startSec = 0, volume = 0.8, dark = false, autoPlay = false, showActions = true }: {
  url: string; title: string; artist: string; coverUrl?: string | null; startSec?: number; volume?: number; dark?: boolean; autoPlay?: boolean; showActions?: boolean
}) {
  const [playing, setPlaying] = useState(false)
  const [playError, setPlayError] = useState(false)
  const [showAudio, setShowAudio] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const { isSaved, toggle } = useSavedMusic()
  const saved = isSaved(url)

  useEffect(() => {
    const a = new Audio(url)
    a.loop = true
    a.volume = volume
    a.preload = 'metadata'
    audioRef.current = a
    a.onerror = () => { setPlaying(false); setPlayError(true) }
    if (autoPlay) {
      a.currentTime = startSec
      claimMusicPlayback(a, () => setPlaying(false))
      void a.play().then(() => setPlaying(true)).catch(() => { setPlaying(false); setPlayError(true) })
    }
    return () => { a.pause(); releaseMusicPlayback(a); audioRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url])

  function togglePlay() {
    const a = audioRef.current
    if (!a) return
    if (playing) { a.pause(); releaseMusicPlayback(a); setPlaying(false) }
    else {
      if (a.currentTime < startSec) a.currentTime = startSec
      a.volume = volume
      setPlayError(false)
      claimMusicPlayback(a, () => setPlaying(false))
      void a.play().then(() => setPlaying(true)).catch(() => { setPlaying(false); setPlayError(true) })
    }
  }

  return (
    <>
      <span className={`flex w-full min-w-0 max-w-full items-center gap-2 overflow-hidden rounded-full py-1.5 pl-1.5 pr-2 text-left shadow-soft ${
        dark ? 'bg-black/55 text-white' : 'bg-zinc-900/85 text-white'}`}>
        <button type="button" onClick={togglePlay} aria-label={`${playing ? 'Pause' : 'Play'} music ${title} by ${artist}`} aria-pressed={playing}
          className="relative shrink-0 transition active:scale-95">
          <span className={`block ${playing ? 'animate-spin [animation-duration:3s]' : ''}`}>
            <MusicCover coverUrl={coverUrl} title={title} size={28} rounded="rounded-full" />
          </span>
          <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/35 text-white">
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </span>
        </button>
        <button type="button" disabled={!showActions} onClick={() => setShowAudio(true)}
          aria-label={`Open audio page for ${title}`} className="min-w-0 flex-1 text-left disabled:cursor-default">
          <span className="flex min-w-0 items-center gap-1 text-xs font-bold leading-tight"><Music2 className="h-3 w-3 shrink-0" /><span className="min-w-0 truncate">{title}</span></span>
          <span className="block truncate text-[10px] leading-tight text-white/75">{playError ? 'Could not play — tap to retry' : artist}</span>
        </button>
        {playing && (
          <span className="flex items-end gap-0.5" aria-hidden>
            {[6, 10, 8, 12].map((h, i) => <span key={i} className="w-0.5 animate-pulse rounded bg-white" style={{ height: h }} />)}
          </span>
        )}
        {showActions && (
          <button type="button" onClick={() => toggle({ url, title, artist, coverUrl: coverUrl ?? undefined })}
            aria-label={saved ? `Remove ${title} from saved music` : `Save ${title}`} aria-pressed={saved}
            className="shrink-0 rounded-full p-1 transition active:scale-90">
            <Bookmark className={`h-4 w-4 ${saved ? 'fill-current text-brand-pink' : 'text-white/85'}`} />
          </button>
        )}
      </span>
      {showAudio && <AudioSheet track={{ url, title, artist, coverUrl: coverUrl ?? undefined }} onClose={() => setShowAudio(false)} />}
    </>
  )
}
