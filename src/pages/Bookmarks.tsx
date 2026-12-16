import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bookmark as BookmarkIcon, Check, FolderPlus, Lock, Pencil, RefreshCw, Trash2, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { POST_SELECT, type PostWithAuthor } from '../types/database'
import PostCard, { PostCardSkeleton } from '../components/PostCard'
import EmptyState from '../components/EmptyState'
import { useBlockedIds } from '../lib/moderation'

interface Collection { id: string; name: string }

/** A saved post plus which collection its bookmark row belongs to
 *  (null = saved but not filed in any collection). */
interface SavedPost { post: PostWithAuthor; collectionId: string | null }

export default function Bookmarks() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [activeCollection, setActiveCollection] = useState<string | 'all'>('all')
  const [newName, setNewName] = useState('')
  // Rename / delete panels for the active collection (inline, phone-first —
  // no window.confirm, which looks broken inside the installed PWA).
  const [renaming, setRenaming] = useState(false)
  const [renameName, setRenameName] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const blockedIds = useBlockedIds()
  // Synchronous double-submit guard: isPending only flips after a
  // re-render, so a fast double-Enter could create/rename/delete twice.
  const busyRef = useRef(false)

  const {
    data: collections,
    isError: collectionsError,
    error: collectionsErr,
    refetch: refetchCollections,
    isFetching: collectionsFetching,
  } = useQuery({
    queryKey: ['bookmark-collections', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('bookmark_collections').select('*')
        .eq('user_id', user!.id).order('created_at', { ascending: true }).limit(50)
      // Was: error swallowed, so a failed load looked exactly like
      // "you have no collections" with no way to retry.
      if (error) throw error
      return (data ?? []) as unknown as Collection[]
    },
  })

  // Exact saved counts for the chips ("All saved · 12", "Recipes · 3").
  // Head-only count queries, so no bookmark rows are downloaded. A failed
  // count just hides that badge — it never blocks the page.
  const { data: counts } = useQuery({
    queryKey: ['bookmark-counts', user?.id, (collections ?? []).map((c) => c.id).join(',')],
    enabled: !!user && !!collections,
    queryFn: async () => {
      const targets: (string | 'all')[] = ['all', ...(collections ?? []).map((c) => c.id)]
      const results = await Promise.all(targets.map(async (target) => {
        let q = supabase.from('bookmarks')
          .select('post_id', { count: 'exact', head: true })
          .eq('user_id', user!.id)
        if (target !== 'all') q = q.eq('collection_id', target)
        const { count, error } = await q
        return [target, error ? undefined : count ?? 0] as const
      }))
      return Object.fromEntries(results.filter(([, n]) => n !== undefined)) as Record<string, number>
    },
  })

  const { data: saved, isLoading, isError, error: postsErr, refetch, isFetching } = useQuery({
    queryKey: ['bookmarks', user?.id, activeCollection],
    enabled: !!user,
    queryFn: async (): Promise<SavedPost[]> => {
      // Capped at the 100 most recent saves — this used to fetch every
      // bookmark row (and then every post) no matter how many there were.
      let bookmarkQuery = supabase.from('bookmarks').select('post_id, collection_id, created_at')
        .eq('user_id', user!.id).order('created_at', { ascending: false }).limit(100)
      if (activeCollection !== 'all') bookmarkQuery = bookmarkQuery.eq('collection_id', activeCollection)
      const { data: marks, error } = await bookmarkQuery
      if (error) throw error
      const rows = (marks ?? []) as unknown as { post_id: string; collection_id: string | null }[]
      if (rows.length === 0) return []
      const { data, error: postError } = await supabase.from('posts').select(POST_SELECT)
        .in('id', rows.map((m) => m.post_id))
      if (postError) throw postError
      const byId = new Map(((data ?? []) as unknown as PostWithAuthor[]).map((p) => [p.id, p]))
      return rows
        .map((m) => {
          const post = byId.get(m.post_id)
          return post ? { post, collectionId: m.collection_id } : null
        })
        .filter((s): s is SavedPost => !!s)
    },
  })

  const active = activeCollection === 'all'
    ? null
    : (collections ?? []).find((c) => c.id === activeCollection) ?? null

  // If the active collection disappears (deleted here or on another
  // device), fall back to All saved instead of showing a dead empty tab.
  useEffect(() => {
    if (collections && activeCollection !== 'all' && !collections.some((c) => c.id === activeCollection)) {
      setActiveCollection('all')
    }
  }, [collections, activeCollection])

  // Switching tabs closes any half-finished rename/delete.
  useEffect(() => {
    setRenaming(false)
    setConfirmingDelete(false)
  }, [activeCollection])

  function invalidateBookmarks() {
    void queryClient.invalidateQueries({ queryKey: ['bookmark-collections'] })
    void queryClient.invalidateQueries({ queryKey: ['bookmark-counts'] })
    void queryClient.invalidateQueries({ queryKey: ['bookmarks'] })
  }

  function nameTaken(name: string, exceptId?: string) {
    return (collections ?? []).some(
      (c) => c.id !== exceptId && c.name.trim().toLowerCase() === name.trim().toLowerCase(),
    )
  }

  const createCollection = useMutation({
    retry: false,
    onSettled: () => { busyRef.current = false },
    mutationFn: async () => {
      const name = newName.trim()
      if (!user || !name) return null
      if (nameTaken(name)) throw new Error(`You already have a collection called “${name}”.`)
      const { data, error } = await supabase.from('bookmark_collections')
        .insert({ user_id: user.id, name })
        .select('id, name').single()
      if (error) throw error
      return data as unknown as Collection
    },
    onSuccess: (created) => {
      setNewName('')
      invalidateBookmarks()
      // Open the new collection straight away so it is obvious it worked
      // and posts can be filed into it from the list below.
      if (created) {
        setActiveCollection(created.id)
        setNotice(`Collection “${created.name}” created. Use the Collection menu under any saved post to file it here.`)
      }
    },
  })

  const renameCollection = useMutation({
    retry: false,
    onSettled: () => { busyRef.current = false },
    mutationFn: async () => {
      const name = renameName.trim()
      if (!user || !active || !name) return
      if (nameTaken(name, active.id)) throw new Error(`You already have a collection called “${name}”.`)
      const { error } = await supabase.from('bookmark_collections')
        .update({ name })
        .eq('id', active.id).eq('user_id', user.id)
      if (error) throw error
      return name
    },
    onSuccess: (name) => {
      setRenaming(false)
      invalidateBookmarks()
      if (name) setNotice(`Collection renamed to “${name}”.`)
    },
  })

  const deleteCollection = useMutation({
    retry: false,
    onSettled: () => { busyRef.current = false },
    mutationFn: async () => {
      if (!user || !active) return
      // bookmarks.collection_id is ON DELETE SET NULL (schema.sql), so the
      // saved posts themselves survive and stay under All saved — only
      // the collection folder goes away.
      const { error } = await supabase.from('bookmark_collections')
        .delete()
        .eq('id', active.id).eq('user_id', user.id)
      if (error) throw error
      return active.name
    },
    onSuccess: (name) => {
      setConfirmingDelete(false)
      setActiveCollection('all')
      invalidateBookmarks()
      if (name) setNotice(`Collection “${name}” deleted. Its saved posts are still in All saved.`)
    },
  })

  // Filing a saved post into a collection (or back out of one). Without
  // this, collections could be created but never filled from this page.
  const movePost = useMutation({
    mutationFn: async ({ postId, collectionId }: { postId: string; collectionId: string | null }) => {
      if (!user) return
      const { error } = await supabase.from('bookmarks')
        .update({ collection_id: collectionId })
        .eq('user_id', user.id).eq('post_id', postId)
      if (error) throw error
      return collectionId
    },
    onSuccess: (collectionId) => {
      invalidateBookmarks()
      const target = collectionId
        ? (collections ?? []).find((c) => c.id === collectionId)?.name
        : null
      setNotice(target
        ? `Moved to “${target}”.`
        : 'Removed from its collection — it is still in All saved.')
    },
  })

  function onCreate(e: FormEvent) {
    e.preventDefault()
    if (!newName.trim() || busyRef.current) return
    busyRef.current = true
    setNotice(null)
    createCollection.mutate()
  }

  function onRename(e: FormEvent) {
    e.preventDefault()
    if (!renameName.trim() || busyRef.current) return
    busyRef.current = true
    setNotice(null)
    renameCollection.mutate()
  }

  const tabCls = (isActive: boolean) =>
    `flex max-w-full items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition sm:px-4 ${
      isActive ? 'bg-brand-gradient text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
    }`

  const countBadge = (n: number | undefined, isActive: boolean) =>
    n === undefined ? null : (
      <span className={`rounded-full px-1.5 text-[11px] font-semibold leading-4 ${
        isActive ? 'bg-white/25 text-white' : 'bg-zinc-200 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-300'
      }`}>
        {n}
      </span>
    )

  if (!user) {
    return (
      <div className="mx-auto w-full max-w-2xl">
        <EmptyState
          icon={Lock}
          title="Log in to see your bookmarks"
          subtitle="Saved posts are private to your account."
          action={<Link to="/login" className="btn-brand">Log in</Link>}
        />
      </div>
    )
  }

  const totalSaved = counts?.all

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold">
        <BookmarkIcon className="h-6 w-6 shrink-0 text-brand-orange" /> Bookmarks
      </h1>
      <p className="-mt-2 text-sm text-zinc-500">
        {totalSaved !== undefined
          ? `${totalSaved} saved ${totalSaved === 1 ? 'post' : 'posts'} · Only you can see them.`
          : 'Only you can see your saved posts.'}
      </p>

      {notice && (
        <p role="status" className="flex items-start gap-2 rounded-2xl bg-brand-gradient-soft px-3.5 py-2.5 text-sm">
          <span className="min-w-0 flex-1 break-words">{notice}</span>
          <button type="button" className="shrink-0 text-zinc-500" aria-label="Dismiss" onClick={() => setNotice(null)}>
            <X className="h-4 w-4" />
          </button>
        </p>
      )}

      {collectionsError && (
        <div className="card flex flex-wrap items-center gap-3 p-4" role="alert">
          <p className="min-w-0 flex-1 text-sm">
            Your collections couldn't load
            {collectionsErr instanceof Error ? `: ${collectionsErr.message}` : ''}. Your saved posts below still work.
          </p>
          <button
            type="button"
            className="btn-brand shrink-0 !px-3.5 !py-1.5 text-sm"
            disabled={collectionsFetching}
            onClick={() => void refetchCollections()}
          >
            <RefreshCw className={`h-4 w-4 ${collectionsFetching ? 'animate-spin' : ''}`} /> Retry
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Bookmark collections">
        <button
          type="button"
          role="tab"
          aria-selected={activeCollection === 'all'}
          className={tabCls(activeCollection === 'all')}
          onClick={() => setActiveCollection('all')}
        >
          All saved {countBadge(counts?.all, activeCollection === 'all')}
        </button>
        {collections?.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={activeCollection === c.id}
            title={c.name}
            className={tabCls(activeCollection === c.id)}
            onClick={() => setActiveCollection(c.id)}
          >
            <span className="max-w-[9rem] truncate sm:max-w-[12rem]">{c.name}</span>
            {countBadge(counts?.[c.id], activeCollection === c.id)}
          </button>
        ))}
        <form onSubmit={onCreate} className="flex min-w-0 flex-1 items-center gap-1 sm:flex-none">
          <label className="sr-only" htmlFor="new-collection">New collection name</label>
          <input
            id="new-collection"
            className="input min-w-0 flex-1 !py-1.5 sm:!w-44 sm:flex-none"
            placeholder="New collection"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            maxLength={60}
            disabled={createCollection.isPending}
          />
          <button
            type="submit"
            className="btn-ghost shrink-0 !p-2"
            aria-label="Create collection"
            disabled={!newName.trim() || createCollection.isPending}
          >
            <FolderPlus className="h-5 w-5" />
          </button>
        </form>
      </div>
      {createCollection.isError && (
        <p role="alert" className="-mt-2 text-sm text-red-500">
          {createCollection.error instanceof Error ? createCollection.error.message : 'Could not create that collection.'}
        </p>
      )}

      {active && !renaming && !confirmingDelete && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={active.name}>
            {active.name}
            {counts?.[active.id] !== undefined && (
              <span className="font-normal text-zinc-500">
                {' '}· {counts[active.id]} saved {counts[active.id] === 1 ? 'post' : 'posts'}
              </span>
            )}
          </p>
          <button
            type="button"
            className="btn-ghost shrink-0 border border-zinc-300 !px-3 !py-1.5 text-xs dark:border-zinc-700"
            onClick={() => { setRenameName(active.name); setRenaming(true); setNotice(null) }}
          >
            <Pencil className="h-3.5 w-3.5" /> Rename
          </button>
          <button
            type="button"
            className="btn-ghost shrink-0 border border-zinc-300 !px-3 !py-1.5 text-xs text-red-500 dark:border-zinc-700"
            onClick={() => { setConfirmingDelete(true); setNotice(null) }}
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        </div>
      )}

      {active && renaming && (
        <form onSubmit={onRename} className="card space-y-2 p-3.5" aria-label={`Rename collection ${active.name}`}>
          <label className="block text-sm font-medium" htmlFor="rename-collection">Collection name</label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="rename-collection"
              className="input min-w-[10rem] flex-1 !py-2"
              value={renameName}
              onChange={(e) => setRenameName(e.target.value)}
              maxLength={60}
              autoFocus
              disabled={renameCollection.isPending}
            />
            <button
              type="submit"
              className="btn-brand shrink-0 !px-3.5 !py-2 text-sm"
              disabled={!renameName.trim() || renameName.trim() === active.name || renameCollection.isPending}
            >
              <Check className="h-4 w-4" /> {renameCollection.isPending ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className="btn-ghost shrink-0 border border-zinc-300 !px-3 !py-2 text-sm dark:border-zinc-700"
              disabled={renameCollection.isPending}
              onClick={() => setRenaming(false)}
            >
              Cancel
            </button>
          </div>
          {renameCollection.isError && (
            <p role="alert" className="text-sm text-red-500">
              {renameCollection.error instanceof Error ? renameCollection.error.message : 'Could not rename that collection.'}
            </p>
          )}
        </form>
      )}

      {active && confirmingDelete && (
        <div className="card space-y-3 p-4" role="alertdialog" aria-label={`Delete collection ${active.name}`}>
          <p className="text-sm">
            Delete the collection <strong className="break-words">“{active.name}”</strong>?
            The saved posts in it will <strong>not</strong> be deleted — they stay in All saved.
          </p>
          {deleteCollection.isError && (
            <p role="alert" className="text-sm text-red-500">
              {deleteCollection.error instanceof Error ? deleteCollection.error.message : 'Could not delete that collection.'}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="shrink-0 rounded-full bg-red-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-600 disabled:opacity-60"
              disabled={deleteCollection.isPending}
              onClick={() => { if (busyRef.current) return; busyRef.current = true; deleteCollection.mutate() }}
            >
              {deleteCollection.isPending ? 'Deleting…' : 'Delete collection'}
            </button>
            <button
              type="button"
              className="btn-ghost shrink-0 border border-zinc-300 !px-4 !py-2 text-sm dark:border-zinc-700"
              disabled={deleteCollection.isPending}
              onClick={() => setConfirmingDelete(false)}
            >
              Keep it
            </button>
          </div>
        </div>
      )}

      {movePost.isError && (
        <p role="alert" className="text-sm text-red-500">
          Couldn't move that post{movePost.error instanceof Error ? `: ${movePost.error.message}` : ''}. Please try again.
        </p>
      )}

      {isLoading && <PostCardSkeleton />}
      {isError && (
        <div className="card p-6 text-center" role="alert">
          <p className="font-medium">Your saved posts couldn't load.</p>
          {postsErr instanceof Error && <p className="mt-1 break-words text-sm text-zinc-500">{postsErr.message}</p>}
          <button
            type="button"
            className="btn-brand mt-3"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            {isFetching ? 'Trying again…' : 'Try again'}
          </button>
        </div>
      )}
      {!isLoading && !isError && saved?.length === 0 && (
        active ? (
          <EmptyState
            icon={BookmarkIcon}
            title={`Nothing in “${active.name}” yet`}
            subtitle="File a saved post here with the Collection menu under any post in All saved."
            action={(
              <button type="button" className="btn-brand" onClick={() => setActiveCollection('all')}>
                View all saved
              </button>
            )}
          />
        ) : (
          <EmptyState
            icon={BookmarkIcon}
            title="Nothing saved here yet"
            subtitle="Posts you bookmark will appear here — tap the bookmark icon on any post to keep it here, privately."
          />
        )
      )}
      {!isLoading && !isError && saved && (() => {
        const shown = saved.filter(({ post }) => !blockedIds.has(post.author_id)).length
        const expected = active ? counts?.[active.id] : counts?.all
        return expected !== undefined && expected > shown ? (
          <p className="px-1 text-xs text-zinc-500">
            {expected - shown} saved {expected - shown === 1 ? 'post is' : 'posts are'} not shown here —
            {' '}they may no longer be available, or beyond the 100 most recent saves.
          </p>
        ) : null
      })()}
      {saved?.filter(({ post }) => !blockedIds.has(post.author_id)).map(({ post, collectionId }) => (
        <div key={post.id} className="space-y-1.5">
          <PostCard post={post} />
          <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-zinc-500">
            <label className="shrink-0 font-medium" htmlFor={`collection-for-${post.id}`}>Collection</label>
            <select
              id={`collection-for-${post.id}`}
              className="input min-w-0 max-w-[70vw] flex-1 !w-auto !px-2.5 !py-1 text-xs sm:flex-none"
              value={collectionId ?? ''}
              disabled={movePost.isPending && movePost.variables?.postId === post.id}
              onChange={(e) => {
                setNotice(null)
                movePost.mutate({ postId: post.id, collectionId: e.target.value || null })
              }}
            >
              <option value="">No collection</option>
              {(collections ?? []).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            {movePost.isPending && movePost.variables?.postId === post.id && <span>Saving…</span>}
          </div>
        </div>
      ))}
    </div>
  )
}
