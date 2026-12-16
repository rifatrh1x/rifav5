import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Bell, Briefcase, CalendarDays, Check, Clapperboard, Download, GraduationCap, Heart, Images, Link2, MapPin, Newspaper, Pencil, Phone, Play, Plus, RefreshCw, Repeat2, Settings as SettingsIcon, Share2, Sparkles, Video, X } from 'lucide-react'
import { compressImage, supabase, uploadToBucket } from '../lib/supabase'
import { downloadProfileCard } from '../lib/profileCard'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { POST_SELECT, type Badge, type PostWithAuthor, type Profile as ProfileType, type Story } from '../types/database'
import Avatar from '../components/Avatar'
import VerifiedBadge from '../components/VerifiedBadge'
import PostCard, { PostCardSkeleton } from '../components/PostCard'
import EmptyState from '../components/EmptyState'
import { ProfileHeaderSkeleton, RowSkeleton } from '../components/Skeletons'
import { Camera, Flag, Lock } from 'lucide-react'
import ReportDialog from '../components/ReportDialog'
import { useConfirm } from '../components/ConfirmDialog'
import StoryHighlights from '../components/StoryHighlights'
import StoryViewer from '../components/StoryViewer'
import MoodNote from '../components/MoodNote'
import { blockUser, unblockUser, useBlockedIds } from '../lib/moderation'
import { useCall } from '../context/CallContext'
import { peerFromProfile } from '../lib/calls'

/** One row of the Photos / Videos tabs: a media item plus its post id
 *  (tapping opens that post, pinned on top of the feed — the app's
 *  existing post-permalink pattern, /?post=<id>). */
interface ProfileMediaItem {
  id: string
  post_id: string
  url: string
  created_at: string
}

/** FB/IG-style compact counts: 999, 1.2K, 3.4M (full number stays in
 *  the aria-labels so screen readers still hear the real count). */
function formatCount(n: number): string {
  if (!Number.isFinite(n) || n < 1000) return String(Math.max(0, n ?? 0))
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}K`
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

/** A profile website typed without a scheme ("example.com") used to
 *  become a broken relative link inside Rifav; send it out properly. */
function websiteHref(website: string): string {
  return /^https?:\/\//i.test(website) ? website : `https://${website}`
}

/**
 * Error state for a profile tab. A failed Posts/Photos/Videos/Reposts
 * query used to render a completely blank area (data undefined, so the
 * list mapped nothing and the empty check never matched) — now every tab
 * says what happened and offers a retry.
 */
function TabError({ label, error, retrying, onRetry }: {
  label: string
  error: unknown
  retrying: boolean
  onRetry: () => void
}) {
  return (
    <div className="card p-6 text-center" role="alert">
      <p className="font-medium">Couldn't load {label}.</p>
      {error instanceof Error && (
        <p className="mx-auto mt-1 max-w-sm break-words text-sm text-zinc-500">{error.message}</p>
      )}
      <button type="button" className="btn-brand mt-3" disabled={retrying} onClick={onRetry}>
        <RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} />
        {retrying ? 'Trying again…' : 'Try again'}
      </button>
    </div>
  )
}

/** One Photos-tab tile; a dead image URL falls back to a labelled tile
 *  (still tappable through to its post) instead of a broken-image icon. */
