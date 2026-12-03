import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Download, Link2, MapPin, Pencil, Share2, ShieldCheck } from 'lucide-react'
import { compressImage, supabase, uploadToBucket } from '../lib/supabase'
import { downloadProfileCard } from '../lib/profileCard'
import { useAuth } from '../context/AuthContext'
import { POST_SELECT, type Badge, type PostWithAuthor, type Profile as ProfileType } from '../types/database'
import Avatar from '../components/Avatar'
import PostCard, { PostCardSkeleton } from '../components/PostCard'

export default function ProfilePage() {
  const { username } = useParams<{ username: string }>()
  const { user, refreshProfile } = useAuth()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)

  const { data: profile, isLoading } = useQuery({
    queryKey: ['profile', username],
    enabled: !!username,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*').eq('username', username!).single()
      if (error) throw error
      return data as unknown as ProfileType
    },
  })

  const isOwn = !!user && !!profile && user.id === profile.id

  const { data: relation } = useQuery({
    queryKey: ['relation', user?.id, profile?.id],
    enabled: !!user && !!profile && !isOwn,
    queryFn: async () => {
      const [{ data: follow }, { data: request }] = await Promise.all([
        supabase.from('follows').select('follower_id').eq('follower_id', user!.id).eq('following_id', profile!.id).maybeSingle(),
        supabase.from('follow_requests').select('status').eq('requester_id', user!.id).eq('target_id', profile!.id).eq('status', 'pending').maybeSingle(),
      ])
      return { following: !!follow, requested: !!request }
    },
  })

  const { data: posts } = useQuery({
    queryKey: ['profile-posts', profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      const { data, error } = await supabase.from('posts').select(POST_SELECT)
        .eq('author_id', profile!.id).is('group_id', null)
        .order('published_at', { ascending: false }).limit(30)
      if (error) throw error
      return (data ?? []) as unknown as PostWithAuthor[]
    },
  })

  const { data: mood } = useQuery({
    queryKey: ['profile-mood', profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      const { data } = await supabase.from('mood_statuses').select('*')
        .eq('user_id', profile!.id).gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      return data
    },
  })

  const { data: badges } = useQuery({
    queryKey: ['profile-badges', profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      const { data } = await supabase.from('user_badges')
        .select('badge:badges(*)').eq('user_id', profile!.id)
      return ((data ?? []) as unknown as { badge: Badge }[]).map((r) => r.badge)
    },
  })

  const followMutation = useMutation({
    mutationFn: async () => {
      if (!user || !profile) return
      if (relation?.following) {
        await supabase.from('follows').delete().eq('follower_id', user.id).eq('following_id', profile.id)
      } else if (relation?.requested) {
        await supabase.from('follow_requests').delete().eq('requester_id', user.id).eq('target_id', profile.id)
      } else if (profile.is_private) {
        await supabase.from('follow_requests').insert({ requester_id: user.id, target_id: profile.id })
      } else {
        await supabase.from('follows').insert({ follower_id: user.id, following_id: profile.id })
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['relation'] })
      void queryClient.invalidateQueries({ queryKey: ['profile', username] })
    },
  })

  async function shareCard() {
    const url = `${window.location.origin}/profile/${profile!.username}`
    if (navigator.share) await navigator.share({ title: `${profile!.display_name} on Rifav`, url }).catch(() => undefined)
    else {
      await navigator.clipboard.writeText(url).catch(() => undefined)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  if (isLoading) return <div className="mx-auto max-w-2xl"><PostCardSkeleton /></div>
  if (!profile) {
    return (
      <div className="card mx-auto max-w-2xl p-8 text-center">
        <p className="text-lg font-semibold">This profile doesn't exist.</p>
        <Link to="/" className="btn-brand mt-4">Back home</Link>
      </div>
    )
  }

  const hideCounts = profile.focus_mode && !isOwn

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <section className="card overflow-hidden" aria-label="Profile header">
        <div className="h-36 w-full bg-brand-gradient sm:h-44">
          {profile.cover_url && <img src={profile.cover_url} alt="" className="h-full w-full object-cover" />}
        </div>
        <div className="p-4 sm:p-5">
          <div className="-mt-14 mb-3 flex items-end justify-between sm:-mt-16">
            <Avatar profile={profile} size="xl" ring />
            <div className="flex gap-2 pb-1">
              <button type="button" className="btn-ghost border border-zinc-300 !px-3 dark:border-zinc-700" onClick={() => void shareCard()}>
                <Share2 className="h-4 w-4" /> {copied ? 'Copied!' : 'Share card'}
              </button>
              <button
                type="button"
                className="btn-ghost border border-zinc-300 !px-3 dark:border-zinc-700"
                onClick={() => void downloadProfileCard(profile)}
                aria-label="Download profile card as a PNG image"
              >
                <Download className="h-4 w-4" /> <span className="hidden sm:inline">Download card</span>
              </button>
              {isOwn ? (
                <button type="button" className="btn-brand !px-4 !py-2 text-sm" onClick={() => setEditing(!editing)}>
                  <Pencil className="h-4 w-4" /> Edit profile
                </button>
              ) : (
                <button type="button" className="btn-brand !px-4 !py-2 text-sm" onClick={() => followMutation.mutate()}>
                  {relation?.following ? 'Following' : relation?.requested ? 'Requested' : 'Follow'}
                </button>
              )}
            </div>
          </div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold">
            {profile.display_name}
            {profile.is_private && <ShieldCheck className="h-5 w-5 text-zinc-400" aria-label="Private account" />}
          </h1>
          <p className="text-zinc-500">@{profile.username}</p>
          {mood && (
            <p className="mt-2 inline-flex items-center gap-2 rounded-full bg-brand-gradient-soft px-3 py-1 text-sm">
              <span aria-hidden>{mood.emoji}</span> {mood.text || 'Feeling this today'}
            </p>
          )}
          {profile.bio && <p className="mt-2 whitespace-pre-wrap">{profile.bio}</p>}
          <div className="mt-2 flex flex-wrap gap-4 text-sm text-zinc-500">
            {profile.location && <span className="flex items-center gap-1"><MapPin className="h-4 w-4" />{profile.location}</span>}
            {profile.website && (
              <a className="flex items-center gap-1 text-brand-violet hover:underline" href={profile.website} target="_blank" rel="noreferrer">
                <Link2 className="h-4 w-4" />{profile.website.replace(/^https?:\/\//, '')}
              </a>
            )}
            <span className="flex items-center gap-1">
              <CalendarDays className="h-4 w-4" />
              Joined {new Date(profile.created_at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            </span>
          </div>
          <div className="mt-4 flex gap-6 text-sm">
            <span><strong>{profile.posts_count}</strong> posts</span>
            <span>{hideCounts ? <strong>·</strong> : <strong>{profile.followers_count}</strong>} followers</span>
            <span>{hideCounts ? <strong>·</strong> : <strong>{profile.following_count}</strong>} following</span>
          </div>
          {badges && badges.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2" aria-label="Badges">
              {badges.map((b) => (
                <span key={b.id} title={b.description} className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium dark:bg-zinc-800">
                  {b.icon} {b.name}
                </span>
              ))}
            </div>
          )}
        </div>
        {editing && isOwn && <EditProfileForm profile={profile} onDone={() => { setEditing(false); void refreshProfile(); void queryClient.invalidateQueries({ queryKey: ['profile', username] }) }} />}
      </section>

      {posts?.map((post) => <PostCard key={post.id} post={post} />)}
      {posts?.length === 0 && (
        <div className="card p-8 text-center text-zinc-500">
          {profile.is_private && !isOwn && !relation?.following
            ? 'This account is private. Follow to see their posts.'
            : 'No posts yet.'}
        </div>
      )}
    </div>
  )
}

function EditProfileForm({ profile, onDone }: { profile: ProfileType; onDone: () => void }) {
  const { user } = useAuth()
  const [displayName, setDisplayName] = useState(profile.display_name)
  const [bio, setBio] = useState(profile.bio)
  const [website, setWebsite] = useState(profile.website ?? '')
  const [location, setLocation] = useState(profile.location ?? '')
  const [isPrivate, setIsPrivate] = useState(profile.is_private)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function uploadImage(file: File, bucket: 'avatars' | 'covers', field: 'avatar_url' | 'cover_url') {
    if (!user) return
    const prepared = await compressImage(file)
    const { url } = await uploadToBucket(bucket, user.id, prepared, 'jpg')
    await supabase.from('profiles').update({ [field]: url }).eq('id', user.id)
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!user) return
    setBusy(true)
    const { error: err } = await supabase.from('profiles').update({
      display_name: displayName.trim(),
      bio: bio.trim(),
      website: website.trim() || null,
      location: location.trim() || null,
      is_private: isPrivate,
    }).eq('id', user.id)
    setBusy(false)
    if (err) setError(err.message)
    else onDone()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 border-t border-zinc-200 p-4 dark:border-zinc-800 sm:p-5" aria-label="Edit profile">
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="btn-ghost cursor-pointer border border-zinc-300 dark:border-zinc-700">
          Change avatar
          <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadImage(f, 'avatars', 'avatar_url').then(onDone) }} />
        </label>
        <label className="btn-ghost cursor-pointer border border-zinc-300 dark:border-zinc-700">
          Change cover
          <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadImage(f, 'covers', 'cover_url').then(onDone) }} />
        </label>
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="ep-name">Display name</label>
        <input id="ep-name" className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="ep-bio">Bio</label>
        <textarea id="ep-bio" className="input" rows={3} maxLength={160} value={bio} onChange={(e) => setBio(e.target.value)} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="ep-web">Website</label>
          <input id="ep-web" className="input" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://…" />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="ep-loc">Location</label>
          <input id="ep-loc" className="input" value={location} onChange={(e) => setLocation(e.target.value)} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} className="h-4 w-4 accent-pink-500" />
        Private account (only approved followers can see my posts)
      </label>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      <button type="submit" className="btn-brand" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
    </form>
  )
}
