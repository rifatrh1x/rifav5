import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, CalendarDays, Check, Clapperboard, Download, Images, Link2, MapPin, Newspaper, Pencil, Play, Settings as SettingsIcon, Share2, ShieldCheck, X } from 'lucide-react'
import { compressImage, supabase, uploadToBucket } from '../lib/supabase'
import { downloadProfileCard } from '../lib/profileCard'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { POST_SELECT, type Badge, type PostWithAuthor, type Profile as ProfileType } from '../types/database'
import Avatar from '../components/Avatar'
import VerifiedBadge from '../components/VerifiedBadge'
import PostCard, { PostCardSkeleton } from '../components/PostCard'
import EmptyState from '../components/EmptyState'
import { ProfileHeaderSkeleton, RowSkeleton } from '../components/Skeletons'
import { Camera, Lock } from 'lucide-react'

/** One row of the Photos / Videos tabs: a media item plus its post id
 *  (tapping opens that post, pinned on top of the feed — the app's
 *  existing post-permalink pattern, /?post=<id>). */
interface ProfileMediaItem {
  id: string
  post_id: string
  url: string
  created_at: string
}

export default function ProfilePage() {
  const { username } = useParams<{ username: string }>()
  const { user, refreshProfile } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)
  const [followError, setFollowError] = useState<string | null>(null)
  const [listKind, setListKind] = useState<'followers' | 'following' | null>(null)
  // Facebook-style profile sections: Posts | Photos | Videos.
  const [tab, setTab] = useState<'posts' | 'photos' | 'videos'>('posts')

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

  const { data: posts, isLoading: postsLoading } = useQuery({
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

  // Private accounts hide their media tabs from non-followers too (the
  // posts tab already does this; RLS is the backstop either way).
  const contentLocked = !!profile && profile.is_private && !isOwn && !relation?.following

  // Photos / Videos tabs: this person's post media, newest first. The
  // !inner join on posts scopes rows to their own non-group posts, the
  // same set the Posts tab shows. Only fetched when the tab is opened.
  const { data: photos, isLoading: photosLoading } = useQuery({
    queryKey: ['profile-photos', profile?.id],
    enabled: !!profile && tab === 'photos' && !contentLocked,
    queryFn: async () => {
      const { data, error } = await supabase.from('post_media')
        .select('id, post_id, url, created_at, post:posts!inner(author_id, group_id)')
        .eq('post.author_id', profile!.id)
        .is('post.group_id', null)
        .eq('media_type', 'image')
        .order('created_at', { ascending: false })
        .limit(60)
      if (error) throw error
      return (data ?? []) as unknown as ProfileMediaItem[]
    },
  })

  const { data: videos, isLoading: videosLoading } = useQuery({
    queryKey: ['profile-videos', profile?.id],
    enabled: !!profile && tab === 'videos' && !contentLocked,
    queryFn: async () => {
      const { data, error } = await supabase.from('post_media')
        .select('id, post_id, url, created_at, post:posts!inner(author_id, group_id)')
        .eq('post.author_id', profile!.id)
        .is('post.group_id', null)
        .eq('media_type', 'video')
        .order('created_at', { ascending: false })
        .limit(30)
      if (error) throw error
      return (data ?? []) as unknown as ProfileMediaItem[]
    },
  })

  const followMutation = useMutation({
    mutationFn: async () => {
      if (!user || !profile) return
      if (relation?.following) {
        const { error } = await supabase.from('follows').delete().eq('follower_id', user.id).eq('following_id', profile.id)
        if (error) throw error
      } else if (relation?.requested) {
        const { error } = await supabase.from('follow_requests').delete().eq('requester_id', user.id).eq('target_id', profile.id)
        if (error) throw error
      } else if (profile.is_private) {
        // Remove any earlier request row first (e.g. a declined one) — the
        // (requester, target) primary key would otherwise reject the insert
        // and re-requesting after a decline would silently fail.
        await supabase.from('follow_requests').delete().eq('requester_id', user.id).eq('target_id', profile.id)
        const { error } = await supabase.from('follow_requests').insert({ requester_id: user.id, target_id: profile.id })
        if (error) throw error
      } else {
        const { error } = await supabase.from('follows').insert({ follower_id: user.id, following_id: profile.id })
        if (error) throw error
      }
    },
    onMutate: () => setFollowError(null),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['relation'] })
      void queryClient.invalidateQueries({ queryKey: ['profile', username] })
    },
    onError: (err: Error) => setFollowError(err.message),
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

  if (isLoading) return (
    <div className="mx-auto max-w-2xl space-y-4" aria-label="Loading profile">
      <ProfileHeaderSkeleton />
      <PostCardSkeleton />
    </div>
  )
  if (!profile) {
    return (
      <div className="card mx-auto max-w-2xl p-8 text-center">
        <p className="text-lg font-semibold">This profile doesn't exist.</p>
        <Link to="/" className="btn-brand mt-4">Back home</Link>
      </div>
    )
  }

  const hideCounts = (profile.focus_mode || profile.hide_follow_counts) && !isOwn

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <section className="card overflow-hidden" aria-label="Profile header">
        <div className="h-36 w-full bg-brand-gradient sm:h-44">
          {profile.cover_url && <img src={profile.cover_url} alt="" decoding="async" className="img-fade h-full w-full object-cover" />}
        </div>
        <div className="p-4 sm:p-5">
          <div className="-mt-14 mb-3 flex items-end justify-between sm:-mt-16">
            <Avatar profile={profile} size="xl" ring />
            <div className="flex gap-2 pb-1">
              {isOwn && (
                <>
                  <Link
                    to="/notifications"
                    className="btn-ghost border border-zinc-300 !px-3 dark:border-zinc-700 md:hidden"
                    aria-label="Notifications"
                  >
                    <Bell className="h-4 w-4" />
                  </Link>
                  <Link
                    to="/settings"
                    className="btn-ghost border border-zinc-300 !px-3 dark:border-zinc-700 md:hidden"
                    aria-label="Settings"
                  >
                    <SettingsIcon className="h-4 w-4" />
                  </Link>
                </>
              )}
              <button
                type="button"
                className="btn-ghost border border-zinc-300 !px-3 dark:border-zinc-700"
                onClick={() => void shareCard()}
                aria-label={copied ? 'Profile link copied' : 'Share profile'}
                title={copied ? 'Copied!' : 'Share profile'}
              >
                {copied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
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
                <button type="button" className="btn-brand !px-3 !py-1.5 text-xs" onClick={() => setEditing(!editing)}>
                  <Pencil className="h-3.5 w-3.5" /> Edit profile
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-brand !px-4 !py-2 text-sm"
                  onClick={() => { if (!requireAuth()) return; followMutation.mutate() }}
                >
                  {relation?.following ? 'Following' : relation?.requested ? 'Requested' : 'Follow'}
                </button>
              )}
            </div>
          </div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold">
            {profile.display_name}
            <VerifiedBadge profile={profile} className="h-6 w-6" />
            {profile.is_private && <ShieldCheck className="h-5 w-5 text-zinc-400" aria-label="Private account" />}
          </h1>
          {followError && <p role="alert" className="mt-2 text-sm text-red-500">{followError}</p>}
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
            {hideCounts ? (
              <>
                <span><strong>·</strong> followers</span>
                <span><strong>·</strong> following</span>
              </>
            ) : (
              <>
                <button type="button" className="hover:underline" onClick={() => setListKind('followers')} aria-label={`View all ${profile.followers_count} followers`}>
                  <strong>{profile.followers_count}</strong> followers
                </button>
                <button type="button" className="hover:underline" onClick={() => setListKind('following')} aria-label={`View the ${profile.following_count} accounts followed`}>
                  <strong>{profile.following_count}</strong> following
                </button>
              </>
            )}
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

      {listKind && !hideCounts && (
        <FollowListModal profile={profile} kind={listKind} onClose={() => setListKind(null)} />
      )}

      {/* Facebook-style profile tabs */}
      <div className="flex gap-1 border-b border-zinc-200 dark:border-zinc-800" role="tablist" aria-label="Profile sections">
        {([
          { key: 'posts', label: 'Posts', icon: Newspaper },
          { key: 'photos', label: 'Photos', icon: Images },
          { key: 'videos', label: 'Videos', icon: Clapperboard },
        ] as const).map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm transition ${
              tab === key
                ? 'border-brand-pink font-semibold text-zinc-900 dark:text-white'
                : 'border-transparent font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      {tab === 'posts' && (
        <>
          {postsLoading && <PostCardSkeleton />}
          {posts?.map((post) => <PostCard key={post.id} post={post} />)}
          {posts?.length === 0 && (
            profile.is_private && !isOwn && !relation?.following ? (
              <EmptyState
                icon={Lock}
                title="This account is private"
                subtitle="Follow to see their posts."
              />
            ) : isOwn ? (
              <EmptyState
                icon={Camera}
                title="You haven't posted yet"
                subtitle="Share your first vibe from the home feed — it will show up here."
                action={<Link to="/" className="btn-brand">Share your vibe</Link>}
              />
            ) : (
              <EmptyState
                icon={Camera}
                title={`${profile.display_name} hasn't posted yet`}
                subtitle="When they share something, it will appear here."
              />
            )
          )}
        </>
      )}

      {tab === 'photos' && (
        contentLocked ? (
          <EmptyState
            icon={Lock}
            title="This account is private"
            subtitle="Follow to see their photos."
          />
        ) : photosLoading ? (
          <div className="grid grid-cols-3 gap-1.5" aria-label="Loading photos">
            {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton aspect-square !rounded-xl" aria-hidden />)}
          </div>
        ) : photos?.length === 0 ? (
          <EmptyState
            icon={Images}
            title="No photos yet"
            subtitle={isOwn
              ? 'Photos from your posts will appear here.'
              : `Photos from ${profile.display_name}'s posts will appear here.`}
          />
        ) : (
          <section className="card p-2" aria-label="Photos">
            <div className="grid grid-cols-3 gap-1.5">
              {photos?.map((ph) => (
                <Link
                  key={ph.id}
                  to={`/?post=${ph.post_id}`}
                  className="block aspect-square overflow-hidden rounded-xl"
                  aria-label="Open the post with this photo"
                >
                  <img src={ph.url} alt="" loading="lazy" decoding="async" className="img-fade h-full w-full bg-zinc-200/70 object-cover transition hover:opacity-90 dark:bg-zinc-800" />
                </Link>
              ))}
            </div>
          </section>
        )
      )}

      {tab === 'videos' && (
        contentLocked ? (
          <EmptyState
            icon={Lock}
            title="This account is private"
            subtitle="Follow to see their videos."
          />
        ) : videosLoading ? (
          <div className="grid grid-cols-2 gap-1.5" aria-label="Loading videos">
            {[0, 1].map((i) => <div key={i} className="skeleton aspect-video !rounded-xl" aria-hidden />)}
          </div>
        ) : videos?.length === 0 ? (
          <EmptyState
            icon={Clapperboard}
            title="No videos yet"
            subtitle={isOwn
              ? 'Videos from your posts will appear here.'
              : `Videos from ${profile.display_name}'s posts will appear here.`}
          />
        ) : (
          <section className="card p-2" aria-label="Videos">
            <div className="grid grid-cols-2 gap-1.5">
              {videos?.map((v) => (
                <Link
                  key={v.id}
                  to={`/?post=${v.post_id}`}
                  className="relative block aspect-video overflow-hidden rounded-xl bg-black"
                  aria-label="Open the post with this video"
                >
                  <video src={v.url} preload="metadata" muted playsInline className="h-full w-full object-cover" />
                  <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-[11px] font-semibold text-white">
                    <Play className="h-3 w-3 fill-white" /> Video
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )
      )}
    </div>
  )
}

function EditProfileForm({ profile, onDone }: { profile: ProfileType; onDone: () => void }) {
  const { user, refreshProfile } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [username, setUsername] = useState(profile.username)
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
    setError(null)
    const nextUsername = username.trim().toLowerCase()
    const usernameChanged = nextUsername !== profile.username
    if (usernameChanged) {
      if (nextUsername.length < 3 || nextUsername.length > 24) {
        setError('Your username must be 3–24 characters long.')
        return
      }
      if (!/^[a-z0-9_.]+$/.test(nextUsername)) {
        setError('Usernames can only use lowercase letters, numbers, underscores and dots.')
        return
      }
      setBusy(true)
      const { data: taken, error: checkErr } = await supabase
        .from('profiles').select('id').eq('username', nextUsername).neq('id', user.id).maybeSingle()
      if (checkErr) {
        setBusy(false)
        setError('Could not check that username just now — please try again.')
        return
      }
      if (taken) {
        setBusy(false)
        setError(`@${nextUsername} is already taken — try a different username.`)
        return
      }
    }
    setBusy(true)
    const { error: err } = await supabase.from('profiles').update({
      ...(usernameChanged ? { username: nextUsername } : {}),
      display_name: displayName.trim(),
      bio: bio.trim(),
      website: website.trim() || null,
      location: location.trim() || null,
      is_private: isPrivate,
    }).eq('id', user.id)
    setBusy(false)
    if (err) {
      // 23505 = unique violation: someone claimed the name between check and save.
      if ((err as { code?: string }).code === '23505') {
        setError(`@${nextUsername} is already taken — try a different username.`)
      } else {
        setError(err.message)
      }
      return
    }
    if (usernameChanged) {
      await refreshProfile()
      void queryClient.invalidateQueries({ queryKey: ['profile'] })
      onDone()
      navigate(`/profile/${nextUsername}`, { replace: true })
    } else {
      onDone()
    }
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
        <label className="mb-1 block text-sm font-medium" htmlFor="ep-username">Username</label>
        <div className="flex items-center gap-1.5">
          <span className="text-sm text-zinc-500">@</span>
          <input
            id="ep-username"
            className="input flex-1"
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ''))}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={24}
            aria-describedby="ep-username-hint"
          />
        </div>
        <p id="ep-username-hint" className="mt-1 text-xs text-zinc-500">
          3–24 characters: lowercase letters, numbers, underscores and dots. Changing it also changes your profile link.
        </p>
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

