import { supabase } from './supabase'

/**
 * Batched per-post state loaders (2026-12-15 performance pass).
 *
 * Every PostCard used to fire 4 tiny queries of its own (my like, my
 * reaction, my bookmark, my repost) — a 10-post feed page meant ~40
 * requests before the action bars settled, which is exactly what made
 * the feed feel slow on mobile data. These loaders collect every post
 * id requested in the same tick and answer them with ONE query per
 * table. React Query keys in PostCard are unchanged, so invalidations
 * after a tap still refetch (and re-batch) the same way.
 */

type Resolver<T> = { resolve: (value: T) => void; reject: (err: unknown) => void }

interface Batch<T> {
  ids: Set<string>
  resolvers: Map<string, Resolver<T>[]>
  scheduled: boolean
}

const batches = new Map<string, Batch<unknown>>()

function load<T>(
  key: string,
  id: string,
  fallback: T,
  run: (ids: string[]) => Promise<Map<string, T>>,
): Promise<T> {
  let batch = batches.get(key) as Batch<T> | undefined
  if (!batch) {
    batch = { ids: new Set(), resolvers: new Map(), scheduled: false }
    batches.set(key, batch as Batch<unknown>)
  }
  const b = batch
  b.ids.add(id)
  const promise = new Promise<T>((resolve, reject) => {
    const list = b.resolvers.get(id) ?? []
    list.push({ resolve, reject })
    b.resolvers.set(id, list)
  })
  if (!b.scheduled) {
    b.scheduled = true
    // Collect everything mounted in this render pass, then fire once.
    setTimeout(() => {
      batches.delete(key)
      const ids = [...b.ids]
      run(ids)
        .then((results) => {
          for (const [postId, resolvers] of b.resolvers) {
            const value = results.has(postId) ? (results.get(postId) as T) : fallback
            resolvers.forEach((r) => r.resolve(value))
          }
        })
        .catch((err: unknown) => {
          // Reject (not fallback): a failed load must not look like
          // "not liked / not bookmarked" — React Query retries, and
          // PostCard guards taps while the state is unknown.
          for (const resolvers of b.resolvers.values()) resolvers.forEach((r) => r.reject(err))
        })
    }, 0)
  }
  return promise
}

export function loadMyLike(userId: string, postId: string): Promise<boolean> {
  return load(`like:${userId}`, postId, false, async (ids) => {
    const { data, error } = await supabase.from('likes').select('post_id')
      .eq('user_id', userId).in('post_id', ids)
    if (error) throw error
    return new Map((data ?? []).map((r) => [r.post_id as string, true]))
  })
}

export function loadMyReaction(userId: string, postId: string): Promise<string | null> {
  return load(`reaction:${userId}`, postId, null, async (ids) => {
    const { data, error } = await supabase.from('reactions').select('post_id, emoji')
      .eq('user_id', userId).in('post_id', ids)
    if (error) throw error
    return new Map((data ?? []).map((r) => [r.post_id as string, r.emoji as string]))
  })
}

export function loadMyBookmark(userId: string, postId: string): Promise<boolean> {
  return load(`bookmark:${userId}`, postId, false, async (ids) => {
    const { data, error } = await supabase.from('bookmarks').select('post_id')
      .eq('user_id', userId).in('post_id', ids)
    if (error) throw error
    return new Map((data ?? []).map((r) => [r.post_id as string, true]))
  })
}

/** My repost row id for an original post id (null = not reposted). */
export function loadMyRepost(userId: string, originalPostId: string): Promise<string | null> {
  return load(`repost:${userId}`, originalPostId, null, async (ids) => {
    const { data, error } = await supabase.from('posts').select('id, original_post_id')
      .eq('author_id', userId).eq('kind', 'repost').in('original_post_id', ids)
    if (error) throw error
    return new Map((data ?? []).map((r) => [r.original_post_id as string, r.id as string]))
  })
}
