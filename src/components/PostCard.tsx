import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import {
  Ban, Bookmark, Eye, Flag, Heart, Languages, MessageCircle, MoreHorizontal, Pencil, Repeat2, Send, Share2, Trash2,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { REACTION_EMOJIS, type CommentWithAuthor, type PostWithAuthor } from '../types/database'
import Avatar from './Avatar'
import VerifiedBadge from './VerifiedBadge'
import VoicePlayer from './VoicePlayer'
import ReportDialog, { type ReportTarget } from './ReportDialog'
import { blockUser, useBlockedIds } from '../lib/moderation'

function timeAgo(iso: string): string {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

/** Render text with highlighted #hashtags and @mentions.
 *  Hashtags open the hashtag feed, mentions open the profile.
 *  `className`/`linkClassName` let comments and chat bubbles reuse it. */
export function RichText({
  text,
  className = 'whitespace-pre-wrap break-words text-[15px] leading-relaxed',
  linkClassName,
}: {
  text: string
  className?: string
  linkClassName?: string
}) {
  const parts = text.split(/(#[\p{L}\p{N}_]+|@[\p{L}\p{N}_.]+)/gu)
  return (
    <p className={className}>
      {parts.map((part, i) => {
        if (part.startsWith('#')) {
          return (
            <Link key={i} to={`/tag/${encodeURIComponent(part.slice(1).toLowerCase())}`} className={linkClassName ?? 'font-medium text-brand-pink hover:underline'}>
              {part}
            </Link>
          )
        }
        if (part.startsWith('@')) {
          // Usernames are lowercase [a-z0-9_.]; a trailing dot is usually
          // sentence punctuation ("thanks @rifat.") — keep it out of the link.
          const username = part.slice(1).toLowerCase().replace(/\.+$/, '')
          if (username.length < 3) return <span key={i}>{part}</span>
          return (
            <Link key={i} to={`/profile/${username}`} className={linkClassName ?? 'font-medium text-brand-violet hover:underline'}>
              {part}
            </Link>
          )
        }
        return <span key={i}>{part}</span>
      })}
    </p>
  )
}

/** Posts whose view has already been counted in this browser session. */
const countedViewPosts = new Set<string>()

export function formatCount(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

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

export default function PostCard({ post }: { post: PostWithAuthor }) {
  const { user, profile } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const [showComments, setShowComments] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [showReactions, setShowReactions] = useState(false)
  const [translated, setTranslated] = useState<string | null>(null)
  const [likeBurst, setLikeBurst] = useState(false)
  const [showMenu, setShowMenu] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [editingPost, setEditingPost] = useState(false)
  const [editText, setEditText] = useState(post.content)
  const [viewCount, setViewCount] = useState(post.view_count)
  // Round 8: like/bookmark/react/vote/repost used to swallow Supabase
  // errors, so a failed tap looked identical to a successful one. They now
  // surface a short message under the action bar instead.
  const [actionError, setActionError] = useState<string | null>(null)
  const [shareCopied, setShareCopied] = useState(false)
  const [reportTarget, setReportTarget] = useState<{ target: ReportTarget; label: string } | null>(null)
  const blockedIds = useBlockedIds()
  const [repostBusy, setRepostBusy] = useState(false)

  const focusMode = profile?.focus_mode ?? false

  const commentInputRef = useRef<HTMLInputElement>(null)

  // Facebook-style: opening the comments (or tapping Comment while they
  // are already open) puts the cursor straight into the comment box.
  useEffect(() => {
    if (showComments) commentInputRef.current?.focus()
  }, [showComments])

  function openComments() {
    if (showComments) commentInputRef.current?.focus()
    else setShowComments(true)
  }

  const { data: myLike } = useQuery({
    queryKey: ['post-like', post.id, user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from('likes').select('user_id').eq('post_id', post.id).eq('user_id', user!.id).maybeSingle()
      return !!data
    },
  })
  const { data: myReaction } = useQuery({
    queryKey: ['post-reaction', post.id, user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from('reactions').select('emoji').eq('post_id', post.id).eq('user_id', user!.id).maybeSingle()
      return (data?.emoji as string | undefined) ?? null
    },
  })
  const { data: bookmarked } = useQuery({
    queryKey: ['post-bookmark', post.id, user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from('bookmarks').select('post_id').eq('post_id', post.id).eq('user_id', user!.id).maybeSingle()
      return !!data
    },
  })
  // Repost-once: the signed-in user's repost of this post, if any (its id,
  // so tapping again can undo it). Reposting a repost targets the original.
  const repostTargetId = post.kind === 'repost' && post.original_post_id ? post.original_post_id : post.id
  const { data: myRepost } = useQuery({
    queryKey: ['post-repost', repostTargetId, user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from('posts').select('id')
        .eq('author_id', user!.id).eq('kind', 'repost')
        .eq('original_post_id', repostTargetId).limit(1).maybeSingle()
      return (data?.id as string | undefined) ?? null
    },
  })
  const { data: comments } = useQuery({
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
  const { data: myVote } = useQuery({
    queryKey: ['poll-vote', post.poll?.id, user?.id],
    enabled: !!user && !!post.poll,
    queryFn: async () => {
      const { data } = await supabase.from('poll_votes').select('option_index').eq('poll_id', post.poll!.id).eq('user_id', user!.id).maybeSingle()
      return (data?.option_index as number | undefined) ?? null
    },
  })
  const { data: voteCounts } = useQuery({
    queryKey: ['poll-counts', post.poll?.id],
    enabled: !!post.poll,
    queryFn: async () => {
      const { data } = await supabase.from('poll_votes').select('option_index').eq('poll_id', post.poll!.id)
      const counts = new Array(post.poll!.options.length).fill(0) as number[]
      ;(data ?? []).forEach((v) => { counts[v.option_index as number] += 1 })
      return counts
    },
  })

  const invalidatePost = () => {
    void queryClient.invalidateQueries({ queryKey: ['feed'] })
    void queryClient.invalidateQueries({ queryKey: ['discover'] })
    void queryClient.invalidateQueries({ queryKey: ['profile-posts'] })
  }

  const likeMutation = useMutation({
    mutationFn: async () => {
      if (!user) return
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
    mutationFn: async () => {
      if (!user || !commentText.trim()) return
      const { error } = await supabase.from('comments').insert({
        post_id: post.id,
        author_id: user.id,
        parent_id: replyTo,
        content: commentText.trim(),
      })
      if (error) throw error
    },
    onSuccess: () => {
      setCommentText('')
      setReplyTo(null)
      setActionError(null)
      void queryClient.invalidateQueries({ queryKey: ['comments', post.id] })
      invalidatePost()
    },
    onError: (err: Error) => setActionError(`Could not post your comment: ${err.message}`),
  })

  const bookmarkMutation = useMutation({
    mutationFn: async () => {
      if (!user) return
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
    mutationFn: async () => {
      const { error } = await supabase.from('posts').delete().eq('id', post.id)
      if (error) throw error
    },
    onSuccess: invalidatePost,
  })

  const editMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('posts')
        .update({ content: editText.trim(), edited_at: new Date().toISOString() })
        .eq('id', post.id)
      if (error) throw error
    },
    onSuccess: () => {
      setEditingPost(false)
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
    setShowReactions(false)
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
    try {
      const res = await fetch(
        `https://api.mymemory.translated.net/get?q=${encodeURIComponent(post.content)}&langpair=autodetect|en`,
      )
      const json = (await res.json()) as { responseData?: { translatedText?: string } }
      setTranslated(json.responseData?.translatedText ?? 'Translation unavailable right now.')
    } catch {
      setTranslated('Translation unavailable right now.')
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
      invalidatePost()
    } finally {
      setRepostBusy(false)
    }
  }

  async function blockAuthor() {
    if (!user) return
    const err = await blockUser(user.id, post.author_id)
    if (err) { setActionError(`Could not block: ${err}`); return }
    void queryClient.invalidateQueries({ queryKey: ['blocked-ids'] })
    void queryClient.invalidateQueries({ queryKey: ['blocked'] })
    invalidatePost()
  }

  const renderComment = (c: CommentWithAuthor, depth: number) => (
    blockedIds.has(c.author_id) && c.author_id !== user?.id ? null : (
    <div key={c.id} className={depth > 0 ? 'ml-8 border-l-2 border-zinc-200 pl-3 dark:border-zinc-800' : ''}>
      <div className="flex gap-2 py-2">
        <Avatar profile={c.author} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            <Link to={`/profile/${c.author.username}`} className="font-semibold hover:underline">{c.author.display_name}</Link>
            <VerifiedBadge profile={c.author} className="ml-1 h-3.5 w-3.5" />{' '}
            <span className="text-xs text-zinc-500">@{c.author.username} · {timeAgo(c.created_at)}</span>
          </p>
          <RichText text={c.content} className="whitespace-pre-wrap break-words text-sm" />
          <button
            type="button"
            className="mt-0.5 text-xs font-medium text-zinc-500 hover:text-brand-pink"
            onClick={() => { if (!requireAuth()) return; setReplyTo(c.id); setCommentText('') }}
          >
            Reply
          </button>
          {c.author_id !== user?.id && (
            <button
              type="button"
              className="ml-3 mt-0.5 text-xs font-medium text-zinc-500 hover:text-red-500"
              onClick={() => { if (!requireAuth()) return; setReportTarget({ target: { commentId: c.id, reportedUserId: c.author_id }, label: 'comment' }) }}
            >
              Report
            </button>
          )}
        </div>
      </div>
      {c.replies?.map((r) => renderComment(r, depth + 1))}
    </div>
    )
  )

  if (blockedIds.has(post.author_id) && post.author_id !== user?.id) return null

  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="card px-3.5 py-3"
      aria-label={`Post by ${post.author.display_name}`}
    >
      <header className="mb-2 flex items-start gap-3">
        <Link to={`/profile/${post.author.username}`}>
          <Avatar profile={post.is_anonymous ? null : post.author} />
        </Link>
        <div className="min-w-0 flex-1">
          <span className="inline-flex items-center gap-1">
            <Link to={`/profile/${post.author.username}`} className="font-semibold hover:underline">
              {post.is_anonymous ? 'Anonymous' : post.author.display_name}
            </Link>
            {!post.is_anonymous && <VerifiedBadge profile={post.author} className="h-4 w-4" />}
          </span>
          <p className="truncate text-sm text-zinc-500">
            {post.is_anonymous ? 'Group confession' : `@${post.author.username}`} · {timeAgo(post.published_at)}
            {post.kind === 'repost' && ' · reposted'}
            {post.edited_at && ' · edited'}
          </p>
        </div>
        <div className="relative">
          <button
            type="button"
            className="btn-ghost !px-2"
            aria-label="More options for this post"
            aria-haspopup="menu"
            aria-expanded={showMenu}
            onClick={() => { setShowMenu(!showMenu); setConfirmingDelete(false) }}
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>
          {showMenu && (
            <>
              <button type="button" aria-hidden tabIndex={-1} className="fixed inset-0 z-10 cursor-default"
                onClick={() => setShowMenu(false)} />
              <div role="menu" className="glass modal-pop absolute right-0 z-20 w-52 rounded-2xl border border-zinc-200 p-1.5 shadow-soft dark:border-zinc-700">
                {confirmingDelete ? (
                  <div className="p-2">
                    <p className="text-sm font-medium">Delete this post?</p>
                    <p className="mt-0.5 text-xs text-zinc-500">This can't be undone.</p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        className="rounded-full bg-red-500 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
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
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); void translate() }}
                    >
                      <Languages className="h-4 w-4" /> {translated ? 'Hide translation' : 'Translate post'}
                    </button>
                    <button
                      type="button" role="menuitem"
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); setEditText(post.content); setEditingPost(true) }}
                    >
                      <Pencil className="h-4 w-4" /> Edit post
                    </button>
                    <button
                      type="button" role="menuitem"
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-red-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => setConfirmingDelete(true)}
                    >
                      <Trash2 className="h-4 w-4" /> Delete post
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button" role="menuitem"
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); if (!requireAuth()) return; bookmarkMutation.mutate() }}
                    >
                      <Bookmark className="h-4 w-4" /> {bookmarked ? 'Remove bookmark' : 'Bookmark post'}
                    </button>
                    <button
                      type="button" role="menuitem"
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); void share() }}
                    >
                      <Share2 className="h-4 w-4" /> Share post
                    </button>
                    <button
                      type="button" role="menuitem"
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); void translate() }}
                    >
                      <Languages className="h-4 w-4" /> {translated ? 'Hide translation' : 'Translate post'}
                    </button>
                    <button
                      type="button" role="menuitem"
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-red-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      onClick={() => { setShowMenu(false); if (!requireAuth()) return; setReportTarget({ target: { postId: post.id, reportedUserId: post.author_id }, label: 'post' }) }}
                    >
                      <Flag className="h-4 w-4" /> Report post
                    </button>
                    {!post.is_anonymous && (
                      <button
                        type="button" role="menuitem"
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-red-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        onClick={() => { setShowMenu(false); if (!requireAuth()) return; void blockAuthor() }}
                      >
                        <Ban className="h-4 w-4" /> Block @{post.author.username}
                      </button>
                    )}
                  </>
                )}
              </div>
            </>
          )}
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-brand !px-4 !py-1.5 text-xs"
              disabled={editMutation.isPending || !editText.trim()}
              onClick={() => editMutation.mutate()}
            >
              {editMutation.isPending ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="btn-ghost !px-3 !py-1.5 text-xs" onClick={() => setEditingPost(false)}>
              Cancel
            </button>
            {editMutation.isError && <span role="alert" className="text-xs text-red-500">Could not save — please try again.</span>}
          </div>
        </div>
      ) : (
        post.content && <RichText text={post.content} />
      )}
      {translated && <p className="mt-2 rounded-2xl bg-brand-gradient-soft p-3 text-sm">{translated}</p>}
      {post.audio_url && <VoicePlayer src={post.audio_url} durationHint={post.audio_duration_sec} />}

      {media.length > 0 && (
        // Facebook-style: media runs edge-to-edge across the card
        // (negative margins cancel the card padding, no rounded
        // corners), with the counts row + action bar directly beneath.
        <div className={`-mx-4 mt-3 grid gap-0.5 ${media.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
          {media.map((m) =>
            m.media_type === 'video' ? (
              <video key={m.id} src={m.url} controls className="max-h-[32rem] w-full object-cover" onPlay={recordVideoView} />
            ) : (
              <img key={m.id} src={m.url} alt="" loading="lazy" decoding="async" className="img-fade max-h-[32rem] w-full bg-zinc-200/70 object-cover dark:bg-zinc-800" />
            ),
          )}
        </div>
      )}

      {post.poll && (
        <div className="mt-3 space-y-2" role="group" aria-label={`Poll: ${post.poll.question}`}>
          <p className="font-medium">{post.poll.question}</p>
          {post.poll.options.map((option, i) => {
            const count = voteCounts?.[i] ?? 0
            const pct = pollTotal > 0 ? Math.round((count / pollTotal) * 100) : 0
            const mine = myVote === i
            return (
              <button
                key={i}
                type="button"
                onClick={() => void vote(i)}
                className={`relative w-full overflow-hidden rounded-2xl border px-4 py-2 text-left text-sm transition ${
                  mine ? 'border-brand-pink font-semibold' : 'border-zinc-300 dark:border-zinc-700'
                }`}
              >
                <span className="absolute inset-y-0 left-0 bg-brand-gradient opacity-20" style={{ width: `${pct}%` }} />
                <span className="relative flex justify-between">
                  <span>{option}{mine ? ' ✓' : ''}</span>
                  <span>{focusMode ? '' : `${pct}%`}</span>
                </span>
              </button>
            )
          })}
          {!focusMode && <p className="text-xs text-zinc-500">{pollTotal} votes</p>}
        </div>
      )}

      {/* Facebook-style: counts row directly under the media, then an
          evenly-spaced labeled action bar (Like / Comment / Share)
          with a top border. Repost, emoji reactions and Bookmark stay
          as compact buttons at the edges of the same bar; Translate
          moved into the ⋯ menu so the bar stays uncluttered. */}
      <div className={media.length > 0 ? 'mt-2' : 'mt-3'}>
        {!focusMode && (post.like_count > 0 || post.comment_count > 0 || post.repost_count > 0 || hasVideo || !!myReaction) && (
          <div className="flex items-center gap-2 pb-2 text-sm text-zinc-500">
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
              <button type="button" className="hover:underline" onClick={openComments}>
                {post.comment_count} {post.comment_count === 1 ? 'comment' : 'comments'}
              </button>
            )}
            {post.repost_count > 0 && (
              <span>{post.repost_count} {post.repost_count === 1 ? 'share' : 'shares'}</span>
            )}
            {hasVideo && (
              <span className="flex items-center gap-1" title={`${viewCount} views`}>
                <Eye className="h-4 w-4" /> {formatCount(viewCount)}
              </span>
            )}
          </div>
        )}
        <footer className="relative flex items-center gap-1 border-t border-zinc-200/70 pt-1.5 dark:border-zinc-800">
          <button
            type="button"
            aria-label={myLike ? 'Unlike this post' : 'Like this post'}
            aria-pressed={!!myLike}
            className={`btn-ghost flex-1 !px-2 ${myLike ? 'text-brand-pink' : ''}`}
            onClick={() => { if (!requireAuth()) return; setLikeBurst(true); likeMutation.mutate(); setTimeout(() => setLikeBurst(false), 500) }}
          >
            <Heart className={`h-5 w-5 ${myLike ? 'fill-brand-pink' : ''} ${likeBurst ? 'animate-heart-pop' : ''}`} />
            <span className="text-sm font-medium">Like</span>
          </button>
          <div className="relative">
            <button type="button" className="btn-ghost !px-2.5" aria-label="React with an emoji" onClick={() => setShowReactions(!showReactions)}>
              <span aria-hidden>{myReaction ?? '😊'}</span>
            </button>
            {showReactions && (
              <div className="glass absolute bottom-11 left-0 z-10 flex gap-1 rounded-full border border-zinc-200 p-1.5 shadow-soft dark:border-zinc-700">
                {REACTION_EMOJIS.map((e) => (
                  <button key={e} type="button" className="rounded-full p-1 text-xl transition hover:scale-125" onClick={() => void react(e)} aria-label={`React ${e}`}>
                    {e}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn-ghost flex-1 !px-2"
            aria-label="Comment on this post"
            aria-expanded={showComments}
            onClick={openComments}
          >
            <MessageCircle className="h-5 w-5" />
            <span className="text-sm font-medium">Comment</span>
          </button>
          <button
            type="button"
            className="btn-ghost flex-1 !px-2"
            aria-label="Share this post"
            onClick={() => void share()}
          >
            <Share2 className="h-5 w-5" />
            <span className="text-sm font-medium">Share</span>
          </button>
          <button
            type="button"
            className={`btn-ghost !px-2.5 ${myRepost ? 'text-emerald-500' : ''}`}
            aria-label={myRepost ? 'Undo repost' : 'Repost'}
            aria-pressed={!!myRepost}
            title={myRepost ? 'Undo repost' : 'Repost'}
            disabled={repostBusy}
            onClick={() => void repost()}
          >
            <Repeat2 className="h-5 w-5" />
            {!focusMode && post.repost_count > 0 && <span className="text-sm">{post.repost_count}</span>}
          </button>
          <button
            type="button"
            className={`btn-ghost !px-2.5 ${bookmarked ? 'text-brand-orange' : ''}`}
            aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark this post'}
            aria-pressed={!!bookmarked}
            onClick={() => { if (!requireAuth()) return; bookmarkMutation.mutate() }}
          >
            <Bookmark className={`h-5 w-5 ${bookmarked ? 'fill-brand-orange' : ''}`} />
          </button>
        </footer>
      </div>

      {shareCopied && (
        <p className="mt-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">Share link copied ✓</p>
      )}
      {actionError && (
        <p role="alert" className="mt-1 text-xs font-medium text-red-500">{actionError}</p>
      )}

      {showComments && (
        <div className="mt-2 border-t border-zinc-200/70 pt-2 dark:border-zinc-800">
          {comments === undefined && <div className="skeleton h-16 w-full" aria-hidden />}
          {comments?.length === 0 && <p className="py-2 text-sm text-zinc-500">No comments yet — start the conversation.</p>}
          {comments?.map((c) => renderComment(c, 0))}
          <form
            className="mt-2 flex items-center gap-2"
            onSubmit={(e) => { e.preventDefault(); if (!requireAuth()) return; commentMutation.mutate() }}
          >
            <Avatar profile={profile} size="sm" />
            <label className="sr-only" htmlFor={`comment-${post.id}`}>{replyTo ? 'Write a reply' : 'Write a comment'}</label>
            <input
              ref={commentInputRef}
              id={`comment-${post.id}`}
              className="input flex-1"
              placeholder={replyTo ? 'Write a reply…' : 'Add a comment…'}
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              maxLength={1000}
            />
            {replyTo && (
              <button type="button" className="text-xs font-medium text-zinc-500" onClick={() => setReplyTo(null)}>Cancel reply</button>
            )}
            <button type="submit" className="btn-brand !p-2.5" aria-label="Send comment" disabled={!commentText.trim()}>
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}
      {reportTarget && (
        <ReportDialog target={reportTarget.target} label={reportTarget.label} onClose={() => setReportTarget(null)} />
      )}
    </motion.article>
  )
}

// The skeleton lives in Skeletons.tsx (shared, dependency-light so the
// app shell can use it in its Suspense fallback); re-exported here so the
// many existing `import PostCard, { PostCardSkeleton }` sites keep working.
export { PostCardSkeleton } from './Skeletons'
