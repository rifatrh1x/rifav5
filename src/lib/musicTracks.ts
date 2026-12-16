import { useQuery } from '@tanstack/react-query'
import { compressImage, supabase, uploadToBucket } from './supabase'
import type { MusicTrack } from './music'

export interface CommunityTrack extends MusicTrack {
  trackId: string
  ownerId: string
  ownerUsername: string
  source: 'upload' | 'video'
  createdAt: string
}

interface MusicTrackRow {
  id: string
  owner_id: string
  title: string
  artist: string
  audio_url: string
  cover_url: string | null
  source: 'upload' | 'video'
  created_at: string
  owner: { username: string } | null
}

function toTrack(row: MusicTrackRow): CommunityTrack {
  return {
    id: `community-${row.id}`,
    trackId: row.id,
    title: row.title,
    artist: row.artist || (row.owner ? `@${row.owner.username}` : 'Original audio'),
    url: row.audio_url,
    coverUrl: row.cover_url ?? undefined,
    mood: 'Community',
    durationSec: 0,
    ownerId: row.owner_id,
    ownerUsername: row.owner?.username ?? '',
    source: row.source,
    createdAt: row.created_at,
  }
}

/** Songs the community uploaded — public for everyone, reusable by all. */
export function useCommunityTracks() {
  return useQuery({
    queryKey: ['music-tracks'],
    queryFn: async (): Promise<CommunityTrack[]> => {
      const { data, error } = await supabase
        .from('music_tracks')
        .select('*, owner:profiles!music_tracks_owner_id_fkey(username)')
        .order('created_at', { ascending: false })
        .limit(100)
      if (error) throw error
      return ((data ?? []) as MusicTrackRow[]).map(toTrack)
    },
  })
}

/** Look up the registered track behind an audio URL (cover + credit). */
export async function fetchTrackByUrl(url: string): Promise<CommunityTrack | null> {
  const { data, error } = await supabase
    .from('music_tracks')
    .select('*, owner:profiles!music_tracks_owner_id_fkey(username)')
    .eq('audio_url', url)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error || !data) return null
  return toTrack(data as MusicTrackRow)
}

/**
 * Publish a user's own song to the public library: audio + optional cover
 * go to the music bucket, the row credits the artist and the uploader, and
 * from then on anyone can find it in the picker and "Use this audio".
 */
export async function publishSong(opts: {
  userId: string
  audioFile: File
  title: string
  artist: string
  coverFile?: File | null
}): Promise<CommunityTrack> {
  const ext = opts.audioFile.name.split('.').pop()?.toLowerCase() ?? 'mp3'
  if (!['mp3', 'm4a', 'wav'].includes(ext)) throw new Error('Please choose an MP3, M4A or WAV song file.')
  if (opts.audioFile.size > 25 * 1024 * 1024) throw new Error('That song file is over 25 MB — please choose a smaller file.')
  const { url: audioUrl } = await uploadToBucket('music', opts.userId, opts.audioFile, ext)
  let coverUrl: string | null = null
  if (opts.coverFile) {
    const prepared = await compressImage(opts.coverFile, 600, 0.85)
    coverUrl = (await uploadToBucket('music', opts.userId, prepared, 'jpg')).url
  }
  const { data, error } = await supabase
    .from('music_tracks')
    .insert({
      owner_id: opts.userId,
      title: opts.title.trim().slice(0, 80),
      artist: opts.artist.trim().slice(0, 80),
      audio_url: audioUrl,
      cover_url: coverUrl,
      source: 'upload',
    })
    .select('*, owner:profiles!music_tracks_owner_id_fkey(username)')
    .single()
  if (error) throw error
  return toTrack(data as MusicTrackRow)
}

/** Register already-hosted audio (extracted WAV or the video itself). */
export async function registerTrack(opts: {
  userId: string
  title: string
  artist: string
  audioUrl: string
  coverUrl?: string | null
  source: 'upload' | 'video'
}): Promise<CommunityTrack> {
  const { data, error } = await supabase
    .from('music_tracks')
    .insert({
      owner_id: opts.userId,
      title: opts.title.trim().slice(0, 80),
      artist: opts.artist.trim().slice(0, 80),
      audio_url: opts.audioUrl,
      cover_url: opts.coverUrl ?? null,
      source: opts.source,
    })
    .select('*, owner:profiles!music_tracks_owner_id_fkey(username)')
    .single()
  if (error) throw error
  return toTrack(data as MusicTrackRow)
}

/**
 * Extract a video's audio in the browser: WebAudio decode -> mono WAV
 * (22.05 kHz, max 90 s, ~4 MB) so others can reuse it as Original audio
 * without downloading the whole video. Throws when the browser cannot
 * decode the container/codec — callers fall back to the video URL itself
 * (an <audio> element plays the audio track of an mp4/webm in practice).
 */
export async function extractAudioFromVideo(file: File): Promise<Blob> {
  if (file.size > 60 * 1024 * 1024) throw new Error('Video too large to extract audio on this device.')
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) throw new Error('Audio extraction is not supported in this browser.')
  const ctx = new Ctx()
  try {
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer())
    const rate = 22050
    const frames = Math.min(Math.floor(buffer.duration * rate), rate * 90)
    if (frames < rate / 2) throw new Error('No audio track found in this video.')
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
    const ratio = buffer.sampleRate / rate
    const samples = new Int16Array(frames)
    for (let i = 0; i < frames; i++) {
      const src = Math.floor(i * ratio)
      let v = 0
      for (const ch of channels) v += ch[src] ?? 0
      v /= channels.length
      samples[i] = Math.max(-1, Math.min(1, v)) * 0x7fff
    }
    return encodeWav(samples, rate)
  } finally {
    void ctx.close().catch(() => undefined)
  }
}

function encodeWav(samples: Int16Array, sampleRate: number): Blob {
  const dataSize = samples.length * 2
  const buf = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buf)
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  write(0, 'RIFF'); view.setUint32(4, 36 + dataSize, true); write(8, 'WAVE')
  write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true)
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  write(36, 'data'); view.setUint32(40, dataSize, true)
  samples.forEach((s, i) => view.setInt16(44 + i * 2, s, true))
  return new Blob([buf], { type: 'audio/wav' })
}

/** Delete your own uploaded community song (RLS: owner only). */
export async function deleteTrack(trackId: string): Promise<void> {
  const { error } = await supabase.from('music_tracks').delete().eq('id', trackId)
  if (error) throw error
}
