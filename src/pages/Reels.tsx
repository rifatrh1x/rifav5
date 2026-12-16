import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Clapperboard, Eye, Flag, Heart, MessageCircle, Pause, Play, Send, Share2, VideoOff, Volume2, VolumeX, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { POST_SELECT, type CommentWithAuthor, type PostWithAuthor } from '../types/database'
import { followPerson } from '../lib/follow'
import { useBlockedIds } from '../lib/moderation'
import { formatCount, RichText } from '../components/RichText'
import Avatar from '../components/Avatar'
import MusicSticker from '../components/MusicSticker'
import VerifiedBadge from '../components/VerifiedBadge'
import ReportDialog from '../components/ReportDialog'
import { useConfirm } from '../components/ConfirmDialog'

/** Posts whose view was already counted this session (module-level, same
 *  pattern as PostCard's video view counting). */
const countedReelViews = new Set<string>()

/**
 * Reels (round 8): a full-screen vertical video feed built from existing
 * published video posts. Visibility is enforced by the same posts RLS
 * policies as the feed/discover queries — guests only ever receive
 * public posts from public accounts. Likes, comments and view counts all
 * reuse the existing tables/RPC, so a like in Reels is the same like in
 * the feed.
 */
export default function Reels() {
  const { user } = useAuth()
  const blockedIds = useBlockedIds()
  const [muted, setMuted] = useState(true)

  const { data: posts, isLoading, isError, refetch } = useQuery({
    queryKey: ['reels', user?.id ?? 'guest'],
    queryFn: async () => {
      let query = supabase.from('posts').select(POST_SELECT).is('group_id', null)
        .neq('kind', 'repost')
        .lte('published_at', new Date().toISOString())
      if (!user) query = query.eq('visibility', 'public')
      const { data, error } = await query
        .order('published_at', { ascending: false })
        // Videos are filtered client-side (media lives in post_media),
        // so scan a wider window of recent posts — at 60, a busy week
        // of photo posts could crowd every video out of the feed.
        .limit(100)
      if (error) throw error
      return ((data ?? []) as unknown as PostWithAuthor[]).filter((p) =>
        (p.media ?? []).some((m) => m.media_type === 'video'),
      )
    },
  })

  const { data: followingIds } = useQuery({
    queryKey: ['my-following', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const [{ data, error }, { data: requests, error: requestsError }] = await Promise.all([
        supabase.from('follows').select('following_id').eq('follower_id', user!.id),
        supabase.from('follow_requests').select('target_id').eq('requester_id', user!.id).eq('status', 'pending'),
      ])
      if (error) throw error
      if (requestsError) throw requestsError
      return {
        following: new Set(((data ?? []) as { following_id: string }[]).map((r) => r.following_id)),
        requested: new Set(((requests ?? []) as { target_id: string }[]).map((r) => r.target_id)),
      }
    },
  })

  return (
    <div className="-mx-2.5 -mt-3 w-auto sm:-mx-5 md:mx-auto md:mt-0 md:w-full md:max-w-[30rem]">
      <h1 className="sr-only">Reels</h1>
      {isLoading && <div className="skeleton mx-2.5 mt-3 h-[70dvh] md:mx-0 md:mt-0" aria-label="Loading reels" />}
      {isError && (
        <div className="card mx-2.5 mt-3 p-6 text-center md:mx-0 md:mt-0">
          <p className="font-medium">Reels couldn't load.</p>
          <button type="button" className="btn-brand mt-3" onClick={() => void refetch()}>Try again</button>
        </div>
      )}
      {posts && posts.length > 0 && posts.every((p) => blockedIds.has(p.author_id)) && (
        <div className="card mx-2.5 mt-3 p-6 text-center md:mx-0 md:mt-0">
          <Clapperboard className="mx-auto h-10 w-10 text-brand-pink" />
          <p className="mt-2 font-semibold">No reels to show</p>
          <p className="mt-1 text-sm text-zinc-500">When someone posts a video, it will play here as a Reel.</p>
          <Link to="/discover" className="btn-brand mt-4">Explore Discover</Link>
        </div>
      )}
      {posts?.length === 0 && (
        <div className="card mx-2.5 mt-3 p-6 text-center md:mx-0 md:mt-0">
          <Clapperboard className="mx-auto h-10 w-10 text-brand-pink" />
          <p className="mt-2 font-semibold">No video posts yet 🎬</p>
          <p className="mt-1 text-sm text-zinc-500">When someone posts a video, it will play here as a Reel.</p>
          <Link to="/discover" className="btn-brand mt-4">Explore Discover</Link>
        </div>
      )}
      {posts && posts.some((p) => !blockedIds.has(p.author_id)) && (
        <div
          className="no-scrollbar relative h-[calc(100dvh-7.125rem)] snap-y snap-mandatory overflow-y-auto bg-black md:h-[calc(100dvh-7rem)] md:rounded-4xl md:shadow-soft"
          aria-label="Video reels"
        >
          {posts.filter((post) => !blockedIds.has(post.author_id)).map((post) => (
            <ReelItem
              key={post.id}
              post={post}
              muted={muted}
              onToggleMute={() => setMuted((m) => !m)}
              alreadyFollowing={!!followingIds?.following.has(post.author_id)}
              alreadyRequested={!!followingIds?.requested.has(post.author_id)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function ReelItem({
  post,
  muted,
  onToggleMute,
  alreadyFollowing,
  alreadyRequested,
}: {
  post: PostWithAuthor
  muted: boolean
  onToggleMute: () => void
  alreadyFollowing: boolean
  alreadyRequested: boolean
}) {
  const { user, profile } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const videoRef = useRef<HTMLVideoElement>(null)
  const itemRef = useRef<HTMLElement>(null)
  const [showComments, setShowComments] = useState(false)
  const [audioSheetOpen, setAudioSheetOpen] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [followState, setFollowState] = useState<'none' | 'following' | 'requested'>('none')
  const [viewCount, setViewCount] = useState(post.view_count)
  const [playing, setPlaying] = useState(false)
  const [flash, setFlash] = useState<'play' | 'pause' | 'heart' | null>(null)
  // Progress bar updated via ref, not state: onTimeUpdate fires ~4x/sec
  // and re-rendering the whole reel each tick caused scroll jank.
  const progressRef = useRef<HTMLDivElement>(null)
  const [likeDelta, setLikeDelta] = useState(0)
  const likeBaseRef = useRef(post.like_count)
  // A reels refetch (e.g. after commenting) brings a like_count that
  // already includes my tap; keeping the delta would double-count it.
  useEffect(() => {
    if (likeDelta !== 0 && post.like_count === likeBaseRef.current + likeDelta) {
      likeBaseRef.current = post.like_count
      setLikeDelta(0)
    } else if (likeDelta === 0) {
      likeBaseRef.current = post.like_count
    }
  }, [post.like_count, likeDelta])
  const [captionOpen, setCaptionOpen] = useState(false)
  const [shareNote, setShareNote] = useState<string | null>(null)
  const [replyingTo, setReplyingTo] = useState<CommentWithAuthor | null>(null)
  const [commentError, setCommentError] = useState<string | null>(null)
  const [sendingComment, setSendingComment] = useState(false)
  const [videoError, setVideoError] = useState(false)
  const [showReport, setShowReport] = useState(false)
  const [reportComment, setReportComment] = useState<CommentWithAuthor | null>(null)
  const blockedIds = useBlockedIds()
  const { ask, confirmDialog } = useConfirm()
  const tapTimer = useRef<number | null>(null)
  // Pause-behind-comments bookkeeping: remember whether the reel was
  // playing when the sheet opened / tab hid, so we only resume a reel
  // the user hadn't paused themselves. Refs mirror state for the
  // IntersectionObserver callback (which must not re-subscribe).
  const showCommentsRef = useRef(false)
  const intersectingRef = useRef(false)
  const resumeOnCloseRef = useRef(false)
  const resumeOnVisibleRef = useRef(false)
  const sendingRef = useRef(false)
  const busyRef = useRef(new Set<string>())
  const runOnce = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current.has(key)) return
    busyRef.current.add(key)
    try { await fn() } finally { busyRef.current.delete(key) }
  }

  const video = (post.media ?? []).filter((m) => m.media_type === 'video')
    .sort((a, b) => a.position - b.position)[0]
  const isOwn = !!user && user.id === post.author_id
  const following = alreadyFollowing || alreadyRequested || followState !== 'none'

  const { data: myLike, isError: myLikeError, refetch: refetchMyLike } = useQuery({
    queryKey: ['post-like', post.id, user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('likes').select('user_id').eq('post_id', post.id).eq('user_id', user!.id).maybeSingle()
      if (error) throw error
      return !!data
    },
  })

  const { data: comments, isError: commentsError, refetch: refetchComments } = useQuery({
    queryKey: ['comments', post.id],
    enabled: showComments,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('comments')
        .select('*, author:profiles!comments_author_id_fkey(*)')
        .eq('post_id', post.id)
        .order('created_at', { ascending: true })
        .limit(200)
      if (error) throw error
      return (data ?? []) as unknown as CommentWithAuthor[]
    },
  })

  const { data: myCommentLikes, isError: myCommentLikesError, refetch: refetchMyCommentLikes } = useQuery({
    queryKey: ['reel-comment-likes', post.id, user?.id, (comments ?? []).map((c) => c.id).join(',')],
    enabled: !!user && showComments && (comments?.length ?? 0) > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('likes').select('comment_id')
        .eq('user_id', user!.id).in('comment_id', (comments ?? []).map((c) => c.id))
      if (error) throw error
      return new Set(((data ?? []) as { comment_id: string }[]).map((r) => r.comment_id))
    },
  })

  async function toggleCommentLike(commentId: string) {
    if (!requireAuth() || !user) return
    await runOnce(`comment-like-${commentId}`, () => toggleCommentLikeInner(commentId))
  }
  async function toggleCommentLikeInner(commentId: string) {
    if (!user) return
    if (myCommentLikesError) { setCommentError('Your likes could not load — please try again.'); void refetchMyCommentLikes(); return }
    const mine = myCommentLikes?.has(commentId)
    const { error } = mine
      ? await supabase.from('likes').delete().eq('comment_id', commentId).eq('user_id', user.id)
      : await supabase.from('likes').insert({ comment_id: commentId, user_id: user.id })
    if (error) { setCommentError(error.message); return }
    setCommentError(null)
    void queryClient.invalidateQueries({ queryKey: ['reel-comment-likes', post.id] })
    void queryClient.invalidateQueries({ queryKey: ['comments', post.id] })
  }

  // Autoplay the reel that is (mostly) on screen; pause all others.
  // The first in-view play also counts the view, once per session.
  useEffect(() => {
    const item = itemRef.current
    const vid = videoRef.current
    if (!item || !vid) return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          intersectingRef.current = entry.isIntersecting
          if (entry.isIntersecting) {
            // Never (re)start playback behind the open comments sheet.
            if (!showCommentsRef.current) void vid.play().catch(() => undefined)
            if (user && !countedReelViews.has(post.id)) {
              countedReelViews.add(post.id)
              void supabase.rpc('increment_post_view', { p_post_id: post.id }).then(({ error }) => {
                if (!error && !isOwn) setViewCount((n) => n + 1)
              })
            }
          } else {
            vid.pause()
          }
        }
      },
      { threshold: 0.6 },
    )
    observer.observe(item)
    return () => observer.disconnect()
  }, [post.id, user, isOwn])

  // Comments sheet: pause the reel while it is open (it used to keep
  // playing — audibly — behind the sheet), resume on close only if it
  // was playing and is still the on-screen reel. Escape closes and
  // the page behind is scroll-locked, like every other sheet.
  useEffect(() => {
    const sheetOpen = showComments || audioSheetOpen
    showCommentsRef.current = sheetOpen
    const vid = videoRef.current
    if (!sheetOpen) {
      if (resumeOnCloseRef.current && intersectingRef.current && vid) {
        void vid.play().catch(() => undefined)
      }
      resumeOnCloseRef.current = false
      return
    }
    // Only capture resume state on the first sheet opening; a second
    // sheet over an already-paused reel must not erase it.
    if (!resumeOnCloseRef.current) resumeOnCloseRef.current = !!vid && !vid.paused
    vid?.pause()
    if (!showComments) return // AudioSheet locks scroll / handles Escape itself
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowComments(false) }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey)
    }
  }, [showComments, audioSheetOpen])

  // Pause when the tab/app is hidden; resume on return if it was
  // playing, is on screen, and comments aren't open.
  useEffect(() => {
    const onVisibility = () => {
      const vid = videoRef.current
      if (!vid) return
      if (document.hidden) {
        resumeOnVisibleRef.current = !vid.paused
        vid.pause()
      } else if (resumeOnVisibleRef.current && intersectingRef.current && !showCommentsRef.current) {
        void vid.play().catch(() => undefined)
        resumeOnVisibleRef.current = false
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => () => { if (tapTimer.current) window.clearTimeout(tapTimer.current) }, [])

  async function toggleLike() {
    if (!requireAuth()) return
    if (!user) return
    await runOnce('like', toggleLikeInner)
  }
  async function toggleLikeInner() {
    if (!user) return
    if (myLikeError) { setActionError('Your like could not load — please try again.'); void refetchMyLike(); return }
    const { error } = myLike
      ? await supabase.from('likes').delete().eq('post_id', post.id).eq('user_id', user.id)
      : await supabase.from('likes').insert({ post_id: post.id, user_id: user.id })
    if (error) { setActionError(error.message); return }
    setActionError(null)
    setLikeDelta((d) => d + (myLike ? -1 : 1))
    void queryClient.invalidateQueries({ queryKey: ['post-like', post.id] })
  }

  async function followAuthor() {
    if (!requireAuth()) return
    if (!user || !post.author) return
    await runOnce('follow', followAuthorInner)
  }
  async function followAuthorInner() {
    if (!user || !post.author) return
    const err = await followPerson(user.id, post.author)
    if (err) { setActionError(err); return }
    setActionError(null)
    setFollowState(post.author.is_private ? 'requested' : 'following')
    void queryClient.invalidateQueries({ queryKey: ['my-following'] })
  }

  async function deleteComment(commentId: string) {
    if (!user) return
    if (!(await ask({
      title: 'Delete this comment?',
      message: 'This cannot be undone.',
      confirmLabel: 'Delete', danger: true,
    }))) return
    await runOnce(`comment-delete-${commentId}`, async () => {
      const { error } = await supabase.from('comments').delete().eq('id', commentId).eq('author_id', user.id)
      if (error) { setCommentError(error.message); return }
      setCommentError(null)
      if (replyingTo?.id === commentId) { setReplyingTo(null); setCommentText('') }
      void queryClient.invalidateQueries({ queryKey: ['comments', post.id] })
      void queryClient.invalidateQueries({ queryKey: ['reels'] })
    })
  }

  async function addComment(e: FormEvent) {
    e.preventDefault()
    if (!requireAuth()) return
    if (!user || !commentText.trim() || sendingRef.current) return
    sendingRef.current = true
    setSendingComment(true)
    const parentId = replyingTo ? (replyingTo.parent_id ?? replyingTo.id) : null
    let error: { message: string } | null = null
    try {
      ;({ error } = await supabase.from('comments').insert({
        post_id: post.id, author_id: user.id, parent_id: parentId, content: commentText.trim(),
      }))
    } catch (err) {
      error = { message: err instanceof Error ? err.message : 'Could not post your comment.' }
    } finally {
      sendingRef.current = false
      setSendingComment(false)
    }
    if (error) { setCommentError(error.message); return }
    setCommentError(null)
    setCommentText('')
    setReplyingTo(null)
    void queryClient.invalidateQueries({ queryKey: ['comments', post.id] })
    void queryClient.invalidateQueries({ queryKey: ['reels'] })
  }

  function showFlash(kind: 'play' | 'pause' | 'heart') {
    setFlash(kind)
    window.setTimeout(() => setFlash((f) => (f === kind ? null : f)), 700)
  }

  // Single tap = play/pause, double tap = like (Instagram behaviour).
  function handleVideoTap() {
    const vid = videoRef.current
    if (!vid || videoError) return
    if (tapTimer.current) {
      window.clearTimeout(tapTimer.current)
      tapTimer.current = null
      if (!myLike) void toggleLike()
      showFlash('heart')
      return
    }
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = null
      if (vid.paused) { void vid.play().catch(() => undefined); showFlash('play') }
      else { vid.pause(); showFlash('pause') }
    }, 260)
  }

  async function shareReel() {
    const url = `${window.location.origin}/share/post/${post.id}`
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Rifav Reel', text: post.content ?? undefined, url })
        return
      }
      throw new Error('no native share')
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return
      try {
        await navigator.clipboard.writeText(url)
        setShareNote('Link copied')
      } catch {
        setShareNote(url)
      }
      window.setTimeout(() => setShareNote(null), 2500)
    }
  }

  if (!video || !post.author) return null

  return (
    <section ref={itemRef} className="relative h-full snap-start snap-always overflow-hidden bg-black" aria-label={`Reel by ${post.author.display_name}`}>
      <video
        ref={videoRef}
        src={video.url}
        className="h-full w-full object-cover"
        loop
        muted={muted}
        playsInline
        preload="metadata"
        onClick={handleVideoTap}
        onError={() => { setVideoError(true); setPlaying(false) }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget
          if (v.duration > 0 && progressRef.current) progressRef.current.style.width = `${Math.min((v.currentTime / v.duration) * 100, 100)}%`
        }}
      />

      {/* Instagram-style top label */}
      <span className="pointer-events-none absolute left-4 top-3 font-display text-lg font-bold text-white [text-shadow:0_1px_6px_rgba(0,0,0,.7)]">
        Reels
      </span>

      {flash && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden>
          {flash === 'heart' ? (
            <Heart className="heart-burst h-24 w-24 fill-white text-white drop-shadow-[0_4px_16px_rgba(0,0,0,.5)]" />
          ) : (
            <span className="tap-flash rounded-full bg-black/50 p-5 text-white">
              {flash === 'play' ? <Play className="h-10 w-10 fill-white" /> : <Pause className="h-10 w-10 fill-white" />}
            </span>
          )}
        </div>
      )}
      {!playing && !flash && !videoError && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden>
          <span className="rounded-full bg-black/40 p-5 text-white">
            <Play className="h-10 w-10 fill-white" />
          </span>
        </div>
      )}
      {videoError && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-zinc-900 px-8 text-center text-white" role="alert">
          <VideoOff className="h-10 w-10 text-white/60" aria-hidden />
          <p className="font-semibold">This video couldn't load</p>
          <p className="text-sm text-white/60">Check your connection and try again.</p>
          <button type="button" className="btn-brand mt-2 !px-5 !py-2.5 text-sm"
            onClick={() => {
              setVideoError(false)
              const vid = videoRef.current
              if (vid) { vid.load(); void vid.play().catch(() => undefined) }
            }}>
            Try again
          </button>
        </div>
      )}

      <button
        type="button"
        className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition hover:bg-black/70"
        onClick={onToggleMute}
        aria-label={muted ? 'Unmute reels' : 'Mute reels'}
      >
        {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
      </button>

      {/* Right action rail */}
      <div className="absolute bottom-24 right-3 flex flex-col items-center gap-4 text-white">
        <button type="button" className="flex flex-col items-center gap-1" onClick={() => void toggleLike()} aria-label={myLike ? 'Unlike this reel' : 'Like this reel'} aria-pressed={!!myLike}>
          <span className="rounded-full bg-black/50 p-3 backdrop-blur transition hover:bg-black/70">
            <Heart className={`h-6 w-6 ${myLike ? 'fill-brand-pink text-brand-pink' : ''}`} />
          </span>
          <span className="text-xs font-semibold [text-shadow:0_1px_4px_rgba(0,0,0,.8)]">{formatCount(Math.max(post.like_count + likeDelta, 0))}</span>
        </button>
        <button type="button" className="flex flex-col items-center gap-1" onClick={() => setShowComments(true)} aria-label="View comments" aria-haspopup="dialog" aria-expanded={showComments}>
          <span className="rounded-full bg-black/50 p-3 backdrop-blur transition hover:bg-black/70">
            <MessageCircle className="h-6 w-6" />
          </span>
          <span className="text-xs font-semibold [text-shadow:0_1px_4px_rgba(0,0,0,.8)]">{formatCount(post.comment_count)}</span>
        </button>
        <span className="flex flex-col items-center gap-1" title={`${viewCount} views`}>
          <span className="rounded-full bg-black/50 p-3 backdrop-blur">
            <Eye className="h-6 w-6" />
          </span>
          <span className="text-xs font-semibold [text-shadow:0_1px_4px_rgba(0,0,0,.8)]">{formatCount(viewCount)}</span>
        </span>
        {!isOwn && (
          <button type="button" className="flex flex-col items-center gap-1 transition active:scale-90"
            onClick={() => { if (requireAuth()) setShowReport(true) }} aria-label="Report this reel">
            <span className="rounded-full bg-black/50 p-3 backdrop-blur transition hover:bg-black/70">
              <Flag className="h-6 w-6" />
            </span>
            <span className="text-xs font-semibold [text-shadow:0_1px_4px_rgba(0,0,0,.8)]">Report</span>
          </button>
        )}
        <button type="button" className="flex flex-col items-center gap-1 transition active:scale-90" onClick={() => void shareReel()} aria-label="Share this reel">
          <span className="rounded-full bg-black/50 p-3 backdrop-blur transition hover:bg-black/70">
            <Share2 className="h-6 w-6" />
          </span>
          <span className="text-xs font-semibold [text-shadow:0_1px_4px_rgba(0,0,0,.8)]">Share</span>
        </button>
      </div>
      {shareNote && (
        <p className="absolute bottom-24 left-1/2 max-w-[calc(100vw-2rem)] -translate-x-1/2 truncate rounded-full bg-black/70 px-4 py-2 text-xs font-medium text-white" role="status">
          {shareNote}
        </p>
      )}

      {post.music_url && (
        <div className="absolute bottom-24 left-3 z-10 w-56 max-w-[calc(100%-6.5rem)]">
          <MusicSticker url={post.music_url} title={post.music_title ?? 'Music'} artist={post.music_artist ?? 'Rifav Beats'} coverUrl={post.music_cover_url} startSec={post.music_start_sec ?? 0} volume={post.music_volume ?? 0.8} dark paused={showComments || audioSheetOpen} onSheetChange={setAudioSheetOpen} />
        </div>
      )}
      {/* Author + caption */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-4 pb-5 pr-20 text-white">
        <div className="flex min-w-0 items-center gap-2">
          <Link to={`/profile/${post.author.username}`} className="flex min-h-[44px] min-w-0 items-center gap-2">
            <Avatar profile={post.author} size="sm" />
            <span className="flex min-w-0 items-center gap-1 font-semibold">
              <span className="truncate">{post.author.display_name}</span>
              <VerifiedBadge profile={post.author} className="h-4 w-4 shrink-0" />
            </span>
            <span className="hidden min-w-0 truncate text-sm text-white/70 min-[360px]:block">@{post.author.username}</span>
          </Link>
          {!isOwn && !following && (
            <button type="button" className="btn-brand ml-1 min-h-[40px] shrink-0 !px-3.5 !py-2 text-xs" onClick={() => void followAuthor()}>
              {post.author.is_private ? 'Request' : 'Follow'}
            </button>
          )}
          {!isOwn && following && (
            <span className="ml-1 flex min-h-[40px] shrink-0 items-center rounded-full bg-white/20 px-3 py-2 text-xs font-medium">
              {followState === 'requested' || (alreadyRequested && followState === 'none') ? 'Requested' : 'Following'}
            </span>
          )}
        </div>
        {post.content && (
          <div
            role="button"
            tabIndex={0}
            className="mt-1 block min-h-[40px] w-full cursor-pointer py-1 text-left"
            onClick={(e) => { if ((e.target as HTMLElement).closest('a')) return; setCaptionOpen((o) => !o) }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCaptionOpen((o) => !o) } }}
            aria-expanded={captionOpen}
            aria-label={captionOpen ? 'Show less caption' : 'Show full caption'}
          >
            <div className={`${captionOpen ? 'max-h-40 overflow-y-auto' : 'line-clamp-2'} break-words text-white [&_p]:text-white`}>
              <RichText text={post.content} />
            </div>
          </div>
        )}
        {actionError && <p role="alert" className="mt-2 break-words text-xs font-medium text-red-300">{actionError}</p>}
      </div>

      {/* Playback progress */}
      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20" aria-hidden>
        <div
          className="h-full bg-gradient-to-r from-[#ff6402] to-[#f43f5e] transition-[width] duration-150 ease-linear"
          ref={progressRef}
          style={{ width: '0%' }}
        />
      </div>

      {/* Comments sheet — portal to body: in place it sat inside the
          overflow-hidden snap section, which can clip a fixed sheet. */}
      {showComments && createPortal(
        <div
          className="overlay-fade fixed inset-0 z-[70] flex items-end justify-center bg-black/60"
          role="dialog"
          aria-modal="true"
          aria-label="Comments"
          onClick={(e) => { if (e.target === e.currentTarget) setShowComments(false) }}
        >
          <div className="modal-pop flex max-h-[72dvh] w-full min-w-0 max-w-[min(28rem,100vw)] flex-col rounded-t-4xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] dark:bg-zinc-900">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-bold">Comments</h2>
              <button type="button" className="btn-ghost h-11 w-11 !p-0" onClick={() => setShowComments(false)} aria-label="Close comments" autoFocus>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
              {commentsError ? (
                <div className="py-4 text-center text-sm">
                  <p className="font-medium">Comments couldn't load.</p>
                  <button type="button" className="btn-brand mt-2 !px-4 !py-2.5 text-xs" onClick={() => void refetchComments()}>Try again</button>
                </div>
              ) : comments === undefined && <div className="skeleton h-16 w-full" aria-hidden />}
              {comments !== undefined && comments.filter((c) => c.author && !blockedIds.has(c.author_id)).length === 0 && !commentsError && (
                <p className="py-4 text-center text-sm text-zinc-500">No comments yet — start the conversation.</p>
              )}
              {(() => {
                const all = (comments ?? []).filter((c) => c.author && (c.author_id === user?.id || !blockedIds.has(c.author_id)))
                const rootTime = new Map(all.filter((c) => !c.parent_id).map((c) => [c.id, c.created_at]))
                return [...all].sort((a, b) => {
                  const ra = rootTime.get(a.parent_id ?? a.id) ?? a.created_at
                  const rb = rootTime.get(b.parent_id ?? b.id) ?? b.created_at
                  if (ra !== rb) return ra.localeCompare(rb)
                  if (!!a.parent_id !== !!b.parent_id) return a.parent_id ? 1 : -1
                  return a.created_at.localeCompare(b.created_at)
                })
              })().map((c) => (
                <div key={c.id} className={`flex gap-2 py-2 ${c.parent_id ? 'ml-8' : ''}`}>
                  <Avatar profile={c.author} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <Link to={`/profile/${c.author.username}`} className="break-words font-semibold hover:underline">{c.author.display_name}</Link>{' '}
                      <span className="whitespace-pre-wrap break-words">{c.content}</span>
                    </p>
                    <div className="-ml-2 flex flex-wrap items-center gap-1 text-xs font-semibold text-zinc-500">
                      <button type="button" onClick={() => void toggleCommentLike(c.id)}
                        aria-label={myCommentLikes?.has(c.id) ? 'Unlike comment' : 'Like comment'} aria-pressed={!!myCommentLikes?.has(c.id)}
                        className={`flex min-h-[40px] items-center px-2 ${myCommentLikes?.has(c.id) ? 'text-brand-pink' : ''}`}>
                        {myCommentLikes?.has(c.id) ? '♥ Liked' : '♡ Like'}{(c.like_count ?? 0) > 0 ? ` · ${c.like_count}` : ''}
                      </button>
                      <button type="button" className="flex min-h-[40px] items-center px-2" onClick={() => { if (requireAuth()) { setReplyingTo(c); setCommentText(`@${c.author.username} `) } }}>
                        Reply
                      </button>
                      {c.author_id === user?.id ? (
                        <button type="button" className="flex min-h-[40px] items-center px-2 hover:text-red-500" onClick={() => void deleteComment(c.id)}>
                          Delete
                        </button>
                      ) : (
                        <button type="button" className="flex min-h-[40px] items-center px-2 hover:text-red-500"
                          onClick={() => { if (requireAuth()) setReportComment(c) }}>
                          Report
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {replyingTo && (
              <p className="mt-2 flex min-w-0 items-center gap-2 rounded-full bg-zinc-100 px-3 py-1.5 text-xs dark:bg-zinc-800">
                <span className="min-w-0 truncate">Replying to <strong>{replyingTo.author.display_name}</strong></span>
                <button type="button" className="ml-auto flex min-h-[40px] shrink-0 items-center px-2 font-semibold text-brand-pink" onClick={() => { setReplyingTo(null); setCommentText('') }}>Cancel</button>
              </p>
            )}
            {commentError && <p role="alert" className="mt-2 text-sm text-red-500">{commentError}</p>}
            <form className="mt-2 flex items-center gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800" onSubmit={addComment}>
              <Avatar profile={profile} size="sm" />
              <label className="sr-only" htmlFor={`reel-comment-${post.id}`}>Add a comment</label>
              <input
                id={`reel-comment-${post.id}`}
                className="input min-w-0 flex-1"
                placeholder={replyingTo ? `Reply to ${replyingTo.author.display_name}…` : 'Add a comment…'}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                maxLength={1000}
              />
              <button type="submit" className="btn-brand h-11 w-11 shrink-0 !p-0" aria-label="Post comment" disabled={!commentText.trim() || sendingComment}>
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>,
        document.body,
      )}
      {showReport && (
        <ReportDialog
          target={{ postId: post.id, reportedUserId: post.author_id }}
          label="reel"
          onClose={() => setShowReport(false)}
        />
      )}
      {reportComment && (
        <ReportDialog
          target={{ commentId: reportComment.id, reportedUserId: reportComment.author_id }}
          label="comment"
          onClose={() => setReportComment(null)}
        />
      )}
      {confirmDialog}
    </section>
  )
}
