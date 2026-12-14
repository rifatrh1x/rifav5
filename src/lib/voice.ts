/**
 * Shared voice input for Milr (2026-12-14): used by the Milr page mic
 * and the floating Milr voice button on every page. Web Speech API,
 * bn-BD first with one fresh en-US retry (bn-BD recognition is missing
 * on some phones), interim transcript, visible errors — never silent.
 *
 * Recognition starts IMMEDIATELY inside the tap (user gesture). Do not
 * pre-open getUserMedia: awaiting it loses the gesture and holding the
 * mic stream can block recognition on Chrome/Android — the browser asks
 * for mic permission itself when recognition starts.
 */
import { voiceErrorMessage } from './milrCommands'

export interface VoiceHandlers {
  onListeningChange: (listening: boolean) => void
  /** Interim (partial) transcript while the user is speaking. */
  onInterim: (text: string) => void
  /** Final transcript, ready for the Milr command pipeline. */
  onFinal: (text: string) => void
  /** User-visible error message (BN + EN), never silent failure. */
  onError: (message: string) => void
}

export interface VoiceSession {
  stop: () => void
}

export function startVoiceRecognition(handlers: VoiceHandlers): VoiceSession {
  const w = window as unknown as Record<string, unknown>
  const Ctor = (w.SpeechRecognition || w.webkitSpeechRecognition) as
    | (new () => Record<string, unknown>) | undefined
  if (!Ctor) {
    handlers.onError(voiceErrorMessage('unsupported'))
    return { stop: () => undefined }
  }

  let settled = false
  let triedEnglish = false
  let current: { stop: () => void } | null = null

  const launch = (lang: string) => {
    const rec = new Ctor() as {
      lang: string; interimResults: boolean; continuous: boolean
      onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
      onerror: ((e: { error: string }) => void) | null
      onend: (() => void) | null
      start: () => void; stop: () => void
    }
    rec.lang = lang
    rec.interimResults = true
    rec.continuous = false
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true
        try { rec.stop() } catch { /* already stopped */ }
        handlers.onListeningChange(false)
        handlers.onError(voiceErrorMessage('no-speech'))
      }
    }, 9000)
    rec.onresult = (e) => {
      let interim = ''
      let finalText = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) finalText += r[0].transcript
        else interim += r[0].transcript
      }
      if (interim.trim()) handlers.onInterim(interim.trim())
      if (finalText.trim() && !settled) {
        settled = true
        window.clearTimeout(timer)
        handlers.onListeningChange(false)
        handlers.onFinal(finalText.trim())
      }
    }
    rec.onerror = (e) => {
      window.clearTimeout(timer)
      if (settled) return
      // bn-BD recognition is missing on some phones — one fresh English try.
      if (!triedEnglish && (e.error === 'language-not-supported' || e.error === 'no-speech' || e.error === 'network')) {
        triedEnglish = true
        launch('en-US')
        return
      }
      settled = true
      handlers.onListeningChange(false)
      handlers.onError(voiceErrorMessage(e.error))
    }
    rec.onend = () => {
      if (!settled && !triedEnglish) return // English retry may be starting
      if (!settled) {
        settled = true
        window.clearTimeout(timer)
        handlers.onListeningChange(false)
        handlers.onError(voiceErrorMessage('no-speech'))
      }
    }
    current = rec
    try {
      handlers.onListeningChange(true)
      rec.start()
    } catch {
      settled = true
      handlers.onListeningChange(false)
      handlers.onError(voiceErrorMessage('start-failed'))
    }
  }
  launch('bn-BD')

  return {
    stop: () => {
      settled = true
      try { current?.stop() } catch { /* already stopped */ }
      handlers.onListeningChange(false)
    },
  }
}

/** Spoken replies via Milr's server voice (2026-12-14 final fix).
 * Phone speechSynthesis has no Bengali voice on many phones (silent or
 * bad) and could not be stopped reliably, so confirmations now play
 * real audio from milr-gamma /api/tts (CORS allows Rifav origins),
 * chunk by chunk through one <audio> element. stopSpeaking() interrupts
 * instantly. speechSynthesis remains only as a fallback. */
const TTS_URL = 'https://milr-gamma.vercel.app/api/tts'
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='
let ttsAudio: HTMLAudioElement | null = null
let activeSpeech: { stopped: boolean; abort: AbortController | null; endResolve: (() => void) | null; onState?: (speaking: boolean) => void } | null = null

function ensureAudio(): HTMLAudioElement {
  if (!ttsAudio) { ttsAudio = new Audio(); ttsAudio.preload = 'auto' }
  return ttsAudio
}

