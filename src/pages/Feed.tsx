import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronsDown, Plus, Send, Sparkles, Square, TrendingUp, UserPlus, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  getAutoScrollState, startAutoScroll, stopAutoScroll,
  subscribeAutoScroll, type AutoScrollState,
} from '../lib/autoScroll'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { POST_SELECT, type PostWithAuthor, type Profile, type StoryWithAuthor } from '../types/database'
import { bySuggestionRank, followPerson } from '../lib/follow'
import Avatar from '../components/Avatar'
import VerifiedBadge from '../components/VerifiedBadge'
import type { ComposerMode } from '../components/PostComposer'
// Composer (35KB + music picker) loads after first paint; the feed
// itself is what people came for. Placeholder keeps layout stable.
const PostComposer = lazy(() => import('../components/PostComposer'))
import StoryViewer from '../components/StoryViewer'
import PostCard, { PostCardSkeleton } from '../components/PostCard'
import EmptyState from '../components/EmptyState'
import { useBlockedIds } from '../lib/moderation'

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
    <div data-autoscroll-pill className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-1">
      <p className="min-w-0 flex-1 text-[13px] font-medium leading-snug text-zinc-500">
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
  const blockedIds = useBlockedIds()
  const { requireAuth } = useGuestGate()
  const [viewing, setViewing] = useState<StoryWithAuthor[] | null>(null)
  const { data: stories, isLoading: storiesLoading, isError: storiesError, refetch: refetchStories } = useQuery({
    queryKey: ['stories'],
    queryFn: async () => {
      const { data, error: err } = await supabase
        .from('stories')
        .select('*, author:profiles!stories_author_id_fkey(*)')
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(100)
      if (err) throw err
      return (data ?? []) as unknown as StoryWithAuthor[]
    },
  })

  // Instagram rule: ONE ring per person, however many stories they
  // posted. Tapping the ring plays all their stories in order.
  const groups: { author: Profile; items: StoryWithAuthor[] }[] = []
  for (const story of stories ?? []) {
    if (!story.author) continue
    if (story.author_id !== user?.id && blockedIds.has(story.author_id)) continue
    let g = groups.find((x) => x.author.id === story.author_id)
    if (!g) { g = { author: story.author, items: [] }; groups.push(g) }
    g.items.push(story)
  }
  for (const g of groups) g.items.sort((a, b) => a.created_at.localeCompare(b.created_at))
  const myGroup = user ? groups.find((g) => g.author.id === user.id) : undefined
  const others = groups.filter((g) => g.author.id !== user?.id)

  return (
    <section aria-label="Vibes — 24 hour stories" className="card px-3.5 py-3">
      <div className="flex gap-3 overflow-x-auto pb-1">
        <div className="flex w-16 shrink-0 flex-col items-center gap-1">
          <span className="relative">
            <button type="button" className="relative block"
              onClick={() => { if (!requireAuth()) return; if (myGroup) setViewing(myGroup.items); else onAddVibe() }}
              aria-label={myGroup ? 'View your stories' : 'Add a Vibe — opens the Story editor'}>
              {myGroup ? (
                <span className="block rounded-full bg-brand-gradient p-[2.5px]"><Avatar profile={profile} size="lg" /></span>
              ) : (
                <Avatar profile={profile} size="lg" ring />
              )}
            </button>
            <button type="button" aria-label="Add a story"
              className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-brand-gradient text-white dark:border-zinc-950"
              onClick={() => { if (requireAuth()) onAddVibe() }}>
              <Plus className="h-3.5 w-3.5" />
            </button>
          </span>
          <span className="text-[11px] text-zinc-500">Your Vibe</span>
        </div>
        {storiesLoading && [0, 1, 2].map((i) => (
          <div key={i} className="flex w-16 shrink-0 flex-col items-center gap-1" aria-hidden>
            <div className="skeleton h-14 w-14 rounded-full" />
            <div className="skeleton h-3 w-10 rounded-full" />
          </div>
        ))}
        {storiesError && (
          <div className="flex items-center gap-2 self-center text-sm text-zinc-500">
            <span>Couldn't load Vibes.</span>
            <button type="button" className="font-semibold text-brand-pink hover:underline" onClick={() => void refetchStories()}>Retry</button>
          </div>
        )}
        {others.map((g) => (
          <button key={g.author.id} type="button" className="flex w-16 shrink-0 flex-col items-center gap-1"
            onClick={() => setViewing(g.items)} aria-label={`View ${g.author.display_name}'s ${g.items.length} ${g.items.length === 1 ? 'story' : 'stories'}`}>
            <span className="rounded-full bg-brand-gradient p-[2.5px]">
              <Avatar profile={g.author} size="lg" />
            </span>
            <span className="w-16 truncate text-center text-[11px] text-zinc-500">{g.author.display_name.split(' ')[0]}</span>
          </button>
        ))}
        {!storiesLoading && !storiesError && others.length === 0 && !myGroup && (
          <p className="min-w-0 self-center text-sm leading-snug text-zinc-500">No Vibes yet today — be the first to share one!</p>
        )}
      </div>

      {viewing && viewing[0] && (
        <StoryViewer story={viewing[0]} stories={viewing} author={viewing[0].author} onClose={() => setViewing(null)} />
      )}
    </section>
  )
}