/**
 * Followers / Following list (Facebook/TikTok style): opened by tapping the
 * counts on the profile header. Only rendered when the counts are visible —
 * if the owner hides their counts (hide_follow_counts / Focus Mode) other
 * viewers never get this far, so the lists can't leak through here; the
 * owner always sees their own lists.
 */
function FollowListModal({
  profile,
  kind,
  onClose,
}: {
  profile: ProfileType
  kind: 'followers' | 'following'
  onClose: () => void
}) {
  const { user } = useAuth()
  const navigate = useNavigate()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const { data: people, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['follow-list', kind, profile.id],
    // Always refetch when the modal opens: previously a failed or stale
    // cached result rendered the exact same "No followers yet." text as a
    // genuinely empty list, which is what made the list look "broken" on
    // other people's profiles. Errors now surface with a Retry button.
    refetchOnMount: 'always',
    queryFn: async () => {
      // Two-step fetch (ids from `follows`, then the profiles) so the row
      // order stays "most recent follow first" without relying on an
      // embedded-join ordering.
      const idColumn = kind === 'followers' ? 'follower_id' : 'following_id'
      const matchColumn = kind === 'followers' ? 'following_id' : 'follower_id'
      const { data: rows, error } = await supabase.from('follows')
        .select(`${idColumn}, created_at`)
        .eq(matchColumn, profile.id)
        .order('created_at', { ascending: false })
        .limit(200)
      if (error) throw error
      const ids = ((rows ?? []) as unknown as Record<string, string>[]).map((r) => r[idColumn])
      if (ids.length === 0) return [] as ProfileType[]
      const { data: profiles, error: pErr } = await supabase.from('profiles').select('*').in('id', ids)
      if (pErr) throw pErr
      const byId = new Map(((profiles ?? []) as unknown as ProfileType[]).map((p) => [p.id, p]))
      return ids.map((id) => byId.get(id)).filter((p): p is ProfileType => !!p)
    },
  })

  // The signed-in viewer's relationship to each listed person, so every row
  // can show the right Follow / Following / Requested button state.
  const { data: myRelations } = useQuery({
    queryKey: ['follow-list-relations', user?.id, kind, profile.id, (people ?? []).map((p) => p.id).join(',')],
    enabled: !!user && !!people && people.length > 0,
    queryFn: async () => {
      const ids = people!.map((p) => p.id)
      const [{ data: follows }, { data: requests }] = await Promise.all([
        supabase.from('follows').select('following_id').eq('follower_id', user!.id).in('following_id', ids),
        supabase.from('follow_requests').select('target_id').eq('requester_id', user!.id).eq('status', 'pending').in('target_id', ids),
      ])
      return {
        following: new Set((follows ?? []).map((r) => r.following_id)),
        requested: new Set((requests ?? []).map((r) => r.target_id)),
      }
    },
  })

  const title = kind === 'followers' ? 'Followers' : 'Following'

  return (
    <div
      className="overlay-fade fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} of ${profile.display_name}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="card modal-pop w-full max-w-md overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <h2 className="font-bold">{title}</h2>
          <button type="button" className="btn-ghost !px-2" onClick={onClose} aria-label="Close list">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {isLoading ? (
            <div className="space-y-3 p-4" aria-label="Loading">
              {[0, 1, 2].map((i) => <RowSkeleton key={i} />)}
            </div>
          ) : isError ? (
            <div className="p-8 text-center">
              <p role="alert" className="text-sm text-red-500">
                Could not load this list{error instanceof Error ? `: ${error.message}` : ''}.
              </p>
              <button type="button" className="btn-brand mt-3 !px-4 !py-1.5 text-sm" onClick={() => void refetch()}>
                Retry
              </button>
            </div>
          ) : !people || people.length === 0 ? (
            <p className="p-8 text-center text-sm text-zinc-500">
              {kind === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}
            </p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {people.map((person) => (
                <li key={person.id} className="flex items-center gap-3 px-4 py-3">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    onClick={() => { onClose(); navigate(`/profile/${person.username}`) }}
                  >
                    <Avatar profile={person} size="md" />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 font-semibold">
                        <span className="truncate">{person.display_name}</span>
                        <VerifiedBadge profile={person} className="h-4 w-4" />
                      </span>
                      <span className="block truncate text-sm text-zinc-500">@{person.username}</span>
                    </span>
                  </button>
                  {user?.id !== person.id && (
                    <RowFollowButton
                      target={person}
                      following={!!myRelations?.following.has(person.id)}
                      requested={!!myRelations?.requested.has(person.id)}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

/** The Follow button inside a followers/following list row. Mirrors the
 *  profile header's follow logic exactly, including the private-account
 *  follow-request flow. */
function RowFollowButton({
  target,
  following,
  requested,
}: {
  target: ProfileType
  following: boolean
  requested: boolean
}) {
  const { user } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: async () => {
      if (!user) return
      if (following) {
        const { error: err } = await supabase.from('follows').delete().eq('follower_id', user.id).eq('following_id', target.id)
        if (err) throw err
      } else if (requested) {
        const { error: err } = await supabase.from('follow_requests').delete().eq('requester_id', user.id).eq('target_id', target.id)
        if (err) throw err
      } else if (target.is_private) {
        // Same re-request guard as the profile header: clear any declined
        // request row first so the insert can't collide with the PK.
        await supabase.from('follow_requests').delete().eq('requester_id', user.id).eq('target_id', target.id)
        const { error: err } = await supabase.from('follow_requests').insert({ requester_id: user.id, target_id: target.id })
        if (err) throw err
      } else {
        const { error: err } = await supabase.from('follows').insert({ follower_id: user.id, following_id: target.id })
        if (err) throw err
      }
    },
    onMutate: () => setError(null),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['follow-list-relations'] })
      void queryClient.invalidateQueries({ queryKey: ['follow-list'] })
      void queryClient.invalidateQueries({ queryKey: ['relation'] })
      void queryClient.invalidateQueries({ queryKey: ['profile'] })
    },
    onError: (err: Error) => setError(err.message),
  })

  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        disabled={mutation.isPending}
        className={following || requested
          ? 'btn-ghost border border-zinc-300 !px-3 !py-1.5 text-xs dark:border-zinc-700'
          : 'btn-brand !px-3 !py-1.5 text-xs'}
        onClick={() => { if (!requireAuth()) return; mutation.mutate() }}
      >
        {following ? 'Following' : requested ? 'Requested' : 'Follow'}
      </button>
      {error && <span role="alert" className="max-w-[10rem] text-right text-[11px] text-red-500">{error}</span>}
    </span>
  )
}
