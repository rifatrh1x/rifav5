import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Hash, Lock, Search as SearchIcon, SearchX, Users, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { POST_SELECT, type Group, type PostWithAuthor, type Profile } from '../types/database'
import Avatar from '../components/Avatar'
import VerifiedBadge from '../components/VerifiedBadge'
import PostCard from '../components/PostCard'
import EmptyState from '../components/EmptyState'
import { ListSkeleton, PostCardSkeleton } from '../components/Skeletons'
import { useBlockedIds } from '../lib/moderation'

function GroupAvatar({ group }: { group: Group }) {
  const [broken, setBroken] = useState(false)
  if (group.cover_url && !broken) {
    return (
      <img src={group.cover_url} alt="" loading="lazy" onError={() => setBroken(true)}
        className="h-11 w-11 shrink-0 rounded-2xl object-cover" />
    )
  }
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-gradient font-bold text-white" aria-hidden>
      {group.name.slice(0, 1).toUpperCase()}
    </span>
  )
}

export default function Search() {
  const blockedIds = useBlockedIds()
  const [params, setParams] = useSearchParams()
  const [input, setInput] = useState(params.get('q') ?? '')
  const [debounced, setDebounced] = useState(input)

  // The top header search navigates here with a fresh ?q= while this page
  // may already be mounted — keep the box in sync with the URL. Params we
  // set ourselves (debounced typing) must not echo back and overwrite
  // newer keystrokes typed while the debounce was pending.
  const selfSetQRef = useRef<string | null>(null)
  useEffect(() => {
    const urlQ = params.get('q') ?? ''
    if (selfSetQRef.current === urlQ) return
    setInput((prev) => (prev === urlQ ? prev : urlQ))
  }, [params])

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(input)
      selfSetQRef.current = input
      setParams(input ? { q: input } : {}, { replace: true })
    }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input])

  const q = debounced.trim()
  const enabled = q.length >= 2
  // "@username" and "#hashtag" are how people type these searches — the
  // @/# itself must not be matched against names/usernames.
  const nameQ = q.replace(/^[@#]+/, '')
  const like = (v: string) => `%${v.replace(/[\\%_]/g, '\\$&')}%`

  const { data: people, isLoading: peopleLoading, isError: peopleError, refetch: refetchPeople } = useQuery({
    queryKey: ['search-people', nameQ],
    enabled: enabled && nameQ.length >= 2,
    queryFn: async () => {
      const [byName, byUsername] = await Promise.all([
        supabase.from('profiles').select('*').ilike('display_name', like(nameQ)).limit(10),
        supabase.from('profiles').select('*').ilike('username', like(nameQ)).limit(10),
      ])
      if (byName.error) throw byName.error
      if (byUsername.error) throw byUsername.error
      const seen = new Set<string>()
      return ([...(byUsername.data ?? []), ...(byName.data ?? [])] as unknown as Profile[])
        .filter((p) => { if (seen.has(p.id)) return false; seen.add(p.id); return true })
        .slice(0, 10)
    },
  })
  const { data: groups, isLoading: groupsLoading, isError: groupsError, refetch: refetchGroups } = useQuery({
    queryKey: ['search-groups', nameQ],
    enabled: enabled && nameQ.length >= 2,
    queryFn: async () => {
      const [byName, byDesc] = await Promise.all([
        supabase.from('groups').select('*').ilike('name', like(nameQ)).limit(10),
        supabase.from('groups').select('*').ilike('description', like(nameQ)).limit(10),
      ])
      if (byName.error) throw byName.error
      if (byDesc.error) throw byDesc.error
      const seen = new Set<string>()
      return ([...(byName.data ?? []), ...(byDesc.data ?? [])] as unknown as Group[])
        .filter((g) => { if (seen.has(g.id)) return false; seen.add(g.id); return true })
        .slice(0, 10)
    },
  })
  const { data: posts, isLoading: postsLoading, isError: postsError, refetch: refetchPosts } = useQuery({
    queryKey: ['search-posts', q],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('posts').select(POST_SELECT)
        .neq('kind', 'repost')
        .is('group_id', null)
        .lte('published_at', new Date().toISOString())
        .ilike('content', like(q)).order('published_at', { ascending: false }).limit(20)
      if (error) throw error
      return (data ?? []) as unknown as PostWithAuthor[]
    },
  })
  const { data: trending, isLoading: trendingLoading, isError: trendingError, refetch: refetchTrending } = useQuery({
    queryKey: ['search-trending'],
    queryFn: async () => {
      const { data, error } = await supabase.from('posts').select('content')
        .eq('visibility', 'public').neq('kind', 'repost').is('group_id', null)
        .lte('published_at', new Date().toISOString())
        .order('published_at', { ascending: false }).limit(100)
      if (error) throw error
      const counts = new Map<string, number>()
      ;(data ?? []).forEach((p) => {
        const tagsInPost = new Set<string>()
        for (const m of ((p.content as string | null) ?? '').matchAll(/#([\p{L}\p{N}_]+)/gu)) {
          tagsInPost.add(m[1].toLowerCase())
        }
        tagsInPost.forEach((tag) => counts.set(tag, (counts.get(tag) ?? 0) + 1))
      })
      return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
    },
  })

  const visiblePosts = (posts ?? []).filter((p) => !blockedIds.has(p.author_id))
  const searching = enabled && (peopleLoading || groupsLoading || postsLoading)
  const anyResult = !!(people?.length || groups?.length || visiblePosts.length)
  // A single failing section shouldn't hide the results that did load.
  const searchError = enabled && (peopleError || groupsError || postsError) && !anyResult
  const partialError = enabled && (peopleError || groupsError || postsError) && anyResult
  const nothing = enabled && !searching && !searchError && !partialError && !anyResult

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold"><SearchIcon className="h-6 w-6 shrink-0 text-brand-violet" /> Search</h1>
      <div className="relative">
        <label className="sr-only" htmlFor="search-input">Search people, groups, posts and hashtags</label>
        <input id="search-input" type="search" enterKeyHint="search" autoComplete="off" autoCapitalize="none"
          className="input !rounded-full !py-3 !pr-11" placeholder="Search people, groups, posts, #hashtags…"
          value={input} onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') setInput('') }} autoFocus />
        {input && (
          <button type="button" aria-label="Clear search" onClick={() => setInput('')}
            className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-100 active:scale-90 dark:hover:bg-zinc-800">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {input.trim().length === 1 && (
        <p className="text-sm text-zinc-500">Type at least 2 characters to search.</p>
      )}
      {!enabled && !input.trim() && trendingError && (
        <div className="card p-6 text-center">
          <p className="font-semibold">Find people, groups and posts</p>
          <p className="mt-1 text-sm text-zinc-500">Search by name, @username, group, keyword or #hashtag.</p>
          <p className="mt-2 text-sm text-zinc-500">Trending hashtags couldn't load.</p>
          <button type="button" className="btn-brand mt-3" onClick={() => void refetchTrending()}>Try again</button>
        </div>
      )}
      {!enabled && !input.trim() && !trendingLoading && !trendingError && !trending?.length && (
        <div className="card p-6 text-center">
          <p className="font-semibold">Find people, groups and posts</p>
          <p className="mt-1 text-sm text-zinc-500">Search by name, @username, group, keyword or #hashtag.</p>
        </div>
      )}

      {!enabled && trending && trending.length > 0 && (
        <section className="card p-4" aria-label="Trending hashtags">
          <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-zinc-500"><Hash className="h-4 w-4" /> Trending hashtags</h2>
          <div className="flex flex-wrap gap-2">
            {trending.map(([tag, count]) => (
              <button key={tag} type="button" onClick={() => setInput(`#${tag}`)}
                className="max-w-full truncate rounded-full bg-brand-gradient-soft px-3 py-1.5 text-sm font-medium">
                #{tag} <span className="text-xs text-zinc-500">· {count.toLocaleString()} {count === 1 ? 'post' : 'posts'}</span>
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

      {partialError && !searching && (
        <div className="card flex flex-wrap items-center gap-2 p-4" role="alert">
          <p className="min-w-0 flex-1 text-sm">Some results couldn't load.</p>
          <button type="button" className="btn-brand shrink-0 !px-4 !py-1.5 text-sm" onClick={() => { void refetchPeople(); void refetchGroups(); void refetchPosts() }}>Try again</button>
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
          <h2 className="mb-3 font-semibold">People <span className="text-sm font-normal text-zinc-500">· {people.length}</span></h2>
          <ul className="space-y-3">
            {people.map((person) => (
              <li key={person.id}>
                <Link to={`/profile/${person.username}`} className="flex items-center gap-3">
                  <Avatar profile={person} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1 font-semibold">
                      <span className="truncate">{person.display_name}</span>
                      <VerifiedBadge profile={person} className="h-4 w-4 shrink-0" />
                      {blockedIds.has(person.id) && (
                        <span className="shrink-0 text-xs font-medium text-red-500">Blocked</span>
                      )}
                      {person.is_private && (
                        <span className="flex shrink-0 items-center gap-0.5 text-xs font-medium text-zinc-500">
                          <Lock className="h-3 w-3" /> Private
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-sm text-zinc-500">
                      @{person.username} · {(person.followers_count ?? 0).toLocaleString()} {person.followers_count === 1 ? 'follower' : 'followers'}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups && groups.length > 0 && (
        <section className="card p-4" aria-label="Groups">
          <h2 className="mb-3 flex items-center gap-1.5 font-semibold"><Users className="h-4 w-4 shrink-0" /> Groups <span className="text-sm font-normal text-zinc-500">· {groups.length}</span></h2>
          <ul className="space-y-3">
            {groups.map((group) => (
              <li key={group.id}>
                <Link to={`/groups?group=${group.id}`} className="flex items-center gap-3">
                  <GroupAvatar group={group} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{group.name}</span>
                    <span className="block truncate text-sm text-zinc-500">
                      {(group.member_count ?? 0).toLocaleString()} {group.member_count === 1 ? 'member' : 'members'} · {group.privacy === 'private' ? 'Private' : 'Public'}
                    </span>
                    {group.description && (
                      <span className="block truncate text-sm text-zinc-500">{group.description}</span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {visiblePosts.length > 0 && (
        <h2 className="pt-1 font-semibold">Posts <span className="text-sm font-normal text-zinc-500">· {visiblePosts.length}{visiblePosts.length >= 20 ? '+' : ''}</span></h2>
      )}
      {visiblePosts.map((post) => <PostCard key={post.id} post={post} />)}
    </div>
  )
}
