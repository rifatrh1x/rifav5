import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { claimMusicPlayback, releaseMusicPlayback } from '../lib/musicPlayback'

const BAR_COUNT = 56

/** Deterministic fallback bars, used until (or if) the real waveform decodes. */
function fallbackPeaks(seed: string): number[] {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return Array.from({ length: BAR_COUNT }, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0
    const wave = 0.45 + 0.35 * Math.sin(i / 4.5)
    return Math.min(1, Math.max(0.15, wave * (0.5 + (h % 100) / 200)))
  })
}

/** Decode an audio URL into normalized peak values for a waveform display. */
export async function decodePeaks(src: string, bars = BAR_COUNT): Promise<number[] | null> {
  try {
    const res = await fetch(src)
    if (!res.ok) return null
    const buffer = await res.arrayBuffer()
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctx()
    try {
      const audio = await ctx.decodeAudioData(buffer)
      const channel = audio.getChannelData(0)
      const block = Math.max(1, Math.floor(channel.length / bars))
      const peaks: number[] = []
      for (let i = 0; i < bars; i++) {
        let max = 0
        const start = i * block
        for (let j = 0; j < block; j += Math.max(1, Math.floor(block / 64))) {
          const v = Math.abs(channel[start + j] ?? 0)
          if (v > max) max = v
        }
        peaks.push(Math.min(1, Math.max(0.08, max)))
      }
      return peaks
    } finally {
      void ctx.close().catch(() => undefined)
    }
  } catch {
    return null
  }
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

/**
 * Voice-note player: play/pause button, a real waveform decoded from the audio
 * file, click-to-seek and a progress fill in the brand pink.
 */
export default function VoicePlayer({ src, durationHint, variant = 'default' }: {
  src: string
  durationHint?: number | null
  /** 'own'/'other' = inside a chat bubble (transparent, bubble-coloured bars). */
  variant?: 'default' | 'own' | 'other'
}) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(durationHint ?? 0)
  const [peaks, setPeaks] = useState<number[]>(() => fallbackPeaks(src))

  // Voice notes share the single-playback registry with music: starting
  // one pauses any song/other voice note, and vice versa.
  useEffect(() => () => {
    audioRef.current?.pause()
    releaseMusicPlayback(audioRef.current)
  }, [])

  useEffect(() => {
    let cancelled = false
    void decodePeaks(src).then((real) => {
      if (!cancelled && real) setPeaks(real)
    })
    return () => { cancelled = true }
  }, [src])

  const progress = duration > 0 ? current / duration : 0

  function toggle() {
    const audio = audioRef.current
    if (!audio) return
    if (playing) { audio.pause(); releaseMusicPlayback(audio) }
    else {
      claimMusicPlayback(audio, () => setPlaying(false))
      void audio.play().catch(() => { releaseMusicPlayback(audio); setPlaying(false) })
    }
  }

  function seek(e: React.MouseEvent<HTMLDivElement>) {
    const audio = audioRef.current
    if (!audio || !duration) return
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
    audio.currentTime = ratio * duration
    setCurrent(audio.currentTime)
  }

  return (
    <div className={variant === 'default'
        ? 'mt-3 flex items-center gap-3 rounded-2xl bg-zinc-100 px-3 py-2.5 dark:bg-zinc-800'
        : 'flex min-w-52 items-center gap-2.5 py-0.5'} aria-label="Voice message player">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={(e) => { releaseMusicPlayback(e.currentTarget); setPlaying(false); setCurrent(0) }}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-soft transition active:scale-95 ${variant === 'own' ? 'bg-white/25 text-white' : 'bg-brand-gradient text-white'}`}
      >
        {playing ? <Pause className="h-5 w-5 fill-white" /> : <Play className="ml-0.5 h-5 w-5 fill-white" />}
      </button>
      <div
        className="flex h-10 flex-1 cursor-pointer items-center gap-[2px]"
        role="slider"
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(current)}
        onClick={seek}
      >
        {peaks.map((peak, i) => {
          const played = i / peaks.length <= progress
          return (
            <span
              key={i}
              className={`w-full min-w-[2px] rounded-full transition-colors ${variant === 'own'
                  ? (played ? 'bg-white' : 'bg-white/40')
                  : (played ? 'bg-brand-pink' : 'bg-zinc-300 dark:bg-zinc-600')}`}
              style={{ height: `${Math.round(peak * 100)}%` }}
            />
          )
        })}
      </div>
      <span className={`shrink-0 text-xs font-medium tabular-nums ${variant === 'own' ? 'text-white/90' : 'text-zinc-500'}`}>
        {formatTime(playing || current > 0 ? current : duration)}
      </span>
    </div>
  )
}
