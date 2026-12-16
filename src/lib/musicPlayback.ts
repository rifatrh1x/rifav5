/**
 * Single-playback registry for every audible surface (music stickers,
 * picker previews, audio sheet, voice notes): starting one pauses
 * whichever was playing before, so two songs/voice notes can never
 * overlap. The previous owner is notified so its play/pause UI stays
 * truthful. Calls stop playback outright (see stopMusicPlayback).
 */
let current: { media: HTMLMediaElement; onStopped: () => void } | null = null

/** Claim playback for `media`, pausing the previous owner if any. */
export function claimMusicPlayback(media: HTMLMediaElement, onStopped: () => void) {
  if (current && current.media !== media) {
    const prev = current
    current = null
    try { prev.media.pause() } catch { /* already gone */ }
    try { prev.onStopped() } catch { /* owner unmounted */ }
  }
  current = { media, onStopped }
}

/** Release the claim (pause/unmount) if `media` still holds it. */
export function releaseMusicPlayback(media: HTMLMediaElement | null) {
  if (media && current?.media === media) current = null
}

/** Pause whatever is playing (incoming/outgoing call, sign-out). */
export function stopMusicPlayback() {
  if (!current) return
  const prev = current
  current = null
  try { prev.media.pause() } catch { /* already gone */ }
  try { prev.onStopped() } catch { /* owner unmounted */ }
}
