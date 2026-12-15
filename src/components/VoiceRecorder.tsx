import { useEffect, useRef, useState } from 'react'
import { Mic, Square, Trash2 } from 'lucide-react'
import VoicePlayer from './VoicePlayer'

export interface RecordedVoice {
  blob: Blob
  durationSec: number
  /** File extension matching the recorded mime type: webm | ogg | mp4 | mp3 */
  ext: string
  mimeType: string
}

const MAX_SECONDS = 60

const MIME_CANDIDATES: { type: string; ext: string }[] = [
  { type: 'audio/webm;codecs=opus', ext: 'webm' },
  { type: 'audio/webm', ext: 'webm' },
  { type: 'audio/ogg;codecs=opus', ext: 'ogg' },
  { type: 'audio/mp4', ext: 'mp4' }, // Safari
  { type: 'audio/mpeg', ext: 'mp3' },
]

function pickMime(): { type: string; ext: string } | null {
  if (typeof MediaRecorder === 'undefined') return null
  return MIME_CANDIDATES.find((c) => MediaRecorder.isTypeSupported(c.type)) ?? null
}

/**
 * Voice recorder for the composer: tap to record (max 60s) with a live
 * waveform, then preview, re-record or attach the clip to the post.
 */
export default function VoiceRecorder({
  onChange,
  resetSignal = 0,
}: {
  onChange: (voice: RecordedVoice | null) => void
  /** Increment to force the recorder back to its idle state (e.g. after posting). */
  resetSignal?: number
}) {
  const [state, setState] = useState<'idle' | 'recording' | 'recorded'>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const streamRef = useRef<MediaStream | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const rafRef = useRef<number>(0)
  const timerRef = useRef<number>(0)
  const startedAtRef = useRef(0)
  const mimeRef = useRef<{ type: string; ext: string }>({ type: 'audio/webm', ext: 'webm' })

  // Stop mic + animation if the composer unmounts mid-recording.
  useEffect(() => () => {
    cancelAnimationFrame(rafRef.current)
    window.clearInterval(timerRef.current)
    streamRef.current?.getTracks().forEach((t) => t.stop())
  }, [])

  function drawWaveform(analyser: AnalyserNode) {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const data = new Uint8Array(analyser.fftSize)
    const render = () => {
      analyser.getByteTimeDomainData(data)
      const { width, height } = canvas
      ctx.clearRect(0, 0, width, height)
      const bars = 48
      const step = Math.floor(data.length / bars)
      const barWidth = width / bars
      const gradient = ctx.createLinearGradient(0, 0, width, 0)
      gradient.addColorStop(0, '#7c3aed')
      gradient.addColorStop(0.5, '#ec4899')
      gradient.addColorStop(1, '#f97316')
      ctx.fillStyle = gradient
      for (let i = 0; i < bars; i++) {
        let max = 0
        for (let j = 0; j < step; j += 16) {
          const v = Math.abs((data[i * step + j] ?? 128) - 128) / 128
          if (v > max) max = v
        }
        const h = Math.max(3, max * height * 1.8)
        ctx.beginPath()
        ctx.roundRect(i * barWidth + 1, (height - h) / 2, barWidth - 2, h, 2)
        ctx.fill()
      }
      rafRef.current = requestAnimationFrame(render)
    }
    render()
  }

  async function startRecording() {
    setError(null)
    const mime = pickMime()
    if (!mime) { setError('Voice recording is not supported in this browser.'); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      mimeRef.current = mime
      chunksRef.current = []
      const recorder = new MediaRecorder(stream, { mimeType: mime.type })
      recorderRef.current = recorder
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data) }
      recorder.onstop = () => {
        cancelAnimationFrame(rafRef.current)
        window.clearInterval(timerRef.current)
        stream.getTracks().forEach((t) => t.stop())
        const durationSec = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000))
        const blob = new Blob(chunksRef.current, { type: mime.type.split(';')[0] })
        setPreviewUrl((old) => {
          if (old) URL.revokeObjectURL(old)
          return URL.createObjectURL(blob)
        })
        setState('recorded')
        onChange({ blob, durationSec, ext: mime.ext, mimeType: mime.type.split(';')[0] })
      }
      recorder.start(250)
      startedAtRef.current = Date.now()
      setElapsed(0)
      setState('recording')

      const audioCtx = new AudioContext()
      const analyser = audioCtx.createAnalyser()
      analyser.fftSize = 2048
      audioCtx.createMediaStreamSource(stream).connect(analyser)
      analyserRef.current = analyser
      requestAnimationFrame(() => drawWaveform(analyser))

      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAtRef.current) / 1000)
        setElapsed(secs)
        if (secs >= MAX_SECONDS) stopRecording()
      }, 250)
    } catch {
      setError('Microphone access was denied. Allow microphone permission to record a voice post.')
    }
  }

  function stopRecording() {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
  }

  function discard() {
    setPreviewUrl((old) => {
      if (old) URL.revokeObjectURL(old)
      return null
    })
    setElapsed(0)
    setState('idle')
    onChange(null)
  }

  useEffect(() => {
    if (resetSignal > 0) discard()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal])

  if (state === 'recorded' && previewUrl) {
    return (
      <div className="mb-3 rounded-2xl bg-zinc-100 p-2 dark:bg-zinc-800">
        <div className="flex items-center gap-2 px-1">
          <span className="flex-1 text-xs font-medium text-zinc-500">Voice post ready — preview it, or discard and re-record.</span>
          <button type="button" className="btn-ghost !px-2.5 text-red-500" onClick={discard} aria-label="Discard recording">
            <Trash2 className="h-4 w-4" /> Discard
          </button>
        </div>
        <VoicePlayer src={previewUrl} />
      </div>
    )
  }

  if (state === 'recording') {
    return (
      <div className="mb-3 rounded-2xl bg-zinc-100 p-3 dark:bg-zinc-800" aria-live="polite">
        <canvas ref={canvasRef} width={560} height={56} className="h-14 w-full" aria-hidden />
        <div className="mt-2 flex items-center gap-3">
          <span className="flex items-center gap-2 text-sm font-semibold text-red-500">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
            {elapsed}s / {MAX_SECONDS}s
          </span>
          <button type="button" className="btn-brand ml-auto !px-4 !py-2 text-sm" onClick={stopRecording}>
            <Square className="h-4 w-4 fill-white" /> Stop &amp; preview
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="mb-3">
      <button
        type="button"
        className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-zinc-300 px-4 py-3 text-sm font-medium text-zinc-500 transition hover:border-brand-pink hover:text-brand-pink dark:border-zinc-700"
        onClick={() => void startRecording()}
      >
        <Mic className="h-5 w-5" /> Tap to record a voice post (up to {MAX_SECONDS} seconds)
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-red-500">{error}</p>}
    </div>
  )
}
