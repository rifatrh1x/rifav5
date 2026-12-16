import { useEffect, useMemo, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Flame, Search } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { POST_SELECT, type PostWithAuthor } from '../types/database'
import PostCard, { PostCardSkeleton } from '../components/PostCard'
import EmptyState from '../components/EmptyState'
import { Compass } from 'lucide-react'
import { useBlockedIds } from '../lib/moderation'

const PAGE_SIZE = 10

export default function Discover() {
  const { user } = useAuth()
  const blockedIds = useBlockedIds()
  const sentinelRef = useRef<HTMLDivElement>(null)

  const feed = useInfiniteQuery({
    queryKey: ['discover', user?.id ?? 'guest'],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase
        .from('posts')
        .select(POST_SELECT)
        .eq('visibility', 'public')
        .neq('kind', 'repost')
        .lte('published_at', new Date().toISOString())
        .is('group_id', null)
        .order('published_at', { ascending: false })
        .range(pageParam * PAGE_SIZE, pageParam * PAGE_SIZE + PAGE_SIZE - 1)
      if (error) throw error
      return (data ?? []) as unknown as PostWithAuthor[]
    },
    getNextPageParam: (lastPage, allPages) => (lastPage.length === PAGE_SIZE ? allPages.length : undefined),
  })

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = feed
  useEffect(() => {
    const el = sentinelRef.current
    if (!el) return
    const observer = new IntersectionObserver((entries) => {
      // Stop auto-fetching after any error: the retry button below is the
      // only way forward, so a failing page can't loop forever (the old
      // effect depended on the whole query object, so every failed fetch
      // re-created the observer and fired it again).
      if (entries[0].isIntersecting && hasNextPage && !isFetchingNextPage && !isFetchNextPageError && !feed.isError) {
        void fetchNextPage()
      }
    }, { rootMargin: '400px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, feed.isError, fetchNextPage])

  // Dedupe: offset paging repeats a post when a newer one lands mid-scroll.
  const posts = useMemo(() => {
    const seen = new Set<string>()
    return (feed.data?.pages.flat() ?? []).filter((p) => {
      if (seen.has(p.id) || blockedIds.has(p.author_id)) return false
      seen.add(p.id)
      return true
    })
  }, [feed.data, blockedIds])
  const trending = useMemo(() => {
    const counts = new Map<string, number>()
    posts.forEach((p) => {
      const tagsInPost = new Set<string>()
      for (const match of (p.content ?? '').matchAll(/#([\p{L}\p{N}_]+)/gu)) {
        tagsInPost.add(match[1].toLowerCase())
      }
      tagsInPost.forEach((tag) => counts.set(tag, (counts.get(tag) ?? 0) + 1))
    })
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
  }, [posts])

  return (
    <div className="mx-auto w-full max-w-2xl space-y-3">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold">
        <Flame className="h-6 w-6 shrink-0 text-brand-orange" /> Discover
      </h1>
      {/* Search lives in the sidebar on desktop; on mobile it drops off the
          bottom bar (Reels took its slot in round 8), so link it here. */}
      <Link to="/search" className="card flex items-center gap-2 p-3 text-sm text-zinc-500 transition hover:bg-zinc-50 dark:hover:bg-zinc-800/60 lg:hidden">
        <Search className="h-4 w-4 shrink-0" /> <span className="truncate">Search people and posts…</span>
      </Link>
      {trending.length > 0 && (
        <section className="card px-3.5 py-3" aria-label="Trending hashtags">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-500">Trending in these posts</h2>
            <Link to="/trending" className="text-sm font-medium text-brand-violet hover:underline">See all</Link>
          </div>
          <div className="flex flex-wrap gap-2">
            {trending.map(([tag, count]) => (
              <Link key={tag} to={`/tag/${encodeURIComponent(tag)}`}
                className="max-w-full truncate rounded-full bg-brand-gradient-soft px-3 py-1.5 text-sm font-medium hover:underline">
                #{tag} <span className="text-xs text-zinc-500">· {count.toLocaleString()} {count === 1 ? 'post' : 'posts'}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
      {feed.isLoading && <><PostCardSkeleton /><PostCardSkeleton /></>}
      {feed.isError && posts.length === 0 && (
        <div className="card p-6 text-center">
          <p className="font-medium">Discover couldn't load.</p>
          <button type="button" className="btn-brand mt-3" disabled={feed.isFetching} onClick={() => void feed.refetch()}>{feed.isFetching ? 'Trying again…' : 'Try again'}</button>
        </div>
      )}
      {feed.isSuccess && posts.length === 0 && (
        <EmptyState
          icon={Compass}
          title="Nothing here yet"
          subtitle="When people post publicly, their posts show up here."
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
          <p className="font-medium">Couldn't refresh Discover.</p>
          <button type="button" className="btn-brand mt-3" disabled={feed.isFetching} onClick={() => void feed.refetch()}>{feed.isFetching ? 'Trying again…' : 'Try again'}</button>
        </div>
      )}
      {feed.isSuccess && !feed.hasNextPage && posts.length > 0 && !feed.isFetchNextPageError && (
        <p className="py-2 text-center text-sm text-zinc-500">You're all caught up — you've seen everything here.</p>
      )}
    </div>
  )
}
