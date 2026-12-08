import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bookmark as BookmarkIcon, FolderPlus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { POST_SELECT, type PostWithAuthor } from '../types/database'
import PostCard, { PostCardSkeleton } from '../components/PostCard'
import EmptyState from '../components/EmptyState'

interface Collection { id: string; name: string }

export default function Bookmarks() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [activeCollection, setActiveCollection] = useState<string | 'all'>('all')
  const [newName, setNewName] = useState('')

  const { data: collections } = useQuery({
    queryKey: ['bookmark-collections', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from('bookmark_collections').select('*')
        .eq('user_id', user!.id).order('created_at', { ascending: true }).limit(50)
      return (data ?? []) as unknown as Collection[]
    },
  })

  const { data: posts, isLoading, isError, refetch } = useQuery({
    queryKey: ['bookmarks', user?.id, activeCollection],
    enabled: !!user,
    queryFn: async () => {
      // Capped at the 100 most recent saves — this used to fetch every
      // bookmark row (and then every post) no matter how many there were.
      let bookmarkQuery = supabase.from('bookmarks').select('post_id, created_at')
        .eq('user_id', user!.id).order('created_at', { ascending: false }).limit(100)
      if (activeCollection !== 'all') bookmarkQuery = bookmarkQuery.eq('collection_id', activeCollection)
      const { data: marks, error } = await bookmarkQuery
      if (error) throw error
      const ids = ((marks ?? []) as { post_id: string }[]).map((m) => m.post_id)
      if (ids.length === 0) return [] as PostWithAuthor[]
      const { data, error: postError } = await supabase.from('posts').select(POST_SELECT).in('id', ids)
      if (postError) throw postError
      const byId = new Map(((data ?? []) as unknown as PostWithAuthor[]).map((p) => [p.id, p]))
      return ids.map((id) => byId.get(id)).filter((p): p is PostWithAuthor => !!p)
    },
  })

  const createCollection = useMutation({
    mutationFn: async () => {
      if (!user || !newName.trim()) return
      const { error } = await supabase.from('bookmark_collections')
        .insert({ user_id: user.id, name: newName.trim() })
      if (error) throw error
    },
    onSuccess: () => {
      setNewName('')
      void queryClient.invalidateQueries({ queryKey: ['bookmark-collections'] })
    },
  })

  function onCreate(e: FormEvent) { e.preventDefault(); createCollection.mutate() }

  const tabCls = (active: boolean) =>
    `rounded-full px-4 py-1.5 text-sm font-medium transition ${
      active ? 'bg-brand-gradient text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
    }`

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold">
        <BookmarkIcon className="h-6 w-6 text-brand-orange" /> Bookmarks
      </h1>
      <p className="-mt-2 text-sm text-zinc-500">Only you can see your saved posts.</p>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={tabCls(activeCollection === 'all')} onClick={() => setActiveCollection('all')}>All saved</button>
        {collections?.map((c) => (
          <button key={c.id} type="button" className={tabCls(activeCollection === c.id)} onClick={() => setActiveCollection(c.id)}>
            {c.name}
          </button>
        ))}
        <form onSubmit={onCreate} className="flex items-center gap-1">
          <label className="sr-only" htmlFor="new-collection">New collection name</label>
          <input id="new-collection" className="input !w-40 !py-1.5" placeholder="New collection"
            value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} />
          <button type="submit" className="btn-ghost !p-2" aria-label="Create collection" disabled={!newName.trim()}>
            <FolderPlus className="h-5 w-5" />
          </button>
        </form>
      </div>

      {isLoading && <PostCardSkeleton />}
      {isError && (
        <div className="card p-6 text-center">
          <p className="font-medium">Your saved posts couldn't load.</p>
          <button type="button" className="btn-brand mt-3" onClick={() => void refetch()}>Try again</button>
        </div>
      )}
      {posts?.length === 0 && (
        <EmptyState
          icon={BookmarkIcon}
          title="Nothing saved here yet"
          subtitle="Posts you bookmark will appear here — tap the bookmark icon on any post to keep it here, privately."
        />
      )}
      {posts?.map((post) => <PostCard key={post.id} post={post} />)}
    </div>
  )
}
