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

/** Short spoken confirmation for voice commands (bonus, never a blocker).
 * Robust TTS: pick a real voice for the language (bn -> en -> default);
 * an utterance with lang=bn-BD but no Bengali voice installed is silent on
 * many Android phones, so fall back to the fallback voice's own lang.
 * Chunks play sequentially; cancel() is followed by a short delay because
 * speak() in the same tick after cancel() is dropped by Chrome/Android. */
let speakSeq = 0
export function speakText(text: string, lang: 'bn' | 'en') {
  try {
    const synth = window.speechSynthesis
    if (!synth) return
    const clean = text.replace(/[😊🎉✅…🎤]/g, '').trim()
    if (!clean) return
    const wantLang = lang === 'bn' ? 'bn-BD' : 'en-US'
    const voices = synth.getVoices() || []
    const pick = (l: string) =>
      voices.find((v) => (v.lang || '').replace('_', '-').toLowerCase() === l.toLowerCase()) ||
      voices.find((v) => (v.lang || '').toLowerCase().startsWith(l.slice(0, 2))) ||
      null
    const voice = pick(wantLang) || pick('en-US') || voices.find((v) => v.default) || voices[0] || null
    const chunks = clean.match(/[^.!?।\n]{1,170}[.!?।]?/g) || [clean]
    const seq = ++speakSeq
    let i = 0
    const playNext = () => {
      if (seq !== speakSeq || i >= chunks.length) return
      const u = new SpeechSynthesisUtterance(chunks[i].trim())
      u.lang = voice && !pick(wantLang) && voice.lang ? voice.lang.replace('_', '-') : wantLang
      if (voice) u.voice = voice
      u.rate = 0.98
      let advanced = false
      const advance = () => { if (!advanced) { advanced = true; i += 1; playNext() } }
      u.onend = advance
      u.onerror = advance
      synth.speak(u)
      try { synth.resume() } catch { /* ignore */ }
      window.setTimeout(() => {
        if (!advanced && !synth.speaking && !synth.pending) advance()
      }, 1400)
    }
    const wasBusy = synth.speaking || synth.pending
    synth.cancel()
    if (wasBusy) window.setTimeout(playNext, 90)
    else playNext()
  } catch { /* voice is a bonus, never a blocker */ }
}

/** Unlock speech synthesis inside a user tap (Android Chrome may refuse
 * speech that starts long after the gesture). Call from tap handlers. */
export function unlockSpeech() {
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