export function isSpeaking(): boolean { return !!activeSpeech }

export function stopSpeaking() {
  const s = activeSpeech
  activeSpeech = null
  if (s) {
    s.stopped = true
    try { s.abort?.abort() } catch { /* ignore */ }
    s.endResolve?.()
    s.onState?.(false)
  }
  if (ttsAudio) {
    try { ttsAudio.pause(); ttsAudio.removeAttribute('src'); ttsAudio.load() } catch { /* ignore */ }
  }
  try { window.speechSynthesis?.cancel() } catch { /* ignore */ }
}

function fallbackSpeak(chunk: string, lang: 'bn' | 'en', s: NonNullable<typeof activeSpeech>): Promise<void> {
  return new Promise((resolve) => {
    try {
      const synth = window.speechSynthesis
      if (!synth) { resolve(); return }
      const wantLang = lang === 'bn' ? 'bn-BD' : 'en-US'
      const voices = synth.getVoices() || []
      const pick = (l: string) =>
        voices.find((v) => (v.lang || '').replace('_', '-').toLowerCase() === l.toLowerCase()) ||
        voices.find((v) => (v.lang || '').toLowerCase().startsWith(l.slice(0, 2))) || null
      const voice = pick(wantLang) || pick('en-US') || voices.find((v) => v.default) || voices[0] || null
      const u = new SpeechSynthesisUtterance(chunk)
      u.lang = voice && !pick(wantLang) && voice.lang ? voice.lang.replace('_', '-') : wantLang
      if (voice) u.voice = voice
      u.rate = 0.98
      let settled = false
      const done = () => { if (!settled) { settled = true; s.endResolve = null; resolve() } }
      s.endResolve = done
      u.onend = done
      u.onerror = done
      synth.speak(u)
      try { synth.resume() } catch { /* ignore */ }
      window.setTimeout(() => { if (!settled && !synth.speaking && !synth.pending) done() }, 1600)
      window.setTimeout(done, 30000)
    } catch { resolve() }
  })
}

export function speakText(text: string, lang: 'bn' | 'en', onState?: (speaking: boolean) => void) {
  const clean = text.replace(/[*_#>~|`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000)
  if (!clean) return
  stopSpeaking()
  const s: NonNullable<typeof activeSpeech> = { stopped: false, abort: null, endResolve: null, onState }
  activeSpeech = s
  onState?.(true)
  const chunks = (clean.match(/[^.!?।\n]{1,170}[.!?।]?/g) || [clean]).map((c) => c.trim()).filter(Boolean)
  void (async () => {
    for (const chunk of chunks) {
      if (s.stopped) return
      let played = false
      try {
        const ctrl = new AbortController()
        s.abort = ctrl
        const res = await fetch(TTS_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: chunk.slice(0, 200), lang }),
          signal: ctrl.signal,
        })
        if (!res.ok) throw new Error('tts ' + res.status)
        const blob = await res.blob()
        if (!blob.size || s.stopped) throw new Error('tts empty')
        const url = URL.createObjectURL(blob)
        await new Promise<void>((resolve, reject) => {
          const a = ensureAudio()
          let settled = false
          const done = (err?: Error) => {
            if (settled) return; settled = true
            a.onended = null; a.onerror = null; s.endResolve = null
            URL.revokeObjectURL(url)
            if (err) reject(err); else resolve()
          }
          s.endResolve = () => done()
          a.onended = () => done()
          a.onerror = () => done(new Error('audio error'))
          a.src = url
          const pr = a.play()
          if (pr) pr.catch((e) => done(e as Error))
        })
        played = true
      } catch { /* fall through to phone voice */ }
      if (!played && !s.stopped) await fallbackSpeak(chunk, lang, s)
    }
    if (activeSpeech === s) { activeSpeech = null; onState?.(false) }
  })()
}

/** Unlock audio + speech inside a user tap (Android Chrome only allows
 * playback unlocked by a gesture). Call from tap handlers. */
export function unlockSpeech() {
  try {
    const a = ensureAudio()
    a.muted = true
    a.src = SILENT_WAV
    const pr = a.play()
    if (pr) pr.then(() => { a.pause(); a.muted = false; a.removeAttribute('src') }).catch(() => { a.muted = false })
    else a.muted = false
  } catch { /* ignore */ }
  try {
    const synth = window.speechSynthesis
    if (!synth) return
    synth.getVoices()
    const u = new SpeechSynthesisUtterance('Milr')
    u.volume = 0
    synth.speak(u)
    synth.resume()
  } catch { /* ignore */ }
}
