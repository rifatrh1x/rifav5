import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, MessageCircle, Plus, Shield, UserMinus, UserPlus, Users, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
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
  const [inviteQuery, setInviteQuery] = useState('')
  const [inviteFeedback, setInviteFeedback] = useState<string | null>(null)
  const [invitingId, setInvitingId] = useState<string | null>(null)

  const { data: groups, isLoading } = useQuery({
    queryKey: ['groups'],
    queryFn: async () => {
      const { data, error: err } = await supabase.from('groups').select('*')
        .order('member_count', { ascending: false }).limit(50)
      if (err) throw err
      return (data ?? []) as unknown as Group[]
    },
  })

  const { data: myMemberships } = useQuery({
    queryKey: ['my-groups', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from('group_members').select('group_id, role, status').eq('user_id', user!.id)
      return new Map(((data ?? []) as { group_id: string; role: string; status: string }[]).map((m) => [m.group_id, m]))
    },
  })

  const { data: groupPosts, isLoading: groupPostsLoading } = useQuery({
    queryKey: ['group-posts', selected?.id],
    enabled: !!selected,
    queryFn: async () => {
      const { data, error: err } = await supabase.from('posts').select(POST_SELECT)
        .eq('group_id', selected!.id).order('published_at', { ascending: false }).limit(30)
      if (err) throw err
      return (data ?? []) as unknown as PostWithAuthor[]
    },
  })

  const { data: members } = useQuery({
    queryKey: ['group-members', selected?.id],
    enabled: !!selected,
    queryFn: async () => {
      const { data } = await supabase.from('group_members')
        .select('user_id, role, status, profile:profiles!group_members_user_id_fkey(*)')
        .eq('group_id', selected!.id).eq('status', 'member').limit(100)
      return ((data ?? []) as unknown as MemberRow[])
    },
  })

  const { data: inviteCandidates } = useQuery({
    queryKey: ['group-invite-search', selected?.id, inviteQuery],
    enabled: !!user && !!selected && inviteQuery.trim().length >= 2,
    queryFn: async () => {
      const q = inviteQuery.trim()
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

  const myRole = selected ? myMemberships?.get(selected.id) : undefined
  const canPost = myRole?.status === 'member'
  const canModerate = canPost && ['owner', 'admin', 'moderator'].includes(myRole?.role ?? '')
  const canAdmin = canPost && ['owner', 'admin'].includes(myRole?.role ?? '')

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
    const { error: err } = await supabase.from('group_posts').update({ status, reviewed_by: user.id }).eq('id', groupPostId)
    if (err) { setError(`Could not ${status === 'approved' ? 'approve' : 'reject'} the post: ${err.message}`); return }
    setError(null)
    invalidateGroup()
  }

  async function answerJoinRequest(member: MemberRow, approve: boolean) {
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
    const { error: err } = await supabase.from('group_members').update({ role })
      .eq('group_id', selected.id).eq('user_id', member.user_id)
    if (err) { setError(`Could not change the role: ${err.message}`); return }
    setError(null)
    invalidateGroup()
  }

  async function removeMember(member: MemberRow) {
    if (!selected) return
    const { error: err } = await supabase.from('group_members').delete()
      .eq('group_id', selected.id).eq('user_id', member.user_id)
    if (err) { setError(`Could not remove the member: ${err.message}`); return }
    setError(null)
    invalidateGroup()
  }

  async function setBanned(member: MemberRow, banned: boolean) {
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

  async function createGroup(e: FormEvent) {
    e.preventDefault()
    if (!requireAuth()) return
    if (!user) return
    setError(null)
    const slug = `${slugify(name)}-${Math.random().toString(36).slice(2, 6)}`
    const { data: group, error: err } = await supabase.from('groups').insert({
      name: name.trim(), slug, description: description.trim(), rules: rules.trim(),
      privacy, owner_id: user.id, allow_confessions: confessions,
    }).select('*').single()
    if (err) { setError(err.message); return }
    const { error: memberErr } = await supabase.from('group_members').insert({ group_id: group.id, user_id: user.id, role: 'owner', status: 'member' })
    if (memberErr) { setError(`The group was created, but adding you as its owner failed: ${memberErr.message}`); return }
    setShowCreate(false)
    setName(''); setDescription(''); setRules('')
    void queryClient.invalidateQueries({ queryKey: ['groups'] })
    void queryClient.invalidateQueries({ queryKey: ['my-groups'] })
    setSelected(group as unknown as Group)
  }

  async function joinLeave(group: Group) {
    if (!requireAuth()) return
    if (!user) return
    const membership = myMemberships?.get(group.id)
    const { error: err } = membership?.status === 'member'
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
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-2xl font-extrabold"><Users className="h-6 w-6 text-brand-violet" /> Groups</h1>
        <button
          type="button"
          className="btn-brand !px-4 !py-2 text-sm"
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
            <label className="flex items-center gap-2">
              Privacy
              <select className="rounded-full bg-zinc-100 px-3 py-1.5 dark:bg-zinc-800" value={privacy}
                onChange={(e) => setPrivacy(e.target.value as 'public' | 'private')} aria-label="Group privacy">
                <option value="public">Public</option>
                <option value="private">Private</option>
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={confessions} onChange={(e) => setConfessions(e.target.checked)} className="h-4 w-4 accent-pink-500" />
              Allow anonymous confessions
            </label>
          </div>
          {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
          <button type="submit" className="btn-brand">Create group</button>
        </form>
      )}

      {isLoading && <ListSkeleton rows={3} label="Loading groups" />}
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
              <li key={group.id} className="card flex items-center gap-3 p-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-lg font-bold text-white">
                  {group.name.slice(0, 1).toUpperCase()}
                </span>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setSelected(group)}>
                  <span className="block truncate font-semibold">{group.name}</span>
                  <span className="block truncate text-sm text-zinc-500">
                    {group.privacy === 'private' ? '🔒 Private' : '🌍 Public'} · {group.member_count} members
                  </span>
                  {group.description && <span className="block truncate text-sm text-zinc-500">{group.description}</span>}
                </button>
                <button type="button" className="btn-brand !px-4 !py-2 text-sm" onClick={() => void joinLeave(group)}>
                  {membership?.status === 'member' ? 'Leave' : membership?.status === 'pending' ? 'Requested' : 'Join'}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {selected && (
        <div className="space-y-4">
          <section className="card overflow-hidden" aria-label="Group details">
            <div className="h-28 w-full bg-brand-gradient">
              {selected.cover_url && <img src={selected.cover_url} alt="" decoding="async" className="img-fade h-full w-full object-cover" />}
            </div>
            <div className="p-4">
              <button type="button" className="mb-2 text-sm font-medium text-brand-violet hover:underline" onClick={() => setSelected(null)}>
                ← All groups
              </button>
              <h2 className="text-xl font-bold">{selected.name}</h2>
              <p className="text-sm text-zinc-500">
                {selected.privacy === 'private' ? '🔒 Private' : '🌍 Public'} · {selected.member_count} members
                {myRole && <> · You're a {myRole.role}</>}
              </p>
              {selected.description && <p className="mt-2">{selected.description}</p>}
              {selected.rules && (
                <p className="mt-2 flex gap-2 rounded-2xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
                  <Shield className="h-4 w-4 shrink-0" /> {selected.rules}
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="btn-brand !px-4 !py-2 text-sm" onClick={() => void joinLeave(selected)}>
                  {myRole?.status === 'member' ? 'Leave group' : 'Join group'}
                </button>
                {canPost && (
                  <button type="button" className="btn-ghost border border-zinc-300 !px-4 dark:border-zinc-700" onClick={() => void openGroupChat(selected)}>
                    <MessageCircle className="h-4 w-4" /> Group chat
                  </button>
                )}
              </div>
              {members && members.length > 0 && (
                <div className="mt-4">
                  <h3 className="mb-2 text-sm font-semibold text-zinc-500">Members</h3>
                  <div className="flex flex-wrap gap-2">
                    {members.map((m) => (
                      <span key={m.profile.id} className="flex items-center gap-1.5 rounded-full bg-zinc-100 py-1 pl-1 pr-3 text-xs dark:bg-zinc-800">
                        <Avatar profile={m.profile} size="xs" /> {m.profile.display_name}
                        {m.role !== 'member' && <em className="text-brand-pink">· {m.role}</em>}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
          {canPost && (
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
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {person.display_name} <span className="text-zinc-500">@{person.username}</span>
                    </span>
                    <button
                      type="button"
                      className="btn-brand !px-3.5 !py-1.5 text-xs"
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
          {canModerate && (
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
                        <button type="button" className="btn-brand !px-3.5 !py-1.5 text-xs" onClick={() => void reviewPost(row.id, 'approved')}>
                          <Check className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button type="button" className="btn-ghost border border-zinc-300 !px-3.5 !py-1.5 text-xs text-red-500 dark:border-zinc-700" onClick={() => void reviewPost(row.id, 'rejected')}>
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
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {m.profile.display_name} <span className="text-zinc-500">@{m.profile.username}</span>
                      </span>
                      <button type="button" className="btn-brand !px-3.5 !py-1.5 text-xs" onClick={() => void answerJoinRequest(m, true)}>
                        <Check className="h-3.5 w-3.5" /> Accept
                      </button>
                      <button type="button" className="btn-ghost border border-zinc-300 !px-3.5 !py-1.5 text-xs dark:border-zinc-700" onClick={() => void answerJoinRequest(m, false)}>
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
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {m.profile.display_name} <span className="text-zinc-500">@{m.profile.username}</span>
                        </span>
                        {canAdmin && !isOwnerRow && !isSelf ? (
                          <select
                            value={m.role}
                            onChange={(e) => void setMemberRole(m, e.target.value as GroupRole)}
                            className="rounded-full bg-zinc-100 px-2.5 py-1.5 text-xs dark:bg-zinc-800"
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
                            <button type="button" className="btn-ghost !px-2.5 !py-1.5 text-xs" onClick={() => void removeMember(m)} aria-label={`Remove ${m.profile.display_name}`}>
                              <UserMinus className="h-3.5 w-3.5" /> Remove
                            </button>
                            {canAdmin && (
                              <button type="button" className="btn-ghost !px-2.5 !py-1.5 text-xs text-red-500" onClick={() => void setBanned(m, true)} aria-label={`Ban ${m.profile.display_name}`}>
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
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {m.profile.display_name} <span className="text-zinc-500">@{m.profile.username}</span>
                        </span>
                        <button type="button" className="btn-ghost border border-zinc-300 !px-3.5 !py-1.5 text-xs dark:border-zinc-700" onClick={() => void setBanned(m, false)}>
                          Unban
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {canPost
            ? <PostComposer groupId={selected.id} />
            : user
              ? <p className="card p-4 text-center text-sm text-zinc-500">Join this group to post and chat.</p>
              : (
                <button type="button" className="card w-full p-4 text-center text-sm text-zinc-500" onClick={() => requireAuth()}>
                  Log in and join this group to post and chat.
                </button>
              )}
          {groupPostsLoading && <PostCardSkeleton />}
          {visibleGroupPosts.map((post) => <PostCard key={post.id} post={post} />)}
          {!groupPostsLoading && visibleGroupPosts.length === 0 && <p className="card p-6 text-center text-sm text-zinc-500">No group posts yet.</p>}
        </div>
      )}
    </div>
  )
}
