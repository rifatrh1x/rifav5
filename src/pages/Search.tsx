import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Hash, Search as SearchIcon, SearchX, Users } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { POST_SELECT, type Group, type PostWithAuthor, type Profile } from '../types/database'
import Avatar from '../components/Avatar'
import VerifiedBadge from '../components/VerifiedBadge'
import PostCard from '../components/PostCard'
import EmptyState from '../components/EmptyState'
import { ListSkeleton, PostCardSkeleton } from '../components/Skeletons'

export default function Search() {
  const [params, setParams] = useSearchParams()
  const [input, setInput] = useState(params.get('q') ?? '')
  const [debounced, setDebounced] = useState(input)

  // The top header search navigates here with a fresh ?q= while this page
  // may already be mounted — keep the box in sync with the URL.
  useEffect(() => {
    const urlQ = params.get('q') ?? ''
    setInput((prev) => (prev === urlQ ? prev : urlQ))
  }, [params])

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(input)
      setParams(input ? { q: input } : {}, { replace: true })
    }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input])

  const q = debounced.trim().replace(/[,()%_]/g, '')
  const enabled = q.length >= 2

  const { data: people, isLoading: peopleLoading, isError: peopleError, refetch: refetchPeople } = useQuery({
    queryKey: ['search-people', q],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*')
        .or(`display_name.ilike.%${q}%,username.ilike.%${q}%`).limit(10)
      if (error) throw error
      return (data ?? []) as unknown as Profile[]
    },
  })
  const { data: groups, isLoading: groupsLoading, isError: groupsError, refetch: refetchGroups } = useQuery({
    queryKey: ['search-groups', q],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('groups').select('*')
        .or(`name.ilike.%${q}%,description.ilike.%${q}%`).limit(10)
      if (error) throw error
      return (data ?? []) as unknown as Group[]
    },
  })
  const { data: posts, isLoading: postsLoading, isError: postsError, refetch: refetchPosts } = useQuery({
    queryKey: ['search-posts', q],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('posts').select(POST_SELECT)
        .neq('kind', 'repost')
        .ilike('content', `%${q}%`).order('published_at', { ascending: false }).limit(20)
      if (error) throw error
      return (data ?? []) as unknown as PostWithAuthor[]
    },
  })
  const { data: trending } = useQuery({
    queryKey: ['search-trending'],
    queryFn: async () => {
      const { data } = await supabase.from('posts').select('content')
        .eq('visibility', 'public').order('published_at', { ascending: false }).limit(100)
      const counts = new Map<string, number>()
      ;(data ?? []).forEach((p) => {
        for (const m of (p.content as string).matchAll(/#([\p{L}\p{N}_]+)/gu)) {
          counts.set(m[1].toLowerCase(), (counts.get(m[1].toLowerCase()) ?? 0) + 1)
        }
      })
      return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
    },
  })

  const searching = enabled && (peopleLoading || groupsLoading || postsLoading)
  const searchError = enabled && (peopleError || groupsError || postsError)
  const nothing = enabled && !searching && !searchError && !people?.length && !groups?.length && !posts?.length

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold"><SearchIcon className="h-6 w-6 text-brand-violet" /> Search</h1>
      <div>
        <label className="sr-only" htmlFor="search-input">Search people, groups, posts and hashtags</label>
        <input id="search-input" className="input !rounded-full !py-3" placeholder="Search people, groups, posts, #hashtags…"
          value={input} onChange={(e) => setInput(e.target.value)} autoFocus />
      </div>

      {!enabled && trending && trending.length > 0 && (
        <section className="card p-4" aria-label="Trending hashtags">
          <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-zinc-500"><Hash className="h-4 w-4" /> Trending hashtags</h2>
          <div className="flex flex-wrap gap-2">
            {trending.map(([tag, count]) => (
              <button key={tag} type="button" onClick={() => setInput(tag)}
                className="rounded-full bg-brand-gradient-soft px-3 py-1.5 text-sm font-medium">
                #{tag} <span className="text-xs text-zinc-500">· {count} posts</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {searching && (
        <div className="space-y-4" aria-label="Searching">
          <ListSkeleton rows={2} label="Searching people and groups" />
          <PostCardSkeleton />
        </div>
      )}

      {searchError && !searching && (
        <div className="card p-6 text-center">
          <p className="font-medium">Search couldn't load.</p>
          <p className="mt-1 text-sm text-zinc-500">Check your connection and try again.</p>
          <button type="button" className="btn-brand mt-3" onClick={() => { void refetchPeople(); void refetchGroups(); void refetchPosts() }}>Try again</button>
        </div>
      )}

      {nothing && (
        <EmptyState
          icon={SearchX}
          title={`No results for "${q}"`}
          subtitle="Try checking your spelling, or search for a different name, group or hashtag."
          action={(
            <button type="button" className="btn-ghost border border-zinc-300 !px-4 dark:border-zinc-700" onClick={() => setInput('')}>
              Clear search
            </button>
          )}
        />
      )}

      {people && people.length > 0 && (
        <section className="card p-4" aria-label="People">
          <h2 className="mb-3 font-semibold">People</h2>
          <ul className="space-y-3">
            {people.map((person) => (
              <li key={person.id}>
                <Link to={`/profile/${person.username}`} className="flex items-center gap-3">
                  <Avatar profile={person} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 truncate font-semibold">{person.display_name}<VerifiedBadge profile={person} className="h-4 w-4" /></span>
                    <span className="block truncate text-sm text-zinc-500">@{person.username} · {person.followers_count} followers</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups && groups.length > 0 && (
        <section className="card p-4" aria-label="Groups">
          <h2 className="mb-3 flex items-center gap-1.5 font-semibold"><Users className="h-4 w-4" /> Groups</h2>
          <ul className="space-y-3">
            {groups.map((group) => (
              <li key={group.id}>
                <Link to="/groups" className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-gradient font-bold text-white">
                    {group.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{group.name}</span>
                    <span className="block truncate text-sm text-zinc-500">{group.member_count} members · {group.privacy}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {posts?.map((post) => <PostCard key={post.id} post={post} />)}
    </div>
  )
}
