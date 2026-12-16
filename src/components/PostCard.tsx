import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Ban, Bookmark, Eye, Flag, Heart, ImageOff, Languages, MessageCircle, MoreHorizontal, Pencil, Play, Repeat2, Send, Share2, Trash2, VideoOff,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { POST_SELECT, REACTION_EMOJIS, type CommentWithAuthor, type PostWithAuthor } from '../types/database'
import Avatar from './Avatar'
import { RichText, formatCount } from './RichText'
export { RichText, formatCount } from './RichText'
import VerifiedBadge from './VerifiedBadge'
import VoicePlayer from './VoicePlayer'
import MusicSticker from './MusicSticker'
import MediaLightbox from './MediaLightbox'
import VideoFeed, { type VideoFeedItem } from './VideoFeed'
import ReportDialog, { type ReportTarget } from './ReportDialog'
import AnchoredMenu from './AnchoredMenu'
import { useConfirm } from './ConfirmDialog'
import { blockUser, useBlockedIds } from '../lib/moderation'
import { loadMyBookmark, loadMyLike, loadMyReaction, loadMyRepost } from '../lib/postState'

function timeAgo(iso: string): string {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}


/** Posts whose view has already been counted in this browser session. */
const countedViewPosts = new Set<string>()


function buildThreads(rows: CommentWithAuthor[]): CommentWithAuthor[] {
  const byId = new Map<string, CommentWithAuthor>()
  rows.forEach((r) => byId.set(r.id, { ...r, replies: [] }))
  const roots: CommentWithAuthor[] = []
  byId.forEach((c) => {
    if (c.parent_id && byId.has(c.parent_id)) byId.get(c.parent_id)!.replies!.push(c)
    else roots.push(c)
  })
  return roots
}

function flattenComments(rows: CommentWithAuthor[]): CommentWithAuthor[] {
  const out: CommentWithAuthor[] = []
  const walk = (list: CommentWithAuthor[]) => list.forEach((c) => { out.push(c); walk(c.replies ?? []) })
  walk(rows)
  return out
}

// ---------------------------------------------------------------------------
// Post translation: Bangla <-> English.
// Bangla-script posts translate to English; everything else translates to
// Bangla. Milr (Rifat's own AI) is tried first — it understands casual
// Bangla far better than a dictionary API — with the free MyMemory API as
// fallback. Results are cached per post+direction for the session so
// toggling never re-pays the request. UI text stays English; only the
// translated post content itself may be Bangla.
// ---------------------------------------------------------------------------

/** True when the text is mostly Bangla script (U+0980–U+09FF). */
export function isBanglaText(text: string): boolean {
  const bangla = (text.match(/[\u0980-\u09FF]/g) ?? []).length
  if (bangla === 0) return false
  const latin = (text.match(/[A-Za-z]/g) ?? []).length
  return bangla >= latin * 0.5
}

const translationCache = new Map<string, string>()

async function translateWithMilr(text: string, target: 'English' | 'Bangla'): Promise<string> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 25_000)
  try {
    const res = await fetch('https://milr-gamma.vercel.app/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        messages: [
          {
            role: 'system',
            content:
              `You are a translator. Translate the user's message into ${target}. ` +
              'Output ONLY the translation — no explanations, no quotes, no preamble. ' +
              'Keep names, hashtags, @mentions, emojis and line breaks as they are.',
          },
          { role: 'user', content: text },
        ],
      }),
    })
    if (!res.ok || !res.body) throw new Error(`milr-${res.status}`)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let full = ''
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const data = trimmed.slice(5).trim()
        if (!data || data === '[DONE]') continue
        try {
          const parsed = JSON.parse(data) as { delta?: string }
          if (typeof parsed.delta === 'string') full += parsed.delta
        } catch {
          /* skip malformed SSE line */
        }
      }
    }
    const out = full.trim().replace(/^["“]|["”]$/g, '').trim()
    if (!out) throw new Error('milr-empty')
    return out
  } finally {
    window.clearTimeout(timer)
  }
}

