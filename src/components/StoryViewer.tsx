import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AtSign, Ban, Download, Eye, Flag, Heart, Link2, MessageCircle, MoreVertical,
  Send, Share2, Trash2, X,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import type { Profile, Story, StoryCommentWithAuthor } from '../types/database'
import Avatar from './Avatar'
import MusicSticker from './MusicSticker'
import ReportDialog from './ReportDialog'
import { blockUser, useBlockedIds } from '../lib/moderation'
import { useConfirm } from './ConfirmDialog'
import { StoryHighlightAction } from './StoryHighlights'
import { storyTextStyle, storyMediaStyle, storyStageBackground } from '../lib/storyText'

interface ViewerRow { viewer_id: string; viewed_at: string; viewer: Profile | null }
type Panel = 'none' | 'activity' | 'comments' | 'more'

function timeAgo(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

/**
 * Instagram-style story viewer (matches Rifat's reference screenshot):
 * full-screen rounded story, top progress bar, avatar/name/time + music
 * line, "Say something…" over the story, and a black bottom bar —
 * own story: Activity · Share on… · Send · Mention · More;
 * other's story: reply pill · like · send/share · more.
 * Views/likes/comments/highlight live inside Activity/More.
 */
export default function StoryViewer({ story: firstStory, stories, author, onClose }: {
  story: Story; stories?: Story[]; author: Profile | null; onClose: () => void
}) {
  // One ring per person: all their stories play in order here, with a
  // progress segment each (Instagram). Tap right/left to move.
  const baseList = stories && stories.length > 0 ? stories : [firstStory]
  // Deleted in this session: removed locally at once so Back cannot
  // return to a story that no longer exists (the prop list is stale
  // until the parent refetches).
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set())
  const list = baseList.filter((x) => !deletedIds.has(x.id))
  const [index, setIndex] = useState(() => Math.max(0, baseList.findIndex((x) => x.id === firstStory.id)))
  const story = list[Math.min(index, list.length - 1)]
  const goNext = () => { if (index < list.length - 1) setIndex(index + 1); else onClose() }
  const goPrev = () => { if (index > 0) setIndex(index - 1) }
  const tapRef = useRef<{ x: number; t: number } | null>(null)
  const { user } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const isOwn = !!user && user.id === story.author_id
  const [panel, setPanel] = useState<Panel>('none')
  const [reply, setReply] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [duration, setDuration] = useState(5)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [held, setHeld] = useState(false)
  const [focused, setFocused] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [audioSheetOpen, setAudioSheetOpen] = useState(false)
  const [highlightSheetOpen, setHighlightSheetOpen] = useState(false)
  const [brokenMediaId, setBrokenMediaId] = useState<string | null>(null)
  const blockedIds = useBlockedIds()
  const { ask, confirmDialog } = useConfirm()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const elapsedRef = useRef(0)
  const progressRef = useRef<HTMLSpanElement>(null)
  const paused = held || focused || panel !== 'none' || reporting || confirmDelete || audioSheetOpen || highlightSheetOpen

  const { data: likes, isError: likesError } = useQuery({
    queryKey: ['story-likes', story.id, user?.id],
    queryFn: async () => {
      const { data, error: err } = await supabase.from('story_likes').select('user_id').eq('story_id', story.id)
      if (err) throw err
      const rows = (data ?? []) as unknown as { user_id: string }[]
      return { count: rows.length, mine: !!user && rows.some((r) => r.user_id === user.id), ids: new Set(rows.map((r) => r.user_id)) }
    },
  })
  const { data: comments, isError: commentsError, refetch: refetchComments } = useQuery({
    queryKey: ['story-comments', story.id],
    queryFn: async () => {
      const { data, error: err } = await supabase.from('story_comments')
        .select('*, author:profiles!story_comments_user_id_fkey(*)')
        .eq('story_id', story.id).order('created_at', { ascending: true }).limit(100)
      if (err) throw err
      return (data ?? []) as unknown as StoryCommentWithAuthor[]
    },
  })
  const { data: viewers, isError: viewersError, refetch: refetchViewers } = useQuery({
    queryKey: ['story-viewers', story.id], enabled: isOwn,
    queryFn: async () => {
      const { data, error: err } = await supabase.from('story_views')
        .select('viewer_id, viewed_at, viewer:profiles!story_views_viewer_id_fkey(*)')
        .eq('story_id', story.id).order('viewed_at', { ascending: false }).limit(200)
      if (err) throw err
      return (data ?? []) as unknown as ViewerRow[]
    },
  })
  // Viewers list is capped at 200 rows; never let it shrink the real count.
  const viewCount = isOwn && viewers ? Math.max(story.view_count, viewers.length) : story.view_count

  useEffect(() => {
    setPanel('none'); setReply(''); setError(null); setConfirmDelete(false); setDuration(5)
    setAudioSheetOpen(false); setHeld(false); setFocused(false)
    elapsedRef.current = 0
    if (user && story.author_id !== user.id) {
      void supabase.from('story_views').upsert({ story_id: story.id, viewer_id: user.id })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story.id])

  useEffect(() => {
    const channel = supabase.channel(`story-live-${story.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'story_likes', filter: `story_id=eq.${story.id}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['story-likes', story.id] }) })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'story_comments', filter: `story_id=eq.${story.id}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['story-comments', story.id] }) })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'story_views', filter: `story_id=eq.${story.id}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['story-viewers', story.id] }) })
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [story.id, queryClient])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Close only the top layer, not the whole viewer.
        if (audioSheetOpen || highlightSheetOpen) return // that sheet's own Escape closes it
        else if (reporting) setReporting(false)
        else if (confirmDelete) setConfirmDelete(false)
        else if (panel !== 'none') setPanel('none')
        else onClose()
        return
      }
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (panel !== 'none' || reporting || confirmDelete || highlightSheetOpen) return
      if (e.key === 'ArrowRight') goNext()
      if (e.key === 'ArrowLeft') goPrev()
    }
    window.addEventListener('keydown', onKey)
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
    }
  }, [onClose, panel, reporting, confirmDelete, audioSheetOpen, highlightSheetOpen, index, list.length]) // eslint-disable-line react-hooks/exhaustive-deps

  // Instagram auto-advance: 5s (video length for videos), paused while
  // holding/typing/panel open. Elapsed time is tracked across pauses so
  // the progress bar and the advance timer stay in sync — previously
  // releasing a hold restarted the full 5s timer while the bar resumed
  // where it left off, leaving a finished bar on a story that stayed.
  useEffect(() => {
    const paint = () => {
      if (progressRef.current) {
        progressRef.current.style.width = `${Math.min(100, (elapsedRef.current / duration) * 100)}%`
      }
    }
    paint()
    if (paused) return
    const startedAt = performance.now()
    const remaining = Math.max(0.2, duration - elapsedRef.current)
    const t = window.setTimeout(goNext, remaining * 1000)
    let raf = 0
    const tick = () => {
      const done = elapsedRef.current + (performance.now() - startedAt) / 1000
      if (progressRef.current) progressRef.current.style.width = `${Math.min(100, (done / duration) * 100)}%`
      raf = window.requestAnimationFrame(tick)
    }
    raf = window.requestAnimationFrame(tick)
    return () => {
      window.clearTimeout(t)
      window.cancelAnimationFrame(raf)
      elapsedRef.current += (performance.now() - startedAt) / 1000
      paint()
    }
  }, [paused, story.id, index, duration]) // eslint-disable-line react-hooks/exhaustive-deps

  const isVideo = !!story.media_url && (story.media_type === 'video' || /\.(mp4|webm|mov)(\?|$)/i.test(story.media_url))
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    if (paused) v.pause()
    else void v.play().catch(() => { v.muted = true; void v.play().catch(() => undefined) })
  }, [paused, story.id])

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
    const { error: err } = await supabase.from('story_comments')
      .insert({ story_id: story.id, user_id: user.id, content: reply.trim() })
    setBusy(false)
    if (err) { setError(err.message); return }
    setError(null); setReply(''); setPanel('comments')
    void queryClient.invalidateQueries({ queryKey: ['story-comments', story.id] })
  }

  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null)
  async function deleteComment(id: string) {
    if (deletingCommentId) return
    setDeletingCommentId(id)
    const { error: err } = await supabase.from('story_comments').delete().eq('id', id)
    setDeletingCommentId(null)
    if (err) { setError(err.message); return }
    void queryClient.invalidateQueries({ queryKey: ['story-comments', story.id] })
  }

  async function shareStory() {
    const url = author ? `${window.location.origin}/profile/${author.username}` : window.location.href
    try {
      if (navigator.share) await navigator.share({ title: `${author?.display_name ?? 'Rifav'} on Rifav`, url })
      else { await navigator.clipboard.writeText(url); setNotice('Link copied') }
    } catch (err) {
      // AbortError = user cancelled the share sheet; anything else
      // (clipboard denied) should not fail silently.
      if (!(err instanceof DOMException && err.name === 'AbortError')) setNotice('Could not copy the link')
    }
    window.setTimeout(() => setNotice(null), 2500)
  }

  async function downloadStory() {
    if (!story.media_url) { setNotice('Nothing to download'); return }
    try {
      const res = await fetch(story.media_url)
      if (!res.ok) throw new Error(`download-${res.status}`)
      const blob = await res.blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob); a.download = isVideo ? 'rifav-story.mp4' : 'rifav-story.jpg'; a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    } catch { window.open(story.media_url, '_blank') }
  }
  async function blockAuthor() {
    if (!requireAuth() || !user || !author) return
    if (!(await ask({
      title: `Block @${author.username}?`,
      message: 'Their posts and stories will be hidden from you.',
      confirmLabel: 'Block', danger: true,
    }))) return
    const err = await blockUser(user.id, author.id)
    if (err) { setError(err); return }
    void queryClient.invalidateQueries({ queryKey: ['blocked-ids'] })
    onClose()
  }
  function mention() {
    setReply((r) => (r.includes('@') ? r : `@${author?.username ?? ''} ${r}`))
    inputRef.current?.focus()
  }

  const [deletingStory, setDeletingStory] = useState(false)
  async function deleteStory() {
    if (deletingStory) return
    setDeletingStory(true)
    const { error: err } = await supabase.from('stories').delete().eq('id', story.id).eq('author_id', user!.id)
    setDeletingStory(false)
    if (err) { setError(err.message); setConfirmDelete(false); return }
    void queryClient.invalidateQueries({ queryKey: ['stories'] })
    void queryClient.invalidateQueries({ queryKey: ['my-stories'] })
    void queryClient.invalidateQueries({ queryKey: ['own-story'] })
    if (list.length <= 1) { onClose(); return }
    setConfirmDelete(false)
    setDeletedIds((prev) => new Set(prev).add(story.id))
    // Next story slides into this index; deleting the last one steps back.
    if (index >= list.length - 1) setIndex(list.length - 2)
  }

  const hasImage = !isVideo && story.media_type === 'image' && !!story.media_url
  const barBtn = 'flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-white transition active:scale-95'
  const barLabel = 'w-full truncate text-center text-[11px] font-medium leading-none'

  const sheet = panel !== 'none' && (
    <div className="absolute inset-x-0 bottom-0 z-20 max-h-[62%] overflow-y-auto rounded-t-3xl bg-zinc-950/95 pb-[max(1rem,env(safe-area-inset-bottom))] text-white backdrop-blur"
      onPointerDown={(e) => e.stopPropagation()}>
      <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-white/30" aria-hidden />
      {panel === 'activity' && (
        <div className="px-4 pt-3">
          <div className="flex items-center gap-5 text-sm font-semibold">
            <span className="flex items-center gap-1.5"><Eye className="h-5 w-5" /> {viewCount} views</span>
            <span className="flex items-center gap-1.5"><Heart className="h-5 w-5 fill-red-500 text-red-500" /> {likesError ? '—' : likes?.count ?? 0}</span>
            <button type="button" className="flex items-center gap-1.5" onClick={() => setPanel('comments')}>
              <MessageCircle className="h-5 w-5" /> {comments?.length ?? 0} comments
            </button>
          </div>
          <div className="mt-3 divide-y divide-white/10">
            {viewersError && (
              <p className="py-4 text-sm text-white/70">Views couldn't load.{' '}
                <button type="button" className="font-semibold underline" onClick={() => void refetchViewers()}>Retry</button>
              </p>
            )}
            {!viewersError && viewers?.length === 0 && <p className="py-4 text-sm text-white/60">No views yet.</p>}
            {viewers?.map((v) => (
              <div key={v.viewer_id} className="flex items-center gap-3 py-2.5">
                {v.viewer && <Avatar profile={v.viewer} size="sm" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{v.viewer?.display_name ?? 'Someone'}</span>
                  <span className="block truncate text-xs text-white/55">@{v.viewer?.username ?? ''}</span>
                </span>
                {likes?.ids.has(v.viewer_id) && <Heart className="h-5 w-5 fill-red-500 text-red-500" aria-label="Liked" />}
              </div>
            ))}
          </div>
        </div>
      )}
      {panel === 'comments' && (
        <div className="px-4 pt-3">
          <p className="text-sm font-bold">Comments{commentsError ? '' : ` · ${comments?.length ?? 0}`}</p>
          <div className="mt-2 space-y-3">
            {commentsError && (
              <p className="py-2 text-sm text-white/70">Comments couldn't load.{' '}
                <button type="button" className="font-semibold underline" onClick={() => void refetchComments()}>Retry</button>
              </p>
            )}
            {!commentsError && (comments ?? []).filter((c) => c.author && (c.user_id === user?.id || !blockedIds.has(c.user_id))).length === 0 && (
              <p className="py-2 text-sm text-white/60">No comments yet — say something kind.</p>
            )}
            {(comments ?? []).filter((c) => c.author && (c.user_id === user?.id || !blockedIds.has(c.user_id))).map((c) => (
              <div key={c.id} className="flex items-start gap-2.5">
                <Avatar profile={c.author} size="xs" />
                <p className="min-w-0 flex-1 text-sm leading-snug"><strong>{c.author.display_name}</strong>{' '}
                  <span className="text-white/85">{c.content}</span></p>
                {(user?.id === c.user_id || isOwn) && (
                  <button type="button" aria-label="Delete comment" disabled={deletingCommentId === c.id}
                    className="shrink-0 rounded-full bg-white/10 p-1.5 disabled:opacity-50"
                    onClick={() => void deleteComment(c.id)}><Trash2 className="h-3.5 w-3.5" /></button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {panel === 'more' && (
        <div className="pt-2">
          {isOwn && <StoryHighlightAction key={story.id} story={story} variant="menu" onOpenChange={setHighlightSheetOpen} />}
          <button type="button" className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium hover:bg-white/10"
            onClick={() => setPanel('comments')}>
            <MessageCircle className="h-5 w-5" /> Comments ({comments?.length ?? 0})
          </button>
          <button type="button" className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium hover:bg-white/10"
            onClick={() => { setPanel('none'); void shareStory() }}>
            <Link2 className="h-5 w-5" /> Share
          </button>
          {story.media_url && (
            <button type="button" className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium hover:bg-white/10"
              onClick={() => { setPanel('none'); void downloadStory() }}>
              <Download className="h-5 w-5" /> Download
            </button>
          )}
          {isOwn ? (
            <button type="button" className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-red-400 hover:bg-white/10"
              onClick={() => { setPanel('none'); setConfirmDelete(true) }}>
              <Trash2 className="h-5 w-5" /> Delete story
            </button>
          ) : (<>
            <button type="button" className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-red-400 hover:bg-white/10"
              onClick={() => { if (requireAuth()) { setPanel('none'); setReporting(true) } }}>
              <Flag className="h-5 w-5" /> Report
            </button>
            <button type="button" className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-red-400 hover:bg-white/10"
              onClick={() => { setPanel('none'); void blockAuthor() }}>
              <Ban className="h-5 w-5" /> Block @{author?.username ?? 'user'}
            </button></>
          )}
        </div>
      )}
    </div>
  )

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-black"
      role="dialog" aria-modal="true" aria-label={isOwn ? 'Your story' : `${author?.display_name ?? 'Story'} story`}>
      <div className="relative flex h-dvh w-full min-w-0 flex-col bg-black sm:h-[min(94dvh,177.78vw)] sm:w-[min(26rem,52.88dvh)]">
        {/* Story media — rounded like Instagram, black bar below */}
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-[1.4rem]"
          style={{ background: storyStageBackground(story.background) }}
          onPointerDown={(e) => { setHeld(true); tapRef.current = { x: e.clientX, t: Date.now() } }}
          onPointerUp={(e) => {
            setHeld(false)
            const tap = tapRef.current; tapRef.current = null
            if (!tap || Date.now() - tap.t > 300 || panel !== 'none') return
            const r = e.currentTarget.getBoundingClientRect()
            if (e.clientX - r.left < r.width / 3) goPrev(); else goNext()
          }}
          onPointerLeave={() => { setHeld(false); tapRef.current = null }}
          onPointerCancel={() => { setHeld(false); tapRef.current = null }}>
          {isVideo && (
            <video ref={videoRef} key={story.id} src={story.media_url!} autoPlay loop playsInline
              muted={!!story.music_url}
              onError={() => setBrokenMediaId(story.id)}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration
                if (Number.isFinite(d) && d > 0) setDuration(Math.min(30, Math.max(3, d)))
              }}
              style={storyMediaStyle(story.background)} className="absolute inset-0 h-full w-full object-cover" aria-label="Story video" />
          )}
          {hasImage && (
            // Photo fills the full 9:16 stage, exactly like the editor
            // preview — no landscape band, no blurred fill (Instagram).
            brokenMediaId === story.id ? (
              <span className="absolute inset-0 flex items-center justify-center px-8 text-center text-sm font-medium text-white/85">
                This photo couldn't load
              </span>
            ) : (
              <img src={story.media_url!} alt="" decoding="async" draggable={false}
                onError={() => setBrokenMediaId(story.id)}
                style={storyMediaStyle(story.background)}
                className="absolute inset-0 h-full w-full object-cover" />
            )
          )}
          {isVideo && brokenMediaId === story.id && (
            <span className="absolute inset-0 flex items-center justify-center px-8 text-center text-sm font-medium text-white/85">
              This video couldn't load
            </span>
          )}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/55 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-black/55 to-transparent" />

          {/* Progress bar */}
          <div className="absolute inset-x-2.5 top-[max(0.6rem,env(safe-area-inset-top))] flex gap-1" aria-hidden>
            {list.map((x, i) => (
              <span key={x.id} className="h-[2.5px] flex-1 overflow-hidden rounded-full bg-white/40">
                {i < Math.min(index, list.length - 1) && <span className="block h-full w-full bg-white" />}
                {i === Math.min(index, list.length - 1) && (
                  <span key={story.id} ref={progressRef} className="block h-full bg-white" style={{ width: '0%' }} />
                )}
              </span>
            ))}
          </div>

          {/* Avatar / name / time / music */}
          <div className="absolute inset-x-0 top-[max(1.4rem,calc(env(safe-area-inset-top)+0.8rem))] flex items-start gap-2.5 px-3 text-white"
            onPointerDown={(e) => e.stopPropagation()}>
            {author && <span className="shrink-0 rounded-full ring-2 ring-white/90"><Avatar profile={author} size="sm" /></span>}
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="truncate text-[15px] font-semibold leading-tight drop-shadow">
                {author?.username ?? author?.display_name ?? 'Story'}
                <span className="ml-2 text-[13px] font-normal text-white/75">{timeAgo(story.created_at)}</span>
              </p>
            </div>
            <button type="button" aria-label="Close story" onClick={onClose}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white transition active:scale-90">
              <X className="h-7 w-7 drop-shadow" />
            </button>
          </div>

          {/* Hidden player keeps music playing; line above is the IG label */}
          {story.music_url && (
            // Sticker may sit partly/fully off-screen or be hidden
            // (music_pos_x <= -50) — the song still plays either way.
            <div className={`absolute z-10 ${(story.music_pos_x ?? 50) <= -50 ? 'pointer-events-none opacity-0' : ''}`} style={{
              left: `${story.music_pos_x ?? 50}%`, top: `${story.music_pos_y ?? 72}%`, width: `min(88%, ${Math.round(230 * Math.min(1.8, Math.max(0.6, story.music_scale ?? 1)))}px)`, transform: 'translate(-50%,-50%)',
            }} onPointerDown={(e) => e.stopPropagation()}>
              <MusicSticker key={story.id} url={story.music_url} title={story.music_title ?? 'Music'}
                artist={story.music_artist ?? 'Rifav Beats'} coverUrl={story.music_cover_url}
                startSec={story.music_start_sec ?? 0} volume={story.music_volume ?? 0.8} dark autoPlay
                paused={paused} onSheetChange={setAudioSheetOpen} />
            </div>
          )}

          {story.text_content && (
            <p className="absolute z-10 w-[88%] -translate-x-1/2 -translate-y-1/2 break-words text-center text-xl"
              style={{ left: `${story.text_pos_x ?? 50}%`, top: `${story.text_pos_y ?? 82}%`, ...storyTextStyle(story.text_color, story.text_font) }}>{story.text_content}</p>
          )}
          {(error || notice) && (
            <p role="alert" className="absolute inset-x-4 bottom-20 rounded-full bg-black/70 px-3 py-1.5 text-center text-xs font-medium text-white">
              {error ?? notice}
            </p>
          )}

          {/* Say something… (own) / reply pill (other) */}
          <form onSubmit={sendReply} onPointerDown={(e) => e.stopPropagation()}
            className={`absolute inset-x-3 bottom-3 flex items-center gap-2 ${isOwn ? '' : 'pr-1'}`}>
            <input ref={inputRef} value={reply} onChange={(e) => setReply(e.target.value)}
              onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              maxLength={500} aria-label={isOwn ? 'Say something' : `Reply to ${author?.display_name ?? 'story'}`}
              placeholder={isOwn ? 'Say something…' : `Reply to ${author?.username ?? 'story'}…`}
              className={isOwn
                ? 'min-h-11 min-w-0 flex-1 bg-transparent px-1 text-base text-white placeholder:text-white/85 focus:outline-none'
                : 'min-h-11 min-w-0 flex-1 rounded-full border border-white/60 bg-black/25 px-4 text-base text-white placeholder:text-white/85 backdrop-blur-sm focus:outline-none'} />
            {reply.trim() && (
              <button type="submit" aria-label="Send" disabled={busy}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition active:scale-90 disabled:opacity-50">
                <Send className="h-6 w-6" />
              </button>
            )}
            {!isOwn && !reply.trim() && (<>
              <button type="button" aria-label={likes?.mine ? 'Unlike' : 'Like'} aria-pressed={!!likes?.mine}
                disabled={busy} onClick={() => void toggleLike()}
                className="flex h-11 w-11 shrink-0 items-center justify-center text-white transition active:scale-90">
                <Heart className={`h-7 w-7 drop-shadow ${likes?.mine ? 'fill-red-500 text-red-500' : ''}`} />
              </button>
              <button type="button" aria-label="Send / share" onClick={() => void shareStory()}
                className="flex h-11 w-11 shrink-0 items-center justify-center text-white transition active:scale-90">
                <Send className="h-6 w-6 -rotate-12 drop-shadow" />
              </button>
            </>)}
          </form>
          {sheet}
        </div>

        {/* Black bottom bar — exactly the Instagram own-story bar */}
        {isOwn ? (
          <nav aria-label="Story actions" className="flex shrink-0 items-start gap-1 bg-black px-2 pb-[max(0.7rem,env(safe-area-inset-bottom))] pt-2.5">
            <button type="button" className={barBtn} onClick={() => setPanel(panel === 'activity' ? 'none' : 'activity')}>
              <Eye className="h-6 w-6" /><span className={barLabel}>Views · {viewCount}</span>
            </button>
            <button type="button" className={barBtn} onClick={() => void shareStory()}>
              <Share2 className="h-6 w-6" /><span className={barLabel}>Share on…</span>
            </button>
            <button type="button" className={barBtn} onClick={() => void shareStory()}>
              <Send className="h-6 w-6 -rotate-12" /><span className={barLabel}>Send</span>
            </button>
            <button type="button" className={barBtn} onClick={mention}>
              <AtSign className="h-6 w-6" /><span className={barLabel}>Mention</span>
            </button>
            <button type="button" className={barBtn} onClick={() => setPanel(panel === 'more' ? 'none' : 'more')}>
              <MoreVertical className="h-6 w-6" /><span className={barLabel}>More</span>
            </button>
          </nav>
        ) : (
          <nav aria-label="Story actions" className="flex shrink-0 items-start gap-1 bg-black px-2 pb-[max(0.7rem,env(safe-area-inset-bottom))] pt-2.5">
            <button type="button" className={barBtn} onClick={() => setPanel(panel === 'comments' ? 'none' : 'comments')}>
              <MessageCircle className="h-6 w-6" /><span className={barLabel}>Comments</span>
            </button>
            <button type="button" className={barBtn} onClick={() => void shareStory()}>
              <Share2 className="h-6 w-6" /><span className={barLabel}>Share on…</span>
            </button>
            <button type="button" className={barBtn} onClick={mention}>
              <AtSign className="h-6 w-6" /><span className={barLabel}>Mention</span>
            </button>
            <button type="button" className={barBtn} onClick={() => setPanel(panel === 'more' ? 'none' : 'more')}>
              <MoreVertical className="h-6 w-6" /><span className={barLabel}>More</span>
            </button>
          </nav>
        )}

        {confirmDelete && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 p-5">
            <div className="w-full max-w-xs rounded-3xl bg-white p-4 text-center shadow-soft dark:bg-zinc-900">
              <p className="font-bold">Delete this story?</p>
              <div className="mt-4 flex gap-2">
                <button type="button" className="btn-ghost flex-1" disabled={deletingStory} onClick={() => setConfirmDelete(false)}>Cancel</button>
                <button type="button" disabled={deletingStory}
                  className="flex-1 rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  onClick={() => void deleteStory()}>{deletingStory ? 'Deleting…' : 'Delete'}</button>
              </div>
            </div>
          </div>
        )}
      </div>
      {reporting && author && (
        <ReportDialog target={{ reportedUserId: author.id, storyId: story.id }} label="story"
          onClose={() => setReporting(false)} />
      )}
      {confirmDialog}
    </div>,
    document.body,
  )
}
