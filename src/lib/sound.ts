// In-app notification sounds — premium Messenger-style chimes generated
// with WebAudio (no audio file needed): layered sine + triangle
// arpeggios with a soft harmonic shimmer, run through a compressor so
// they can be properly loud on phone speakers without clipping or
// sounding harsh. Two variants:
//   • playMessageSound()      — bright two-note "pop" for chat messages
//   • playNotificationSound() — warmer three-note chime for likes etc.
//   • playPopSound()          — kept for existing callers (Layout,
//                               Settings test button); plays the
//                               notification chime.
// Honest limit: this only covers the app while it is open. When Rifav
// is closed, the push notification sound is chosen by the phone's OS
// and cannot be changed from the web app.
//
// Browsers only allow audio after the user has interacted with the
// page, so we unlock the AudioContext on the first tap/click/keypress
// and stay silent before that.

const SOUND_KEY = 'rifav-sound'

export function soundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setSoundEnabled(on: boolean) {
  try {
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off')
  } catch {
    /* private mode — sound just stays at the default */
  }
}

let ctx: AudioContext | null = null
let master: GainNode | null = null
let unlocked = false
let lastPlayedAt = 0

function ensureContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const AC = window.AudioContext
    || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  if (!ctx) {
    ctx = new AC()
    // Master chain: gain -> compressor (limiter-ish) -> speakers.
    // The compressor is what lets the chime be loud and full without
    // distorting on small phone speakers.
    master = ctx.createGain()
    master.gain.value = 0.9
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -18
    limiter.knee.value = 12
    limiter.ratio.value = 12
    limiter.attack.value = 0.002
    limiter.release.value = 0.18
    master.connect(limiter)
    limiter.connect(ctx.destination)
  }
  return ctx
}

/** Call once from the app shell: unlock audio on first user interaction. */
export function installSoundUnlock() {
  if (unlocked || typeof window === 'undefined') return
  const unlock = () => {
    const audio = ensureContext()
    if (audio && audio.state === 'suspended') void audio.resume()
    unlocked = true
    window.removeEventListener('pointerdown', unlock)
    window.removeEventListener('keydown', unlock)
  }
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
}

interface Note {
  /** Frequency in Hz. */
  freq: number
  /** Start offset in seconds from the chime start. */
  at: number
  /** Peak gain for this note (before the master limiter). */
  gain: number
  /** Decay length in seconds. */
  decay: number
}

/**
 * One premium note: sine fundamental + triangle octave shimmer + a
 * whisper of fifth, with a fast-but-soft attack and a long smooth
 * exponential decay — the layered recipe behind polished app chimes.
 */
function playNote(audio: AudioContext, start: number, note: Note) {
  if (!master) return
  const layers: { type: OscillatorType; mult: number; level: number }[] = [
    { type: 'sine', mult: 1, level: 1 },
    { type: 'triangle', mult: 2, level: 0.32 },
    { type: 'sine', mult: 3, level: 0.1 },
  ]
  for (const layer of layers) {
    const osc = audio.createOscillator()
    osc.type = layer.type
    osc.frequency.value = note.freq * layer.mult
    const gain = audio.createGain()
    const peak = note.gain * layer.level
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + note.decay)
    osc.connect(gain)
    gain.connect(master)
    osc.start(start)
    osc.stop(start + note.decay + 0.05)
  }
}

function playChime(notes: Note[]) {
  if (!soundEnabled() || !unlocked) return
  const now = Date.now()
  // Throttle: a burst of messages/notifications makes one chime,
  // not a machine gun.
  if (now - lastPlayedAt < 900) return
  lastPlayedAt = now

  const audio = ensureContext()
  if (!audio) return
  if (audio.state === 'suspended') void audio.resume()
  const t = audio.currentTime + 0.01
  for (const note of notes) playNote(audio, t + note.at, note)
}

/**
 * Chat message: bright Messenger-like pop — E6 rising to B6 with a
 * sparkle on top. Short, friendly, clearly audible.
 */
export function playMessageSound() {
  playChime([
    { freq: 1318.5, at: 0, gain: 0.5, decay: 0.28 }, // E6
    { freq: 1975.5, at: 0.07, gain: 0.55, decay: 0.42 }, // B6
    { freq: 2637, at: 0.14, gain: 0.22, decay: 0.5 }, // E7 sparkle
  ])
}

/**
 * General notification (like, comment, follow…): a warmer, premium
 * three-note arpeggio — C6 → E6 → G6 — a little longer and rounder
 * than the message pop so the two are easy to tell apart.
 */
export function playNotificationSound() {
  playChime([
    { freq: 1046.5, at: 0, gain: 0.45, decay: 0.45 }, // C6
    { freq: 1318.5, at: 0.09, gain: 0.48, decay: 0.5 }, // E6
    { freq: 1568, at: 0.18, gain: 0.52, decay: 0.7 }, // G6
    { freq: 2093, at: 0.27, gain: 0.18, decay: 0.65 }, // C7 shimmer
  ])
}

/** Back-compatible name for existing callers; plays the notification chime. */
export function playPopSound() {
  playNotificationSound()
}
