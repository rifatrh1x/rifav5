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

/** Short spoken confirmation for voice commands (bonus, never a blocker). */
export function speakText(text: string, lang: 'bn' | 'en') {
  try {
    const u = new SpeechSynthesisUtterance(text.replace(/[😊🎉✅…🎤]/g, ''))
    u.lang = lang === 'bn' ? 'bn-BD' : 'en-US'
    u.rate = 0.98
    window.speechSynthesis?.speak(u)
  } catch { /* voice is a bonus, never a blocker */ }
}
