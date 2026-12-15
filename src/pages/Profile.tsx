import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Bell, Briefcase, CalendarDays, Check, Clapperboard, Download, GraduationCap, Heart, Images, Link2, MapPin, Newspaper, Pencil, Phone, Play, Plus, Repeat2, Settings as SettingsIcon, Share2, Sparkles, Trash2, Video, X } from 'lucide-react'
import { compressImage, supabase, uploadToBucket } from '../lib/supabase'
import { downloadProfileCard } from '../lib/profileCard'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { POST_SELECT, type Badge, type PostWithAuthor, type Profile as ProfileType, type Story, type StoryHighlight } from '../types/database'
import Avatar from '../components/Avatar'
import VerifiedBadge from '../components/VerifiedBadge'
import PostCard, { PostCardSkeleton } from '../components/PostCard'
import EmptyState from '../components/EmptyState'
import { ProfileHeaderSkeleton, RowSkeleton } from '../components/Skeletons'
import { Camera, Flag, Lock } from 'lucide-react'
import ReportDialog from '../components/ReportDialog'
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
  const [viewing, setViewing] = useState<{ title: string; media_url: string | null; text_content: string | null; background: string | null; highlightId?: string } | null>(null)
  const [showHighlightPicker, setShowHighlightPicker] = useState(false)
  const [showReport, setShowReport] = useState(false)
  const [blockError, setBlockError] = useState<string | null>(null)
  const [blockBusy, setBlockBusy] = useState(false)
  const blockedIds = useBlockedIds()
  const { startCall, phase: callPhase } = useCall()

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

  const { data: relation, isLoading: relationLoading } = useQuery({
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

  // Locked profile (is_private): non-followers see name/photo/bio only.
  // While the follow relation is still loading we don't flash the lock at
  // an approved follower; guests are locked straight away.
  const relationPending = !!user && !isOwn && relationLoading
  const contentLocked = !!profile && profile.is_private && !isOwn && !relationPending && !relation?.following

  const { data: posts, isLoading: postsLoading } = useQuery({
    queryKey: ['profile-posts', profile?.id],
    enabled: !!profile && !contentLocked && !relationPending,
    queryFn: async () => {
      // Original posts only — reposts live in their own Reposts tab and
      // never appear as separate (near-empty) posts here.
      const { data, error } = await supabase.from('posts').select(POST_SELECT)
        .eq('author_id', profile!.id).is('group_id', null).neq('kind', 'repost')
        .order('published_at', { ascending: false }).limit(30)
      if (error) throw error
      return ((data ?? []) as unknown as PostWithAuthor[]).filter((p) => p.kind !== 'repost')
    },
  })

  // Reposts tab: the original posts this person reposted, newest repost
  // first, each carrying "Reposted by <this person>" attribution.
  const { data: reposts, isLoading: repostsLoading } = useQuery({
    queryKey: ['profile-reposts', profile?.id],
    enabled: !!profile && tab === 'reposts' && !contentLocked && !relationPending,
    queryFn: async () => {
      const { data: rows } = await supabase.from('posts')
        .select('original_post_id, created_at')
        .eq('author_id', profile!.id).eq('kind', 'repost')
        .not('original_post_id', 'is', null)
        .order('created_at', { ascending: false }).limit(30)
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

  // Own active story (Vibe) — powers the ring + tap-to-view on my avatar.
  const { data: ownStory } = useQuery({
    queryKey: ['own-story', profile?.id],
    enabled: !!profile && isOwn,
    queryFn: async () => {
      const { data } = await supabase.from('stories').select('*')
        .eq('author_id', profile!.id).gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      return (data as unknown as Story | null) ?? null
    },
  })

  // Story highlights (table added by update-dec10.sql; empty until then).
  const { data: highlights } = useQuery({
    queryKey: ['story-highlights', profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      const { data, error } = await supabase.from('story_highlights').select('*')
        .eq('owner_id', profile!.id).order('created_at', { ascending: true }).limit(30)
      if (error) return [] as StoryHighlight[]
      return (data ?? []) as unknown as StoryHighlight[]
    },
  })

  // Photos / Videos tabs: this person's post media, newest first. The
  // !inner join on posts scopes rows to their own non-group posts, the
  // same set the Posts tab shows. Only fetched when the tab is opened.
  const { data: photos, isLoading: photosLoading } = useQuery({
    queryKey: ['profile-photos', profile?.id],
    enabled: !!profile && tab === 'photos' && !contentLocked && !relationPending,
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
    enabled: !!profile && tab === 'videos' && !contentLocked && !relationPending,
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
    <div className="mx-auto w-full max-w-2xl space-y-3">
      <section className="card overflow-hidden" aria-label="Profile header">
        <div className="h-32 w-full bg-brand-gradient sm:h-44">
          {profile.cover_url && <img src={profile.cover_url} alt="" decoding="async" className="img-fade h-full w-full object-cover" />}
        </div>
        <div className="p-3.5 sm:p-5">
          <div className="-mt-14 mb-2.5 flex items-end justify-between sm:-mt-16">
            {isOwn ? (
              <span className="relative shrink-0">
                <button
                  type="button"
                  aria-label={ownStory ? 'View your story' : 'Add a story'}
                  onClick={() => ownStory
                    ? setViewing({ title: 'Your story', media_url: ownStory.media_url, text_content: ownStory.text_content, background: ownStory.background })
                    : navigate('/?story=1')}
                >
                  <Avatar profile={profile} size="xl" ring={!!ownStory} />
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
            ) : (
              <Avatar profile={profile} size="xl" ring />
            )}
            <div className="flex flex-wrap justify-end gap-2 pb-1">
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
                <>
                  <button
                    type="button"
                    className="btn-brand !px-4 !py-2 text-sm"
                    disabled={followMutation.isPending}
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
                      if (!blockedIds.has(profile.id) && !window.confirm(`Block ${profile.display_name}? Their posts will be hidden from you.`)) return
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
          <h1 className="flex items-center gap-2 text-2xl font-extrabold">
            {profile.display_name}
            <VerifiedBadge profile={profile} className="h-6 w-6" />
            {profile.is_private && (
              <span className="flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-500 dark:bg-zinc-800" title="Profile locked — only approved followers can see posts, photos and videos">
                <Lock className="h-3.5 w-3.5" aria-hidden /> Profile locked
              </span>
            )}
          </h1>
          {followError && <p role="alert" className="mt-2 text-sm text-red-500">{followError}</p>}
          {blockError && <p role="alert" className="mt-2 text-sm text-red-500">Could not update block: {blockError}</p>}
          {!isOwn && blockedIds.has(profile.id) && (
            <p className="mt-2 rounded-2xl bg-red-100 px-4 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-200">You blocked this user. Their posts are hidden from you. Tap Unblock to undo.</p>
          )}
          <p className="text-zinc-500">@{profile.username}</p>
          {isOwn && profile.is_private && (
            <p className="mt-2 flex flex-wrap items-center gap-2 rounded-2xl bg-zinc-100 px-3.5 py-2.5 text-sm dark:bg-zinc-800">
              <Lock className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">Your profile is locked — only approved followers can see your posts, photos, videos and follower lists.</span>
              <Link to="/settings" className="font-semibold text-brand-violet hover:underline">Manage</Link>
            </p>
          )}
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
          {!contentLocked && (profile.relationship_status || profile.work_experience || profile.education || profile.hobbies) && (
            <div className="mt-2 space-y-1 text-sm text-zinc-600 dark:text-zinc-300">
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
          <div className="mt-3 flex gap-6 text-sm">
            <button
              type="button"
              className="hover:underline"
              aria-label={`View all ${profile.posts_count} posts`}
              onClick={() => {
                setTab('posts')
                requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
              }}
            >
              <strong>{profile.posts_count}</strong> posts
            </button>
            {hideCounts ? (
              <>
                <span><strong>·</strong> followers</span>
                <span><strong>·</strong> following</span>
              </>
            ) : contentLocked ? (
              <>
                <span title="Follow to see who follows this profile"><strong>{profile.followers_count}</strong> followers</span>
                <span title="Follow to see who this profile follows"><strong>{profile.following_count}</strong> following</span>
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
          {!contentLocked && badges && badges.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2" aria-label="Badges">
              {badges.map((b) => (
                <span key={b.id} title={b.description} className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium dark:bg-zinc-800">
                  {b.icon} {b.name}
                </span>
              ))}
            </div>
          )}
          {!contentLocked && (isOwn || (highlights && highlights.length > 0)) && (
            <div className="mt-3 flex gap-4 overflow-x-auto pb-1" aria-label="Story highlights">
              {isOwn && (
                <button type="button" className="flex w-16 shrink-0 flex-col items-center gap-1"
                  onClick={() => setShowHighlightPicker(true)} aria-label="New story highlight">
                  <span className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-dashed border-zinc-300 text-zinc-500 dark:border-zinc-700">
                    <Plus className="h-5 w-5" />
                  </span>
                  <span className="w-16 truncate text-center text-[11px] text-zinc-500">New</span>
                </button>
              )}
              {highlights?.map((h) => (
                <button key={h.id} type="button" className="flex w-16 shrink-0 flex-col items-center gap-1"
                  aria-label={`Highlight: ${h.title}`}
                  onClick={() => setViewing({ title: h.title, media_url: h.media_url, text_content: h.text_content, background: h.background, highlightId: h.id })}>
                  {h.media_url ? (
                    <img src={h.media_url} alt="" loading="lazy" className="img-fade h-14 w-14 rounded-full object-cover ring-2 ring-brand-pink ring-offset-2 ring-offset-white dark:ring-offset-zinc-950" />
                  ) : (
                    <span className="flex h-14 w-14 items-center justify-center rounded-full text-lg ring-2 ring-brand-pink ring-offset-2 ring-offset-white dark:ring-offset-zinc-950"
                      style={{ background: h.background ?? 'linear-gradient(135deg,#7c3aed,#ec4899,#f97316)' }}>
                      ✨
                    </span>
                  )}
                  <span className="w-16 truncate text-center text-[11px] font-medium">{h.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {editing && isOwn && <EditProfileForm profile={profile} onDone={() => { setEditing(false); void refreshProfile(); void queryClient.invalidateQueries({ queryKey: ['profile', username] }) }} />}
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
            className={`-mb-px flex flex-1 items-center justify-center gap-1.5 border-b-2 px-2 py-2.5 text-sm transition ${
              tab === key
                ? 'border-brand-pink font-semibold text-zinc-900 dark:text-white'
                : 'border-transparent font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      {tab === 'posts' && !isOwn && blockedIds.has(profile.id) ? (
        <EmptyState icon={Ban} title="You blocked this user" subtitle="Their posts are hidden. Unblock them above to see their posts again." />
      ) : tab === 'posts' && (
        contentLocked ? (
          <EmptyState
            icon={Lock}
            title="This profile is locked"
            subtitle={`Only approved followers can see ${profile.display_name}'s posts, photos and videos. Send a follow request and they can approve you.`}
          />
        ) : relationPending || postsLoading ? (
          <PostCardSkeleton />
        ) : (
        <>
          {posts?.map((post) => <PostCard key={post.id} post={post} />)}
          {posts?.length === 0 && (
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

      {tab === 'reposts' && (
        contentLocked ? (
          <EmptyState
            icon={Lock}
            title="This profile is locked"
            subtitle="Only approved followers can see what they reposted. Send a follow request to ask."
          />
        ) : relationPending || repostsLoading ? (
          <PostCardSkeleton />
        ) : reposts?.length === 0 ? (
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
        <StoryViewer
          title={viewing.title}
          mediaUrl={viewing.media_url}
          textContent={viewing.text_content}
          background={viewing.background}
          canDelete={isOwn && !!viewing.highlightId}
          onDelete={async () => {
            if (!viewing.highlightId) return
            await supabase.from('story_highlights').delete().eq('id', viewing.highlightId)
            setViewing(null)
            void queryClient.invalidateQueries({ queryKey: ['story-highlights', profile.id] })
          }}
          onClose={() => setViewing(null)}
        />
      )}
      {showHighlightPicker && isOwn && (
        <HighlightPicker
          ownerId={profile.id}
          onClose={() => setShowHighlightPicker(false)}
          onCreated={() => {
            setShowHighlightPicker(false)
            void queryClient.invalidateQueries({ queryKey: ['story-highlights', profile.id] })
          }}
        />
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
  // Dec 10 Facebook-style fields.
  const [relationship, setRelationship] = useState(profile.relationship_status ?? '')
  const [work, setWork] = useState(profile.work_experience ?? '')
  const [education, setEducation] = useState(profile.education ?? '')
  const [hobbies, setHobbies] = useState(profile.hobbies ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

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
    setNotice(null)
    const base = {
      ...(usernameChanged ? { username: nextUsername } : {}),
      display_name: displayName.trim(),
      bio: bio.trim(),
      website: website.trim() || null,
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
      <div className="card modal-pop w-full min-w-0 max-w-[min(28rem,100vw)] overflow-hidden p-0">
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
        {following ? 'Following' : requested ? 'Requested' : 'Follow'}
      </button>
      {error && <span role="alert" className="max-w-[10rem] text-right text-[11px] text-red-500">{error}</span>}
    </span>
  )
}

/** Full-screen viewer for my story / a highlight (Dec 10). */
function StoryViewer({
  title,
  mediaUrl,
  textContent,
  background,
  canDelete,
  onDelete,
  onClose,
}: {
  title: string
  mediaUrl: string | null
  textContent: string | null
  background: string | null
  canDelete: boolean
  onDelete: () => void
  onClose: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-hidden tabIndex={-1} className="absolute inset-0 cursor-default" onClick={onClose} />
      <div
        className="modal-pop relative flex aspect-[9/16] max-h-[85vh] w-full min-w-0 max-w-[min(24rem,100vw)] flex-col overflow-hidden rounded-3xl shadow-soft"
        style={{ background: background ?? 'linear-gradient(135deg,#7c3aed,#ec4899,#f97316)' }}
      >
        {mediaUrl && <img src={mediaUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />}
        <div className="relative flex items-center justify-between p-3 text-white">
          <p className="font-semibold drop-shadow">{title}</p>
          <span className="flex gap-1">
            {canDelete && (
              <button type="button" aria-label="Delete this highlight" className="rounded-full bg-black/30 p-2"
                onClick={onDelete}>
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button type="button" aria-label="Close" className="rounded-full bg-black/30 p-2" onClick={onClose}>
              <X className="h-4 w-4" />
            </button>
          </span>
        </div>
        {textContent && (
          <p className="relative mt-auto p-5 text-center text-xl font-bold text-white drop-shadow">{textContent}</p>
        )}
      </div>
    </div>
  )
}

/** Create a highlight from one of my past stories (Dec 10). */
function HighlightPicker({
  ownerId,
  onClose,
  onCreated,
}: {
  ownerId: string
  onClose: () => void
  onCreated: () => void
}) {
  const [title, setTitle] = useState('')
  const [selected, setSelected] = useState<Story | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data: pastStories, isLoading } = useQuery({
    queryKey: ['my-past-stories', ownerId],
    queryFn: async () => {
      // Own stories stay visible to me after expiry (RLS), so highlights
      // can be made from old Vibes too.
      const { data, error: err } = await supabase.from('stories').select('*')
        .eq('author_id', ownerId).order('created_at', { ascending: false }).limit(30)
      if (err) throw err
      return (data ?? []) as unknown as Story[]
    },
  })

  async function create() {
    if (!selected || !title.trim() || busy) return
    setBusy(true)
    setError(null)
    const { error: err } = await supabase.from('story_highlights').insert({
      owner_id: ownerId,
      title: title.trim().slice(0, 30),
      media_url: selected.media_url,
      media_type: selected.media_type,
      text_content: selected.text_content || null,
      background: selected.background,
    })
    setBusy(false)
    if (err) {
      setError('Highlights need the Dec 10 database update before they can be saved.')
      return
    }
    onCreated()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" role="dialog" aria-modal="true" aria-label="New story highlight">
      <button type="button" aria-hidden tabIndex={-1} className="absolute inset-0 cursor-default" onClick={onClose} />
      <div className="glass modal-pop relative max-h-[88vh] w-full min-w-0 max-w-[min(28rem,100vw)] overflow-x-hidden overflow-y-auto rounded-t-3xl p-4 shadow-soft sm:rounded-3xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold">New highlight</h2>
          <button type="button" className="btn-ghost !p-2" aria-label="Close" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>
        <label className="mb-1 block text-sm font-medium" htmlFor="hl-title">Highlight name</label>
        <input id="hl-title" className="input mb-3" maxLength={30} placeholder="e.g. Travel, Family, Work"
          value={title} onChange={(e) => setTitle(e.target.value)} />
        <p className="mb-2 text-sm font-medium">Pick one of your stories</p>
        {isLoading && <div className="skeleton h-24 w-full" aria-hidden />}
        {pastStories?.length === 0 && (
          <p className="text-sm text-zinc-500">You have no stories yet — add a Vibe first, then highlight it here.</p>
        )}
        <div className="grid grid-cols-3 gap-2">
          {pastStories?.map((story) => (
            <button
              key={story.id}
              type="button"
              aria-label={`Story from ${new Date(story.created_at).toLocaleDateString()}`}
              aria-pressed={selected?.id === story.id}
              className={`relative aspect-[9/16] overflow-hidden rounded-2xl ${selected?.id === story.id ? 'ring-2 ring-brand-pink ring-offset-2 ring-offset-white dark:ring-offset-zinc-950' : ''}`}
              style={{ background: story.background }}
              onClick={() => setSelected(story)}
            >
              {story.media_url && <img src={story.media_url} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />}
              {story.text_content && (
                <span className="absolute inset-x-1 bottom-1 truncate text-[11px] font-semibold text-white drop-shadow">
                  {story.text_content}
                </span>
              )}
            </button>
          ))}
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-red-500">{error}</p>}
        <button type="button" className="btn-brand mt-4 w-full" disabled={!selected || !title.trim() || busy}
          onClick={() => void create()}>
          {busy ? 'Saving…' : 'Add highlight'}
        </button>
      </div>
    </div>
  )
}
