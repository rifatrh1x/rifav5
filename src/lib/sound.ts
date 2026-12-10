// In-app notification sound — a short Messenger-style "pop/ding".
// Generated with WebAudio (two quick sine blips, ~200ms, soft decay),
// so no audio file is needed. Browsers only allow audio after the user
// has interacted with the page, so we unlock the AudioContext on the
// first tap/click/keypress and stay silent before that.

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
let unlocked = false
let lastPlayedAt = 0

function ensureContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const AC = window.AudioContext
    || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  if (!ctx) ctx = new AC()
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

/**
 * Play the Messenger-style pop: a quick pitch-up blip (like the sound
 * Messenger makes when a message arrives). Throttled so a burst of
 * notifications/messages makes one pop, not a machine gun.
 */
export function playPopSound() {
  if (!soundEnabled() || !unlocked) return
  const now = Date.now()
  if (now - lastPlayedAt < 900) return
  lastPlayedAt = now

  const audio = ensureContext()
  if (!audio) return
  if (audio.state === 'suspended') void audio.resume()

  const t = audio.currentTime
  const gain = audio.createGain()
  gain.connect(audio.destination)
  // Soft attack, gentle decay — pleasant, never alarm-like.
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.16, t + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22)

  // Two-tone blip: ~880Hz popping up to ~1318Hz (Messenger-ish).
  const osc = audio.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(880, t)
  osc.frequency.exponentialRampToValueAtTime(1318, t + 0.07)
  osc.connect(gain)
  osc.start(t)
  osc.stop(t + 0.24)
}
