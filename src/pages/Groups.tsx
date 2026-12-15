import { useEffect, useState, type FormEvent, useRef} from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, CalendarDays, Camera, Check, Globe, Info, Lock, MessageCircle, Pencil, Phone, Plus, Search, Shield, UserMinus, UserPlus, Users, Video, X } from 'lucide-react'
import { compressImage, supabase, uploadToBucket } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import { MAX_GROUP_CALL, useGroupCall } from '../context/GroupCallContext'
import { peerFromProfile } from '../lib/calls'
import { POST_SELECT, type Group, type GroupRole, type PostWithAuthor, type Profile } from '../types/database'

interface MemberRow {
  user_id: string
  role: GroupRole
  status: 'pending' | 'member' | 'banned'
  profile: Profile
}

interface PendingPostRow {
  id: string
  status: string
  post: PostWithAuthor
}
import Avatar from '../components/Avatar'
import PostComposer from '../components/PostComposer'
import PostCard, { PostCardSkeleton } from '../components/PostCard'
import EmptyState from '../components/EmptyState'
import { ListSkeleton } from '../components/Skeletons'

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'group'
}

export default function Groups() {
  const { user } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [selected, setSelected] = useState<Group | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [rules, setRules] = useState('')
  const [privacy, setPrivacy] = useState<'public' | 'private'>('public')
  const [confessions, setConfessions] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(new Set<string>())
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set())
  const runOnce = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current.has(key)) return
    busyRef.current.add(key); setBusyKeys(new Set(busyRef.current))
    try { await fn() } finally { busyRef.current.delete(key); setBusyKeys(new Set(busyRef.current)) }
  }
  const [inviteQuery, setInviteQuery] = useState('')
  const [inviteFeedback, setInviteFeedback] = useState<string | null>(null)
  const [invitingId, setInvitingId] = useState<string | null>(null)
  // Group cover photo (create form) + admin edit-group form.
  const [coverFile, setCoverFile] = useState<File | null>(null)
  const [coverPreview, setCoverPreview] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [editingGroup, setEditingGroup] = useState(false)
  const [editName, setEditName] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editRules, setEditRules] = useState('')
  const [editPrivacy, setEditPrivacy] = useState<'public' | 'private'>('public')
  const [editConfessions, setEditConfessions] = useState(false)
  const [editCoverFile, setEditCoverFile] = useState<File | null>(null)
  const [editCoverPreview, setEditCoverPreview] = useState<string | null>(null)
  const [removeCover, setRemoveCover] = useState(false)
  const [savingGroup, setSavingGroup] = useState(false)
  const [showAllMembers, setShowAllMembers] = useState(false)
  // Group-call invite picker. A group call holds MAX_GROUP_CALL (5)
  // people TOTAL including the caller, so at most 4 members can be
  // invited — the picker enforces that instead of ringing everyone.
  const { startGroupCall, phase: groupCallPhase } = useGroupCall()
  const [callPicker, setCallPicker] = useState<'voice' | 'video' | null>(null)
  const [callSelection, setCallSelection] = useState<ReadonlySet<string>>(new Set())
  const [callSearch, setCallSearch] = useState('')
  const [groupTab, setGroupTab] = useState<'discussion' | 'about' | 'members'>('discussion')
  // reset per-group UI state when switching groups (stale edit form bug)
  useEffect(() => { setEditingGroup(false); setInviteQuery(''); setShowAllMembers(false); setGroupTab('discussion'); setCallPicker(null); setCallSelection(new Set()); setCallSearch('') }, [selected?.id])

  const { data: groups, isLoading, isError: groupsError, refetch: refetchGroups } = useQuery({
    queryKey: ['groups'],
    queryFn: async () => {
      const { data, error: err } = await supabase.from('groups').select('*')
        .order('member_count', { ascending: false }).limit(50)
      if (err) throw err
      return (data ?? []) as unknown as Group[]
    },
  })

  useEffect(() => {
    if (!selected || !groups) return
    const fresh = groups.find((g) => g.id === selected.id)
    if (fresh && fresh !== selected && !editingGroup) setSelected(fresh)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups])

  const { data: myMemberships, isLoading: membershipsLoading } = useQuery({
    queryKey: ['my-groups', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error: err } = await supabase.from('group_members').select('group_id, role, status').eq('user_id', user!.id)
      if (err) throw err
      return new Map(((data ?? []) as { group_id: string; role: string; status: string }[]).map((m) => [m.group_id, m]))
    },
  })

  const { data: groupPosts, isLoading: groupPostsLoading } = useQuery({
    queryKey: ['group-posts', selected?.id],
    enabled: !!selected,
    queryFn: async () => {
      const { data, error: err } = await supabase.from('posts').select(POST_SELECT)
        .eq('group_id', selected!.id).neq('kind', 'repost')
        .order('published_at', { ascending: false }).limit(30)
      if (err) throw err
      return (data ?? []) as unknown as PostWithAuthor[]
    },
  })

  const { data: members } = useQuery({
    queryKey: ['group-members', selected?.id],
    enabled: !!selected,
    queryFn: async () => {
      const { data, error: err } = await supabase.from('group_members')
        .select('user_id, role, status, profile:profiles!group_members_user_id_fkey(*)')
        .eq('group_id', selected!.id).eq('status', 'member').limit(100)
      if (err) throw err
      return ((data ?? []) as unknown as MemberRow[])
    },
  })

  const { data: inviteCandidates } = useQuery({
    queryKey: ['group-invite-search', selected?.id, inviteQuery],
    enabled: !!user && !!selected && inviteQuery.trim().length >= 2,
    queryFn: async () => {
      // Strip characters that would break the PostgREST or() filter.
      const q = inviteQuery.trim().replace(/[,()%\\]/g, ' ')
      const { data } = await supabase.from('profiles').select('*')
        .or(`display_name.ilike.%${q}%,username.ilike.%${q}%`)
        .neq('id', user!.id).limit(8)
      return (data ?? []) as unknown as Profile[]
    },
  })

  const memberIds = new Set((members ?? []).map((m) => m.user_id))
  const invitable = (inviteCandidates ?? []).filter((p) => !memberIds.has(p.id))

  async function inviteToGroup(person: Profile) {
    if (!selected || invitingId) return
    setInvitingId(person.id)
    setInviteFeedback(null)
    const { error: err } = await supabase.from('group_members').insert({
      group_id: selected.id, user_id: person.id, role: 'member', status: 'member',
    })
    setInvitingId(null)
    if (err) { setInviteFeedback(`Could not invite ${person.display_name}: ${err.message}`); return }
    setInviteFeedback(`${person.display_name} was added to ${selected.name} ✓`)
    invalidateGroup()
  }

  const isGroupOwner = !!user && !!selected && selected.owner_id === user.id
  // Derive membership from three sources so an owner/member never sees
  // "Join group": my memberships, the loaded members list, and groups.owner_id
  // (owner row can be missing if group creation partially failed).
  const memberRow = user ? members?.find((m) => m.user_id === user.id) : undefined
  const myRole = (selected ? myMemberships?.get(selected.id) : undefined)
    ?? (memberRow ? { group_id: selected!.id, role: memberRow.role as string, status: memberRow.status as string } : undefined)
    ?? (isGroupOwner && selected ? { group_id: selected.id, role: 'owner', status: 'member' } : undefined)
  const canPost = myRole?.status === 'member'
  const canModerate = canPost && ['owner', 'admin', 'moderator'].includes(myRole?.role ?? '')
  // Owner/admin may edit the group (name, about, cover, privacy). The
  // groups_update RLS policy enforces the same rule server-side.
  const canAdmin = (canPost && ['owner', 'admin'].includes(myRole?.role ?? '')) || isGroupOwner

  // Approval status of the posts currently shown, so the feed can hide
  // pending/rejected posts from regular members. Scoped to the loaded
  // post ids — this used to fetch EVERY group_posts row in the group,
  // growing without bound as the group accumulated posts.
  const groupPostIds = (groupPosts ?? []).map((p) => p.id)
  const { data: postStatuses } = useQuery({
    queryKey: ['group-post-statuses', selected?.id, groupPostIds.join(',')],
    enabled: !!selected && groupPostIds.length > 0,
    queryFn: async () => {
      const { data } = await supabase.from('group_posts').select('post_id, status')
        .eq('group_id', selected!.id).in('post_id', groupPostIds)
      return new Map(((data ?? []) as { post_id: string; status: string }[]).map((r) => [r.post_id, r.status]))
    },
  })

  const { data: pendingPosts } = useQuery({
    queryKey: ['group-pending-posts', selected?.id],
    enabled: !!selected && canModerate,
    queryFn: async () => {
      const { data, error: err } = await supabase.from('group_posts')
        .select('id, status, post:posts(*, author:profiles!posts_author_id_fkey(*), media:post_media(*), poll:polls(*))')
        .eq('group_id', selected!.id).eq('status', 'pending')
        .order('created_at', { ascending: true })
      if (err) throw err
      return ((data ?? []) as unknown as PendingPostRow[])
    },
  })

  const { data: joinRequests } = useQuery({
    queryKey: ['group-join-requests', selected?.id],
    enabled: !!selected && canModerate,
    queryFn: async () => {
      const { data } = await supabase.from('group_members')
        .select('user_id, role, status, profile:profiles!group_members_user_id_fkey(*)')
        .eq('group_id', selected!.id).eq('status', 'pending').limit(100)
      return ((data ?? []) as unknown as MemberRow[])
    },
  })

  const { data: bannedMembers } = useQuery({
    queryKey: ['group-banned', selected?.id],
    enabled: !!selected && canAdmin,
    queryFn: async () => {
      const { data } = await supabase.from('group_members')
        .select('user_id, role, status, profile:profiles!group_members_user_id_fkey(*)')
        .eq('group_id', selected!.id).eq('status', 'banned').limit(100)
      return ((data ?? []) as unknown as MemberRow[])
    },
  })

  const callCandidates = (members ?? []).filter((m) => m.user_id !== user?.id)
  const maxInvitees = MAX_GROUP_CALL - 1 // caller takes one of the 5 seats
  const callSelectionFull = callSelection.size >= maxInvitees
  const visibleCallCandidates = callCandidates.filter((m) => {
    const q = callSearch.trim().toLowerCase()
    return !q || m.profile.display_name.toLowerCase().includes(q) || m.profile.username.toLowerCase().includes(q)
  })

  function openCallPicker(kind: 'voice' | 'video') {
    if (!requireAuth()) return
    setCallSearch('')
    // Everyone fits -> preselect them all; otherwise start empty so
    // the caller consciously picks who gets rung (never ring all).
    setCallSelection(callCandidates.length <= maxInvitees
      ? new Set(callCandidates.map((m) => m.user_id))
      : new Set())
    setCallPicker(kind)
  }

  function toggleCallInvitee(userId: string) {
    setCallSelection((prev) => {
      const next = new Set(prev)
      if (next.has(userId)) next.delete(userId)
      else if (next.size < maxInvitees) next.add(userId)
      return next
    })
  }

  function startPickedCall() {
    if (!selected || !callPicker || callSelection.size === 0) return
    const invitees = callCandidates
      .filter((m) => callSelection.has(m.user_id))
      .slice(0, maxInvitees)
      .map((m) => peerFromProfile(m.profile))
    const kind = callPicker
    setCallPicker(null)
    void startGroupCall({ conversationId: null, title: selected.name, members: invitees, kind })
  }

  // Escape closes + body scroll-lock while the call picker is open.
  useEffect(() => {
    if (!callPicker) return
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCallPicker(null) }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey)
    }
  }, [callPicker])

  function invalidateGroup() {
    void queryClient.invalidateQueries({ queryKey: ['group-members', selected?.id] })
    void queryClient.invalidateQueries({ queryKey: ['group-pending-posts', selected?.id] })
    void queryClient.invalidateQueries({ queryKey: ['group-join-requests', selected?.id] })
    void queryClient.invalidateQueries({ queryKey: ['group-banned', selected?.id] })
    void queryClient.invalidateQueries({ queryKey: ['group-post-statuses', selected?.id] })
    void queryClient.invalidateQueries({ queryKey: ['group-posts', selected?.id] })
    void queryClient.invalidateQueries({ queryKey: ['groups'] })
  }

  // Round 8: moderation/member actions used to ignore Supabase errors, so
  // a failed approve/remove/ban looked exactly like a successful one. They
  // now report through the page-level error banner and only refresh on
  // success.
  async function reviewPost(groupPostId: string, status: 'approved' | 'rejected') {
    if (!user || !selected) return
    await runOnce(`review-${groupPostId}`, () => reviewPostInner(groupPostId, status))
  }
  async function reviewPostInner(groupPostId: string, status: 'approved' | 'rejected') {
    if (!user || !selected) return
    const { error: err } = await supabase.from('group_posts').update({ status, reviewed_by: user.id }).eq('id', groupPostId)
    if (err) { setError(`Could not ${status === 'approved' ? 'approve' : 'reject'} the post: ${err.message}`); return }
    setError(null)
    invalidateGroup()
  }

  async function answerJoinRequest(member: MemberRow, approve: boolean) {
    if (!selected) return
    await runOnce(`join-request-${member.user_id}`, () => answerJoinRequestInner(member, approve))
  }
  async function answerJoinRequestInner(member: MemberRow, approve: boolean) {
    if (!selected) return
    const { error: err } = approve
      ? await supabase.from('group_members').update({ status: 'member' })
          .eq('group_id', selected.id).eq('user_id', member.user_id)
      : await supabase.from('group_members').delete()
          .eq('group_id', selected.id).eq('user_id', member.user_id)
    if (err) { setError(`Could not answer the join request: ${err.message}`); return }
    setError(null)
    invalidateGroup()
  }

  async function setMemberRole(member: MemberRow, role: GroupRole) {
    if (!selected) return
    await runOnce(`role-${member.user_id}`, () => setMemberRoleInner(member, role))
  }
  async function setMemberRoleInner(member: MemberRow, role: GroupRole) {
    if (!selected) return
    const { error: err } = await supabase.from('group_members').update({ role })
      .eq('group_id', selected.id).eq('user_id', member.user_id)
    if (err) { setError(`Could not change the role: ${err.message}`); return }
    setError(null)
    invalidateGroup()
  }

  async function removeMember(member: MemberRow) {
    if (!selected) return
    if (!window.confirm(`Remove ${member.profile.display_name} from ${selected.name}?`)) return
    await runOnce(`remove-${member.user_id}`, () => removeMemberInner(member))
  }
  async function removeMemberInner(member: MemberRow) {
    if (!selected) return
    const { error: err } = await supabase.from('group_members').delete()
      .eq('group_id', selected.id).eq('user_id', member.user_id)
    if (err) { setError(`Could not remove the member: ${err.message}`); return }
    setError(null)
    invalidateGroup()
  }

  async function setBanned(member: MemberRow, banned: boolean) {
    if (!selected) return
    if (banned && !window.confirm(`Ban ${member.profile.display_name} from ${selected.name}? They will not be able to rejoin.`)) return
    await runOnce(`ban-${member.user_id}`, () => setBannedInner(member, banned))
  }
  async function setBannedInner(member: MemberRow, banned: boolean) {
    if (!selected) return
    const { error: err } = await supabase.from('group_members').update({ status: banned ? 'banned' : 'member' })
      .eq('group_id', selected.id).eq('user_id', member.user_id)
    if (err) { setError(`Could not ${banned ? 'ban' : 'unban'} the member: ${err.message}`); return }
    setError(null)
    invalidateGroup()
  }

  const visibleGroupPosts = (groupPosts ?? []).filter((post) => {
    const status = postStatuses?.get(post.id)
    if (!status || status === 'approved') return true
    if (canModerate) return true
    return status === 'pending' && post.author_id === user?.id
  })

  /** Upload a group cover to the public 'covers' bucket (same bucket as
   *  profile covers; files live under the uploader's folder per storage
   *  policy) and return its public URL. */
  async function uploadGroupCover(file: File): Promise<string> {
    if (!user) throw new Error('Log in first.')
    const prepared = await compressImage(file, 1600, 0.85)
    const { url } = await uploadToBucket('covers', user.id, prepared, 'jpg')
    return url
  }

  function pickCover(file: File | undefined, setFile: (f: File | null) => void, setPreview: (u: string | null) => void) {
    if (!file) return
    if (!file.type.startsWith('image/')) { setError('Group cover must be an image.'); return }
    setError(null)
    setFile(file)
    setPreview(URL.createObjectURL(file))
  }

  function openEditGroup() {
    if (!selected) return
    setEditName(selected.name)
    setEditDescription(selected.description ?? '')
    setEditRules(selected.rules ?? '')
    setEditPrivacy(selected.privacy)
    setEditConfessions(selected.allow_confessions)
    setEditCoverFile(null)
    setEditCoverPreview(null)
    setRemoveCover(false)
    setEditingGroup(true)
  }

  async function saveGroupEdits(e: FormEvent) {
    e.preventDefault()
    if (!selected || savingGroup) return
    if (editName.trim().length < 2) { setError('Group name must be at least 2 characters.'); return }
    setSavingGroup(true)
    setError(null)
    try {
      let coverUrl: string | null | undefined
      if (editCoverFile) coverUrl = await uploadGroupCover(editCoverFile)
      else if (removeCover) coverUrl = null
      const { data: updated, error: err } = await supabase.from('groups').update({
        name: editName.trim(),
        description: editDescription.trim(),
        rules: editRules.trim(),
        privacy: editPrivacy,
        allow_confessions: editConfessions,
        ...(coverUrl !== undefined ? { cover_url: coverUrl } : {}),
      }).eq('id', selected.id).select('*').single()
      if (err) { setError(`Could not save the group: ${err.message}`); return }
      setSelected(updated as unknown as Group)
      setEditingGroup(false)
      void queryClient.invalidateQueries({ queryKey: ['groups'] })
    } catch (err) {
      setError(`Could not upload the cover photo: ${err instanceof Error ? err.message : 'please try again.'}`)
    } finally {
      setSavingGroup(false)
    }
  }

  async function createGroup(e: FormEvent) {
    e.preventDefault()
    if (!requireAuth()) return
    if (!user || creating) return
    if (name.trim().length < 2) { setError('Group name must be at least 2 characters.'); return }
    setError(null)
    setCreating(true)
    try {
      const slug = `${slugify(name)}-${Math.random().toString(36).slice(2, 6)}`
      const { data: group, error: err } = await supabase.from('groups').insert({
        name: name.trim(), slug, description: description.trim(), rules: rules.trim(),
        privacy, owner_id: user.id, allow_confessions: confessions,
      }).select('*').single()
      if (err) { setError(err.message); return }
      const { error: memberErr } = await supabase.from('group_members').insert({ group_id: group.id, user_id: user.id, role: 'owner', status: 'member' })
      if (memberErr) { setError(`The group was created, but adding you as its owner failed: ${memberErr.message}`); return }
      let created = group as unknown as Group
      if (coverFile) {
        try {
          const coverUrl = await uploadGroupCover(coverFile)
          const { data: withCover, error: coverErr } = await supabase.from('groups')
            .update({ cover_url: coverUrl }).eq('id', group.id).select('*').single()
          if (coverErr) throw coverErr
          created = withCover as unknown as Group
        } catch (coverErr) {
          // The group exists and works — only the cover failed. Say so
          // plainly instead of pretending the whole create failed.
          setError(`Group created, but the cover photo could not be saved (${coverErr instanceof Error ? coverErr.message : 'upload failed'}). You can add it later with Edit group.`)
        }
      }
      setShowCreate(false)
      setName(''); setDescription(''); setRules('')
      setCoverFile(null); setCoverPreview(null)
      void queryClient.invalidateQueries({ queryKey: ['groups'] })
      void queryClient.invalidateQueries({ queryKey: ['my-groups'] })
      setSelected(created)
    } finally {
      setCreating(false)
    }
  }

  async function joinLeave(group: Group) {
    await runOnce(`join-leave-${group.id}`, () => joinLeaveInner(group))
  }
  async function joinLeaveInner(group: Group) {
    const m = myMemberships?.get(group.id)
    if (m?.status === 'member' && !window.confirm(`Leave ${group.name}?`)) return
    if (!requireAuth()) return
    if (!user) return
    if (group.owner_id === user.id) {
      setError('You own this group, so you cannot leave it. You can edit it or hand it over by making another member an admin.')
      return
    }
    const membership = myMemberships?.get(group.id)
    if (!membership && selected?.id === group.id && memberRow) {
      // Member per the members list but membership query missed it: refresh
      // instead of inserting a duplicate join row.
      void queryClient.invalidateQueries({ queryKey: ['my-groups'] })
      setError('Your membership is already active — refreshing…')
      return
    }
    if (membership?.status === 'banned') {
      setError('You were removed from this group by its admins.')
      return
    }
    // Member -> leave. Pending request -> cancel it. Otherwise join
    // (instantly for public groups, by approval for private ones).
    const { error: err } = membership
      ? await supabase.from('group_members').delete().eq('group_id', group.id).eq('user_id', user.id)
      : await supabase.from('group_members').insert({
          group_id: group.id, user_id: user.id, role: 'member',
          status: group.privacy === 'public' ? 'member' : 'pending',
        })
    if (err) { setError(`Could not update your membership: ${err.message}`); return }
    setError(null)
    if (membership?.status === 'member' && selected?.id === group.id) setSelected(null)
    void queryClient.invalidateQueries({ queryKey: ['my-groups'] })
    void queryClient.invalidateQueries({ queryKey: ['groups'] })
    void queryClient.invalidateQueries({ queryKey: ['group-members', group.id] })
  }

  async function openGroupChat(group: Group) {
    if (!user) return
    const { data: existing } = await supabase.from('conversations').select('id')
      .eq('group_id', group.id).eq('kind', 'group').maybeSingle()
    if (existing) { navigate(`/messages/${existing.id}`); return }
    const convId = crypto.randomUUID()
    const { error: convError } = await supabase.from('conversations').insert({
      id: convId, kind: 'group', title: group.name, group_id: group.id, created_by: user.id,
    })
    if (convError) { setError(`Could not open the group chat: ${convError.message}`); return }
    const { data: memberRows } = await supabase.from('group_members')
      .select('user_id').eq('group_id', group.id).eq('status', 'member')
    const { error: memberErr } = await supabase.from('conversation_members').insert(
      ((memberRows ?? []) as { user_id: string }[]).map((m) => ({ conversation_id: convId, user_id: m.user_id })),
    )
    if (memberErr) { setError(`Could not open the group chat: ${memberErr.message}`); return }
    navigate(`/messages/${convId}`)
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex min-w-0 items-center gap-2 text-2xl font-extrabold"><Users className="h-6 w-6 shrink-0 text-brand-violet" /> Groups</h1>
        <button
          type="button"
          className="btn-brand shrink-0 !px-4 !py-2 text-sm"
          onClick={() => { if (!requireAuth()) return; setShowCreate(!showCreate) }}
        >
          <Plus className="h-4 w-4" /> Create group
        </button>
      </div>

      {error && !showCreate && (
        <p role="alert" className="rounded-2xl bg-red-100 px-4 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-200">{error}</p>
      )}

      {showCreate && (
        <form onSubmit={createGroup} className="card space-y-3 p-4" aria-label="Create a group">
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="g-name">Group name</label>
            <input id="g-name" className="input" required value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="g-desc">Description</label>
            <textarea id="g-desc" className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="g-rules">Rules</label>
            <textarea id="g-rules" className="input" rows={2} value={rules} onChange={(e) => setRules(e.target.value)} placeholder="Be kind, no spam…" />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex min-h-[44px] flex-wrap items-center gap-2">
              Privacy
              <select className="min-h-[44px] max-w-full rounded-full bg-zinc-100 px-3 py-2.5 dark:bg-zinc-800" value={privacy}
                onChange={(e) => setPrivacy(e.target.value as 'public' | 'private')} aria-label="Group privacy">
                <option value="public">Public</option>
                <option value="private">Private</option>
              </select>
            </label>
            <label className="flex min-h-[44px] items-center gap-2">
              <input type="checkbox" checked={confessions} onChange={(e) => setConfessions(e.target.checked)} className="h-5 w-5 shrink-0 accent-pink-500" />
              Allow anonymous confessions
            </label>
          </div>
          <div>
            <span className="mb-1 block text-sm font-medium">Cover photo <span className="font-normal text-zinc-500">(optional)</span></span>
            <div className="relative h-28 w-full overflow-hidden rounded-2xl bg-brand-gradient">
              {coverPreview && <img src={coverPreview} alt="" className="h-full w-full object-cover" />}
              <label className="absolute bottom-2 right-2 flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full bg-black/55 px-3.5 py-2.5 text-xs font-semibold text-white backdrop-blur transition hover:bg-black/70">
                <Camera className="h-3.5 w-3.5" /> {coverPreview ? 'Change cover' : 'Add cover photo'}
                <input type="file" accept="image/*" hidden aria-label="Group cover photo"
                  onChange={(e) => pickCover(e.target.files?.[0], setCoverFile, setCoverPreview)} />
              </label>
            </div>
          </div>
          {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
          <button type="submit" className="btn-brand" disabled={creating}>{creating ? 'Creating…' : 'Create group'}</button>
        </form>
      )}

      {isLoading && <ListSkeleton rows={3} label="Loading groups" />}
      {groupsError && !isLoading && (
        <div className="card p-6 text-center" role="alert">
          <p className="font-bold">Groups could not load</p>
          <p className="mt-1 text-sm text-zinc-500">Check your connection and try again.</p>
          <button type="button" className="btn-brand mt-4 !px-5 !py-2 text-sm" onClick={() => void refetchGroups()}>
            Try again
          </button>
        </div>
      )}
      {groups?.length === 0 && (
        <EmptyState
          icon={Users}
          title="No groups yet"
          subtitle="Create the first one and invite your people."
          action={(
            <button
              type="button"
              className="btn-brand !px-4 !py-2 text-sm"
              onClick={() => { if (!requireAuth()) return; setShowCreate(true) }}
            >
              <Plus className="h-4 w-4" /> Create group
            </button>
          )}
        />
      )}

      {!selected && (
        <ul className="space-y-3">
          {groups?.map((group) => {
            const membership = myMemberships?.get(group.id)
            return (
              <li key={group.id} className="card overflow-hidden">
                <button type="button" className="relative block h-24 w-full bg-brand-gradient text-left" onClick={() => setSelected(group)} aria-label={`Open ${group.name}`}>
                  {group.cover_url && <img src={group.cover_url} alt="" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.display = 'none' }} className="img-fade h-full w-full object-cover" />}
                </button>
                <div className="flex items-center gap-3 p-4">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-lg font-bold text-white">
                    {group.name.slice(0, 1).toUpperCase()}
                  </span>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setSelected(group)}>
                    <span className="block truncate font-semibold">{group.name}</span>
                    <span className="flex items-center gap-1 truncate text-sm text-zinc-500">
                      {group.privacy === 'private'
                        ? <><Lock className="h-3.5 w-3.5 shrink-0" aria-hidden /> Private group</>
                        : <><Globe className="h-3.5 w-3.5 shrink-0" aria-hidden /> Public group</>}
                      {' · '}{group.member_count} {group.member_count === 1 ? 'member' : 'members'}
                    </span>
                    {group.description && <span className="block truncate text-sm text-zinc-500">{group.description}</span>}
                  </button>
                  {user?.id === group.owner_id ? (
                    <span className="shrink-0 rounded-full bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-500 dark:bg-zinc-800">Owner</span>
                  ) : membership?.status === 'member' ? (
                    <button type="button" className="flex min-h-[40px] shrink-0 items-center rounded-full bg-emerald-100 px-3.5 py-2.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" onClick={() => setSelected(group)}>
                      <Check className="mr-1 inline h-3.5 w-3.5" />Joined
                    </button>
                  ) : membershipsLoading && user ? (
                    <span className="shrink-0 rounded-full bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-400 dark:bg-zinc-800">…</span>
                  ) : (
                    <button type="button" className="btn-brand shrink-0 !px-4 !py-2 text-sm" disabled={busyKeys.has(`join-leave-${group.id}`)} onClick={() => void joinLeave(group)}
                      title={membership?.status === 'pending' ? 'Tap to cancel your join request' : undefined}>
                      {membership?.status === 'member' ? 'Leave' : membership?.status === 'pending' ? 'Requested' : 'Join'}
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {selected && (
        <div className="space-y-4">
          <section className="card overflow-hidden" aria-label="Group details">
            <div className="relative h-36 w-full bg-brand-gradient sm:h-48">
              {selected.cover_url && <img src={selected.cover_url} alt="" decoding="async" onError={(e) => { e.currentTarget.style.display = 'none' }} className="img-fade h-full w-full object-cover" />}
              {canAdmin && (
                <button
                  type="button"
                  className="absolute bottom-2.5 right-2.5 flex min-h-[40px] items-center gap-1.5 rounded-full bg-black/55 px-3.5 py-2.5 text-xs font-semibold text-white backdrop-blur transition hover:bg-black/70"
                  onClick={openEditGroup}
                >
                  <Camera className="h-3.5 w-3.5" /> {selected.cover_url ? 'Edit cover' : 'Add cover photo'}
                </button>
              )}
            </div>
            <div className="p-4">
              <button type="button" className="mb-1 flex min-h-[40px] items-center text-sm font-medium text-brand-violet hover:underline" onClick={() => setSelected(null)}>
                ← All groups
              </button>
              <h2 className="break-words text-xl font-bold">{selected.name}</h2>
              <p className="flex flex-wrap items-center gap-1 text-sm text-zinc-500">
                {selected.privacy === 'private'
                  ? <><Lock className="h-3.5 w-3.5" aria-hidden /> Private group</>
                  : <><Globe className="h-3.5 w-3.5" aria-hidden /> Public group</>}
                {' · '}{selected.member_count} {selected.member_count === 1 ? 'member' : 'members'}
                {myRole?.status === 'member' && <> · <span className="font-semibold text-emerald-600 dark:text-emerald-400">Joined</span> · You're a {myRole.role}</>}
                {myRole?.status === 'pending' && <> · Join requested</>}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {isGroupOwner ? (
                  <span className="flex items-center rounded-full bg-zinc-100 px-4 py-2 text-sm font-semibold text-zinc-500 dark:bg-zinc-800">You own this group</span>
                ) : membershipsLoading && user && !myRole ? (
                  <span className="flex items-center rounded-full bg-zinc-100 px-4 py-2 text-sm font-semibold text-zinc-400 dark:bg-zinc-800">Checking membership…</span>
                ) : (
                  <button type="button" className="btn-brand !px-4 !py-2 text-sm" disabled={busyKeys.has(`join-leave-${selected.id}`)} onClick={() => void joinLeave(selected)}
                    title={myRole?.status === 'pending' ? 'Tap to cancel your join request' : undefined}>
                    {myRole?.status === 'member' ? 'Leave group' : myRole?.status === 'pending' ? 'Requested — tap to cancel' : 'Join group'}
                  </button>
                )}
                {canAdmin && (
                  <button type="button" className="btn-ghost border border-zinc-300 !px-4 dark:border-zinc-700" onClick={openEditGroup} aria-expanded={editingGroup}>
                    <Pencil className="h-4 w-4" /> Edit group
                  </button>
                )}
                {canPost && (
                  <button type="button" className="btn-ghost border border-zinc-300 !px-4 dark:border-zinc-700" onClick={() => void openGroupChat(selected)}>
                    <MessageCircle className="h-4 w-4" /> Group chat
                  </button>
                )}
                {canPost && (
                  <>
                    <button type="button" className="btn-ghost border border-zinc-300 !px-4 text-brand-pink dark:border-zinc-700"
                      disabled={groupCallPhase !== 'idle'}
                      title={`Group voice call (up to ${MAX_GROUP_CALL} people)`}
                      aria-label={`Start a group voice call in ${selected.name}`}
                      onClick={() => openCallPicker('voice')}>
                      <Phone className="h-4 w-4" /> Voice call
                    </button>
                    <button type="button" className="btn-ghost border border-zinc-300 !px-4 text-brand-pink dark:border-zinc-700"
                      disabled={groupCallPhase !== 'idle'}
                      title={`Group video call (up to ${MAX_GROUP_CALL} people)`}
                      aria-label={`Start a group video call in ${selected.name}`}
                      onClick={() => openCallPicker('video')}>
                      <Video className="h-4 w-4" /> Video call
                    </button>
                  </>
                )}
              </div>

              <nav className="mt-4 flex gap-1 border-t border-zinc-200 pt-3 dark:border-zinc-800" aria-label="Group sections">
                {(['discussion', 'about', 'members'] as const).map((tab) => (
                  <button key={tab} type="button" onClick={() => setGroupTab(tab)} aria-current={groupTab === tab ? 'page' : undefined}
                    className={`min-h-[44px] flex-1 rounded-full px-2 py-2.5 text-sm font-semibold capitalize transition sm:flex-none sm:px-5 ${groupTab === tab ? 'bg-brand-gradient text-white shadow' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'}`}>
                    {tab === 'members' ? `Members · ${selected.member_count}` : tab}
                  </button>
                ))}
              </nav>

              {editingGroup && canAdmin && (
                <form onSubmit={saveGroupEdits} className="mt-4 space-y-3 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800" aria-label="Edit group">
                  <h3 className="flex items-center gap-2 font-semibold"><Pencil className="h-4 w-4 text-brand-violet" /> Edit group</h3>
                  <div>
                    <span className="mb-1 block text-sm font-medium">Cover photo</span>
                    <div className="relative h-28 w-full overflow-hidden rounded-2xl bg-brand-gradient">
                      {(editCoverPreview || (!removeCover && selected.cover_url)) && (
                        <img src={editCoverPreview ?? selected.cover_url ?? ''} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} className="h-full w-full object-cover" />
                      )}
                      <label className="absolute bottom-2 right-2 flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full bg-black/55 px-3.5 py-2.5 text-xs font-semibold text-white backdrop-blur transition hover:bg-black/70">
                        <Camera className="h-3.5 w-3.5" /> Change cover
                        <input type="file" accept="image/*" hidden aria-label="New group cover photo"
                          onChange={(e) => { setRemoveCover(false); pickCover(e.target.files?.[0], setEditCoverFile, setEditCoverPreview) }} />
                      </label>
                    </div>
                    {selected.cover_url && !editCoverFile && !removeCover && (
                      <button type="button" className="flex min-h-[40px] items-center text-xs font-medium text-red-500 hover:underline" onClick={() => setRemoveCover(true)}>
                        Remove cover photo
                      </button>
                    )}
                    {removeCover && <p className="mt-1.5 text-xs text-zinc-500">Cover will be removed when you save.</p>}
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-medium" htmlFor="eg-name">Group name</label>
                    <input id="eg-name" className="input" required value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={80} />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-medium" htmlFor="eg-desc">About this group</label>
                    <textarea id="eg-desc" className="input" rows={3} value={editDescription} onChange={(e) => setEditDescription(e.target.value)} maxLength={500} />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-medium" htmlFor="eg-rules">Rules</label>
                    <textarea id="eg-rules" className="input" rows={2} value={editRules} onChange={(e) => setEditRules(e.target.value)} placeholder="Be kind, no spam…" />
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-sm">
                    <label className="flex min-h-[44px] flex-wrap items-center gap-2">
                      Privacy
                      <select className="min-h-[44px] max-w-full rounded-full bg-zinc-100 px-3 py-2.5 dark:bg-zinc-800" value={editPrivacy}
                        onChange={(e) => setEditPrivacy(e.target.value as 'public' | 'private')} aria-label="Group privacy">
                        <option value="public">Public — anyone can join and see posts</option>
                        <option value="private">Private — admins approve members</option>
                      </select>
                    </label>
                    <label className="flex min-h-[44px] items-center gap-2">
                      <input type="checkbox" checked={editConfessions} onChange={(e) => setEditConfessions(e.target.checked)} className="h-5 w-5 shrink-0 accent-pink-500" />
                      Allow anonymous confessions
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <button type="submit" className="btn-brand !px-4 !py-2 text-sm" disabled={savingGroup}>
                      {savingGroup ? 'Saving…' : 'Save changes'}
                    </button>
                    <button type="button" className="btn-ghost !px-4 text-sm" onClick={() => setEditingGroup(false)}>Cancel</button>
                  </div>
                </form>
              )}

              {groupTab === 'about' && (
              <div className="mt-5">
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-zinc-500">
                  <Info className="h-4 w-4" aria-hidden /> About
                </h3>
                {selected.description
                  ? <p className="whitespace-pre-wrap text-sm">{selected.description}</p>
                  : <p className="text-sm text-zinc-500">No description yet{canAdmin ? ' — add one with Edit group.' : '.'}</p>}
                <ul className="mt-3 space-y-2 text-sm text-zinc-600 dark:text-zinc-300">
                  <li className="flex gap-2">
                    {selected.privacy === 'private'
                      ? <><Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span><strong>Private.</strong> Only members can see who's in the group and what they post. Admins approve new members.</span></>
                      : <><Globe className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span><strong>Public.</strong> Anyone can see who's in the group and what they post, and join instantly.</span></>}
                  </li>
                  <li className="flex gap-2">
                    <Users className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    <span>{selected.member_count} {selected.member_count === 1 ? 'member' : 'members'}</span>
                  </li>
                  <li className="flex gap-2">
                    <CalendarDays className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    <span>Created {new Date(selected.created_at).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}</span>
                  </li>
                </ul>
                {selected.rules && (
                  <p className="mt-3 flex gap-2 whitespace-pre-wrap rounded-2xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
                    <Shield className="h-4 w-4 shrink-0" aria-hidden /> <span><strong>Group rules.</strong> {selected.rules}</span>
                  </p>
                )}
              </div>

              )}
              {groupTab === 'members' && members && members.length > 0 && (
                <div className="mt-5">
                  <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-zinc-500">
                    <Users className="h-4 w-4" aria-hidden /> Members · {selected.member_count}
                  </h3>
                  <ul className="space-y-2">
                    {(showAllMembers ? members : members.slice(0, 8)).map((m) => (
                      <li key={m.user_id}>
                        <Link to={`/profile/${m.profile.username}`} className="flex min-h-[48px] items-center gap-3 rounded-2xl px-2 py-2 transition hover:bg-zinc-100 dark:hover:bg-zinc-800">
                          <Avatar profile={m.profile} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{m.profile.display_name}</span>
                            <span className="block truncate text-xs text-zinc-500">@{m.profile.username}</span>
                          </span>
                          {m.role !== 'member' && (
                            <span className="shrink-0 rounded-full bg-brand-gradient-soft px-2.5 py-1 text-xs font-semibold capitalize text-brand-pink">{m.role}</span>
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {members.length > 8 && (
                    <button type="button" className="mt-1 flex min-h-[40px] items-center text-sm font-medium text-brand-violet hover:underline"
                      onClick={() => setShowAllMembers(!showAllMembers)} aria-expanded={showAllMembers}>
                      {showAllMembers ? 'Show fewer members' : `See all ${members.length} members`}
                    </button>
                  )}
                </div>
              )}
              {groupTab === 'members' && (!members || members.length === 0) && (
                <p className="mt-5 text-sm text-zinc-500">No members to show yet.</p>
              )}
            </div>
          </section>
          {groupTab === 'members' && canPost && (
            <section className="card space-y-3 p-4" aria-label="Invite people to this group">
              <h3 className="flex items-center gap-2 font-semibold">
                <UserPlus className="h-5 w-5 text-brand-violet" /> Invite people
              </h3>
              <input
                className="input"
                placeholder="Search by name or @username to invite…"
                value={inviteQuery}
                onChange={(e) => { setInviteQuery(e.target.value); setInviteFeedback(null) }}
                aria-label="Search people to invite"
              />
              {inviteQuery.trim().length >= 2 && invitable.length === 0 && (
                <p className="text-sm text-zinc-500">No one new found — they may already be members.</p>
              )}
              <div className="space-y-2">
                {invitable.map((person) => (
                  <div key={person.id} className="flex items-center gap-3">
                    <Avatar profile={person} size="sm" />
                    <span className="min-w-[7rem] flex-1 truncate text-sm font-medium">
                      {person.display_name} <span className="text-zinc-500">@{person.username}</span>
                    </span>
                    <button
                      type="button"
                      className="btn-brand min-h-[40px] !px-3.5 !py-2.5 text-xs"
                      disabled={invitingId === person.id}
                      onClick={() => void inviteToGroup(person)}
                    >
                      <UserPlus className="h-3.5 w-3.5" /> {invitingId === person.id ? 'Inviting…' : 'Invite'}
                    </button>
                  </div>
                ))}
              </div>
              {inviteFeedback && <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{inviteFeedback}</p>}
            </section>
          )}
          {groupTab === 'members' && canModerate && (
            <section className="card space-y-5 p-4" aria-label="Group admin tools">
              <h3 className="flex items-center gap-2 font-semibold">
                <Shield className="h-5 w-5 text-brand-violet" /> Admin tools
                <span className="text-xs font-medium text-zinc-500">You are a {myRole?.role}</span>
              </h3>

              <div>
                <h4 className="mb-2 text-sm font-semibold text-zinc-500">
                  Pending posts {pendingPosts ? `(${pendingPosts.length})` : ''}
                </h4>
                {pendingPosts?.length === 0 && <p className="text-sm text-zinc-500">No posts waiting for approval.</p>}
                <div className="space-y-3">
                  {pendingPosts?.map((row) => (
                    <div key={row.id} className="rounded-2xl bg-zinc-100 p-3 dark:bg-zinc-800">
                      <p className="text-sm">
                        <strong>{row.post.author.display_name}</strong>{' '}
                        <span className="text-xs text-zinc-500">@{row.post.author.username}</span>
                      </p>
                      {row.post.content && <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm">{row.post.content}</p>}
                      {row.post.audio_url && <p className="mt-1 text-xs text-zinc-500">🎙️ Includes a voice clip</p>}
                      {(row.post.media?.length ?? 0) > 0 && <p className="mt-1 text-xs text-zinc-500">🖼️ Includes {row.post.media.length} attachment(s)</p>}
                      <div className="mt-2 flex gap-2">
                        <button type="button" className="btn-brand min-h-[40px] !px-3.5 !py-2.5 text-xs" disabled={busyKeys.has(`review-${row.id}`)} onClick={() => void reviewPost(row.id, 'approved')}>
                          <Check className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button type="button" className="btn-ghost min-h-[40px] border border-zinc-300 !px-3.5 !py-2.5 text-xs text-red-500 dark:border-zinc-700" disabled={busyKeys.has(`review-${row.id}`)} onClick={() => void reviewPost(row.id, 'rejected')}>
                          <X className="h-3.5 w-3.5" /> Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="mb-2 text-sm font-semibold text-zinc-500">
                  Join requests {joinRequests ? `(${joinRequests.length})` : ''}
                </h4>
                {joinRequests?.length === 0 && <p className="text-sm text-zinc-500">No pending join requests.</p>}
                <div className="space-y-2">
                  {joinRequests?.map((m) => (
                    <div key={m.user_id} className="flex items-center gap-3">
                      <Avatar profile={m.profile} size="sm" />
                      <span className="min-w-[7rem] flex-1 truncate text-sm font-medium">
                        {m.profile.display_name} <span className="text-zinc-500">@{m.profile.username}</span>
                      </span>
                      <button type="button" className="btn-brand min-h-[40px] !px-3.5 !py-2.5 text-xs" disabled={busyKeys.has(`join-request-${m.user_id}`)} onClick={() => void answerJoinRequest(m, true)}>
                        <Check className="h-3.5 w-3.5" /> Accept
                      </button>
                      <button type="button" className="btn-ghost min-h-[40px] border border-zinc-300 !px-3.5 !py-2.5 text-xs dark:border-zinc-700" disabled={busyKeys.has(`join-request-${m.user_id}`)} onClick={() => void answerJoinRequest(m, false)}>
                        <X className="h-3.5 w-3.5" /> Decline
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="mb-2 text-sm font-semibold text-zinc-500">Manage members</h4>
                <div className="space-y-2">
                  {members?.map((m) => {
                    const isOwnerRow = m.role === 'owner'
                    const isSelf = m.user_id === user?.id
                    return (
                      <div key={m.user_id} className="flex flex-wrap items-center gap-2">
                        <Avatar profile={m.profile} size="sm" />
                        <span className="min-w-[7rem] flex-1 truncate text-sm font-medium">
                          {m.profile.display_name} <span className="text-zinc-500">@{m.profile.username}</span>
                        </span>
                        {canAdmin && !isOwnerRow && !isSelf ? (
                          <select
                            value={m.role}
                            onChange={(e) => void setMemberRole(m, e.target.value as GroupRole)}
                            className="min-h-[40px] rounded-full bg-zinc-100 px-3 py-2 text-xs dark:bg-zinc-800"
                            aria-label={`Role for ${m.profile.display_name}`}
                          >
                            <option value="member">Member</option>
                            <option value="moderator">Moderator</option>
                            <option value="admin">Admin</option>
                          </select>
                        ) : (
                          <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs capitalize dark:bg-zinc-800">{m.role}</span>
                        )}
                        {!isOwnerRow && !isSelf && (
                          <>
                            <button type="button" className="btn-ghost min-h-[40px] !px-3 !py-2.5 text-xs" onClick={() => void removeMember(m)} aria-label={`Remove ${m.profile.display_name}`}>
                              <UserMinus className="h-3.5 w-3.5" /> Remove
                            </button>
                            {canAdmin && (
                              <button type="button" className="btn-ghost min-h-[40px] !px-3 !py-2.5 text-xs text-red-500" onClick={() => void setBanned(m, true)} aria-label={`Ban ${m.profile.display_name}`}>
                                <Ban className="h-3.5 w-3.5" /> Ban
                              </button>
                            )}
                          </>
                        )}
                        {isSelf && <span className="text-xs text-zinc-400">(you)</span>}
                      </div>
                    )
                  })}
                </div>
              </div>

              {canAdmin && bannedMembers && bannedMembers.length > 0 && (
                <div>
                  <h4 className="mb-2 text-sm font-semibold text-zinc-500">Banned members</h4>
                  <div className="space-y-2">
                    {bannedMembers.map((m) => (
                      <div key={m.user_id} className="flex items-center gap-3">
                        <Avatar profile={m.profile} size="sm" />
                        <span className="min-w-[7rem] flex-1 truncate text-sm font-medium">
                          {m.profile.display_name} <span className="text-zinc-500">@{m.profile.username}</span>
                        </span>
                        <button type="button" className="btn-ghost min-h-[40px] border border-zinc-300 !px-3.5 !py-2.5 text-xs dark:border-zinc-700" onClick={() => void setBanned(m, false)}>
                          Unban
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {groupTab === 'discussion' && (canPost
            ? <PostComposer groupId={selected.id} />
            : user
              ? <p className="card p-4 text-center text-sm text-zinc-500">Join this group to post and chat.</p>
              : (
                <button type="button" className="card w-full p-4 text-center text-sm text-zinc-500" onClick={() => requireAuth()}>
                  Log in and join this group to post and chat.
                </button>
              ))}
          {groupTab === 'discussion' && groupPostsLoading && <PostCardSkeleton />}
          {groupTab === 'discussion' && visibleGroupPosts.map((post) => <PostCard key={post.id} post={post} />)}
          {groupTab === 'discussion' && !groupPostsLoading && visibleGroupPosts.length === 0 && (
            <p className="card p-6 text-center text-sm text-zinc-500">
              {canPost ? 'No posts yet — start the discussion above.' : 'No group posts yet.'}
            </p>
          )}
        </div>
      )}

      {callPicker && selected && createPortal(
        <div className="overlay-fade fixed inset-0 z-[100] flex items-end justify-center bg-black/60 sm:items-center"
          role="dialog" aria-modal="true" aria-label={`Choose who to invite to the group ${callPicker} call`}
          onClick={(e) => { if (e.target === e.currentTarget) setCallPicker(null) }}>
          <div className="modal-pop box-border flex max-h-[88dvh] w-full min-w-0 max-w-[100vw] flex-col overflow-x-hidden rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] dark:bg-zinc-900 sm:max-w-md sm:rounded-3xl">
            <div className="flex items-center gap-2">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-gradient text-white">
                {callPicker === 'video' ? <Video className="h-5 w-5" /> : <Phone className="h-5 w-5" />}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-bold leading-tight">Group {callPicker} call</h2>
                <p className="truncate text-xs text-zinc-500">{selected.name}</p>
              </div>
              <button type="button" onClick={() => setCallPicker(null)} aria-label="Close call picker" autoFocus
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-800">
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-3 rounded-2xl bg-brand-gradient-soft px-3.5 py-2.5 text-sm" role="status">
              <strong>{callSelection.size + 1} of {MAX_GROUP_CALL} people</strong> in this call
              {' '}(you + {callSelection.size} invited).
              {callSelectionFull
                ? ' The call is full — remove someone to invite another person.'
                : ` You can invite up to ${maxInvitees} members.`}
            </p>

            {callCandidates.length > maxInvitees && (
              <label className="mt-3 flex min-h-[44px] items-center gap-2 rounded-full bg-zinc-100 py-1 pl-3 pr-1 dark:bg-zinc-800">
                <Search className="h-4 w-4 shrink-0 text-zinc-400" />
                <input value={callSearch} onChange={(e) => setCallSearch(e.target.value)}
                  placeholder="Search members…" aria-label="Search members to invite"
                  className="min-w-0 w-full bg-transparent text-base outline-none sm:text-sm" />
                {callSearch && (
                  <button type="button" onClick={() => setCallSearch('')} aria-label="Clear member search"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-400">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </label>
            )}

            <div className="mt-2 min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
              {!members && (
                <p className="py-6 text-center text-sm text-zinc-500">Loading members…</p>
              )}
              {members && callCandidates.length === 0 && (
                <p className="py-6 text-center text-sm text-zinc-500">No other members to call yet — invite people to the group first.</p>
              )}
              {(members?.length ?? 0) >= 100 && (
                <p className="px-2.5 pb-1 pt-2 text-xs text-zinc-400">Showing the first 100 members.</p>
              )}
              {callCandidates.length > 0 && visibleCallCandidates.length === 0 && (
                <p className="py-6 text-center text-sm text-zinc-500">No members match “{callSearch.trim()}”.</p>
              )}
              {visibleCallCandidates.map((m) => {
                const checked = callSelection.has(m.user_id)
                const disabled = !checked && callSelectionFull
                return (
                  <button key={m.user_id} type="button" disabled={disabled}
                    aria-pressed={checked}
                    aria-label={disabled
                      ? `${m.profile.display_name} cannot be added — the call already has ${MAX_GROUP_CALL} people`
                      : `${checked ? 'Remove' : 'Invite'} ${m.profile.display_name}`}
                    onClick={() => toggleCallInvitee(m.user_id)}
                    className={`flex min-h-[56px] w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition ${checked ? 'bg-brand-gradient-soft' : ''} ${disabled ? 'opacity-45' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800'}`}>
                    <Avatar profile={m.profile} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{m.profile.display_name}</span>
                      <span className="block truncate text-xs text-zinc-500">@{m.profile.username}{m.role !== 'member' ? ` · ${m.role}` : ''}</span>
                    </span>
                    <span aria-hidden className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${checked ? 'border-brand-pink bg-brand-pink text-white' : 'border-zinc-300 text-transparent dark:border-zinc-600'}`}>
                      <Check className="h-4 w-4" />
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
              {callSelection.size > 0 && (
                <button type="button" className="btn-ghost min-h-[44px] border border-zinc-300 !px-4 text-sm dark:border-zinc-700"
                  onClick={() => setCallSelection(new Set())}>
                  Clear
                </button>
              )}
              <button type="button" className="btn-brand min-w-[10rem] flex-1 !py-2.5 text-sm"
                disabled={callSelection.size === 0 || groupCallPhase !== 'idle'}
                onClick={startPickedCall}>
                {callPicker === 'video' ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
                {callSelection.size === 0
                  ? 'Select at least 1 person'
                  : `Start ${callPicker} call (${callSelection.size + 1} people)`}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