function ProfilePhotoTile({ item }: { item: ProfileMediaItem }) {
  const [failed, setFailed] = useState(false)
  return (
    <Link
      to={`/?post=${item.post_id}`}
      className="block aspect-square overflow-hidden rounded-xl"
      aria-label="Open the post with this photo"
    >
      {failed ? (
        <span className="flex h-full w-full flex-col items-center justify-center gap-1 bg-brand-gradient-soft px-1 text-center text-[11px] font-medium text-zinc-500">
          <Images className="h-5 w-5" aria-hidden /> Photo unavailable
        </span>
      ) : (
        <img
          src={item.url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="img-fade h-full w-full bg-zinc-200/70 object-cover transition hover:opacity-90 dark:bg-zinc-800"
        />
      )}
    </Link>
  )
}

/** One Videos-tab tile, same dead-media fallback as the photo tile. */
function ProfileVideoTile({ item }: { item: ProfileMediaItem }) {
  const [failed, setFailed] = useState(false)
  return (
    <Link
      to={`/?post=${item.post_id}`}
      className="relative block aspect-video overflow-hidden rounded-xl bg-black"
      aria-label="Open the post with this video"
    >
      {failed ? (
        <span className="flex h-full w-full flex-col items-center justify-center gap-1 bg-brand-gradient-soft px-1 text-center text-[11px] font-medium text-zinc-500">
          <Clapperboard className="h-5 w-5" aria-hidden /> Video unavailable
        </span>
      ) : (
        <>
          <video
            src={item.url}
            preload="metadata"
            muted
            playsInline
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
          <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-[11px] font-semibold text-white">
            <Play className="h-3 w-3 fill-white" /> Video
          </span>
        </>
      )}
    </Link>
  )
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
  const [tab, setTab] = useState<'posts' | 'photos' | 'videos' | 'reposts'>('posts')
  const tabsRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  // Dec 10: own-story viewer + highlights.
  const [viewing, setViewing] = useState<Story | null>(null)
  const [showReport, setShowReport] = useState(false)
  const [blockError, setBlockError] = useState<string | null>(null)
  const [blockBusy, setBlockBusy] = useState(false)
  const blockedIds = useBlockedIds()
  // URL of a cover image that failed to load (dead file): hide it so the
  // brand gradient shows instead of a broken-image icon. Keyed by URL so
  // uploading a new cover is not hidden by the old one's failure.
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null)
  const { startCall, phase: callPhase } = useCall()
  const { ask, confirmDialog } = useConfirm()
  const [shareError, setShareError] = useState<string | null>(null)

  // Navigating profile -> profile reuses this component: without a
  // reset, the previous person's tab, follower list, story viewer and
  // error banners carried over onto the next profile.
  useEffect(() => {
    setEditing(false); setCopied(false); setFollowError(null); setListKind(null)
    setTab('posts'); setViewing(null); setShowReport(false)
    setBlockError(null); setShareError(null); setFailedCoverUrl(null)
  }, [username])

  const { data: profile, isLoading, isError: profileError, error: profileErr, refetch: refetchProfile, isFetching: profileFetching } = useQuery({
    queryKey: ['profile', username],
    enabled: !!username,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*').eq('username', username!).single()
      if (error) throw error
      return data as unknown as ProfileType
    },
  })

  const isOwn = !!user && !!profile && user.id === profile.id

  const { data: relation, isLoading: relationLoading, isError: relationError, refetch: refetchRelation } = useQuery({
    queryKey: ['relation', user?.id, profile?.id],
    enabled: !!user && !!profile && !isOwn,
    queryFn: async () => {
      const [{ data: follow, error: followErr }, { data: request, error: requestErr }] = await Promise.all([
        supabase.from('follows').select('follower_id').eq('follower_id', user!.id).eq('following_id', profile!.id).maybeSingle(),
        supabase.from('follow_requests').select('status').eq('requester_id', user!.id).eq('target_id', profile!.id).eq('status', 'pending').maybeSingle(),
      ])
      // Was ignored: a failed check showed "Follow" to an existing
      // follower (and locked a private profile they could view).
      if (followErr) throw followErr
      if (requestErr) throw requestErr
      return { following: !!follow, requested: !!request }
    },
  })

  // Locked profile (is_private): non-followers see name/photo/bio only.
  // While the follow relation is still loading we don't flash the lock at
  // an approved follower; guests are locked straight away.
  const relationPending = !!user && !isOwn && relationLoading
  const contentLocked = !!profile && profile.is_private && !isOwn && !relationPending && !relation?.following

  const { data: posts, isLoading: postsLoading, isError: postsError, error: postsErr, refetch: refetchPosts, isFetching: postsFetching } = useQuery({
    queryKey: ['profile-posts', profile?.id],
    enabled: !!profile && !contentLocked && !relationPending,
    queryFn: async () => {
      // Original posts only — reposts live in their own Reposts tab and
      // never appear as separate (near-empty) posts here.
      const { data, error } = await supabase.from('posts').select(POST_SELECT)
        .eq('author_id', profile!.id).is('group_id', null).neq('kind', 'repost')
        .lte('published_at', new Date().toISOString())
        .order('published_at', { ascending: false }).limit(30)
      if (error) throw error
      return ((data ?? []) as unknown as PostWithAuthor[]).filter((p) => p.kind !== 'repost')
    },
  })

  // Reposts tab: the original posts this person reposted, newest repost
  // first, each carrying "Reposted by <this person>" attribution.
  const { data: reposts, isLoading: repostsLoading, isError: repostsError, error: repostsErr, refetch: refetchReposts, isFetching: repostsFetching } = useQuery({
    queryKey: ['profile-reposts', profile?.id],
    enabled: !!profile && tab === 'reposts' && !contentLocked && !relationPending,
    queryFn: async () => {
      const { data: rows, error: rowsError } = await supabase.from('posts')
        .select('original_post_id, created_at')
        .eq('author_id', profile!.id).eq('kind', 'repost')
        .not('original_post_id', 'is', null)
        .order('created_at', { ascending: false }).limit(30)
      // Was ignored: a failed repost lookup rendered as "No reposts yet".
      if (rowsError) throw rowsError
      const ids = ((rows ?? []) as { original_post_id: string }[]).map((r) => r.original_post_id)
      if (ids.length === 0) return [] as PostWithAuthor[]
      const { data, error } = await supabase.from('posts').select(POST_SELECT).in('id', ids)
      if (error) throw error
      const byId = new Map(((data ?? []) as unknown as PostWithAuthor[]).map((p) => [p.id, p]))
      return ids
        .map((id) => byId.get(id))
        .filter((p): p is PostWithAuthor => !!p && p.kind !== 'repost')
        .map((p) => ({
          ...p,
          reposted_by: [{ id: profile!.id, display_name: profile!.display_name, username: profile!.username }],
        }))
    },
  })


  const { data: badges } = useQuery({
    queryKey: ['profile-badges', profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      const { data, error } = await supabase.from('user_badges')
        .select('badge:badges(*)').eq('user_id', profile!.id)
      if (error) throw error
      return ((data ?? []) as unknown as { badge: Badge }[]).map((r) => r.badge)
    },
  })

  // Own active story (Vibe) — powers the ring + tap-to-view on my avatar.
  const { data: ownStories } = useQuery({
    queryKey: ['own-story', profile?.id],
    enabled: !!profile && isOwn,
    queryFn: async () => {
      const { data, error } = await supabase.from('stories').select('*')
        .eq('author_id', profile!.id).gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: true }).limit(50)
      if (error) throw error
      return (data ?? []) as unknown as Story[]
    },
  })
  const ownStory = ownStories?.[0] ?? null

  // Someone else's active story: ring + tap-to-view on their avatar,
  // exactly like my own. Not fetched for locked/blocked profiles.
  const viewerBlockedEarly = !!profile && !isOwn && blockedIds.has(profile.id)
  const { data: otherStories } = useQuery({
    queryKey: ['profile-stories', profile?.id],
    enabled: !!profile && !isOwn && !contentLocked && !relationPending && !viewerBlockedEarly,
    queryFn: async () => {
      const { data, error } = await supabase.from('stories').select('*')
        .eq('author_id', profile!.id).gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: true }).limit(50)
      if (error) throw error
      return (data ?? []) as unknown as Story[]
    },
  })
  const profileStories = isOwn
    ? ownStories
    : (contentLocked || viewerBlockedEarly ? undefined : otherStories)
  const firstStory = profileStories?.[0] ?? null

  // Photos / Videos tabs: this person's post media, newest first. The
  // !inner join on posts scopes rows to their own non-group posts, the
  // same set the Posts tab shows. Only fetched when the tab is opened.
  const { data: photos, isLoading: photosLoading, isError: photosError, error: photosErr, refetch: refetchPhotos, isFetching: photosFetching } = useQuery({
    queryKey: ['profile-photos', profile?.id],
    enabled: !!profile && tab === 'photos' && !contentLocked && !relationPending,
    queryFn: async () => {
      const { data, error } = await supabase.from('post_media')
        .select('id, post_id, url, created_at, post:posts!inner(author_id, group_id, kind, published_at)')
        .eq('post.author_id', profile!.id)
        .is('post.group_id', null)
        .neq('post.kind', 'repost')
        .lte('post.published_at', new Date().toISOString())
        .eq('media_type', 'image')
        .order('created_at', { ascending: false })
        .limit(60)
      if (error) throw error
      return (data ?? []) as unknown as ProfileMediaItem[]
    },
  })

  const { data: videos, isLoading: videosLoading, isError: videosError, error: videosErr, refetch: refetchVideos, isFetching: videosFetching } = useQuery({
    queryKey: ['profile-videos', profile?.id],
    enabled: !!profile && tab === 'videos' && !contentLocked && !relationPending,
    queryFn: async () => {
      const { data, error } = await supabase.from('post_media')
        .select('id, post_id, url, created_at, post:posts!inner(author_id, group_id, kind, published_at)')
        .eq('post.author_id', profile!.id)
        .is('post.group_id', null)
        .neq('post.kind', 'repost')
        .lte('post.published_at', new Date().toISOString())
        .eq('media_type', 'video')
        .order('created_at', { ascending: false })
        .limit(30)
      if (error) throw error
      return (data ?? []) as unknown as ProfileMediaItem[]
    },
  })

  const followMutation = useMutation({
    retry: false,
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
      void queryClient.invalidateQueries({ queryKey: ['followed-ids'] })
      void queryClient.invalidateQueries({ queryKey: ['feed'] })
      void queryClient.invalidateQueries({ queryKey: ['suggestions'] })
      void queryClient.invalidateQueries({ queryKey: ['new-user-suggestions'] })
    },
    onError: (err: Error) => setFollowError(err.message),
  })

  async function shareCard() {
    const url = `${window.location.origin}/profile/${profile!.username}`
    setShareError(null)
    try {
      if (navigator.share) await navigator.share({ title: `${profile!.display_name} on Rifav`, url })
      else {
        await navigator.clipboard.writeText(url)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }
    } catch (err) {
      // Cancelled share sheet is not an error; a denied clipboard is,
      // and must not show the "copied" check.
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setShareError('Could not copy the profile link.')
      }
    }
  }

  async function downloadCard() {
    setShareError(null)
    try {
      await downloadProfileCard(profile!)
    } catch {
      setShareError('Could not create the profile card image. Please try again.')
    }
  }

  if (isLoading) return (
    <div className="mx-auto max-w-2xl space-y-4" aria-label="Loading profile">
      <ProfileHeaderSkeleton />
      <PostCardSkeleton />
    </div>
  )
  if (!profile) {
    // PGRST116 = .single() found no row: the profile really doesn't
    // exist. Anything else is a load failure and gets a retry instead of
    // wrongly telling the visitor the person isn't on Rifav.
    const notFound = (profileErr as { code?: string } | null)?.code === 'PGRST116'
    if (profileError && !notFound) {
      return (
        <div className="mx-auto max-w-2xl">
          <TabError label="this profile" error={profileErr} retrying={profileFetching} onRetry={() => void refetchProfile()} />
        </div>
      )
    }
    return (
      <div className="card mx-auto max-w-2xl p-6 text-center sm:p-8">
        <p className="text-lg font-semibold">This profile doesn't exist.</p>
        <Link to="/" className="btn-brand mt-4">Back home</Link>
      </div>
    )
  }

  const hideCounts = (profile.focus_mode || profile.hide_follow_counts) && !isOwn
  const viewerBlocked = !isOwn && blockedIds.has(profile.id)

  return (
    <div className="mx-auto w-full max-w-2xl space-y-2.5">
      <section className="card overflow-hidden" aria-label="Profile header">
        <div className="h-[5.5rem] w-full bg-brand-gradient sm:h-28">
          {profile.cover_url && failedCoverUrl !== profile.cover_url && (
            <img
              src={profile.cover_url}
              alt=""
              decoding="async"
              onError={() => setFailedCoverUrl(profile.cover_url)}
              className="img-fade h-full w-full object-cover"
            />
          )}
        </div>
        <div className="p-3 sm:p-4">
          <div className="-mt-10 mb-1.5 flex flex-wrap items-end gap-2 sm:-mt-12">
            {isOwn ? (
              <span className="relative shrink-0">
                <button
                  type="button"
                  aria-label={ownStory ? 'View your story' : 'Add a story'}
                  onClick={() => ownStory
                    ? setViewing(ownStory)
                    : navigate('/?story=1')}
                >
                  <Avatar key={profile.avatar_url ?? 'no-avatar'} profile={profile} size="profile" ring={!!ownStory} />
                </button>
                <button
                  type="button"
                  aria-label="Add a story (Vibe)"
                  title="Add a story"
                  className="absolute -bottom-0.5 -right-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-brand-gradient text-white shadow-soft dark:border-zinc-950"
                  onClick={() => navigate('/?story=1')}
                >
                  <Plus className="h-4 w-4" />
                </button>
              </span>
            ) : firstStory ? (
              <button type="button" aria-label={`View ${profile.display_name}'s story`}
                onClick={() => setViewing(firstStory)}>
                <Avatar key={profile.avatar_url ?? 'no-avatar'} profile={profile} size="profile" ring />
              </button>
            ) : (
              <Avatar key={profile.avatar_url ?? 'no-avatar'} profile={profile} size="profile" />
            )}
            <div className="ml-auto flex min-w-0 flex-wrap justify-end gap-1.5 pb-0.5">
              {isOwn && (
                <>
                  <Link
                    to="/notifications"
                    className="btn-ghost border border-zinc-300 !min-h-9 !px-2.5 dark:border-zinc-700 md:hidden"
                    aria-label="Notifications"
                  >
                    <Bell className="h-4 w-4" />
                  </Link>
                  <Link
                    to="/settings"
                    className="btn-ghost border border-zinc-300 !min-h-9 !px-2.5 dark:border-zinc-700 md:hidden"
                    aria-label="Settings"
                  >
                    <SettingsIcon className="h-4 w-4" />
                  </Link>
                </>
              )}
              <button
                type="button"
                className="btn-ghost border border-zinc-300 !min-h-9 !px-2.5 dark:border-zinc-700"
                onClick={() => void shareCard()}
                aria-label={copied ? 'Profile link copied' : 'Share profile'}
                title={copied ? 'Copied!' : 'Share profile'}
              >
                {copied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                className="btn-ghost border border-zinc-300 !min-h-9 !px-2.5 dark:border-zinc-700"
                onClick={() => void downloadCard()}
                aria-label="Download profile card as a PNG image"
              >
                <Download className="h-4 w-4" /> <span className="hidden sm:inline">Download card</span>
              </button>
              {isOwn ? (
                <button
                  type="button"
                  className="btn-brand !min-h-9 !px-3 !py-1.5 text-xs"
                  disabled={editing}
                  onClick={() => setEditing(true)}
                >
                  <Pencil className="h-3.5 w-3.5" /> {editing ? 'Editing…' : 'Edit profile'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn-brand !px-4 !py-2 text-sm"
                    disabled={followMutation.isPending || relationLoading || relationError}
                    onClick={() => { if (!requireAuth() || followMutation.isPending) return; followMutation.mutate() }}
                  >
                    {relation?.following ? 'Following' : relation?.requested ? 'Requested' : profile.is_private ? 'Request to follow' : 'Follow'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost border border-zinc-300 !px-3 text-sm dark:border-zinc-700"
                    aria-label={`Voice call ${profile.display_name}`}
                    title="Voice call"
                    disabled={callPhase !== 'idle' || blockedIds.has(profile.id)}
                    onClick={() => { if (!requireAuth()) return; void startCall(peerFromProfile(profile), 'voice') }}
                  >
                    <Phone className="h-4 w-4" /> Call
                  </button>
                  <button
                    type="button"
                    className="btn-ghost border border-zinc-300 !px-3 text-sm dark:border-zinc-700"
                    aria-label={`Video call ${profile.display_name}`}
                    title="Video call"
                    disabled={callPhase !== 'idle' || blockedIds.has(profile.id)}
                    onClick={() => { if (!requireAuth()) return; void startCall(peerFromProfile(profile), 'video') }}
                  >
                    <Video className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="btn-ghost border border-zinc-300 !px-3 text-sm text-red-500 dark:border-zinc-700"
                    aria-label={blockedIds.has(profile.id) ? `Unblock ${profile.display_name}` : `Block ${profile.display_name}`}
                    disabled={blockBusy}
                    onClick={async () => {
                      if (!requireAuth() || !user || blockBusy) return
                      if (!blockedIds.has(profile.id) && !(await ask({
                        title: `Block ${profile.display_name}?`,
                        message: 'Their posts will be hidden from you.',
                        confirmLabel: 'Block', danger: true,
                      }))) return
                      setBlockBusy(true)
                      try {
                      const err = blockedIds.has(profile.id)
                        ? await unblockUser(user.id, profile.id)
                        : await blockUser(user.id, profile.id)
                      if (err) { setBlockError(err); return }
                      setBlockError(null)
                      void queryClient.invalidateQueries({ queryKey: ['blocked-ids'] })
                      void queryClient.invalidateQueries({ queryKey: ['blocked'] })
                      void queryClient.invalidateQueries({ queryKey: ['relation'] })
                      } finally { setBlockBusy(false) }
                    }}
                  >
                    <Ban className="h-4 w-4" /> {blockedIds.has(profile.id) ? 'Unblock' : 'Block'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost border border-zinc-300 !px-3 text-sm text-red-500 dark:border-zinc-700"
                    aria-label={`Report ${profile.display_name}`}
                    onClick={() => { if (!requireAuth()) return; setShowReport(true) }}
                  >
                    <Flag className="h-4 w-4" /> Report
                  </button>
                </>
              )}
            </div>
          </div>
          <h1 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xl font-extrabold leading-tight sm:text-2xl">
            <span className="min-w-0 break-words">{profile.display_name}</span>
            <VerifiedBadge profile={profile} className="h-6 w-6 shrink-0" />
            {profile.is_private && (
              <span className="flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-500 dark:bg-zinc-800" title="Profile locked — only approved followers can see posts, photos and videos">
                <Lock className="h-3.5 w-3.5" aria-hidden /> Profile locked
              </span>
            )}
          </h1>
          {followError && <p role="alert" className="mt-2 text-sm text-red-500">{followError}</p>}
          {shareError && <p role="alert" className="mt-2 text-sm text-red-500">{shareError}</p>}
          {relationError && !isOwn && (
            <p role="alert" className="mt-2 text-sm text-red-500">
              Couldn't check whether you follow {profile.display_name}.{' '}
              <button type="button" className="font-semibold underline" onClick={() => void refetchRelation()}>Retry</button>
            </p>
          )}
          {blockError && <p role="alert" className="mt-2 text-sm text-red-500">Could not update block: {blockError}</p>}
          {!isOwn && blockedIds.has(profile.id) && (
            <p className="mt-2 rounded-2xl bg-red-100 px-4 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-200">You blocked this user. Their posts are hidden from you. Tap Unblock to undo.</p>
          )}
          <p className="break-all text-sm text-zinc-500">@{profile.username}</p>
          {isOwn && profile.is_private && (
            <p className="mt-2 flex flex-wrap items-center gap-2 rounded-2xl bg-zinc-100 px-3.5 py-2.5 text-sm dark:bg-zinc-800">
              <Lock className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">Your profile is locked — only approved followers can see your posts, photos, videos and follower lists.</span>
              <Link to="/settings" className="font-semibold text-brand-violet hover:underline">Manage</Link>
            </p>
          )}
          {!viewerBlocked && !contentLocked && <MoodNote profileId={profile.id} isOwn={isOwn} />}
          {profile.bio && <p className="mt-2 whitespace-pre-wrap break-words">{profile.bio}</p>}
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-zinc-500">
            {profile.location && <span className="flex min-w-0 items-center gap-1"><MapPin className="h-4 w-4 shrink-0" /><span className="break-words">{profile.location}</span></span>}
            {profile.website && (
              <a className="flex min-w-0 items-center gap-1 text-brand-violet hover:underline" href={websiteHref(profile.website)} target="_blank" rel="noreferrer">
                <Link2 className="h-4 w-4 shrink-0" /><span className="break-all">{profile.website.replace(/^https?:\/\//, '')}</span>
              </a>
            )}
            <span className="flex items-center gap-1">
              <CalendarDays className="h-4 w-4" />
              Joined {new Date(profile.created_at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            </span>
          </div>
          {!contentLocked && (profile.relationship_status || profile.work_experience || profile.education || profile.hobbies) && (
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-zinc-600 dark:text-zinc-300">
              {profile.relationship_status && (
                <p className="flex items-center gap-2"><Heart className="h-4 w-4 shrink-0 text-brand-pink" />{profile.relationship_status}</p>
              )}
              {profile.work_experience && (
                <p className="flex items-center gap-2"><Briefcase className="h-4 w-4 shrink-0 text-brand-violet" />{profile.work_experience}</p>
              )}
              {profile.education && (
                <p className="flex items-center gap-2"><GraduationCap className="h-4 w-4 shrink-0 text-brand-orange" />{profile.education}</p>
              )}
              {profile.hobbies && (
                <p className="flex items-center gap-2"><Sparkles className="h-4 w-4 shrink-0 text-amber-500" />{profile.hobbies}</p>
              )}
            </div>
          )}
          <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <button
              type="button"
              className="hover:underline"
              aria-label={`View all ${profile.posts_count} posts`}
              onClick={() => {
                setTab('posts')
                requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
              }}
            >
              <strong>{formatCount(profile.posts_count)}</strong> posts
            </button>
            {hideCounts ? (
              <>
                <span><strong>·</strong> followers</span>
                <span><strong>·</strong> following</span>
              </>
            ) : contentLocked ? (
              <>
                <span title="Follow to see who follows this profile"><strong>{formatCount(profile.followers_count)}</strong> followers</span>
                <span title="Follow to see who this profile follows"><strong>{formatCount(profile.following_count)}</strong> following</span>
              </>
            ) : (
              <>
                <button type="button" className="hover:underline" onClick={() => setListKind('followers')} aria-label={`View all ${profile.followers_count} followers`}>
                  <strong>{formatCount(profile.followers_count)}</strong> followers
                </button>
                <button type="button" className="hover:underline" onClick={() => setListKind('following')} aria-label={`View the ${profile.following_count} accounts followed`}>
                  <strong>{formatCount(profile.following_count)}</strong> following
                </button>
              </>
            )}
          </div>
          {!contentLocked && !viewerBlocked && badges && badges.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Badges">
              {badges.map((b) => (
                <span key={b.id} title={b.description} className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium dark:bg-zinc-800">
                  {b.icon} {b.name}
                </span>
              ))}
            </div>
          )}
          {!contentLocked && !viewerBlocked && <StoryHighlights profileId={profile.id} isOwn={isOwn} />}
        </div>
        {editing && isOwn && <EditProfileForm profile={profile} onCancel={() => setEditing(false)} onDone={() => { setEditing(false); void refreshProfile(); void queryClient.invalidateQueries({ queryKey: ['profile', username] }) }} />}
      </section>

      {showReport && (
        <ReportDialog target={{ reportedUserId: profile.id }} label={`@${profile.username}`} onClose={() => setShowReport(false)} />
      )}
      {listKind && !hideCounts && !contentLocked && (
        <FollowListModal profile={profile} kind={listKind} onClose={() => setListKind(null)} />
      )}

      {/* Facebook-style profile tabs */}
      <div ref={tabsRef} className="flex scroll-mt-16 gap-1 border-b border-zinc-200 dark:border-zinc-800" role="tablist" aria-label="Profile sections">
        {([
          { key: 'posts', label: 'Posts', icon: Newspaper },
          { key: 'photos', label: 'Photos', icon: Images },
          { key: 'videos', label: 'Videos', icon: Clapperboard },
          { key: 'reposts', label: 'Reposts', icon: Repeat2 },
        ] as const).map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px flex min-w-0 flex-1 items-center justify-center gap-1 border-b-2 px-1 py-2.5 text-[13px] transition sm:gap-1.5 sm:px-2 sm:text-sm ${
              tab === key
                ? 'border-brand-pink font-semibold text-zinc-900 dark:text-white'
                : 'border-transparent font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            <Icon className="hidden h-4 w-4 shrink-0 min-[380px]:block" /> <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {viewerBlocked ? (
        <EmptyState icon={Ban} title="You blocked this user" subtitle="Their posts, photos, videos and reposts are hidden. Unblock them above to see their profile again." />
      ) : tab === 'posts' && (
        contentLocked ? (
          <EmptyState
            icon={Lock}
            title="This profile is locked"
            subtitle={`Only approved followers can see ${profile.display_name}'s posts, photos and videos. Send a follow request and they can approve you.`}
          />
        ) : relationPending || postsLoading ? (
          <PostCardSkeleton />
        ) : postsError ? (
          <TabError label="these posts" error={postsErr} retrying={postsFetching} onRetry={() => void refetchPosts()} />
        ) : (
        <>
          {posts?.map((post) => <PostCard key={post.id} post={post} />)}
          {(!posts || posts.length === 0) && (
            isOwn ? (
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
        )
      )}

      {!viewerBlocked && tab === 'photos' && (
        contentLocked ? (
          <EmptyState
            icon={Lock}
            title="This account is private"
            subtitle="Follow to see their photos."
          />
        ) : relationPending || photosLoading ? (
          <div className="grid grid-cols-3 gap-1.5" aria-label="Loading photos">
            {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton aspect-square !rounded-xl" aria-hidden />)}
          </div>
        ) : photosError ? (
          <TabError label="these photos" error={photosErr} retrying={photosFetching} onRetry={() => void refetchPhotos()} />
        ) : !photos || photos.length === 0 ? (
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
              {photos?.map((ph) => <ProfilePhotoTile key={ph.id} item={ph} />)}
            </div>
          </section>
        )
      )}

      {!viewerBlocked && tab === 'videos' && (
        contentLocked ? (
          <EmptyState
            icon={Lock}
            title="This account is private"
            subtitle="Follow to see their videos."
          />
        ) : relationPending || videosLoading ? (
          <div className="grid grid-cols-2 gap-1.5" aria-label="Loading videos">
            {[0, 1].map((i) => <div key={i} className="skeleton aspect-video !rounded-xl" aria-hidden />)}
          </div>
        ) : videosError ? (
          <TabError label="these videos" error={videosErr} retrying={videosFetching} onRetry={() => void refetchVideos()} />
        ) : !videos || videos.length === 0 ? (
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
              {videos?.map((v) => <ProfileVideoTile key={v.id} item={v} />)}
            </div>
          </section>
        )
      )}

      {!viewerBlocked && tab === 'reposts' && (
        contentLocked ? (
          <EmptyState
            icon={Lock}
            title="This profile is locked"
            subtitle="Only approved followers can see what they reposted. Send a follow request to ask."
          />
        ) : relationPending || repostsLoading ? (
          <PostCardSkeleton />
        ) : repostsError ? (
          <TabError label="these reposts" error={repostsErr} retrying={repostsFetching} onRetry={() => void refetchReposts()} />
        ) : !reposts || reposts.length === 0 ? (
          <EmptyState
            icon={Repeat2}
            title="No reposts yet"
            subtitle={isOwn
              ? 'Posts you repost will appear here — reposting adds your name to the original post instead of creating a separate post.'
              : `${profile.display_name} hasn't reposted anything yet.`}
          />
        ) : (
          <>{reposts?.map((post) => <PostCard key={post.id} post={post} />)}</>
        )
      )}

      {viewing && (
        <StoryViewer story={viewing} stories={profileStories} author={profile} onClose={() => setViewing(null)} />
      )}
      {confirmDialog}
    </div>
  )
}

function EditProfileForm({ profile, onDone, onCancel }: { profile: ProfileType; onDone: () => void; onCancel: () => void }) {
  const { user, refreshProfile } = useAuth()
  const { ask, confirmDialog } = useConfirm()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [username, setUsername] = useState(profile.username)
  const [displayName, setDisplayName] = useState(profile.display_name)
  const [bio, setBio] = useState(profile.bio)
  const [website, setWebsite] = useState(profile.website ?? '')
  const [location, setLocation] = useState(profile.location ?? '')
  const [isPrivate, setIsPrivate] = useState(profile.is_private)
  // Dec 10 Facebook-style fields.
  const [relationship, setRelationship] = useState(profile.relationship_status ?? '')
  const [work, setWork] = useState(profile.work_experience ?? '')
  const [education, setEducation] = useState(profile.education ?? '')
  const [hobbies, setHobbies] = useState(profile.hobbies ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // Live previews of the just-uploaded images. The form itself stays
  // mounted across an upload (see uploadImage), so every unsaved text
  // edit below survives changing the avatar or cover.
  const [avatarUrl, setAvatarUrl] = useState(profile.avatar_url)
  const [coverUrl, setCoverUrl] = useState(profile.cover_url)
  const [failedCoverPreview, setFailedCoverPreview] = useState<string | null>(null)
  const [uploading, setUploading] = useState<'avatar' | 'cover' | null>(null)

  const dirty =
    username !== profile.username ||
    displayName !== profile.display_name ||
    bio !== profile.bio ||
    website !== (profile.website ?? '') ||
    location !== (profile.location ?? '') ||
    isPrivate !== profile.is_private ||
    relationship !== (profile.relationship_status ?? '') ||
    work !== (profile.work_experience ?? '') ||
    education !== (profile.education ?? '') ||
    hobbies !== (profile.hobbies ?? '')

  async function uploadImage(file: File, bucket: 'avatars' | 'covers', field: 'avatar_url' | 'cover_url') {
    if (!user || uploading) return
    setUploading(field === 'avatar_url' ? 'avatar' : 'cover')
    setError(null)
    try {
      const prepared = await compressImage(file)
      const { url } = await uploadToBucket(bucket, user.id, prepared, 'jpg')
      const { error: updateErr } = await supabase.from('profiles').update({ [field]: url }).eq('id', user.id)
      if (updateErr) throw updateErr
      if (field === 'avatar_url') setAvatarUrl(url)
      else setCoverUrl(url)
      // Refresh the header/auth copies in place. Deliberately NOT
      // onDone(): that closed the form and threw away every unsaved
      // edit typed before picking the image. The form state above is
      // untouched, so the edits are still here to save.
      await refreshProfile()
      void queryClient.invalidateQueries({ queryKey: ['profile'] })
      setNotice(
        field === 'avatar_url'
          ? 'Profile photo updated. Your other edits below are still here — tap Save changes when you are ready.'
          : 'Cover photo updated. Your other edits below are still here — tap Save changes when you are ready.',
      )
    } catch (err) {
      setError(err instanceof Error ? `Could not upload that image: ${err.message}` : 'Could not upload that image. Please try again.')
    } finally {
      setUploading(null)
    }
  }

  async function removeImage(field: 'avatar_url' | 'cover_url') {
    if (!user || uploading || busy) return
    if (!(await ask({
      title: field === 'avatar_url' ? 'Remove your profile photo?' : 'Remove your cover photo?',
      confirmLabel: 'Remove', danger: true,
    }))) return
    setUploading(field === 'avatar_url' ? 'avatar' : 'cover')
    setError(null)
    try {
      const { error: updateErr } = await supabase.from('profiles').update({ [field]: null }).eq('id', user.id)
      if (updateErr) throw updateErr
      if (field === 'avatar_url') setAvatarUrl(null)
      else setCoverUrl(null)
      await refreshProfile()
      void queryClient.invalidateQueries({ queryKey: ['profile'] })
      setNotice(
        field === 'avatar_url'
          ? 'Profile photo removed. Your other edits below are still here — tap Save changes when you are ready.'
          : 'Cover photo removed. Your other edits below are still here — tap Save changes when you are ready.',
      )
    } catch (err) {
      setError(err instanceof Error ? `Could not remove that photo: ${err.message}` : 'Could not remove that photo. Please try again.')
    } finally {
      setUploading(null)
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!user || busy || uploading) return
    setError(null)
    if (!displayName.trim()) {
      setError('Your display name cannot be empty.')
      return
    }
    const websiteTrimmed = website.trim()
    if (websiteTrimmed && (/\s/.test(websiteTrimmed) || /^(javascript|data|vbscript):/i.test(websiteTrimmed) || !websiteTrimmed.includes('.'))) {
      setError('That website does not look right — use something like example.com or https://example.com.')
      return
    }
    const nextUsername = username.trim().toLowerCase()
    const usernameChanged = nextUsername !== profile.username
    if (usernameChanged) {
      if (nextUsername.length < 3 || nextUsername.length > 24) {
        setError('Your username must be 3–24 characters long.')
        return
      }
      if (!/^[a-z0-9_.]+$/.test(nextUsername) || nextUsername.startsWith('.') || nextUsername.endsWith('.') || nextUsername.includes('..')) {
        setError('Usernames can only use lowercase letters, numbers, underscores and dots, and cannot start, end or double up dots.')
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
    setNotice(null)
    const base = {
      ...(usernameChanged ? { username: nextUsername } : {}),
      display_name: displayName.trim(),
      bio: bio.trim(),
      website: website.trim() ? websiteHref(website.trim()) : null,
      location: location.trim() || null,
      is_private: isPrivate,
    }
    let { error: err } = await supabase.from('profiles').update({
      ...base,
      relationship_status: relationship || null,
      work_experience: work.trim() || null,
      education: education.trim() || null,
      hobbies: hobbies.trim() || null,
    }).eq('id', user.id)
    if (err && ((err as { code?: string }).code === 'PGRST204' || (err as { code?: string }).code === '42703')) {
      // New columns not there yet (update-dec10.sql not run): save the
      // rest and tell the user plainly instead of failing the whole save.
      const retry = await supabase.from('profiles').update(base).eq('id', user.id)
      err = retry.error
      if (!err) {
        setBusy(false)
        setNotice('Saved. Relationship, work, education and hobbies will start saving once the Dec 10 database update runs.')
        await refreshProfile()
        void queryClient.invalidateQueries({ queryKey: ['profile'] })
        return
      }
    }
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
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Avatar key={avatarUrl ?? 'no-avatar'} profile={{ ...profile, avatar_url: avatarUrl }} size="lg" />
        <span className="h-16 w-28 shrink-0 overflow-hidden rounded-2xl bg-brand-gradient" aria-hidden>
          {coverUrl && failedCoverPreview !== coverUrl && (
            <img
              src={coverUrl}
              alt=""
              decoding="async"
              onError={() => setFailedCoverPreview(coverUrl)}
              className="h-full w-full object-cover"
            />
          )}
        </span>
        <div className="flex min-w-0 flex-wrap gap-2">
          <label className={`btn-ghost border border-zinc-300 dark:border-zinc-700 ${uploading || busy ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
            {uploading === 'avatar' ? 'Uploading…' : 'Change avatar'}
            <input
              type="file"
              accept="image/*"
              hidden
              disabled={!!uploading || busy}
              onChange={(e) => {
                const f = e.target.files?.[0]
                // Reset so picking the same file again still fires.
                e.target.value = ''
                if (f) void uploadImage(f, 'avatars', 'avatar_url')
              }}
            />
          </label>
          <label className={`btn-ghost border border-zinc-300 dark:border-zinc-700 ${uploading || busy ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
            {uploading === 'cover' ? 'Uploading…' : 'Change cover'}
            <input
              type="file"
              accept="image/*"
              hidden
              disabled={!!uploading || busy}
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void uploadImage(f, 'covers', 'cover_url')
              }}
            />
          </label>
          {avatarUrl && (
            <button type="button" disabled={!!uploading || busy} onClick={() => void removeImage('avatar_url')}
              className="btn-ghost border border-zinc-300 text-red-500 disabled:opacity-60 dark:border-zinc-700">
              Remove avatar
            </button>
          )}
          {coverUrl && (
            <button type="button" disabled={!!uploading || busy} onClick={() => void removeImage('cover_url')}
              className="btn-ghost border border-zinc-300 text-red-500 disabled:opacity-60 dark:border-zinc-700">
              Remove cover
            </button>
          )}
        </div>
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="ep-username">Username</label>
        <div className="flex items-center gap-1.5">
          <span className="text-sm text-zinc-500">@</span>
          <input
            id="ep-username"
            className="input min-w-0 flex-1"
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
        <input id="ep-name" className="input" maxLength={50} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="ep-bio">Bio</label>
        <textarea id="ep-bio" className="input" rows={3} maxLength={160} value={bio} onChange={(e) => setBio(e.target.value)} aria-describedby="ep-bio-count" />
        <p id="ep-bio-count" className="mt-1 text-right text-xs text-zinc-500">{bio.length}/160</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="ep-web">Website</label>
          <input id="ep-web" className="input" maxLength={200} inputMode="url" autoCapitalize="none" spellCheck={false} value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://…" />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="ep-loc">Location</label>
          <input id="ep-loc" className="input" maxLength={100} value={location} onChange={(e) => setLocation(e.target.value)} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="ep-rel">Relationship status</label>
          <select id="ep-rel" className="input" value={relationship} onChange={(e) => setRelationship(e.target.value)}>
            <option value="">Not shown</option>
            {['Single', 'In a relationship', 'Engaged', 'Married', "It's complicated"].map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="ep-work">Work</label>
          <input id="ep-work" className="input" maxLength={120} placeholder="e.g. Shop owner at RIFOI"
            value={work} onChange={(e) => setWork(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="ep-edu">Education</label>
          <input id="ep-edu" className="input" maxLength={120} placeholder="e.g. Studied at Dhaka College"
            value={education} onChange={(e) => setEducation(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="ep-hobbies">Hobbies</label>
          <input id="ep-hobbies" className="input" maxLength={160} placeholder="e.g. Football, music, travel"
            value={hobbies} onChange={(e) => setHobbies(e.target.value)} />
        </div>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-pink-500" />
        <span>
          <strong className="flex items-center gap-1.5"><Lock className="h-4 w-4" aria-hidden /> Lock profile</strong>
          <span className="text-zinc-500">
            Only approved followers can see my posts, photos, videos and follower lists. Everyone else sees
            just my name, photo and bio, and new followers must request first.
          </span>
        </span>
      </label>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {notice && <p role="status" className="rounded-2xl bg-brand-gradient-soft px-3 py-2 text-sm">{notice}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="btn-brand" disabled={busy || !!uploading}>
          {busy ? 'Saving…' : uploading ? 'Uploading image…' : 'Save changes'}
        </button>
        <button
          type="button"
          className="btn-ghost border border-zinc-300 dark:border-zinc-700"
          disabled={busy || !!uploading}
          onClick={async () => {
            if (dirty && !(await ask({
              title: 'Discard your unsaved profile changes?',
              confirmLabel: 'Discard', danger: true,
            }))) return
            onCancel()
          }}
        >
          Cancel
        </button>
        {dirty && <span className="text-xs text-zinc-500">Unsaved changes</span>}
      </div>
      {confirmDialog}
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
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
    }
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
  const { data: myRelations, isError: myRelationsError, refetch: refetchMyRelations } = useQuery({
    queryKey: ['follow-list-relations', user?.id, kind, profile.id, (people ?? []).map((p) => p.id).join(',')],
    enabled: !!user && !!people && people.length > 0,
    queryFn: async () => {
      const ids = people!.map((p) => p.id)
      const [{ data: follows, error: followsError }, { data: requests, error: requestsError }] = await Promise.all([
        supabase.from('follows').select('following_id').eq('follower_id', user!.id).in('following_id', ids),
        supabase.from('follow_requests').select('target_id').eq('requester_id', user!.id).eq('status', 'pending').in('target_id', ids),
      ])
      if (followsError) throw followsError
      if (requestsError) throw requestsError
      return {
        following: new Set((follows ?? []).map((r) => r.following_id)),
        requested: new Set((requests ?? []).map((r) => r.target_id)),
      }
    },
  })

  const title = kind === 'followers' ? 'Followers' : 'Following'

  // Portal to body: rendered in place it sat inside the profile page
  // (page-enter transform / card containment can clip a fixed sheet).
  // No .card class on the sheet for the same reason.
  return createPortal(
    <div
      className="overlay-fade fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} of ${profile.display_name}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="modal-pop w-full min-w-0 max-w-[min(28rem,100vw)] overflow-hidden rounded-3xl border border-zinc-200/80 bg-white p-0 shadow-soft dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <h2 className="font-bold">{title}</h2>
          <button type="button" className="btn-ghost !px-2" onClick={onClose} aria-label="Close list">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="max-h-[60dvh] overflow-y-auto overscroll-contain">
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
                  {user?.id !== person.id && myRelationsError ? (
                    <button type="button" className="shrink-0 text-sm font-semibold text-brand-pink"
                      onClick={() => void refetchMyRelations()}>Retry</button>
                  ) : user?.id !== person.id && (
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
    </div>,
    document.body,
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
    retry: false,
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
        onClick={() => { if (!requireAuth() || mutation.isPending) return; mutation.mutate() }}
      >
        {following ? 'Following' : requested ? 'Requested' : target.is_private ? 'Request' : 'Follow'}
      </button>
      {error && <span role="alert" className="max-w-[10rem] text-right text-[11px] text-red-500">{error}</span>}
    </span>
  )
}

