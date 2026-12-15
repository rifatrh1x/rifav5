import type { Profile } from '../types/database'

/**
 * Rifav calling helpers — ICE servers, ringtone, formatting.
 *
 * Media is WebRTC peer-to-peer: audio/video flows directly between the
 * two phones, never through Rifav storage or servers, so call length
 * and concurrent calls cost Rifav nothing.
 *
 * ICE: Google's free public STUN finds the direct path for most home
 * Wi-Fi / mobile-data pairs. The Open Relay TURN servers are a free,
 * no-key public relay used only when a strict NAT blocks the direct
 * path — honest limit: it is a shared community service with no
 * uptime/bandwidth guarantee, so a small share of calls on locked-down
 * networks may still fail to connect until Rifav runs its own TURN.
 */
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  {
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:443',
      'turns:openrelay.metered.ca:443',
    ],
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
]

export type CallKind = 'voice' | 'video'
export type CallStatus =
  | 'ringing' | 'accepted' | 'declined' | 'missed'
  | 'cancelled' | 'busy' | 'ended' | 'failed'

export interface CallPeer {
  id: string
  username: string
  display_name: string
  avatar_url: string | null
}

export function peerFromProfile(p: Profile): CallPeer {
  return { id: p.id, username: p.username, display_name: p.display_name, avatar_url: p.avatar_url }
}

/** How long an unanswered call rings before it becomes "missed". */
export const RING_TIMEOUT_MS = 45_000

export function formatCallDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/**
 * Ringtone / ringback generated with WebAudio (no audio file).
 * Incoming: bright two-tone chime repeating. Outgoing: classic soft
 * ringback. Browsers may keep the context suspended until the user has
 * interacted with the page — vibration covers that case on phones.
 */
class Ringtone {
  private ctx: AudioContext | null = null
  private timer: number | null = null
  private nodes: OscillatorNode[] = []

  private ensureCtx(): AudioContext | null {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext
          || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!AC) return null
        this.ctx = new AC()
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return this.ctx
    } catch {
      return null
    }
  }

  private tone(freq: number, startAt: number, dur: number, peak = 0.12) {
    const ctx = this.ctx
    if (!ctx) return
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0, startAt)
    gain.gain.linearRampToValueAtTime(peak, startAt + 0.03)
    gain.gain.setValueAtTime(peak, startAt + dur - 0.05)
    gain.gain.linearRampToValueAtTime(0, startAt + dur)
    osc.connect(gain).connect(ctx.destination)
    osc.start(startAt)
    osc.stop(startAt + dur + 0.05)
    this.nodes.push(osc)
  }

  private burst(kind: 'incoming' | 'outgoing') {
    const ctx = this.ensureCtx()
    if (!ctx) return
    const t = ctx.currentTime + 0.05
    if (kind === 'incoming') {
      // Cheerful rising pair, twice — unmistakably a ring, not a ding.
      this.tone(880, t, 0.28)
      this.tone(1174.66, t + 0.3, 0.34)
      this.tone(880, t + 0.85, 0.28)
      this.tone(1174.66, t + 1.15, 0.4)
      try { navigator.vibrate?.([220, 120, 220, 120, 320]) } catch { /* unsupported */ }
    } else {
      // Soft ringback so the caller hears it is ringing.
      this.tone(440, t, 0.9, 0.045)
      this.tone(480, t, 0.9, 0.045)
    }
  }

  start(kind: 'incoming' | 'outgoing') {
    this.stop()
    this.burst(kind)
    this.timer = window.setInterval(() => this.burst(kind), kind === 'incoming' ? 2400 : 3200)
  }

  stop() {
    if (this.timer !== null) {
      window.clearInterval(this.timer)
      this.timer = null
    }
    for (const n of this.nodes) {
      try { n.stop() } catch { /* already stopped */ }
    }
    this.nodes = []
    try { navigator.vibrate?.(0) } catch { /* unsupported */ }
  }
}

export const ringtone = new Ringtone()

/** Friendly getUserMedia error for the call screen. */
export function mediaErrorMessage(err: unknown, kind: CallKind): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return kind === 'video'
      ? 'Camera and microphone permission was denied. Allow them in your browser settings to call.'
      : 'Microphone permission was denied. Allow it in your browser settings to call.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return kind === 'video' ? 'No camera or microphone was found on this device.' : 'No microphone was found on this device.'
  }
  if (name === 'NotReadableError') {
    return 'Your camera or microphone is busy in another app. Close it and try again.'
  }
  return 'Could not start the call. Check your connection and try again.'
}

export const VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 },
}

export async function getCallMedia(kind: CallKind): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: kind === 'video' ? VIDEO_CONSTRAINTS : false,
  })
}

/**
 * Acquire a FRESH camera track for turning the camera (back) on mid-call.
 * Re-enabling a track that was disabled/stopped leaves a black frame on
 * many phones (the sensor never restarts), so camera on/off always stops
 * the old track and acquires a new one, swapped in with replaceTrack.
 */
export async function getCameraTrack(): Promise<MediaStreamTrack> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS })
  const track = stream.getVideoTracks()[0]
  if (!track) throw new DOMException('No camera track', 'NotFoundError')
  return track
}
