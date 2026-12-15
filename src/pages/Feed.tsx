import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronsDown, Heart, MessageCircle, Plus, Send, Sparkles, Square, Trash2, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  getAutoScrollState, startAutoScroll, stopAutoScroll,
  subscribeAutoScroll, type AutoScrollState,
} from '../lib/autoScroll'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { POST_SELECT, type PostWithAuthor, type Profile, type StoryCommentWithAuthor, type StoryWithAuthor } from '../types/database'
import { bySuggestionRank, followPerson } from '../lib/follow'
import Avatar from '../components/Avatar'
import VerifiedBadge from '../components/VerifiedBadge'
import type { ComposerMode } from '../components/PostComposer'
// Composer (35KB + music picker) loads after first paint; the feed
// itself is what people came for. Placeholder keeps layout stable.
const PostComposer = lazy(() => import('../components/PostComposer'))
import MusicSticker from '../components/MusicSticker'
import { StoryHighlightAction } from '../components/StoryHighlights'
import PostCard, { PostCardSkeleton } from '../components/PostCard'
import EmptyState from '../components/EmptyState'

const PAGE_SIZE = 10

/**
 * Auto-scroll toggle on the Home feed (Rifat approved 2026-12-14): tap
 * and the feed slowly keeps scrolling hands-free (same engine + pill as
 * the Milr voice command "ফিড স্ক্রল করো"); tap again, the pill's Stop,
 * or touching the screen stops it. Reduced-motion asks first.
 */
