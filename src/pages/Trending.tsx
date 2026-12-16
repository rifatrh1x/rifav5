import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Hash, TrendingUp } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { POST_SELECT, type PostWithAuthor } from '../types/database'
import { extractHashtags, hasHashtag } from '../lib/hashtags'
import PostCard, { PostCardSkeleton } from '../components/PostCard'
import { useBlockedIds } from '../lib/moderation'

interface TagStat {
  tag: string
  count: number
  latest: string
}

/**
 * Trending hashtags (round 8): aggregated client-side over the most
 * recent public posts — count of posts using each tag, most-used first.
 */
export function TrendingPage() {
  const { data: tags, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['trending-tags'],
    queryFn: async () => {
      const { data, error } = await supabase.from('posts')
        .select('content, published_at')
        .eq('visibility', 'public')
        .neq('kind', 'repost')
        .is('group_id', null)
        .lte('published_at', new Date().toISOString())
        .order('published_at', { ascending: false })
        .limit(300)
      if (error) throw error
      const stats = new Map<string, TagStat>()
      for (const row of (data ?? []) as { content: string; published_at: string }[]) {
        for (const tag of extractHashtags(row.content ?? '')) {
          const cur = stats.get(tag)
          if (cur) {
            cur.count += 1
            if (row.published_at > cur.latest) cur.latest = row.published_at
          } else {
            stats.set(tag, { tag, count: 1, latest: row.published_at })
          }
        }
      }
      return [...stats.values()].sort(
        (a, b) => b.count - a.count || b.latest.localeCompare(a.latest),
      ).slice(0, 30)
    },
  })

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold">
        <TrendingUp className="h-6 w-6 shrink-0 text-brand-pink" /> Trending
      </h1>
      <p className="-mt-2 text-sm text-zinc-500">Hashtags people are using in recent public posts.</p>

      {isLoading && <div className="skeleton h-40 w-full" aria-label="Loading trending hashtags" />}
      {isError && (
        <div className="card p-6 text-center">
          <p className="font-medium">We couldn't load trending hashtags.</p>
          <button type="button" className="btn-brand mt-3" disabled={isFetching} onClick={() => void refetch()}>{isFetching ? 'Trying again…' : 'Try again'}</button>
        </div>
      )}
      {!isError && tags?.length === 0 && (
        <div className="card p-6 text-center">
          <p className="font-semibold">No hashtags yet #️⃣</p>
          <p className="mt-1 text-sm text-zinc-500">Add a #hashtag to a public post and it will show up here.</p>
        </div>
      )}
      {tags && tags.length > 0 && (
        <ol className="card divide-y divide-zinc-200/70 overflow-hidden dark:divide-zinc-800">
          {tags.map((t, i) => (
            <li key={t.tag}>
              <Link to={`/tag/${encodeURIComponent(t.tag)}`} className="flex items-center gap-3 p-4 transition hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                <span className="w-6 shrink-0 text-center text-sm font-bold text-zinc-400">{i + 1}</span>
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-gradient-soft">
                  <Hash className="h-5 w-5 text-brand-pink" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">#{t.tag}</span>
                  <span className="block text-xs text-zinc-500">{t.count.toLocaleString()} {t.count === 1 ? 'post' : 'posts'}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** All recent posts carrying one hashtag (round 8). */
export function TagPage() {
  const blockedIds = useBlockedIds()
  const { tag: rawTag } = useParams<{ tag: string }>()
  const tag = (rawTag ?? '').toLowerCase()

  const { data: posts, isLoading, isError, refetch } = useQuery({
    queryKey: ['tag-posts', tag],
    enabled: tag.length > 0,
    queryFn: async () => {
      // Broad server-side pre-filter, then an exact client-side match so
      // #rifav never pulls in posts that only use #rifavapp.
      const safeTag = tag.replace(/[\\%_]/g, '\\$&')
      const { data, error } = await supabase.from('posts').select(POST_SELECT)
        .eq('visibility', 'public')
        .neq('kind', 'repost')
        .is('group_id', null)
        .lte('published_at', new Date().toISOString())
        .ilike('content', `%#${safeTag}%`)
        .order('published_at', { ascending: false })
        .limit(200)
      if (error) throw error
      const rows = (data ?? []) as unknown as PostWithAuthor[]
      return {
        posts: rows.filter((p) => hasHashtag(p.content ?? '', tag)),
        // Server pre-filter hit its cap: the real total may be higher.
        capped: rows.length >= 200,
      }
    },
  })
  // Filter at render: the block list may arrive after the posts query.
  const visiblePosts = posts?.posts.filter((post) => !blockedIds.has(post.author_id))

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <div>
        <h1 className="flex items-start gap-2 text-2xl font-extrabold">
          <Hash className="mt-1 h-6 w-6 shrink-0 text-brand-pink" />
          <span className="min-w-0 break-all">{tag || 'Hashtag'}</span>
        </h1>
        <p className="mt-1 text-sm text-zinc-500">
          <Link to="/trending" className="font-medium text-brand-violet hover:underline">← All trending hashtags</Link>
          {visiblePosts && visiblePosts.length > 0 && (
            <span> · {visiblePosts.length.toLocaleString()}{posts?.capped ? '+' : ''} {visiblePosts.length === 1 && !posts?.capped ? 'post' : 'posts'}</span>
          )}
        </p>
      </div>

      {isLoading && (
        <div className="space-y-4" aria-label="Loading posts">
          <PostCardSkeleton /><PostCardSkeleton />
        </div>
      )}
      {isError && (
        <div className="card p-6 text-center">
          <p className="font-medium">We couldn't load posts for this hashtag.</p>
          <button type="button" className="btn-brand mt-3" onClick={() => void refetch()}>Try again</button>
        </div>
      )}
      {!tag && (
        <div className="card p-6 text-center">
          <p className="font-semibold">No hashtag given</p>
          <p className="mt-1 text-sm text-zinc-500">Pick a hashtag from Trending to see its posts.</p>
        </div>
      )}
      {!isError && tag && visiblePosts?.length === 0 && (
        <div className="card p-6 text-center">
          <p className="font-semibold break-all">No posts with #{tag} yet</p>
          <p className="mt-1 text-sm text-zinc-500">Be the first to use this hashtag in a post.</p>
        </div>
      )}
      {visiblePosts?.map((post) => <PostCard key={post.id} post={post} />)}
    </div>
  )
}