async function translateWithMyMemory(text: string, langpair: 'bn|en' | 'en|bn'): Promise<string> {
  // MyMemory rejects long queries, so translate in sentence-ish chunks.
  const chunks: string[] = []
  let rest = text
  while (rest.length > 400) {
    let cut = rest.lastIndexOf('. ', 400)
    if (cut < 120) cut = rest.lastIndexOf(' ', 400)
    if (cut < 120) cut = 400
    chunks.push(rest.slice(0, cut + 1))
    rest = rest.slice(cut + 1)
  }
  chunks.push(rest)
  const parts: string[] = []
  for (const chunk of chunks) {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${langpair}`,
    )
    const json = (await res.json()) as {
      responseStatus?: number | string
      responseData?: { translatedText?: string }
    }
    const out = json.responseData?.translatedText?.trim()
    if (!out || String(json.responseStatus) !== '200' || /QUERY LENGTH|INVALID|MYMEMORY WARNING/i.test(out)) {
      throw new Error('mymemory-failed')
    }
    parts.push(out)
  }
  return parts.join(' ').trim()
}

function PostCard({ post }: { post: PostWithAuthor }) {
  const { user, profile } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const [showComments, setShowComments] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')
  // Optimistic comment-like overrides, keyed by comment id. The DB trigger
  // on likes(comment_id) maintains comments.like_count; these overrides
  // just make the tap feel instant and survive until the next refetch.
  const [commentLikeOverrides, setCommentLikeOverrides] = useState<Record<string, { liked: boolean; count: number }>>({})
  const [showReactions, setShowReactions] = useState(false)
  const [translated, setTranslated] = useState<{ text: string; from: 'Bangla' | 'English' } | null>(null)
  const [translating, setTranslating] = useState(false)
  // Item 3: photo tap -> MediaLightbox, video tap -> VideoFeed.
  const [lightboxAt, setLightboxAt] = useState<number | null>(null)
  const [videoFeedAt, setVideoFeedAt] = useState<number | null>(null)
  const [likeBurst, setLikeBurst] = useState(false)
  const [showMenu, setShowMenu] = useState(false)
  const menuBtnRef = useRef<HTMLButtonElement>(null)
  const reactionBtnRef = useRef<HTMLButtonElement>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [editingPost, setEditingPost] = useState(false)
  const [editText, setEditText] = useState(post.content)
  const [viewCount, setViewCount] = useState(post.view_count)
  // Round 8: like/bookmark/react/vote/repost used to swallow Supabase
  // errors, so a failed tap looked identical to a successful one. They now
  // surface a short message under the action bar instead.
  const [actionError, setActionError] = useState<string | null>(null)
  const [shareCopied, setShareCopied] = useState(false)
  // Media that failed to load (dead URL / offline): show a friendly
  // tile instead of the browser broken-image icon / black box.
  const [brokenMedia, setBrokenMedia] = useState<ReadonlySet<string>>(new Set())
  const markMediaBroken = (id: string) =>
    setBrokenMedia((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
  const [reportTarget, setReportTarget] = useState<{ target: ReportTarget; label: string } | null>(null)
  const blockedIds = useBlockedIds()
  const { ask, confirmDialog } = useConfirm()
  const [repostBusy, setRepostBusy] = useState(false)
  // Synchronous busy keys for double-tap-prone actions (like, bookmark,
  // comment like/delete, react, vote, block) — state alone updates too late.
  const busyRef = useRef(new Set<string>())
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set())
  const runOnce = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current.has(key)) return
    busyRef.current.add(key); setBusyKeys(new Set(busyRef.current))
    try { await fn() } finally { busyRef.current.delete(key); setBusyKeys(new Set(busyRef.current)) }
  }

  const focusMode = profile?.focus_mode ?? false

  const commentInputRef = useRef<HTMLInputElement>(null)

  // Facebook-style: opening the comments (or tapping Comment while they
  // are already open) puts the cursor straight into the comment box.
  useEffect(() => {
    if (showComments) commentInputRef.current?.focus()
  }, [showComments])

  // Escape closes the emoji-reaction popover (FB/IG basic).
  useEffect(() => {
    if (!showReactions) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowReactions(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showReactions])

  function openComments() {
    if (showComments) commentInputRef.current?.focus()
    else setShowComments(true)
  }

  const { data: myLike, isError: myLikeError, refetch: refetchMyLike } = useQuery({
    queryKey: ['post-like', post.id, user?.id],
    enabled: !!user,
    queryFn: () => loadMyLike(user!.id, post.id),
  })
  const { data: myReaction, isError: myReactionError, refetch: refetchMyReaction } = useQuery({
    queryKey: ['post-reaction', post.id, user?.id],
    enabled: !!user,
    queryFn: () => loadMyReaction(user!.id, post.id),
  })
  const { data: bookmarked, isError: bookmarkedError, refetch: refetchBookmarked } = useQuery({
    queryKey: ['post-bookmark', post.id, user?.id],
    enabled: !!user,
    queryFn: () => loadMyBookmark(user!.id, post.id),
  })
  // Repost-once: the signed-in user's repost of this post, if any (its id,
  // so tapping again can undo it). Reposting a repost targets the original.
  const repostTargetId = post.kind === 'repost' && post.original_post_id ? post.original_post_id : post.id
  const { data: myRepost, isError: myRepostError, refetch: refetchMyRepost } = useQuery({
    queryKey: ['post-repost', repostTargetId, user?.id],
    enabled: !!user,
    queryFn: () => loadMyRepost(user!.id, repostTargetId),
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
        .limit(500)
      if (error) throw error
      return buildThreads((data ?? []) as unknown as CommentWithAuthor[])
    },
  })
  // "Reposted by …" attribution. Feed/profile queries attach reposted_by
  // themselves; everywhere else (Discover, bookmarks, shared links…) this
  // fallback fetches it — only for posts that actually have reposts.
  // Locked (private) reposters are never named to non-followers here.
  const { data: fetchedReposters } = useQuery({
    queryKey: ['post-reposters', post.id],
    enabled: post.kind !== 'repost' && post.repost_count > 0 && post.reposted_by === undefined,
    queryFn: async () => {
      const { data, error } = await supabase.from('posts')
        .select('author:profiles!posts_author_id_fkey(id, display_name, username, is_private)')
        .eq('kind', 'repost').eq('original_post_id', post.id)
        .order('created_at', { ascending: false }).limit(10)
      if (error) throw error
      const seen = new Set<string>()
      const out: { id: string; display_name: string; username: string }[] = []
      for (const row of (data ?? []) as unknown as {
        author: { id: string; display_name: string; username: string; is_private: boolean } | null
      }[]) {
        if (!row.author || seen.has(row.author.id)) continue
        if (row.author.is_private && row.author.id !== user?.id) continue
        seen.add(row.author.id)
        out.push({ id: row.author.id, display_name: row.author.display_name, username: row.author.username })
      }
      return out
    },
  })
  const reposters = post.reposted_by ?? fetchedReposters ?? []

  // A stray kind='repost' row (shared link, old bookmark, a page that
  // doesn't filter yet) renders its ORIGINAL post with attribution —
  // never the near-empty repost row itself.
  const { data: repostOriginal, isLoading: repostOriginalLoading, isError: repostOriginalError, refetch: refetchRepostOriginal } = useQuery({
    queryKey: ['repost-original', post.original_post_id],
    enabled: post.kind === 'repost' && !!post.original_post_id,
    queryFn: async () => {
      const { data, error } = await supabase.from('posts').select(POST_SELECT)
        .eq('id', post.original_post_id!).maybeSingle()
      if (error) throw error
      return (data as unknown as PostWithAuthor | null) ?? null
    },
  })

  // Which of the loaded comments have I liked? (likes table, comment_id
  // set — the same table as post likes; no separate comment_likes table.)
  const flatComments = useMemo(() => flattenComments(comments ?? []), [comments])
  const { data: myCommentLikes, isError: myCommentLikesError, refetch: refetchMyCommentLikes } = useQuery({
    queryKey: ['comment-likes', post.id, user?.id, flatComments.map((c) => c.id).join(',')],
    enabled: !!user && showComments && flatComments.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('likes').select('comment_id')
        .eq('user_id', user!.id)
        .in('comment_id', flatComments.map((c) => c.id))
      if (error) throw error
      return new Set(((data ?? []) as { comment_id: string }[]).map((r) => r.comment_id))
    },
  })

  // Video feed items: this post's videos first (the tapped one at
  // videoFeedAt), then other recent public videos so scrolling continues
  // Facebook-style. Only fetched once a video is tapped.
  const ownVideos = useMemo(
    () => [...(post.media ?? [])].filter((m) => m.media_type === 'video').sort((a, b) => a.position - b.position),
    [post.media],
  )
  const { data: moreVideos } = useQuery({
    queryKey: ['video-feed-more', post.id, [...blockedIds].sort().join(',')],
    enabled: videoFeedAt !== null,
    queryFn: async () => {
      const { data, error } = await supabase.from('post_media')
        .select('id, url, post:posts!inner(id, content, like_count, comment_count, visibility, group_id, is_anonymous, author_id, published_at, author:profiles!posts_author_id_fkey(display_name, username, avatar_url))')
        .eq('media_type', 'video')
        .eq('post.visibility', 'public')
        .is('post.group_id', null)
        .eq('post.is_anonymous', false)
        .lte('post.published_at', new Date().toISOString())
        .neq('post.id', post.id)
        .order('created_at', { ascending: false })
        .limit(20)
      if (error) throw error
      return ((data ?? []) as unknown as {
        id: string
        url: string
        post: {
          id: string; content: string; like_count: number; comment_count: number
          author_id: string
          author: { display_name: string; username: string; avatar_url: string | null } | null
        } | null
      }[]).filter((r) => r.post && !blockedIds.has(r.post.author_id))
    },
  })

  const { data: myVote, isError: myVoteError, refetch: refetchMyVote } = useQuery({
    queryKey: ['poll-vote', post.poll?.id, user?.id],
    enabled: !!user && !!post.poll,
    queryFn: async () => {
      const { data, error } = await supabase.from('poll_votes').select('option_index').eq('poll_id', post.poll!.id).eq('user_id', user!.id).maybeSingle()
      if (error) throw error
      return (data?.option_index as number | undefined) ?? null
    },
  })
  const { data: voteCounts, isError: voteCountsError } = useQuery({
    queryKey: ['poll-counts', post.poll?.id],
    enabled: !!post.poll,
    queryFn: async () => {
      const { data, error } = await supabase.from('poll_votes').select('option_index').eq('poll_id', post.poll!.id)
      if (error) throw error
      const counts = new Array(post.poll!.options.length).fill(0) as number[]
      ;(data ?? []).forEach((v) => { const i = v.option_index as number; if (i >= 0 && i < counts.length) counts[i] += 1 })
      return counts
    },
  })

  const invalidatePost = () => {
    // Every list that can render this post — a delete/edit used to stay
    // visible in Search, hashtag, group, bookmark and Reels lists until
    // a full reload because only feed/discover/profile were invalidated.
    for (const key of [
      'feed', 'discover', 'profile-posts', 'profile-reposts', 'profile-photos',
      'profile-videos', 'search-posts', 'tag-posts', 'group-posts', 'bookmarks',
      'reels', 'shared-post', 'trending-tags',
    ]) void queryClient.invalidateQueries({ queryKey: [key] })
  }

  const likeMutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!user) return
      if (myLikeError) { void refetchMyLike(); throw new Error('your like could not load — please try again') }
      const { error } = myLike
        ? await supabase.from('likes').delete().eq('post_id', post.id).eq('user_id', user.id)
        : await supabase.from('likes').insert({ post_id: post.id, user_id: user.id })
      if (error) throw error
    },
    onSuccess: () => {
      setActionError(null)
      void queryClient.invalidateQueries({ queryKey: ['post-like', post.id] })
      invalidatePost()
    },
    onError: (err: Error) => setActionError(`Could not update your like: ${err.message}`),
  })

  const commentMutation = useMutation({
    retry: false,
    mutationFn: async (input: { content: string; parentId: string | null }) => {
      if (!user || !input.content.trim()) return
      const { error } = await supabase.from('comments').insert({
        post_id: post.id,
        author_id: user.id,
        parent_id: input.parentId,
        content: input.content.trim(),
      })
      if (error) throw error
    },
    onSuccess: (_data, input) => {
      if (input.parentId) { setReplyText(''); setReplyTo(null) }
      else setCommentText('')
      setActionError(null)
      void queryClient.invalidateQueries({ queryKey: ['comments', post.id] })
      invalidatePost()
    },
    onError: (err: Error) => setActionError(`Could not post your comment: ${err.message}`),
  })

  function commentLikeState(c: CommentWithAuthor): { liked: boolean; count: number } {
    return commentLikeOverrides[c.id] ?? {
      liked: myCommentLikes?.has(c.id) ?? false,
      count: c.like_count,
    }
  }

  async function toggleCommentLike(c: CommentWithAuthor) {
    if (!requireAuth()) return
    if (!user) return
    await runOnce(`comment-like-${c.id}`, () => toggleCommentLikeInner(c))
  }
  async function toggleCommentLikeInner(c: CommentWithAuthor) {
    if (!user) return
    if (myCommentLikesError) { setActionError('Your comment likes could not load — please try again.'); void refetchMyCommentLikes(); return }
    const current = commentLikeState(c)
    const next = { liked: !current.liked, count: Math.max(0, current.count + (current.liked ? -1 : 1)) }
    setCommentLikeOverrides((prev) => ({ ...prev, [c.id]: next }))
    const { error } = current.liked
      ? await supabase.from('likes').delete().eq('comment_id', c.id).eq('user_id', user.id)
      : await supabase.from('likes').insert({ comment_id: c.id, user_id: user.id })
    if (error) {
      // Roll the optimistic tap back and say so — never fake a like.
      setCommentLikeOverrides((prev) => ({ ...prev, [c.id]: current }))
      setActionError(`Could not update your comment like: ${error.message}`)
      return
    }
    setActionError(null)
    void queryClient.invalidateQueries({ queryKey: ['comment-likes', post.id] })
  }

  const bookmarkMutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!user) return
      if (bookmarkedError) { void refetchBookmarked(); throw new Error('your bookmark could not load — please try again') }
      const { error } = bookmarked
        ? await supabase.from('bookmarks').delete().eq('post_id', post.id).eq('user_id', user.id)
        : await supabase.from('bookmarks').insert({ post_id: post.id, user_id: user.id })
      if (error) throw error
    },
    onSuccess: () => {
      setActionError(null)
      void queryClient.invalidateQueries({ queryKey: ['post-bookmark', post.id] })
      void queryClient.invalidateQueries({ queryKey: ['bookmarks'] })
    },
    onError: (err: Error) => setActionError(`Could not update your bookmark: ${err.message}`),
  })

  const deleteMutation = useMutation({
    retry: false,
    mutationFn: async () => {
      const { error } = await supabase.from('posts').delete().eq('id', post.id)
      if (error) throw error
    },
    onSuccess: () => { setConfirmingDelete(false); setShowMenu(false); invalidatePost() },
  })

  const editMutation = useMutation({
    retry: false,
    mutationFn: async () => {
      const { error } = await supabase.from('posts')
        .update({ content: editText.trim(), edited_at: new Date().toISOString() })
        .eq('id', post.id)
      if (error) throw error
    },
    onSuccess: () => {
      setEditingPost(false)
      setTranslated(null)
      invalidatePost()
    },
  })

  const isAuthor = !!user && user.id === post.author_id
  const hasVideo = (post.media ?? []).some((m) => m.media_type === 'video')

  /** Count a video view once per session per post (the RPC skips the author).
   *  Guests don't call it — view counting is account activity. */
  function recordVideoView() {
    if (!user) return
    if (countedViewPosts.has(post.id)) return
    countedViewPosts.add(post.id)
    void supabase.rpc('increment_post_view', { p_post_id: post.id }).then(({ error }) => {
      if (!error && !isAuthor) setViewCount((n) => n + 1)
    })
  }

  const media = useMemo(() => [...(post.media ?? [])].sort((a, b) => a.position - b.position), [post.media])
  const pollTotal = voteCounts?.reduce((a, b) => a + b, 0) ?? post.poll?.total_votes ?? 0

  async function react(emoji: string) {
    if (!requireAuth()) return
    if (!user) return
    await runOnce('react', () => reactInner(emoji))
  }
  async function reactInner(emoji: string) {
    if (!user) return
    setShowReactions(false)
    if (myReactionError) { setActionError('Your reaction could not load — please try again.'); void refetchMyReaction(); return }
    const { error } = myReaction === emoji
      ? await supabase.from('reactions').delete().eq('post_id', post.id).eq('user_id', user.id)
      : await supabase.from('reactions').upsert({ post_id: post.id, user_id: user.id, emoji })
    if (error) { setActionError(`Could not save your reaction: ${error.message}`); return }
    setActionError(null)
    void queryClient.invalidateQueries({ queryKey: ['post-reaction', post.id] })
  }

  async function vote(index: number) {
    if (!requireAuth()) return
    if (!user || !post.poll) return
    await runOnce('vote', () => voteInner(index))
  }
  async function voteInner(index: number) {
    if (!user || !post.poll) return
    if (myVoteError) { setActionError('Your vote could not load — please try again.'); void refetchMyVote(); return }
    const { error } = myVote === null || myVote === undefined
      ? await supabase.from('poll_votes').insert({ poll_id: post.poll.id, user_id: user.id, option_index: index })
      : await supabase.from('poll_votes').update({ option_index: index }).eq('poll_id', post.poll.id).eq('user_id', user.id)
    if (error) { setActionError(`Could not save your vote: ${error.message}`); return }
    setActionError(null)
    void queryClient.invalidateQueries({ queryKey: ['poll-vote', post.poll.id] })
    void queryClient.invalidateQueries({ queryKey: ['poll-counts', post.poll.id] })
  }

  async function translate() {
    if (translated) { setTranslated(null); return }
    if (!post.content.trim() || translating) return
    const fromBangla = isBanglaText(post.content)
    const from = fromBangla ? 'Bangla' : 'English'
    const cacheKey = `${post.id}:${fromBangla ? 'bn-en' : 'en-bn'}:${post.content}`
    const cached = translationCache.get(cacheKey)
    if (cached) { setTranslated({ text: cached, from }); return }
    setTranslating(true)
    try {
      let text: string
      try {
        text = await translateWithMilr(post.content, fromBangla ? 'English' : 'Bangla')
      } catch {
        text = await translateWithMyMemory(post.content, fromBangla ? 'bn|en' : 'en|bn')
      }
      translationCache.set(cacheKey, text)
      setTranslated({ text, from })
      setActionError(null)
    } catch {
      setActionError('Translation is unavailable right now — please try again in a moment.')
    } finally {
      setTranslating(false)
    }
  }

  async function share() {
    // Round 8: share the /share/post/<id> link — a Vercel function serves
    // it with proper og: preview meta for WhatsApp/Facebook/etc. and
    // redirects human visitors into the app (which pins the post on top
    // of the feed via the ?post= parameter).
    const url = `${window.location.origin}/share/post/${post.id}`
    if (navigator.share) {
      await navigator.share({ title: 'Rifav post', url }).catch(() => undefined)
    } else {
      try {
        await navigator.clipboard.writeText(url)
        setShareCopied(true)
        setTimeout(() => setShareCopied(false), 2500)
      } catch {
        setActionError('Could not copy the share link — your browser blocked clipboard access.')
      }
    }
  }

  // Repost toggle: one active repost per user per post (DB unique index),
  // but tapping again removes it — the repost_counter trigger decrements
  // the count on delete, and the user may repost again afterwards.
  async function repost() {
    if (!requireAuth()) return
    if (!user || repostBusy) return // guard against double-tap races
    if (myRepostError) { setActionError('Your repost state could not load — please try again.'); void refetchMyRepost(); return }
    setRepostBusy(true)
    try {
      if (myRepost) {
        const { error } = await supabase.from('posts').delete()
          .eq('id', myRepost).eq('author_id', user.id).eq('kind', 'repost')
        if (error) {
          setActionError(`Could not undo repost: ${error.message}`)
          return
        }
      } else {
        const { error } = await supabase.from('posts').insert({
          author_id: user.id,
          kind: 'repost',
          original_post_id: repostTargetId,
          content: '',
          visibility: 'public',
        })
        if (error) {
          // 23505 = the DB unique index (update-dec10.sql) caught a double repost.
          if (error.code === '23505') {
            setActionError('You already reposted this post.')
            void queryClient.invalidateQueries({ queryKey: ['post-repost', repostTargetId] })
          } else {
            setActionError(`Could not repost: ${error.message}`)
          }
          return
        }
      }
      setActionError(null)
      void queryClient.invalidateQueries({ queryKey: ['post-repost', repostTargetId] })
      void queryClient.invalidateQueries({ queryKey: ['post-reposters', repostTargetId] })
      void queryClient.invalidateQueries({ queryKey: ['profile-reposts'] })
      invalidatePost()
    } finally {
      setRepostBusy(false)
    }
  }

  async function blockAuthor() {
    if (!user) return
    if (!(await ask({
      title: `Block ${post.author.display_name}?`,
      message: 'Their posts will be hidden from you.',
      confirmLabel: 'Block', danger: true,
    }))) return
    await runOnce('block', async () => {
    const err = await blockUser(user.id, post.author_id)
    if (err) { setActionError(`Could not block: ${err}`); return }
    void queryClient.invalidateQueries({ queryKey: ['blocked-ids'] })
    void queryClient.invalidateQueries({ queryKey: ['blocked'] })
    invalidatePost()
    })
  }

  async function deleteComment(c: CommentWithAuthor) {
    if (!user || c.author_id !== user.id) return
    if (!(await ask({
      title: 'Delete this comment?',
      message: 'This cannot be undone.',
      confirmLabel: 'Delete', danger: true,
    }))) return
    await runOnce(`comment-delete-${c.id}`, async () => {
      const { error } = await supabase.from('comments').delete().eq('id', c.id).eq('author_id', user.id)
      if (error) { setActionError(`Could not delete your comment: ${error.message}`); return }
      setActionError(null)
      void queryClient.invalidateQueries({ queryKey: ['comments', post.id] })
      invalidatePost()
    })
  }

  const renderComment = (c: CommentWithAuthor, depth: number): ReactNode => {
    if (blockedIds.has(c.author_id) && c.author_id !== user?.id) {
      // Hide the blocked comment itself, not everyone who replied to it.
      return <>{c.replies?.map((r) => renderComment(r, depth))}</>
    }
    const like = commentLikeState(c)
    const replyCount = c.replies?.length ?? 0
    return (
    // Facebook-style threading: replies indent once; deeper replies stay
    // at the same indent instead of marching off the right edge.
    <div key={c.id} className={depth > 0 ? 'ml-8 border-l-2 border-zinc-200 pl-3 dark:border-zinc-800' : ''}>
      <div className="flex gap-2 py-2">
        <Avatar profile={c.author} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm">
            <Link to={`/profile/${c.author.username}`} className="break-words font-semibold hover:underline">{c.author.display_name}</Link>
            <VerifiedBadge profile={c.author} className="ml-1 h-3.5 w-3.5" />{' '}
            <span className="break-all text-xs text-zinc-500">@{c.author.username} · {timeAgo(c.created_at)}</span>
          </p>
          <RichText text={c.content} className="whitespace-pre-wrap break-words text-sm" />
          <div className="-ml-2 flex flex-wrap items-center gap-1">
            <button
              type="button"
              aria-label={like.liked ? 'Unlike this comment' : 'Like this comment'}
              aria-pressed={like.liked}
              className={`flex min-h-[40px] items-center gap-1 px-2 text-xs font-medium ${like.liked ? 'text-brand-pink' : 'text-zinc-500 hover:text-brand-pink'}`}
              disabled={busyKeys.has(`comment-like-${c.id}`)}
              onClick={() => void toggleCommentLike(c)}
            >
              <Heart className={`h-3.5 w-3.5 ${like.liked ? 'fill-brand-pink' : ''}`} />
              Like{like.count > 0 ? ` · ${formatCount(like.count)}` : ''}
            </button>
            <button
              type="button"
              className="flex min-h-[40px] items-center px-2 text-xs font-medium text-zinc-500 hover:text-brand-pink"
              aria-expanded={replyTo === c.id}
              onClick={() => {
                if (!requireAuth()) return
                setReplyTo(replyTo === c.id ? null : c.id)
                setReplyText('')
              }}
            >
              Reply{replyCount > 0 ? ` · ${replyCount} ${replyCount === 1 ? 'reply' : 'replies'}` : ''}
            </button>
            {c.author_id !== user?.id ? (
              <button
                type="button"
                className="flex min-h-[40px] items-center px-2 text-xs font-medium text-zinc-500 hover:text-red-500"
                onClick={() => { if (!requireAuth()) return; setReportTarget({ target: { commentId: c.id, reportedUserId: c.author_id }, label: 'comment' }) }}
              >
                Report
              </button>
            ) : (
              <button
                type="button"
                className="flex min-h-[40px] items-center gap-1 px-2 text-xs font-medium text-zinc-500 hover:text-red-500 disabled:opacity-50"
                disabled={busyKeys.has(`comment-delete-${c.id}`)}
                onClick={() => void deleteComment(c)}
              >
                <Trash2 className="h-3.5 w-3.5" /> {busyKeys.has(`comment-delete-${c.id}`) ? 'Deleting…' : 'Delete'}
              </button>
            )}
          </div>
          {replyTo === c.id && (
            <form
              className="mt-2 flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (!requireAuth() || commentMutation.isPending || !replyText.trim()) return
                commentMutation.mutate({ content: replyText, parentId: c.id })
              }}
            >
              <Avatar profile={profile} size="sm" />
              <label className="sr-only" htmlFor={`reply-${c.id}`}>Reply to {c.author.display_name}</label>
              <input
                id={`reply-${c.id}`}
                className="input min-w-0 flex-1 !py-2 text-sm"
                placeholder={`Reply to ${c.author.display_name}…`}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                maxLength={1000}
                autoFocus
              />
              <button type="button" className="flex min-h-[40px] shrink-0 items-center px-1 text-xs font-medium text-zinc-500" onClick={() => setReplyTo(null)}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn-brand h-11 w-11 shrink-0 !p-0"
                aria-label="Send reply"
                disabled={!replyText.trim() || commentMutation.isPending}
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          )}
        </div>
      </div>
      {c.replies?.map((r) => renderComment(r, depth + 1))}
    </div>
    )
  }

  if (blockedIds.has(post.author_id) && post.author_id !== user?.id) return null

  // Repost rows never render as their own post: show the original with a
  // "Reposted by …" line instead (feed/profile queries already exclude
  // these rows; this covers shared links and any list that doesn't).
  if (post.kind === 'repost') {
    if (repostOriginalLoading) {
      return <div className="card px-3.5 py-3" aria-label="Loading reposted post"><div className="skeleton h-24 w-full" aria-hidden /></div>
    }
    if (repostOriginalError) {
      return (
        <div className="card px-3.5 py-3 text-sm text-zinc-500" role="alert">
          <span className="flex flex-wrap items-center gap-2">
            <Repeat2 className="h-4 w-4" /> This reposted post couldn't load.
            <button type="button" className="font-semibold text-brand-pink hover:underline" onClick={() => void refetchRepostOriginal()}>Retry</button>
          </span>
        </div>
      )
    }
    if (!repostOriginal || repostOriginal.kind === 'repost') {
      return (
        <div className="card px-3.5 py-3 text-sm text-zinc-500">
          <span className="flex items-center gap-1.5">
            <Repeat2 className="h-4 w-4" />
            {post.author.display_name} reposted a post that is no longer available.
          </span>
        </div>
      )
    }
    return (
      <PostCard
        post={{
          ...repostOriginal,
          reposted_by: [
            { id: post.author.id, display_name: post.author.display_name, username: post.author.username },
            ...(repostOriginal.reposted_by ?? []).filter((r) => r.id !== post.author.id),
          ],
        }}
      />
    )
  }

  const videoFeedItems: VideoFeedItem[] = [
    ...ownVideos.map((m) => ({
      id: m.id,
      url: m.url,
      author: post.is_anonymous ? null : post.author,
      caption: post.content,
      likeCount: post.like_count,
      commentCount: post.comment_count,
      liked: !!myLike,
      onLike: () => { if (requireAuth()) void runOnce('like', async () => { await likeMutation.mutateAsync().catch(() => undefined) }) },
      onComment: () => { setVideoFeedAt(null); openComments() },
      shareUrl: `${window.location.origin}/share/post/${post.id}`,
      onActive: recordVideoView,
    })),
    ...(moreVideos ?? []).map((r) => ({
      id: r.id,
      url: r.url,
      author: r.post!.author,
      caption: r.post!.content,
      likeCount: r.post!.like_count,
      commentCount: r.post!.comment_count,
      shareUrl: `${window.location.origin}/share/post/${r.post!.id}`,
    })),
  ]

  return (
    <article
      className="card post-enter px-3.5 py-3"
      aria-label={post.is_anonymous ? 'Anonymous post' : `Post by ${post.author.display_name}`}
    >
      {reposters.length > 0 && (
        <p className="mb-2 flex flex-wrap items-center gap-1 text-xs font-medium text-zinc-500">
          <Repeat2 className="h-3.5 w-3.5 text-emerald-500" aria-hidden />
          Reposted by{' '}
          {reposters.slice(0, 2).map((r, i) => (
            <span key={r.id}>
              {i > 0 && ', '}
              <Link to={`/profile/${r.username}`} className="break-words font-semibold hover:underline">{r.display_name}</Link>
            </span>
          ))}
          {post.repost_count > Math.min(reposters.length, 2) && (
            <span> and {post.repost_count - Math.min(reposters.length, 2)} {post.repost_count - Math.min(reposters.length, 2) === 1 ? 'other' : 'others'}</span>
          )}
        </p>
      )}
      <header className="mb-2 flex items-start gap-3">
        {post.is_anonymous ? (
          <Avatar profile={null} />
        ) : (
          <Link to={`/profile/${post.author.username}`}>
            <Avatar profile={post.author} />
          </Link>
        )}
        <div className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1">
            {post.is_anonymous ? (
              <span className="truncate font-semibold">Anonymous</span>
            ) : (
              <Link to={`/profile/${post.author.username}`} className="truncate font-semibold hover:underline">
                {post.author.display_name}
              </Link>
            )}
            {!post.is_anonymous && <VerifiedBadge profile={post.author} className="h-4 w-4" />}
          </span>
          <p className="truncate text-sm text-zinc-500">
            {post.is_anonymous ? 'Group confession' : `@${post.author.username}`} · {timeAgo(post.published_at)}
            {post.kind === 'quote' && ' · quote'}
            {post.edited_at && ' · edited'}
          </p>
        </div>
        <div className="relative">
          <button
            ref={menuBtnRef}
            type="button"
            className="btn-ghost h-11 w-11 !p-0"
            aria-label="More options for this post"
            aria-haspopup="menu"
            aria-expanded={showMenu}
            onClick={() => { setShowMenu(!showMenu); setConfirmingDelete(false) }}
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>
          <AnchoredMenu anchorRef={menuBtnRef} open={showMenu} onClose={() => setShowMenu(false)} label="Post options">
                {confirmingDelete ? (
                  <div className="p-2">
                    <p className="text-sm font-medium">Delete this post?</p>
                    <p className="mt-0.5 text-xs text-zinc-500">This can't be undone.</p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        className="min-h-[40px] rounded-full bg-red-500 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
                        disabled={deleteMutation.isPending}
                        onClick={() => deleteMutation.mutate()}
                      >
                        {deleteMutation.isPending ? 'Deleting…' : 'Delete'}
                      </button>
                      <button type="button" className="btn-ghost !px-3 !py-1.5 text-xs" onClick={() => setConfirmingDelete(false)}>
                        Cancel
                      </button>
                    </div>
                    {deleteMutation.isError && (
                      <p role="alert" className="mt-1 text-xs text-red-500">
                        Could not delete — {deleteMutation.error?.message ?? 'please try again.'}
                      </p>
                    )}
                  </div>
                ) : isAuthor ? (
                  <>
                    <button
                      type="button" role="menuitem"
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); void translate() }}
                    >
                      <Languages className="h-4 w-4" /> {translating ? 'Translating…' : translated ? 'Hide translation' : !post.content.trim() ? 'Translate post' : isBanglaText(post.content) ? 'Translate to English' : 'Translate to Bangla'}
                    </button>
                    <button
                      type="button" role="menuitem"
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); setEditText(post.content); setEditingPost(true) }}
                    >
                      <Pencil className="h-4 w-4" /> Edit post
                    </button>
                    <button
                      type="button" role="menuitem"
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-red-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => setConfirmingDelete(true)}
                    >
                      <Trash2 className="h-4 w-4" /> Delete post
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button" role="menuitem"
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); if (!requireAuth()) return; void runOnce('bookmark', async () => { await bookmarkMutation.mutateAsync().catch(() => undefined) }) }}
                    >
                      <Bookmark className="h-4 w-4" /> {bookmarked ? 'Remove bookmark' : 'Bookmark post'}
                    </button>
                    <button
                      type="button" role="menuitem"
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); void share() }}
                    >
                      <Share2 className="h-4 w-4" /> Share post
                    </button>
                    <button
                      type="button" role="menuitem"
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); void translate() }}
                    >
                      <Languages className="h-4 w-4" /> {translating ? 'Translating…' : translated ? 'Hide translation' : !post.content.trim() ? 'Translate post' : isBanglaText(post.content) ? 'Translate to English' : 'Translate to Bangla'}
                    </button>
                    <button
                      type="button" role="menuitem"
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-red-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); if (!requireAuth()) return; setReportTarget({ target: { postId: post.id, reportedUserId: post.author_id }, label: 'post' }) }}
                    >
                      <Flag className="h-4 w-4" /> Report post
                    </button>
                    {!post.is_anonymous && (
                      <button
                        type="button" role="menuitem"
                        className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-red-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        onClick={() => { setShowMenu(false); if (!requireAuth()) return; void blockAuthor() }}
                      >
                        <Ban className="h-4 w-4" /> Block @{post.author.username}
                      </button>
                    )}
                  </>
                )}
          </AnchoredMenu>
        </div>
      </header>

      {editingPost ? (
        <div className="space-y-2">
          <label className="sr-only" htmlFor={`edit-post-${post.id}`}>Edit your post</label>
          <textarea
            id={`edit-post-${post.id}`}
            className="input w-full"
            rows={4}
            maxLength={2000}
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-brand !px-4 !py-1.5 text-xs"
              disabled={editMutation.isPending || (!editText.trim() && media.length === 0 && !post.audio_url && !post.music_url && !post.poll)}
              onClick={() => editMutation.mutate()}
            >
              {editMutation.isPending ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="btn-ghost !px-3 !py-1.5 text-xs" onClick={() => setEditingPost(false)}>
              Cancel
            </button>
            {editMutation.isError && <span role="alert" className="min-w-0 break-words text-xs text-red-500">Could not save — please try again.</span>}
          </div>
        </div>
      ) : (
        post.content && (
          <>
            <RichText text={post.content} />
            <button
              type="button"
              className="-ml-2 flex min-h-[40px] items-center gap-1 px-2 text-xs font-medium text-zinc-500 hover:text-brand-pink disabled:opacity-60"
              disabled={translating}
              aria-expanded={!!translated}
              onClick={() => void translate()}
            >
              <Languages className="h-3.5 w-3.5" />
              {translating
                ? 'Translating…'
                : translated
                  ? 'Hide translation'
                  : isBanglaText(post.content)
                    ? 'See translation (English)'
                    : 'See translation (Bangla)'}
            </button>
          </>
        )
      )}
      {translated && (
        <div className="mt-2 rounded-2xl bg-brand-gradient-soft p-3">
          <p className="mb-1 flex items-center justify-between text-xs font-semibold text-zinc-500">
            <span>Translated from {translated.from}</span>
            <button type="button" className="-mr-2 flex min-h-[40px] shrink-0 items-center px-2 font-medium hover:text-brand-pink" onClick={() => setTranslated(null)}>
              Show original
            </button>
          </p>
          <p className="whitespace-pre-wrap break-words text-sm">{translated.text}</p>
        </div>
      )}
      {post.audio_url && <VoicePlayer src={post.audio_url} durationHint={post.audio_duration_sec} />}
      {post.music_url && (
        <div className="mt-2"><MusicSticker url={post.music_url} title={post.music_title ?? 'Music'} artist={post.music_artist ?? 'Rifav Beats'} coverUrl={post.music_cover_url} startSec={post.music_start_sec ?? 0} volume={post.music_volume ?? 0.8} /></div>
      )}

      {media.length > 0 && (
        // Facebook-style: media runs edge-to-edge across the card
        // (negative margins cancel the card padding, no rounded
        // corners), with the counts row + action bar directly beneath.
        <div className={`-mx-3.5 mt-3 grid gap-0.5 ${media.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
          {media.map((m, i) =>
            brokenMedia.has(m.id) ? (
              <div key={m.id} role="img" aria-label={m.media_type === 'video' ? 'Video unavailable' : 'Photo unavailable'}
                className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1.5 bg-zinc-100 px-4 text-center text-zinc-400 dark:bg-zinc-800">
                {m.media_type === 'video' ? <VideoOff className="h-8 w-8" aria-hidden /> : <ImageOff className="h-8 w-8" aria-hidden />}
                <span className="text-xs font-medium">{m.media_type === 'video' ? "This video couldn't load" : "This photo couldn't load"}</span>
              </div>
            ) : m.media_type === 'video' ? (
              // Tap a video -> full-screen video feed (Part A's VideoFeed),
              // starting at this video, then other recent videos.
              <button
                key={m.id}
                type="button"
                className={`relative block w-full bg-black text-left ${media.length > 1 ? 'aspect-[4/3]' : ''}`}
                aria-label="Play video full screen"
                onClick={() => {
                  recordVideoView()
                  setVideoFeedAt(Math.max(0, ownVideos.findIndex((v) => v.id === m.id)))
                }}
              >
                <video src={m.url} preload="metadata" muted playsInline onError={() => markMediaBroken(m.id)} className={`${media.length > 1 ? 'h-full' : 'max-h-[32rem]'} w-full bg-black object-cover`} />
                <span className="absolute inset-0 flex items-center justify-center" aria-hidden>
                  <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition hover:scale-105">
                    <Play className="ml-0.5 h-7 w-7 fill-white" />
                  </span>
                </span>
              </button>
            ) : (
              // Tap a photo -> full-screen lightbox with download
              // (Part A's MediaLightbox), starting at this photo.
              <button
                key={m.id}
                type="button"
                className={`block w-full cursor-zoom-in ${media.length > 1 ? 'aspect-[4/3]' : ''}`}
                aria-label="View photo full screen"
                onClick={() => setLightboxAt(i)}
              >
                <img src={m.url} alt="" loading="lazy" decoding="async" onError={() => markMediaBroken(m.id)} className={`img-fade ${media.length > 1 ? 'h-full' : 'max-h-[32rem]'} w-full bg-zinc-200/70 object-cover dark:bg-zinc-800`} />
              </button>
            ),
          )}
        </div>
      )}

      {post.poll && (
        <div className="mt-3 space-y-2" role="group" aria-label={`Poll: ${post.poll.question}`}>
          <p className="break-words font-medium">{post.poll.question}</p>
          {post.poll.options.map((option, i) => {
            const count = voteCounts?.[i] ?? 0
            const pct = pollTotal > 0 ? Math.round((count / pollTotal) * 100) : 0
            const mine = myVote === i
            return (
              <button
                key={i}
                type="button"
                onClick={() => void vote(i)}
                className={`relative min-h-[44px] w-full overflow-hidden rounded-2xl border px-4 py-2.5 text-left text-sm transition ${
                  mine ? 'border-brand-pink font-semibold' : 'border-zinc-300 dark:border-zinc-700'
                }`}
              >
                <span className="absolute inset-y-0 left-0 bg-brand-gradient opacity-20" style={{ width: `${pct}%` }} />
                <span className="relative flex items-center justify-between gap-2">
                  <span className="min-w-0 break-words">{option}{mine ? ' ✓' : ''}</span>
                  <span className="shrink-0">{focusMode ? '' : `${pct}%`}</span>
                </span>
              </button>
            )
          })}
          {!focusMode && (voteCountsError
            ? <p className="text-xs text-zinc-500">Vote counts couldn't load right now.</p>
            : <p className="text-xs text-zinc-500">{pollTotal} votes</p>)}
        </div>
      )}

      {/* Facebook-style: counts row directly under the media, then an
          evenly-spaced labeled action bar (Like / Comment / Share)
          with a top border. Repost, emoji reactions and Bookmark stay
          as compact buttons at the edges of the same bar; Translate
          moved into the ⋯ menu so the bar stays uncluttered. */}
      <div className={media.length > 0 ? 'mt-2' : 'mt-3'}>
        {!focusMode && (post.like_count > 0 || post.comment_count > 0 || post.repost_count > 0 || hasVideo || !!myReaction) && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0 pb-2 text-sm text-zinc-500">
            <span className="flex items-center gap-1.5">
              {(post.like_count > 0 || !!myReaction) && (
                <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-brand-gradient" aria-hidden>
                  <Heart className="h-3 w-3 fill-white text-white" />
                </span>
              )}
              {post.like_count > 0 && <span>{formatCount(post.like_count)}</span>}
              {myReaction && <span aria-hidden>{myReaction}</span>}
            </span>
            <span className="flex-1" />
            {post.comment_count > 0 && (
              <button type="button" className="flex min-h-[40px] items-center px-1 hover:underline" onClick={openComments}>
                {formatCount(post.comment_count)} {post.comment_count === 1 ? 'comment' : 'comments'}
              </button>
            )}
            {post.repost_count > 0 && (
              <span>{formatCount(post.repost_count)} {post.repost_count === 1 ? 'share' : 'shares'}</span>
            )}
            {hasVideo && (
              <span className="flex items-center gap-1" title={`${viewCount} views`}>
                <Eye className="h-4 w-4" /> {formatCount(viewCount)}
              </span>
            )}
          </div>
        )}
        <footer className="relative flex items-center gap-0.5 border-t border-zinc-200/70 pt-1.5 dark:border-zinc-800">
          <button
            type="button"
            aria-label={myLike ? 'Unlike this post' : 'Like this post'}
            aria-pressed={!!myLike}
            className={`btn-ghost min-w-0 flex-1 !gap-1 !px-1 ${myLike ? 'text-brand-pink' : ''}`}
            disabled={busyKeys.has('like')}
            onClick={() => { if (!requireAuth()) return; setLikeBurst(true); void runOnce('like', async () => { await likeMutation.mutateAsync().catch(() => undefined) }); setTimeout(() => setLikeBurst(false), 500) }}
          >
            <Heart className={`h-5 w-5 shrink-0 ${myLike ? 'fill-brand-pink' : ''} ${likeBurst ? 'animate-heart-pop' : ''}`} />
            <span className="hidden text-[13px] font-medium min-[400px]:inline">Like</span>
          </button>
          <div className="relative">
            <button ref={reactionBtnRef} type="button" className="btn-ghost h-11 w-10 shrink-0 !p-0" aria-label="React with an emoji" aria-expanded={showReactions} onClick={() => setShowReactions(!showReactions)}>
              <span aria-hidden>{myReaction ?? '😊'}</span>
            </button>
            {/* Portalled via AnchoredMenu: an absolute picker inside the
                .card post was clipped at the card edge on phones (the
                ~290px emoji row starts a third across the card). */}
            <AnchoredMenu anchorRef={reactionBtnRef} open={showReactions} onClose={() => setShowReactions(false)} align="left" width={292} label="Choose a reaction">
              <div className="no-scrollbar flex gap-0.5 overflow-x-auto">
                {REACTION_EMOJIS.map((e) => (
                  <button key={e} type="button" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl transition hover:scale-125" onClick={() => void react(e)} aria-label={`React ${e}`}>
                    {e}
                  </button>
                ))}
              </div>
            </AnchoredMenu>
          </div>
          <button
            type="button"
            className="btn-ghost min-w-0 flex-1 !gap-1 !px-1"
            aria-label="Comment on this post"
            aria-expanded={showComments}
            onClick={openComments}
          >
            <MessageCircle className="h-5 w-5 shrink-0" />
            <span className="hidden text-[13px] font-medium min-[400px]:inline">Comment</span>
          </button>
          <button
            type="button"
            className="btn-ghost min-w-0 flex-1 !gap-1 !px-1"
            aria-label="Share this post"
            onClick={() => void share()}
          >
            <Share2 className="h-5 w-5 shrink-0" />
            <span className="hidden text-[13px] font-medium min-[400px]:inline">Share</span>
          </button>
          <button
            type="button"
            className={`btn-ghost min-w-[40px] shrink-0 !gap-1 !px-1.5 ${myRepost ? 'text-emerald-500' : ''}`}
            aria-label={myRepost ? 'Undo repost' : 'Repost'}
            aria-pressed={!!myRepost}
            title={myRepost ? 'Undo repost' : 'Repost'}
            disabled={repostBusy}
            onClick={() => void repost()}
          >
            <Repeat2 className="h-5 w-5" />
            {!focusMode && post.repost_count > 0 && <span className="hidden text-[13px] min-[400px]:inline">{formatCount(post.repost_count)}</span>}
          </button>
          <button
            type="button"
            className={`btn-ghost min-w-[40px] shrink-0 !px-1.5 ${bookmarked ? 'text-brand-orange' : ''}`}
            aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark this post'}
            aria-pressed={!!bookmarked}
            disabled={busyKeys.has('bookmark')}
            onClick={() => { if (!requireAuth()) return; void runOnce('bookmark', async () => { await bookmarkMutation.mutateAsync().catch(() => undefined) }) }}
          >
            <Bookmark className={`h-5 w-5 ${bookmarked ? 'fill-brand-orange' : ''}`} />
          </button>
        </footer>
      </div>

      {shareCopied && (
        <p className="mt-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">Share link copied ✓</p>
      )}
      {actionError && (
        <p role="alert" className="mt-1 break-words text-xs font-medium text-red-500">{actionError}</p>
      )}

      {showComments && (
        <div className="mt-2 border-t border-zinc-200/70 pt-2 dark:border-zinc-800">
          {commentsError ? (
            <div className="py-3 text-center text-sm">
              <p className="font-medium">Comments couldn't load.</p>
              <button type="button" className="btn-brand mt-2 !px-4 !py-2.5 text-xs" onClick={() => void refetchComments()}>Try again</button>
            </div>
          ) : comments === undefined && <div className="skeleton h-16 w-full" aria-hidden />}
          {comments?.length === 0 && <p className="py-2 text-sm text-zinc-500">No comments yet — start the conversation.</p>}
          {comments?.map((c) => renderComment(c, 0))}
          <form
            className="mt-2 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (!requireAuth() || commentMutation.isPending || !commentText.trim()) return
              commentMutation.mutate({ content: commentText, parentId: null })
            }}
          >
            <Avatar profile={profile} size="sm" />
            <label className="sr-only" htmlFor={`comment-${post.id}`}>Write a comment</label>
            <input
              ref={commentInputRef}
              id={`comment-${post.id}`}
              className="input min-w-0 flex-1"
              placeholder="Add a comment…"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              maxLength={1000}
            />
            <button
              type="submit"
              className="btn-brand h-11 w-11 shrink-0 !p-0"
              aria-label="Send comment"
              disabled={!commentText.trim() || commentMutation.isPending}
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}
      {reportTarget && (
        <ReportDialog target={reportTarget.target} label={reportTarget.label} onClose={() => setReportTarget(null)} />
      )}
      <MediaLightbox
        open={lightboxAt !== null}
        items={media.map((m) => ({ url: m.url, type: m.media_type }))}
        initialIndex={lightboxAt ?? 0}
        author={post.is_anonymous ? null : post.author}
        caption={post.content || null}
        onClose={() => setLightboxAt(null)}
      />
      {confirmDialog}
      <VideoFeed
        open={videoFeedAt !== null}
        items={videoFeedItems}
        initialIndex={videoFeedAt ?? 0}
        onClose={() => setVideoFeedAt(null)}
      />
    </article>
  )
}

// The skeleton lives in Skeletons.tsx (shared, dependency-light so the
// app shell can use it in its Suspense fallback); re-exported here so the
// many existing `import PostCard, { PostCardSkeleton }` sites keep working.
export { PostCardSkeleton } from './Skeletons'

// Memoized: feed re-renders (scroll state, new pages) must not re-render
// every card already on screen — that was the mobile scroll jank.
export default memo(PostCard)
