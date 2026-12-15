export interface MusicTrack { id: string; title: string; artist: string; url: string; mood: string; durationSec: number }
export interface SelectedMusic { url: string; title: string; artist: string; startSec: number; volume: number; file?: File }

/** Original beats generated for Rifav — royalty-free, no copyrighted songs. */
export const MUSIC_LIBRARY: MusicTrack[] = [
  { id: 'dhaka-nights', title: 'Dhaka Nights', artist: 'Rifav Beats', url: '/music/dhaka-nights.mp3', mood: 'Lo-fi', durationSec: 30 },
  { id: 'tangail-sunrise', title: 'Tangail Sunrise', artist: 'Rifav Beats', url: '/music/tangail-sunrise.mp3', mood: 'Pop', durationSec: 30 },
  { id: 'monsoon-vibes', title: 'Monsoon Vibes', artist: 'Rifav Beats', url: '/music/monsoon-vibes.mp3', mood: 'Chill', durationSec: 30 },
  { id: 'rickshaw-ride', title: 'Rickshaw Ride', artist: 'Rifav Beats', url: '/music/rickshaw-ride.mp3', mood: 'Funk', durationSec: 30 },
  { id: 'padma-waves', title: 'Padma Waves', artist: 'Rifav Beats', url: '/music/padma-waves.mp3', mood: 'Chill', durationSec: 30 },
  { id: 'neon-city', title: 'Neon City', artist: 'Rifav Beats', url: '/music/neon-city.mp3', mood: 'EDM', durationSec: 30 },
  { id: 'golden-hour', title: 'Golden Hour', artist: 'Rifav Beats', url: '/music/golden-hour.mp3', mood: 'Pop', durationSec: 30 },
  { id: 'midnight-drive', title: 'Midnight Drive', artist: 'Rifav Beats', url: '/music/midnight-drive.mp3', mood: 'Lo-fi', durationSec: 30 },
  { id: 'festival-joy', title: 'Festival Joy', artist: 'Rifav Beats', url: '/music/festival-joy.mp3', mood: 'Pop', durationSec: 30 },
  { id: 'rainy-window', title: 'Rainy Window', artist: 'Rifav Beats', url: '/music/rainy-window.mp3', mood: 'Chill', durationSec: 30 },
  { id: 'street-beat', title: 'Street Beat', artist: 'Rifav Beats', url: '/music/street-beat.mp3', mood: 'EDM', durationSec: 30 },
  { id: 'dream-away', title: 'Dream Away', artist: 'Rifav Beats', url: '/music/dream-away.mp3', mood: 'Lo-fi', durationSec: 30 },
]
export const MOODS = ['All', 'Pop', 'Lo-fi', 'Chill', 'EDM', 'Funk']
