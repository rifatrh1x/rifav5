import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from './supabase'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'

export interface SavedMusic {
  id: string
  user_id: string
  music_url: string
  title: string
  artist: string
  cover_url: string | null
  created_at: string
}

export interface MusicRef { url: string; title: string; artist: string; coverUrl?: string }

/** Instagram-style saved audio: bookmark a song, find it again in the picker. */
export function useSavedMusic() {
  const { user } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const key = ['saved-music', user?.id]

  const { data: saved = [], isLoading } = useQuery({
    queryKey: key,
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('saved_music').select('*').eq('user_id', user!.id)
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []) as SavedMusic[]
    },
  })

  const toggleMutation = useMutation({
    mutationFn: async (track: MusicRef) => {
      if (!user) throw new Error('You must be logged in.')
      const existing = saved.find((s) => s.music_url === track.url)
      if (existing) {
        const { error } = await supabase.from('saved_music').delete().eq('id', existing.id)
        if (error) throw error
      } else {
        const { error } = await supabase.from('saved_music').insert({
          user_id: user.id, music_url: track.url, title: track.title, artist: track.artist, cover_url: track.coverUrl ?? null,
        })
        // Unique user+url: a double-tap race just means it is already saved.
        if (error && error.code !== '23505') throw error
      }
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: key }),
  })

  return {
    saved,
    isLoading,
    isSaved: (url: string) => saved.some((s) => s.music_url === url),
    toggling: toggleMutation.isPending,
    toggle: (track: MusicRef) => {
      if (!requireAuth()) return
      // Double-tap guard: a second toggle while the first is in flight
      // used the stale saved list and could re-insert instead of unsaving.
      if (toggleMutation.isPending) return
      toggleMutation.mutate(track)
    },
  }
}
