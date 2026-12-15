import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, Heart, MessageCircle, Send, Trash2, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import type { Profile, Story, StoryCommentWithAuthor } from '../types/database'
import Avatar from './Avatar'
import MusicSticker from './MusicSticker'
import { StoryHighlightAction } from './StoryHighlights'

interface ViewerRow {
  viewer_id: string
  viewed_at: string
  viewer: Profile | null
}

/**
 * One story viewer used everywhere (Feed Vibes + Profile), Facebook/
 * Instagram style: the bottom bar ALWAYS shows Views (eye + count),
 * Like (heart + count) and Comments (bubble + count) — on phones too.
 * Own story: tapping Views opens the viewers list (who saw it, who
 * liked). Other people's story: a reply box is always visible.
 * Counts update live via realtime (story-badges.sql adds the tables
 * to the realtime publication).
 */
export default function StoryViewer({
  story,
  author,
  onClose,
}: {
  story: Story
  author: Profile | null
  onClose: () => void
}) {
  const { user } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const isOwn = !!user && user.id === story.author_id
  const [panel, setPanel] = useState<'none' | 'viewers' | 'comments'>('none')
  const [reply, setReply] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [portrait, setPortrait] = useState(true)

  const { data: likes } = useQuery({
    queryKey: ['story-likes', story.id, user?.id],
    queryFn: async () => {
      const { data } = await supabase.from('story_likes').select('user_id').eq('story_id', story.id)
      const rows = (data ?? []) as unknown as { user_id: string }[]
      return {
        count: rows.length,
        mine: !!user && rows.some((r) => r.user_id === user.id),
        ids: new Set(rows.map((r) => r.user_id)),
      }
    },
  })

  const { data: comments } = useQuery({
    queryKey: ['story-comments', story.id],
    queryFn: async () => {
      const { data, error: err } = await supabase
        .from('story_comments')
        .select('*, author:profiles!story_comments_user_id_fkey(*)')
        .eq('story_id', story.id)
        .order('created_at', { ascending: true })
        .limit(100)
      if (err) throw err
      return (data ?? []) as unknown as StoryCommentWithAuthor[]
    },
  })

  // Real view count from story_views (owner can read all rows; others
  // only their own row, so fall back to the story's view_count).
  const { data: viewers } = useQuery({
    queryKey: ['story-viewers', story.id],
    enabled: isOwn,
    queryFn: async () => {
      const { data, error: err } = await supabase
        .from('story_views')
        .select('viewer_id, viewed_at, viewer:profiles!story_views_viewer_id_fkey(*)')
        .eq('story_id', story.id)
        .order('viewed_at', { ascending: false })
        .limit(200)
      if (err) throw err
      return (data ?? []) as unknown as ViewerRow[]
    },
  })
  const viewCount = isOwn && viewers ? viewers.length : story.view_count

  // Live counts while the viewer is open.
  useEffect(() => {
    const channel = supabase
      .channel(`story-live-${story.id}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'story_likes', filter: `story_id=eq.${story.id}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['story-likes', story.id] }) })
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'story_comments', filter: `story_id=eq.${story.id}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['story-comments', story.id] }) })
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'story_views', filter: `story_id=eq.${story.id}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['story-viewers', story.id] }) })
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [story.id, queryClient])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [onClose])

  async function toggleLike() {
    if (!requireAuth() || !user || busy) return
    setBusy(true)
    const { error: err } = likes?.mine
      ? await supabase.from('story_likes').delete().eq('story_id', story.id).eq('user_id', user.id)
      : await supabase.from('story_likes').insert({ story_id: story.id, user_id: user.id })
    setBusy(false)
    if (err) { setError(err.message); return }
    setError(null)
    void queryClient.invalidateQueries({ queryKey: ['story-likes', story.id] })
  }

  async function sendReply(e: FormEvent) {
    e.preventDefault()
    if (!requireAuth() || !user || !reply.trim() || busy) return
    setBusy(true)
    const { error: err } = await supabase.from('story_comments').insert({
      story_id: story.id, user_id: user.id, content: reply.trim(),
    })
    setBusy(false)
    if (err) { setError(err.message); return }
    setError(null)
    setReply('')
    setPanel('comments')
    void queryClient.invalidateQueries({ queryKey: ['story-comments', story.id] })
  }

  async function deleteComment(id: string) {
    const { error: err } = await supabase.from('story_comments').delete().eq('id', id)
    if (err) { setError(err.message); return }
    void queryClient.invalidateQueries({ queryKey: ['story-comments', story.id] })
  }

  const pill =
    'flex min-h-11 items-center gap-1.5 rounded-full bg-black/45 px-3.5 py-2 text-sm font-semibold text-white backdrop-blur transition active:scale-95'

  const hasImage = story.media_type === 'image' && !!story.media_url

  return createPortal(
    <div className="overlay-fade fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-black sm:bg-black/90 sm:p-4"
      role="dialog" aria-modal="true" aria-label={isOwn ? 'Your story' : `${author?.display_name ?? 'Story'}`}>
      {/* Blurred fill so tall phones / wide screens never show the app
          or hard black bars around the 9:16 story stage. */}
      {hasImage && (
        <img src={story.media_url!} alt="" aria-hidden decoding="async"
          className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-60 blur-3xl saturate-150" />
      )}
      <div className="pointer-events-none absolute inset-0 bg-black/35" />
      <button type="button" aria-hidden tabIndex={-1} className="absolute inset-0 cursor-default" onClick={onClose} />
      {/* Exact 9:16 stage: fills the phone width, height capped by the
          screen; on desktop a centered 9:16 card. */}
      <div
        className="relative flex h-dvh w-full min-w-0 flex-col overflow-hidden sm:h-[min(94dvh,177.78vw)] sm:w-[min(26rem,52.88dvh)] sm:rounded-3xl"
        style={{ background: story.background ?? 'linear-gradient(135deg,#7c3aed,#ec4899,#f97316)' }}
      >
        {hasImage && (
          <>
            {/* Blurred copy fills the stage behind non-9:16 photos… */}
            {!portrait && <img src={story.media_url!} alt="" aria-hidden decoding="async"
              className="absolute inset-0 h-full w-full scale-110 object-cover brightness-75 blur-2xl saturate-150" />}
            {/* …and the real photo is contained, never cropped or cut.
                A true 9:16 photo fills the stage edge to edge. */}
            <img src={story.media_url!} alt="" decoding="async"
              onLoad={(e) => setPortrait(e.currentTarget.naturalHeight >= e.currentTarget.naturalWidth)}
              className={`absolute inset-0 h-full w-full ${portrait ? 'object-cover' : 'object-contain'}`} />
          </>
        )}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/55 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/65 to-transparent" />

        <div className="relative flex items-center gap-2 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white">
          {author && <Avatar profile={author} size="sm" />}
          <span className="min-w-0 flex-1 truncate font-semibold drop-shadow">
            {isOwn ? 'Your story' : author?.display_name ?? 'Story'}
          </span>
          <button type="button" aria-label="Close story"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/40"
            onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="relative mt-auto space-y-2.5 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {story.text_content && (
            <p className="px-2 text-center text-xl font-bold text-white drop-shadow">{story.text_content}</p>
          )}
          {story.music_url && (
            <div className="flex justify-center">
              <MusicSticker key={story.id} url={story.music_url} title={story.music_title ?? 'Music'}
                artist={story.music_artist ?? 'Rifav Beats'} coverUrl={story.music_cover_url}
                startSec={story.music_start_sec ?? 0} volume={story.music_volume ?? 0.8} dark autoPlay />
            </div>
          )}
          {error && <p role="alert" className="rounded-xl bg-red-500/85 px-3 py-1.5 text-center text-xs font-medium text-white">{error}</p>}

          {panel === 'viewers' && isOwn && (
            <div className="max-h-52 space-y-1 overflow-y-auto rounded-2xl bg-black/55 p-2.5 text-white backdrop-blur">
              <p className="px-1 pb-1 text-xs font-bold uppercase tracking-wide text-white/70">
                Viewed by {viewCount}
              </p>
              {viewers?.length === 0 && <p className="px-1 py-2 text-sm text-white/75">No views yet.</p>}
              {viewers?.map((v) => (
                <div key={v.viewer_id} className="flex items-center gap-2 rounded-xl px-1 py-1">
                  {v.viewer && <Avatar profile={v.viewer} size="sm" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{v.viewer?.display_name ?? 'Someone'}</span>
                    <span className="block truncate text-xs text-white/65">@{v.viewer?.username ?? ''}</span>
                  </span>
                  {likes?.ids.has(v.viewer_id) && (
                    <Heart className="h-4 w-4 shrink-0 fill-red-400 text-red-400" aria-label="Liked your story" />
                  )}
                </div>
              ))}
            </div>
          )}

          {panel === 'comments' && (
            <div className="max-h-52 space-y-2 overflow-y-auto rounded-2xl bg-black/55 p-2.5 text-white backdrop-blur">
              {comments?.length === 0 && <p className="px-1 py-1 text-sm text-white/75">No comments yet — say something kind.</p>}
              {comments?.map((c) => (
                <div key={c.id} className="flex items-start gap-2 px-1">
                  <Avatar profile={c.author} size="xs" />
                  <p className="min-w-0 flex-1 text-sm leading-snug">
                    <strong>{c.author.display_name}</strong>{' '}
                    <span className="text-white/85">{c.content}</span>
                  </p>
                  {(user?.id === c.user_id || isOwn) && (
                    <button type="button" className="shrink-0 rounded-full bg-white/10 p-1.5" aria-label="Delete comment"
                      onClick={() => void deleteComment(c.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Facebook/Instagram bottom bar — always visible, phones too */}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={pill}
              aria-label={isOwn ? `${viewCount} views — see who viewed` : `${viewCount} views`}
              aria-expanded={panel === 'viewers'}
              onClick={() => { if (isOwn) setPanel(panel === 'viewers' ? 'none' : 'viewers') }}>
              <Eye className="h-5 w-5" /> {viewCount}
              <span className="hidden min-[360px]:inline">Views</span>
            </button>
            <button type="button" className={pill} disabled={busy}
              aria-label={likes?.mine ? 'Unlike this story' : 'Like this story'}
              aria-pressed={!!likes?.mine}
              onClick={() => void toggleLike()}>
              <Heart className={`h-5 w-5 ${likes?.mine ? 'fill-red-400 text-red-400' : ''}`} /> {likes?.count ?? 0}
            </button>
            <button type="button" className={pill}
              aria-label={`${comments?.length ?? 0} comments`}
              aria-expanded={panel === 'comments'}
              onClick={() => setPanel(panel === 'comments' ? 'none' : 'comments')}>
              <MessageCircle className="h-5 w-5" /> {comments?.length ?? 0}
            </button>
            {isOwn && <StoryHighlightAction key={story.id} story={story} className="!bg-black/45 backdrop-blur" />}
          </div>

          {!isOwn && (
            <form onSubmit={sendReply} className="flex items-center gap-2">
              <label className="sr-only" htmlFor={`story-reply-${story.id}`}>Reply to this story</label>
              <input
                id={`story-reply-${story.id}`}
                className="min-h-11 min-w-0 flex-1 rounded-full border border-white/35 bg-black/35 px-4 text-sm text-white placeholder:text-white/70 backdrop-blur focus:outline-none"
                placeholder={`Reply to ${author?.display_name?.split(' ')[0] ?? 'story'}…`}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                maxLength={500}
              />
              <button type="submit" aria-label="Send reply" disabled={!reply.trim() || busy}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-gradient text-white transition active:scale-95 disabled:opacity-50">
                <Send className="h-5 w-5" />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}