function DailyPromptCard() {
  const { user } = useAuth()
  const blockedIds = useBlockedIds()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const [answer, setAnswer] = useState('')
  const { data: prompt, isError: promptError, refetch: refetchPrompt } = useQuery({
    queryKey: ['daily-prompt'],
    queryFn: async () => {
      const { data, error } = await supabase.from('daily_prompts').select('*')
        .eq('prompt_date', new Date().toISOString().slice(0, 10)).maybeSingle()
      if (error) throw error
      return data
    },
  })
  const { data: answers, isError: answersError } = useQuery({
    queryKey: ['prompt-answers', prompt?.id],
    enabled: !!prompt,
    queryFn: async () => {
      const { data, error } = await supabase.from('prompt_answers')
        .select('*, author:profiles!prompt_answers_user_id_fkey(*)')
        .eq('prompt_id', prompt!.id).order('created_at', { ascending: false }).limit(10)
      if (error) throw error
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
  if (!prompt) {
    if (!promptError) return null
    return (
      <section className="card px-3.5 py-3 text-sm text-zinc-500" aria-label="Daily prompt">
        Today's prompt couldn't load.{' '}
        <button type="button" className="font-semibold text-brand-pink hover:underline" onClick={() => void refetchPrompt()}>Retry</button>
      </section>
    )
  }
  return (
    <section className="card bg-brand-gradient-soft px-3.5 py-3" aria-label="Daily prompt">
      <p className="flex items-center gap-2 font-semibold"><Sparkles className="h-5 w-5 text-brand-pink" /> Daily Prompt</p>
      <p className="mt-1 break-words text-lg font-medium">{prompt.question}</p>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!requireAuth() || mutation.isPending || !answer.trim()) return; mutation.mutate() }}>
        <label className="sr-only" htmlFor="prompt-answer">Your answer</label>
        <input id="prompt-answer" className="input min-w-0 flex-1" placeholder="Share your answer…"
          value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={500} disabled={mutation.isPending} />
        <button type="submit" className="btn-brand shrink-0 !p-2.5" aria-label="Post answer" disabled={!answer.trim() || mutation.isPending}>
          <Send className="h-4 w-4" />
        </button>
      </form>
      {mutation.isError && <p role="alert" className="mt-2 text-sm text-red-500">Couldn't post your answer — please try again.</p>}
      {answersError && <p className="mt-2 text-sm text-zinc-500">Answers couldn't load right now.</p>}
      <ul className="mt-3 space-y-2">
        {(answers ?? []).filter((a) => a.author && !blockedIds.has(a.author.id)).map((a) => (
          <li key={a.id} className="flex items-start gap-2 text-sm">
            <Avatar profile={a.author} size="sm" />
            <p className="min-w-0 break-words"><span className="break-words font-semibold">{a.author.display_name}</span> {a.content}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Suggestions() {
  const { user } = useAuth()
  const blockedIds = useBlockedIds()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const [followError, setFollowError] = useState<string | null>(null)
  const [followingIds, setFollowingIds] = useState<ReadonlySet<string>>(new Set())
  const followingRef = useRef(new Set<string>())
  const { data: people, isLoading: peopleLoading } = useQuery({
    queryKey: ['suggestions', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const [{ data: following, error: followingError }, { data: requested, error: requestedError }] = await Promise.all([
        supabase.from('follows').select('following_id').eq('follower_id', user!.id),
        supabase.from('follow_requests').select('target_id').eq('requester_id', user!.id).eq('status', 'pending'),
      ])
      if (followingError) throw followingError
      if (requestedError) throw requestedError
      const exclude = new Set([
        user!.id,
        ...(following ?? []).map((f) => f.following_id as string),
        ...(requested ?? []).map((r) => r.target_id as string),
      ])
      const { data, error } = await supabase.from('profiles').select('*')
        .order('followers_count', { ascending: false }).limit(12)
      if (error) throw error
      return ((data ?? []) as unknown as Profile[])
        .filter((p) => !exclude.has(p.id) && !blockedIds.has(p.id))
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
    void queryClient.invalidateQueries({ queryKey: ['followed-ids'] })
    void queryClient.invalidateQueries({ queryKey: ['feed'] })
    } finally { followingRef.current.delete(person.id); setFollowingIds(new Set(followingRef.current)) }
  }
  if (peopleLoading) {
    return <div className="skeleton sticky top-[4.25rem] hidden h-64 w-72 shrink-0 xl:block" aria-hidden />
  }
  if (!people?.length) {
    // Guests and users with nobody left to suggest used to get a blank
    // ~300px column here on xl screens; fill it with useful shortcuts.
    return (
      <aside className="sticky top-[4.25rem] hidden w-72 shrink-0 space-y-3 xl:block" aria-label="Explore Rifav">
        <section className="card bg-brand-gradient-soft p-4">
          <h2 className="flex items-center gap-1.5 font-semibold"><Sparkles className="h-4 w-4 text-[#ff6402]" /> Ask Milr</h2>
          <p className="mt-1 text-sm text-zinc-500">Rifav's own AI — ask anything, or say it and Milr does it.</p>
          <Link to="/milr" className="btn-brand mt-3 !px-4 !py-2 text-sm">Chat with Milr</Link>
        </section>
        <nav className="card p-2" aria-label="Shortcuts">
          <Link to="/trending" className="flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-medium text-zinc-600 transition hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800">
            <TrendingUp className="h-5 w-5 text-brand-pink" /> Trending hashtags
          </Link>
          <Link to="/invite" className="flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-medium text-zinc-600 transition hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800">
            <UserPlus className="h-5 w-5 text-brand-orange" /> Invite friends
          </Link>
        </nav>
      </aside>
    )
  }
  return (
    <aside className="card sticky top-[4.25rem] hidden w-72 shrink-0 p-4 xl:block" aria-label="Suggested people">
      <h2 className="mb-3 font-semibold">Suggested for you</h2>
      {followError && <p role="alert" className="mb-2 text-xs text-red-500">{followError}</p>}
      <ul className="space-y-3">
        {people.map((person) => (
          <li key={person.id} className="flex items-center gap-2">
            <Link to={`/profile/${person.username}`} className="flex min-w-0 flex-1 items-center gap-2">
              <Avatar profile={person} size="sm" />
              <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-1 text-sm font-semibold"><span className="truncate">{person.display_name}</span><VerifiedBadge profile={person} className="h-3.5 w-3.5 shrink-0" /></span>
                <span className="block truncate text-xs text-zinc-500">@{person.username}</span>
              </span>
            </Link>
            <button type="button" className="btn-brand shrink-0 !px-3 !py-1.5 text-xs" disabled={followingIds.has(person.id)} onClick={() => void follow(person)}>
              {followingIds.has(person.id) ? 'Working…' : person.is_private ? 'Request' : 'Follow'}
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
  const blockedIds = useBlockedIds()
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
        .filter((p) => !exclude.has(p.id) && !blockedIds.has(p.id))
        .sort(bySuggestionRank)
        .slice(0, 5)
      return { people, inviterProfile: inviterProfile && inviterProfile.id !== user!.id && !blockedIds.has(inviterProfile.id) ? inviterProfile : null }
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
      <button type="button" className="btn-brand shrink-0 !px-4 !py-1.5 text-sm" disabled={followingIds.has(person.id)} onClick={() => void follow(person)}>
        {followingIds.has(person.id) ? 'Working…' : person.is_private ? 'Request' : 'Follow'}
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
  const blockedIds = useBlockedIds()
  const sentinelRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const [composerMode, setComposerMode] = useState<ComposerMode>('post')
  const [searchParams, setSearchParams] = useSearchParams()

  // Profile's "+" story button lands here as /?story=1.
  const wantsStory = searchParams.get('story') === '1'
  useEffect(() => {
    if (!wantsStory) return
    openStoryComposer()
    const next = new URLSearchParams(searchParams)
    next.delete('story')
    setSearchParams(next, { replace: true })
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
  const { data: sharedPost, isLoading: sharedLoading, isError: sharedError, refetch: refetchShared } = useQuery({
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
  const { data: followedIds, isError: followedError, refetch: refetchFollowed } = useQuery({
    queryKey: ['followed-ids', user?.id],
    enabled: !!user,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('follows').select('following_id').eq('follower_id', user!.id)
      if (error) throw error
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
        .lte('published_at', new Date().toISOString())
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

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = feed
  useEffect(() => {
    const el = sentinelRef.current
    if (!el) return
    const observer = new IntersectionObserver((entries) => {
      // Stop auto-fetching after any error: the retry button below is the
      // only way forward, so a failing page can't loop forever.
      if (entries[0].isIntersecting && hasNextPage && !isFetchingNextPage && !isFetchNextPageError && !feed.isError) {
        void fetchNextPage()
      }
    }, { rootMargin: '400px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, feed.isError, fetchNextPage])

  const seenPostIds = new Set<string>()
  const posts = (feed.data?.pages.flat() ?? []).filter((p) => {
    if (p.id === sharedPost?.id || seenPostIds.has(p.id) || blockedIds.has(p.author_id)) return false
    seenPostIds.add(p.id)
    return true
  })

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
        {sharedPostId && sharedLoading && <PostCardSkeleton />}
        {sharedPostId && !sharedLoading && !sharedPost && (
          <div className="card p-6 text-center">
            <p className="font-medium">This shared post isn't available.</p>
            <p className="mt-1 text-sm text-zinc-500">It may have been deleted, or it isn't visible to you.</p>
            {sharedError && (
              <button type="button" className="btn-brand mt-3" onClick={() => void refetchShared()}>Try again</button>
            )}
          </div>
        )}
        {sharedPost && blockedIds.has(sharedPost.author_id) && sharedPost.author_id !== user?.id && (
          <div className="card p-6 text-center">
            <p className="font-medium">This shared post isn't available.</p>
            <p className="mt-1 text-sm text-zinc-500">Posts from people you blocked stay hidden.</p>
          </div>
        )}
        {sharedPost && !(blockedIds.has(sharedPost.author_id) && sharedPost.author_id !== user?.id) && (
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Shared post</p>
            <PostCard post={sharedPost} />
          </div>
        )}
        {(feed.isLoading || (!!user && followedIds === undefined && !followedError)) && (
          <div className="space-y-3" aria-label="Loading posts">
            <PostCardSkeleton /><PostCardSkeleton />
          </div>
        )}
        {followedError && posts.length === 0 && (
          <div className="card p-6 text-center">
            <p className="font-medium">We couldn't load your feed.</p>
            <button type="button" className="btn-brand mt-3" onClick={() => void refetchFollowed()}>Try again</button>
          </div>
        )}
        {feed.isError && posts.length === 0 && (
          <div className="card p-6 text-center">
            <p className="font-medium">We couldn't load your feed.</p>
            <button type="button" className="btn-brand mt-3" disabled={feed.isFetching} onClick={() => void feed.refetch()}>{feed.isFetching ? 'Trying again…' : 'Try again'}</button>
          </div>
        )}
        {feed.isSuccess && posts.length === 0 && !(sharedPost && !blockedIds.has(sharedPost.author_id)) && (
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
        {posts.length > 0 && feed.isFetchNextPageError && (
          <div className="card p-5 text-center" role="alert">
            <p className="font-medium">Couldn't load more posts.</p>
            <p className="mt-1 text-sm text-zinc-500">Check your connection, then try again.</p>
            <button type="button" className="btn-brand mt-3" disabled={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>{feed.isFetchingNextPage ? 'Trying again…' : 'Retry'}</button>
          </div>
        )}
        {posts.length > 0 && feed.isError && !feed.isFetchNextPageError && (
          <div className="card p-5 text-center" role="alert">
            <p className="font-medium">Couldn't refresh your feed.</p>
            <button type="button" className="btn-brand mt-3" disabled={feed.isFetching} onClick={() => void feed.refetch()}>{feed.isFetching ? 'Trying again…' : 'Try again'}</button>
          </div>
        )}
        {feed.isSuccess && !feed.hasNextPage && posts.length > 0 && !feed.isFetchNextPageError && (
          <p className="py-2 text-center text-sm text-zinc-500">You're all caught up — you've seen everything here.</p>
        )}
      </div>
      <Suggestions />
    </div>
  )
}