function AutoScrollToggle() {
  const [s, setS] = useState<AutoScrollState>(getAutoScrollState)
  const [askForce, setAskForce] = useState(false)

  useEffect(() => subscribeAutoScroll(setS), [])
  useEffect(() => { if (s.running) setAskForce(false) }, [s.running])

  return (
    <div data-autoscroll-pill className="flex items-center justify-between gap-3 px-1">
      <p className="min-w-0 truncate text-[13px] font-medium text-zinc-500">
        {askForce
          ? 'Reduced motion is on — start anyway?'
          : <><span className="sm:hidden">Hands-free reading</span><span className="hidden sm:inline">Hands-free reading, slow and steady</span></>}
      </p>
      {askForce && !s.running ? (
        <span className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className="rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-3.5 py-1.5 text-[13px] font-bold text-white shadow-soft transition active:scale-95"
            onClick={() => { startAutoScroll({ force: true }); setAskForce(false) }}
          >
            Start anyway
          </button>
          <button
            type="button"
            aria-label="Cancel auto-scroll"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-300 text-zinc-500 transition active:scale-90 dark:border-zinc-700"
            onClick={() => setAskForce(false)}
          >
            <X className="h-4 w-4" />
          </button>
        </span>
      ) : (
        <button
          type="button"
          aria-pressed={s.running}
          className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-bold shadow-soft transition active:scale-95 ${
            s.running
              ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900'
              : 'bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] text-white hover:opacity-95'
          }`}
          onClick={() => {
            if (s.running) stopAutoScroll('manual')
            else if (!startAutoScroll()) setAskForce(true)
          }}
        >
          {s.running
            ? <><Square className="h-3.5 w-3.5" /> Stop scrolling</>
            : <><ChevronsDown className="h-4 w-4" /> Auto-scroll</>}
        </button>
      )}
    </div>
  )
}

function VibesStrip({ onAddVibe }: { onAddVibe: () => void }) {
  const { user, profile } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const [viewing, setViewing] = useState<StoryWithAuthor | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showVibeComments, setShowVibeComments] = useState(false)
  const [vibeCommentText, setVibeCommentText] = useState('')

  const { data: vibeLikes } = useQuery({
    queryKey: ['story-likes', viewing?.id, user?.id],
    enabled: !!viewing,
    queryFn: async () => {
      const { data } = await supabase.from('story_likes').select('user_id').eq('story_id', viewing!.id)
      const rows = (data ?? []) as unknown as { user_id: string }[]
      return { count: rows.length, mine: !!user && rows.some((r) => r.user_id === user.id) }
    },
  })

  const { data: vibeComments } = useQuery({
    queryKey: ['story-comments', viewing?.id],
    enabled: !!viewing,
    queryFn: async () => {
      const { data, error: err } = await supabase
        .from('story_comments')
        .select('*, author:profiles!story_comments_user_id_fkey(*)')
        .eq('story_id', viewing!.id)
        .order('created_at', { ascending: true })
        .limit(100)
      if (err) throw err
      return (data ?? []) as unknown as StoryCommentWithAuthor[]
    },
  })

  async function toggleVibeLike() {
    if (!requireAuth()) return
    if (!user || !viewing) return
    const { error: err } = vibeLikes?.mine
      ? await supabase.from('story_likes').delete().eq('story_id', viewing.id).eq('user_id', user.id)
      : await supabase.from('story_likes').insert({ story_id: viewing.id, user_id: user.id })
    if (err) { setError(err.message); return }
    void queryClient.invalidateQueries({ queryKey: ['story-likes', viewing.id] })
  }

  async function addVibeComment(e: FormEvent) {
    e.preventDefault()
    if (!requireAuth()) return
    if (!user || !viewing || !vibeCommentText.trim()) return
    const { error: err } = await supabase.from('story_comments').insert({
      story_id: viewing.id, user_id: user.id, content: vibeCommentText.trim(),
    })
    if (err) { setError(err.message); return }
    setVibeCommentText('')
    void queryClient.invalidateQueries({ queryKey: ['story-comments', viewing.id] })
  }

  async function deleteVibeComment(commentId: string) {
    if (!viewing) return
    const { error: err } = await supabase.from('story_comments').delete().eq('id', commentId)
    if (err) { setError(err.message); return }
    void queryClient.invalidateQueries({ queryKey: ['story-comments', viewing.id] })
  }

  const { data: stories } = useQuery({
    queryKey: ['stories'],
    queryFn: async () => {
      const { data, error: err } = await supabase
        .from('stories')
        .select('*, author:profiles!stories_author_id_fkey(*)')
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(30)
      if (err) throw err
      return (data ?? []) as unknown as StoryWithAuthor[]
    },
  })

  async function openStory(story: StoryWithAuthor) {
    setShowVibeComments(false)
    setVibeCommentText('')
    setViewing(story)
    if (user && story.author_id !== user.id) {
      await supabase.from('story_views').upsert({ story_id: story.id, viewer_id: user.id })
    }
  }

  return (
    <section aria-label="Vibes — 24 hour stories" className="card px-3.5 py-3">
      <div className="flex gap-3 overflow-x-auto pb-1">
        <div className="flex w-16 shrink-0 flex-col items-center gap-1">
          <button type="button" className="relative" onClick={() => { if (requireAuth()) onAddVibe() }} aria-label="Add a Vibe — opens the composer in Story mode">
            <Avatar profile={profile} size="lg" ring />
            <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-brand-gradient text-white">
              <Plus className="h-3.5 w-3.5" />
            </span>
          </button>
          <span className="text-[11px] text-zinc-500">Your Vibe</span>
        </div>
        {stories?.map((story) => (
          <button key={story.id} type="button" className="flex w-16 shrink-0 flex-col items-center gap-1"
            onClick={() => void openStory(story)} aria-label={`View ${story.author.display_name}'s Vibe`}>
            <span className="rounded-full bg-brand-gradient p-[2.5px]">
              <Avatar profile={story.author} size="lg" />
            </span>
            <span className="w-16 truncate text-center text-[11px] text-zinc-500">{story.author.display_name.split(' ')[0]}</span>
          </button>
        ))}
        {stories?.length === 0 && (
          <p className="self-center text-sm text-zinc-500">No Vibes yet today — be the first to share one!</p>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-500">{error}</p>}

      {viewing && (
        <div className="overlay-fade fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-label="Vibe viewer">
          <div className="modal-pop relative max-h-[calc(100dvh-2rem)] w-full min-w-0 max-w-[min(24rem,100vw)] overflow-y-auto rounded-3xl shadow-soft" style={{ background: viewing.background }}>
            <button type="button" className="absolute right-3 top-3 z-10 rounded-full bg-black/40 p-1.5 text-white"
              onClick={() => setViewing(null)} aria-label="Close Vibe">
              <X className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 p-4 text-white">
              <Avatar profile={viewing.author} size="sm" />
              <span className="font-semibold">{viewing.author.display_name}</span>
              <span className="text-xs text-white/70">{viewing.view_count} views</span>
            </div>
            {viewing.media_type === 'image' && viewing.media_url
              ? <img src={viewing.media_url} alt="" decoding="async" className="img-fade max-h-[55vh] w-full bg-black/20 object-cover" />
              : <p className="flex min-h-64 items-center justify-center p-8 text-center text-2xl font-bold text-white">{viewing.text_content}</p>}
            {viewing.music_url && (
              <div className="flex justify-center bg-black/30 px-3 pt-3">
                <MusicSticker key={viewing.id} url={viewing.music_url} title={viewing.music_title ?? 'Music'} artist={viewing.music_artist ?? 'Rifav Beats'} coverUrl={viewing.music_cover_url} startSec={viewing.music_start_sec ?? 0} volume={viewing.music_volume ?? 0.8} dark autoPlay />
              </div>
            )}
            <div className="space-y-2 bg-black/30 p-3 text-white">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-sm font-medium transition hover:bg-white/25"
                  aria-label={vibeLikes?.mine ? 'Unlike this Vibe' : 'Like this Vibe'}
                  aria-pressed={!!vibeLikes?.mine}
                  onClick={() => void toggleVibeLike()}
                >
                  <Heart className={`h-5 w-5 ${vibeLikes?.mine ? 'fill-red-400 text-red-400' : ''}`} />
                  {vibeLikes?.count ?? 0}
                </button>
                <button
                  type="button"
                  className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-sm font-medium transition hover:bg-white/25"
                  aria-label="View comments on this Vibe"
                  aria-expanded={showVibeComments}
                  onClick={() => setShowVibeComments(!showVibeComments)}
                >
                  <MessageCircle className="h-5 w-5" />
                  {vibeComments?.length ?? 0}
                </button>
                {user?.id === viewing.author_id && (
                  <StoryHighlightAction key={viewing.id} story={viewing} />
                )}
                <span className="ml-auto hidden text-xs text-white/70 sm:block">{viewing.view_count} views</span>
              </div>
              {showVibeComments && (
                <div className="space-y-2">
                  <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                    {vibeComments?.length === 0 && (
                      <p className="text-sm text-white/70">No comments yet — say something kind.</p>
                    )}
                    {vibeComments?.map((c) => (
                      <div key={c.id} className="flex items-start gap-2">
                        <Avatar profile={c.author} size="xs" />
                        <p className="min-w-0 flex-1 text-sm leading-snug">
                          <strong>{c.author.display_name}</strong>{' '}
                          <span className="text-white/85">{c.content}</span>
                        </p>
                        {(user?.id === c.user_id || user?.id === viewing.author_id) && (
                          <button type="button" className="shrink-0 rounded-full bg-white/10 p-1" aria-label="Delete comment"
                            onClick={() => void deleteVibeComment(c.id)}>
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <form onSubmit={addVibeComment} className="flex items-center gap-2">
                    <label className="sr-only" htmlFor="vibe-comment">Comment on this Vibe</label>
                    <input
                      id="vibe-comment"
                      className="min-w-0 flex-1 rounded-full bg-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/60 focus:outline-none"
                      placeholder="Reply to this Vibe…"
                      value={vibeCommentText}
                      onChange={(e) => setVibeCommentText(e.target.value)}
                      maxLength={500}
                    />
                    <button type="submit" className="btn-brand !p-2.5" aria-label="Send comment" disabled={!vibeCommentText.trim()}>
                      <Send className="h-4 w-4" />
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function DailyPromptCard() {
  const { user } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const [answer, setAnswer] = useState('')
  const { data: prompt } = useQuery({
    queryKey: ['daily-prompt'],
    queryFn: async () => {
      const { data } = await supabase.from('daily_prompts').select('*')
        .eq('prompt_date', new Date().toISOString().slice(0, 10)).maybeSingle()
      return data
    },
  })
  const { data: answers } = useQuery({
    queryKey: ['prompt-answers', prompt?.id],
    enabled: !!prompt,
    queryFn: async () => {
      const { data } = await supabase.from('prompt_answers')
        .select('*, author:profiles!prompt_answers_user_id_fkey(*)')
        .eq('prompt_id', prompt!.id).order('created_at', { ascending: false }).limit(10)
      return (data ?? []) as unknown as { id: string; content: string; author: Profile }[]
    },
  })
  const mutation = useMutation({
    mutationFn: async () => {
      if (!user || !prompt) return
      const { error } = await supabase.from('prompt_answers')
        .insert({ prompt_id: prompt.id, user_id: user.id, content: answer.trim() })
      if (error) throw error
    },
    onSuccess: () => { setAnswer(''); void queryClient.invalidateQueries({ queryKey: ['prompt-answers'] }) },
  })
  if (!prompt) return null
  return (
    <section className="card bg-brand-gradient-soft px-3.5 py-3" aria-label="Daily prompt">
      <p className="flex items-center gap-2 font-semibold"><Sparkles className="h-5 w-5 text-brand-pink" /> Daily Prompt</p>
      <p className="mt-1 text-lg font-medium">{prompt.question}</p>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!requireAuth()) return; mutation.mutate() }}>
        <label className="sr-only" htmlFor="prompt-answer">Your answer</label>
        <input id="prompt-answer" className="input flex-1" placeholder="Share your answer…"
          value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={500} />
        <button type="submit" className="btn-brand !p-2.5" aria-label="Post answer" disabled={!answer.trim()}>
          <Send className="h-4 w-4" />
        </button>
      </form>
      <ul className="mt-3 space-y-2">
        {answers?.map((a) => (
          <li key={a.id} className="flex items-start gap-2 text-sm">
            <Avatar profile={a.author} size="sm" />
            <p><span className="font-semibold">{a.author.display_name}</span> {a.content}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Suggestions() {
  const { user } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const [followError, setFollowError] = useState<string | null>(null)
  const [followingIds, setFollowingIds] = useState<ReadonlySet<string>>(new Set())
  const followingRef = useRef(new Set<string>())
  const { data: people } = useQuery({
    queryKey: ['suggestions', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const [{ data: following }, { data: requested }] = await Promise.all([
        supabase.from('follows').select('following_id').eq('follower_id', user!.id),
        supabase.from('follow_requests').select('target_id').eq('requester_id', user!.id).eq('status', 'pending'),
      ])
      const exclude = new Set([
        user!.id,
        ...(following ?? []).map((f) => f.following_id as string),
        ...(requested ?? []).map((r) => r.target_id as string),
      ])
      const { data } = await supabase.from('profiles').select('*')
        .order('followers_count', { ascending: false }).limit(12)
      return ((data ?? []) as unknown as Profile[])
        .filter((p) => !exclude.has(p.id))
        .sort(bySuggestionRank)
        .slice(0, 5)
    },
  })
  async function follow(person: Profile) {
    if (!requireAuth()) return
    if (!user || followingRef.current.has(person.id)) return
    followingRef.current.add(person.id); setFollowingIds(new Set(followingRef.current))
    try {
    const err = await followPerson(user.id, person)
    if (err) { setFollowError(err); return }
    setFollowError(null)
    void queryClient.invalidateQueries({ queryKey: ['suggestions'] })
    void queryClient.invalidateQueries({ queryKey: ['new-user-suggestions'] })
    } finally { followingRef.current.delete(person.id); setFollowingIds(new Set(followingRef.current)) }
  }
  if (!people?.length) return null
  return (
    <aside className="card sticky top-4 hidden w-72 shrink-0 p-4 xl:block" aria-label="Suggested people">
      <h2 className="mb-3 font-semibold">Suggested for you</h2>
      {followError && <p role="alert" className="mb-2 text-xs text-red-500">{followError}</p>}
      <ul className="space-y-3">
        {people.map((person) => (
          <li key={person.id} className="flex items-center gap-2">
            <Link to={`/profile/${person.username}`} className="flex min-w-0 flex-1 items-center gap-2">
              <Avatar profile={person} size="sm" />
              <span className="min-w-0">
                <span className="flex items-center gap-1 truncate text-sm font-semibold">{person.display_name}<VerifiedBadge profile={person} className="h-3.5 w-3.5" /></span>
                <span className="block truncate text-xs text-zinc-500">@{person.username}</span>
              </span>
            </Link>
            <button type="button" className="btn-brand !px-3 !py-1.5 text-xs" disabled={followingIds.has(person.id)} onClick={() => void follow(person)}>
              {person.is_private ? 'Request' : 'Follow'}
            </button>
          </li>
        ))}
      </ul>
    </aside>
  )
}

/**
 * Round 8 (signup follow suggestions): when a signed-in user still follows
 * nobody, show a "Suggested for you" panel at the top of the feed — on
 * every screen size, unlike the xl-only sidebar. If the user arrived via
 * someone's invite link (/join?ref=<username>, stored in localStorage),
 * that person is pinned first. One-tap Follow; dismissible; never blocks
 * the feed.
 */
function NewUserSuggestions() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('rifav-suggestions-dismissed') === '1')
  const [followError, setFollowError] = useState<string | null>(null)
  const [followingIds, setFollowingIds] = useState<ReadonlySet<string>>(new Set())
  const followingRef = useRef(new Set<string>())
  const inviter = typeof window !== 'undefined' ? localStorage.getItem('rifav-inviter') : null

  const { data } = useQuery({
    queryKey: ['new-user-suggestions', user?.id, inviter],
    enabled: !!user && !dismissed,
    queryFn: async () => {
      const { count } = await supabase.from('follows')
        .select('following_id', { count: 'exact', head: true })
        .eq('follower_id', user!.id)
      if ((count ?? 0) > 0) return { people: [] as Profile[], inviterProfile: null as Profile | null }
      const [{ data: requested }, { data: candidates }, inviterRes] = await Promise.all([
        supabase.from('follow_requests').select('target_id').eq('requester_id', user!.id).eq('status', 'pending'),
        supabase.from('profiles').select('*').order('followers_count', { ascending: false }).limit(30),
        inviter
          ? supabase.from('profiles').select('*').eq('username', inviter.toLowerCase()).maybeSingle()
          : Promise.resolve({ data: null }),
      ])
      const exclude = new Set([
        user!.id,
        ...((requested ?? []) as { target_id: string }[]).map((r) => r.target_id),
      ])
      const inviterProfile = (inviterRes.data as unknown as Profile | null) ?? null
      if (inviterProfile) exclude.add(inviterProfile.id)
      const people = ((candidates ?? []) as unknown as Profile[])
        .filter((p) => !exclude.has(p.id))
        .sort(bySuggestionRank)
        .slice(0, 5)
      return { people, inviterProfile: inviterProfile && inviterProfile.id !== user!.id ? inviterProfile : null }
    },
  })

  async function follow(person: Profile) {
    if (!user || followingRef.current.has(person.id)) return
    followingRef.current.add(person.id); setFollowingIds(new Set(followingRef.current))
    try {
    const err = await followPerson(user.id, person)
    if (err) { setFollowError(err); return }
    setFollowError(null)
    void queryClient.invalidateQueries({ queryKey: ['new-user-suggestions'] })
    void queryClient.invalidateQueries({ queryKey: ['suggestions'] })
    void queryClient.invalidateQueries({ queryKey: ['feed'] })
    void queryClient.invalidateQueries({ queryKey: ['followed-ids'] })
    } finally { followingRef.current.delete(person.id); setFollowingIds(new Set(followingRef.current)) }
  }

  if (!user || dismissed || !data) return null
  const { people, inviterProfile } = data
  if (people.length === 0 && !inviterProfile) return null

  const row = (person: Profile, note?: string) => (
    <li key={person.id} className="flex items-center gap-3">
      <Link to={`/profile/${person.username}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar profile={person} size="md" />
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 font-semibold">
            <span className="truncate">{person.display_name}</span>
            <VerifiedBadge profile={person} className="h-4 w-4" />
          </span>
          <span className="block truncate text-sm text-zinc-500">
            @{person.username}{note ? ` · ${note}` : ''}
          </span>
        </span>
      </Link>
      <button type="button" className="btn-brand !px-4 !py-1.5 text-sm" disabled={followingIds.has(person.id)} onClick={() => void follow(person)}>
        {person.is_private ? 'Request' : 'Follow'}
      </button>
    </li>
  )

  return (
    <section className="card p-4" aria-label="Suggested people to follow">
      <div className="mb-1 flex items-center justify-between">
        <h2 className="font-bold">Suggested for you 👋</h2>
        <button
          type="button"
          className="btn-ghost !px-2"
          aria-label="Dismiss suggestions"
          onClick={() => { sessionStorage.setItem('rifav-suggestions-dismissed', '1'); setDismissed(true) }}
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <p className="mb-3 text-sm text-zinc-500">Follow a few people to fill your feed with their posts.</p>
      {followError && <p role="alert" className="mb-2 text-sm text-red-500">{followError}</p>}
      <ul className="space-y-3">
        {inviterProfile && row(inviterProfile, 'invited you')}
        {people.map((person) => row(person))}
      </ul>
    </section>
  )
}

export default function Feed() {
  const { user } = useAuth()
  const sentinelRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const [composerMode, setComposerMode] = useState<ComposerMode>('post')
  const [searchParams] = useSearchParams()

  // Profile's "+" story button lands here as /?story=1.
  const wantsStory = searchParams.get('story') === '1'
  useEffect(() => {
    if (wantsStory) openStoryComposer()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsStory])

  // The Vibes strip's "Your Vibe" button opens the one unified composer
  // in Story mode and scrolls it into view.
  function openStoryComposer() {
    setComposerMode('story')
    requestAnimationFrame(() => {
      composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  }

  // Round 8 (share-out previews): a visitor arriving from a shared link
  // lands on /?post=<id> (the /share/post/<id> preview page redirects
  // here) — pin that post at the top of the feed so it is the first
  // thing they see. RLS decides whether they may see it at all.
  const sharedPostId = searchParams.get('post')
  const { data: sharedPost } = useQuery({
    queryKey: ['shared-post', sharedPostId],
    enabled: !!sharedPostId,
    queryFn: async () => {
      const { data, error } = await supabase.from('posts').select(POST_SELECT)
        .eq('id', sharedPostId!).maybeSingle()
      if (error) throw error
      return (data as unknown as PostWithAuthor | null) ?? null
    },
  })

  // Followed ids cached across feed pages (was re-fetched on every
  // infinite-scroll page). Follow actions below invalidate it.
  const { data: followedIds } = useQuery({
    queryKey: ['followed-ids', user?.id],
    enabled: !!user,
    staleTime: 60_000,
    queryFn: async () => {
      const { data } = await supabase.from('follows').select('following_id').eq('follower_id', user!.id)
      return [user!.id, ...(data ?? []).map((f) => f.following_id as string)]
    },
  })

  const feed = useInfiniteQuery({
    queryKey: ['feed', user?.id ?? 'guest'],
    enabled: !user || followedIds !== undefined,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      // Logged in: posts from you and the people you follow.
      // Guests: the public stream (RLS additionally restricts guests to
      // public posts from public accounts).
      // Reposts are NOT separate feed posts anymore: kind='repost' rows are
      // excluded here (quotes stay — they carry their own words) and the
      // original post instead shows a "Reposted by …" attribution line,
      // attached below. Trade-off: reposting an old post does not bump it
      // back into followers' feeds; it only adds attribution + count.
      let query = supabase.from('posts').select(POST_SELECT).is('group_id', null).neq('kind', 'repost')
      if (user) {
        query = query.in('author_id', followedIds ?? [user.id])
      } else {
        query = query.eq('visibility', 'public')
      }
      const { data, error } = await query
        .order('published_at', { ascending: false })
        .range(pageParam * PAGE_SIZE, pageParam * PAGE_SIZE + PAGE_SIZE - 1)
      if (error) throw error
      const page = ((data ?? []) as unknown as PostWithAuthor[]).filter((p) => p.kind !== 'repost')
      // Attach reposters for the attribution line (one extra query per page,
      // only for posts that actually have reposts). A locked (private)
      // reposter is only named to people who follow them (or themselves).
      const repostedIds = page.filter((p) => p.repost_count > 0).map((p) => p.id)
      if (repostedIds.length > 0) {
        const { data: repostRows } = await supabase.from('posts')
          .select('original_post_id, author:profiles!posts_author_id_fkey(id, display_name, username, is_private)')
          .eq('kind', 'repost')
          .in('original_post_id', repostedIds)
          .order('created_at', { ascending: false })
          .limit(200)
        const byOriginal = new Map<string, { id: string; display_name: string; username: string }[]>()
        for (const row of (repostRows ?? []) as unknown as {
          original_post_id: string
          author: { id: string; display_name: string; username: string; is_private: boolean } | null
        }[]) {
          if (!row.author) continue
          if (row.author.is_private && !(followedIds ?? []).includes(row.author.id)) continue
          const list = byOriginal.get(row.original_post_id) ?? []
          if (!list.some((r) => r.id === row.author!.id)) {
            list.push({ id: row.author.id, display_name: row.author.display_name, username: row.author.username })
          }
          byOriginal.set(row.original_post_id, list)
        }
        for (const p of page) p.reposted_by = byOriginal.get(p.id) ?? []
      }
      return page
    },
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length === PAGE_SIZE ? allPages.length : undefined,
  })

  useEffect(() => {
    const el = sentinelRef.current
    if (!el) return
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage()
    }, { rootMargin: '400px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [feed])

  const posts = (feed.data?.pages.flat() ?? []).filter((p) => p.id !== sharedPost?.id)

  return (
    <div className="flex items-start gap-4">
      <div className="mx-auto w-full max-w-2xl space-y-3">
        <h1 className="sr-only">Your feed</h1>
        <VibesStrip onAddVibe={openStoryComposer} />
        <AutoScrollToggle />
        <div ref={composerRef} className="scroll-mt-20">
          <Suspense fallback={<div className="card h-36 animate-pulse" aria-hidden />}>
            <PostComposer mode={composerMode} onModeChange={setComposerMode} />
          </Suspense>
        </div>
        <NewUserSuggestions />
        <DailyPromptCard />
        {sharedPost && (
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Shared post</p>
            <PostCard post={sharedPost} />
          </div>
        )}
        {feed.isLoading && (
          <div className="space-y-3" aria-label="Loading posts">
            <PostCardSkeleton /><PostCardSkeleton />
          </div>
        )}
        {feed.isError && (
          <div className="card p-6 text-center">
            <p className="font-medium">We couldn't load your feed.</p>
            <button type="button" className="btn-brand mt-3" onClick={() => void feed.refetch()}>Try again</button>
          </div>
        )}
        {feed.isSuccess && posts.length === 0 && (
          <EmptyState
            icon={Sparkles}
            title="Your feed is quiet… for now"
            subtitle={user
              ? 'Follow people or share your first vibe above to get things moving.'
              : 'No public posts yet — log in and be the first to share something.'}
            action={<Link to="/discover" className="btn-brand">Explore Discover</Link>}
          />
        )}
        {posts.map((post) => <PostCard key={post.id} post={post} />)}
        <div ref={sentinelRef} aria-hidden />
        {feed.isFetchingNextPage && <PostCardSkeleton />}
      </div>
      <Suggestions />
    </div>
  )
}
