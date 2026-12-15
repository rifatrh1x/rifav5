/**
 * Single-playback registry for every music surface (post/story/Reel
 * stickers, picker previews, audio sheet): starting one song pauses
 * whichever was playing before, so two stickers can never overlap.
 * The previous owner is notified so its play/pause UI stays truthful.
 */
let current: { audio: HTMLAudioElement; onStopped: () => void } | null = null

/** Claim playback for `audio`, pausing the previous song if any. */
export function claimMusicPlayback(audio: HTMLAudioElement, onStopped: () => void) {
  if (current && current.audio !== audio) {
    current.audio.pause()
    current.onStopped()
  }
  current = { audio, onStopped }
}

/** Release the claim (pause/unmount) if `audio` still holds it. */
export function releaseMusicPlayback(audio: HTMLAudioElement | null) {
  if (audio && current?.audio === audio) current = null
}
