import { memo, useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, CheckCheck, ImagePlus, MoreHorizontal, PenSquare, Send, Trash2, Users, X } from 'lucide-react'
import { compressImage, supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import type { ConversationWithPeers, Message, Profile } from '../types/database'
import Avatar from '../components/Avatar'
import EmptyState from '../components/EmptyState'
import { ChatListSkeleton } from '../components/Skeletons'
import { MessageCircle } from 'lucide-react'

function peerOf(conv: ConversationWithPeers, myId: string): Profile | undefined {
  return conv.members.find((m) => m.id !== myId) ?? conv.members[0]
}

function titleOf(conv: ConversationWithPeers, myId: string): string {
  if (conv.kind === 'group') return conv.title ?? 'Group chat'
  return peerOf(conv, myId)?.display_name ?? 'Chat'
}

/** Messenger-style timestamp for the chat list: time today, weekday this week, date after that. */
function formatListTime(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  }
  if (now.getTime() - d.getTime() < 7 * 86400_000) {
    return d.toLocaleDateString(undefined, { weekday: 'short' })
  }
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/**
 * One conversation-list row, memoized: the list re-renders on every menu
 * toggle / cache update, and without memo every row (avatar, preview,
 * badge) re-rendered with it.
 */
const ConversationRow = memo(function ConversationRow({
  conv,
  myId,
  active,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  onDelete,
}: {
  conv: ConversationWithPeers
  myId: string
  active: boolean
  menuOpen: boolean
  onToggleMenu: (id: string) => void
  onCloseMenu: () => void
  onDelete: (conv: ConversationWithPeers) => void
}) {
  const peer = peerOf(conv, myId)
  const title = titleOf(conv, myId)
  return (
    <li className="relative flex items-center">
      <Link to={`/messages/${conv.id}`}
        className={`flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-2 transition hover:bg-zinc-100 dark:hover:bg-zinc-800 ${active ? 'bg-brand-gradient-soft' : ''}`}>
        <Avatar profile={conv.kind === 'group' ? null : peer} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className={`truncate text-sm ${conv.unread_count > 0 ? 'font-bold' : 'font-semibold'}`}>{title}</span>
            <span className="shrink-0 text-[11px] text-zinc-400">{formatListTime(conv.last_message_at)}</span>
          </span>
          <span className="flex items-center justify-between gap-2">
            <span className={`block truncate text-xs ${conv.unread_count > 0 ? 'font-semibold text-zinc-800 dark:text-zinc-100' : 'text-zinc-500'}`}>
              {conv.last_message?.sender_id === myId ? 'You: ' : ''}
              {conv.is_request ? 'Message request · ' : ''}
              {conv.last_message ? (conv.last_message.is_deleted ? 'Message deleted' : conv.last_message.content || '📷 Photo') : 'Say hello 👋'}
            </span>
            {conv.unread_count > 0 && (
              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-pink px-1 text-[11px] font-bold text-white">
                {conv.unread_count}
              </span>
            )}
          </span>
        </span>
      </Link>
      <button
        type="button"
        className="btn-ghost shrink-0 !p-1.5"
        aria-label={`Options for ${title}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => onToggleMenu(conv.id)}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {menuOpen && (
        <>
          <button type="button" aria-hidden tabIndex={-1} className="fixed inset-0 z-10 cursor-default"
            onClick={onCloseMenu} />
          <div role="menu" className="glass modal-pop absolute right-1 top-11 z-20 w-52 rounded-2xl border border-zinc-200 p-1.5 shadow-soft dark:border-zinc-700">
            <button
              type="button" role="menuitem"
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-red-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              onClick={() => onDelete(conv)}
            >
              <Trash2 className="h-4 w-4" /> Delete conversation
            </button>
            <p className="px-3 pb-1.5 pt-0.5 text-[11px] leading-snug text-zinc-500">
              Removes this chat from your list.
            </p>
          </div>
        </>
      )}
    </li>
  )
})

type MoodNote = { user_id: string; emoji: string; text: string; created_at: string }

/**
 * Messenger-style Notes row: the latest unexpired mood/note
 * (mood_statuses — set from the composer's Note tab) for me and everyone
 * else, as a bubble over each avatar. Tapping someone's note opens a chat
 * with them; tapping mine goes home to edit it in the composer.
 */
function NotesRow({ onOpenChat, onEditMine }: { onOpenChat: (person: Profile) => void; onEditMine: () => void }) {
  const { user } = useAuth()
  const { data: notes } = useQuery({
    queryKey: ['mood-notes'],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from('mood_statuses')
        .select('user_id, emoji, text, created_at')
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(50)
      const latest = new Map<string, MoodNote>()
      for (const row of (data ?? []) as MoodNote[]) {
        if (!latest.has(row.user_id)) latest.set(row.user_id, row)
      }
      const ids = [...latest.keys()]
      if (ids.length === 0) return []
      const { data: profs } = await supabase.from('profiles').select('*').in('id', ids)
      const byId = new Map(((profs ?? []) as unknown as Profile[]).map((p) => [p.id, p]))
      return [...latest.values()]
        .map((note) => ({ note, profile: byId.get(note.user_id) }))
        .filter((x): x is { note: MoodNote; profile: Profile } => !!x.profile)
        .sort((a, b) => (a.profile.id === user!.id ? -1 : b.profile.id === user!.id ? 1 : 0))
    },
  })
  if (!notes?.length) return null
  return (
    <div className="mb-2 flex gap-4 overflow-x-auto px-1 pb-1 pt-4" aria-label="Notes from people">
      {notes.map(({ note, profile: person }) => {
        const mine = person.id === user!.id
        return (
          <button
            key={person.id}
            type="button"
            className="flex w-16 shrink-0 flex-col items-center gap-1"
            onClick={() => (mine ? onEditMine() : onOpenChat(person))}
            aria-label={mine ? 'Your note — tap to edit' : `${person.display_name}'s note: ${note.emoji} ${note.text}`}
          >
            <span className="relative">
              <span className="absolute -top-3.5 left-1/2 z-10 max-w-28 -translate-x-1/2 truncate whitespace-nowrap rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium shadow-soft dark:bg-zinc-700">
                {note.emoji}{note.text ? ` ${note.text}` : ''}
              </span>
              <Avatar profile={person} size="lg" />
            </span>
            <span className="w-16 truncate text-center text-[11px] text-zinc-500">
              {mine ? 'Your note' : person.display_name.split(' ')[0]}
            </span>
          </button>
        )
      })}
    </div>
  )
}

export default function Messages() {
  const { user, profile: me } = useAuth()
  const { conversationId } = useParams<{ conversationId: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [showNew, setShowNew] = useState(false)
  const [newMode, setNewMode] = useState<'direct' | 'group'>('direct')
  const [selectedPeople, setSelectedPeople] = useState<Profile[]>([])
  const [groupTitle, setGroupTitle] = useState('')
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const [peopleQuery, setPeopleQuery] = useState('')
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [typingName, setTypingName] = useState<string | null>(null)
  // Round 8: chat actions used to fail silently (a typed message simply
  // vanished). Errors now show above the composer and drafts are restored.
  const [chatError, setChatError] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The open chat's realtime channel, reused by the typing broadcast —
  // broadcastTyping used to create and tear down a brand-new channel
  // on every single keystroke.
  const chatChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)
  const lastTypingAt = useRef(0)

  const { data: conversations, isLoading: conversationsLoading } = useQuery({
    queryKey: ['conversations', user?.id],
    enabled: !!user,
    queryFn: async () => {
      // PERF: this used to run 3 SEQUENTIAL queries PER conversation
      // (members, last message, unread count) inside a for-loop —
      // 1 + 3N round trips, one after another, which is why the page
      // got slower with every chat Rifat had. Now: memberships in one
      // query, ALL members for those conversations in one batched
      // .in() query, and the per-conversation last-message/unread
      // lookups in parallel (Promise.all) with only the columns the
      // list actually renders.
      const { data: mine, error } = await supabase
        .from('conversation_members')
        .select('conversation_id, last_read_at, conversation:conversations(*)')
        .eq('user_id', user!.id)
        .limit(100)
      if (error) throw error
      const rows = ((mine ?? []) as unknown as {
        conversation_id: string
        last_read_at: string
        conversation: ConversationWithPeers | null
      }[]).filter((r) => !!r.conversation)
      if (rows.length === 0) return [] as ConversationWithPeers[]
      const convIds = rows.map((r) => r.conversation_id)

      const { data: memberRows } = await supabase
        .from('conversation_members')
        .select('conversation_id, profile:profiles!conversation_members_user_id_fkey(*)')
        .in('conversation_id', convIds)
      const membersByConv = new Map<string, Profile[]>()
      for (const m of (memberRows ?? []) as unknown as { conversation_id: string; profile: Profile }[]) {
        if (!m.profile) continue
        const list = membersByConv.get(m.conversation_id) ?? []
        list.push(m.profile)
        membersByConv.set(m.conversation_id, list)
      }

      const enriched = await Promise.all(rows.map(async (row) => {
        const conv = row.conversation!
        const [{ data: lastMsgs }, { count }] = await Promise.all([
          supabase
            .from('messages')
            .select('id, conversation_id, sender_id, content, media_url, media_type, reply_to_id, is_deleted, created_at')
            .eq('conversation_id', conv.id)
            .order('created_at', { ascending: false }).limit(1),
          supabase
            .from('messages').select('id', { count: 'exact', head: true })
            .eq('conversation_id', conv.id).neq('sender_id', user!.id)
            .gt('created_at', row.last_read_at),
        ])
        return {
          ...conv,
          members: membersByConv.get(conv.id) ?? [],
          last_message: ((lastMsgs ?? [])[0] as Message | undefined) ?? null,
          unread_count: count ?? 0,
        } as ConversationWithPeers
      }))
      return enriched.sort((a, b) => (a.last_message_at < b.last_message_at ? 1 : -1))
    },
  })

  const { data: people } = useQuery({
    queryKey: ['people-search', peopleQuery],
    enabled: showNew && peopleQuery.trim().length >= 2,
    queryFn: async () => {
      const q = peopleQuery.trim()
      const { data } = await supabase.from('profiles').select('*')
        .or(`display_name.ilike.%${q}%,username.ilike.%${q}%`)
        .neq('id', user!.id).limit(8)
      return (data ?? []) as unknown as Profile[]
    },
  })

  const { data: messages, isLoading: messagesLoading, isError: messagesError, refetch: refetchMessages } = useQuery({
    queryKey: ['messages', conversationId],
    enabled: !!conversationId,
    queryFn: async () => {
      // Newest 100, fetched newest-first and reversed for display.
      // This used to be ascending + limit 200, which returned the
      // OLDEST messages — in a long chat the newest messages (the
      // whole point of opening it) never loaded at all.
      const { data, error } = await supabase.from('messages')
        .select('id, conversation_id, sender_id, content, media_url, media_type, reply_to_id, is_deleted, created_at')
        .eq('conversation_id', conversationId!)
        .order('created_at', { ascending: false }).limit(100)
      if (error) throw error
      return ((data ?? []) as unknown as Message[]).reverse()
    },
  })

  const activeConv = conversations?.find((c) => c.id === conversationId)
  const lastMessageId = messages?.[messages.length - 1]?.id

  // Mark the open conversation as read when it opens and when a new
  // message lands. The unread badge is zeroed directly in the cache —
  // this used to invalidate the whole conversations query, which
  // refetched the entire list after EVERY message (a refetch storm
  // on top of the already-heavy list query).
  useEffect(() => {
    if (!conversationId || !user || !lastMessageId) return
    void supabase.from('conversation_members')
      .update({ last_read_at: new Date().toISOString() })
      .eq('conversation_id', conversationId).eq('user_id', user.id)
      .then(() => {
        queryClient.setQueryData<ConversationWithPeers[]>(['conversations', user.id], (old) =>
          old?.map((c) => (c.id === conversationId ? { ...c, unread_count: 0 } : c)))
      })
  }, [conversationId, user, lastMessageId, queryClient])

  // Realtime: new messages + typing indicators for the open conversation.
  useEffect(() => {
    if (!conversationId) return
    const channel = supabase.channel(`chat-${conversationId}`, { config: { broadcast: { self: false } } })
    chatChannelRef.current = channel
    channel
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] }) })
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] }) })
      .on('broadcast', { event: 'typing' }, (payload) => {
        const name = (payload.payload as { name?: string }).name
        if (name) {
          setTypingName(name)
          if (typingTimeout.current) clearTimeout(typingTimeout.current)
          typingTimeout.current = setTimeout(() => setTypingName(null), 2500)
        }
      })
      .subscribe()
    return () => {
      if (chatChannelRef.current === channel) chatChannelRef.current = null
      void supabase.removeChannel(channel)
    }
  }, [conversationId, queryClient])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages?.length])

  async function startChat(person: Profile) {
    if (!user) return
    // Reuse an existing direct conversation with this person when there is one.
    const existing = conversations?.find(
      (c) => c.kind === 'direct' && c.members.some((m) => m.id === person.id),
    )
    if (existing) { setShowNew(false); navigate(`/messages/${existing.id}`); return }
    const { data: followsBack } = await supabase.from('follows')
      .select('follower_id').eq('follower_id', person.id).eq('following_id', user.id).maybeSingle()
    const convId = crypto.randomUUID()
    const { error } = await supabase.from('conversations')
      .insert({ id: convId, kind: 'direct', created_by: user.id, is_request: !followsBack })
    if (error) { setChatError(`Could not start the chat: ${error.message}`); return }
    const { error: memberError } = await supabase.from('conversation_members').insert([
      { conversation_id: convId, user_id: user.id },
      { conversation_id: convId, user_id: person.id },
    ])
    if (memberError) { setChatError(`Could not start the chat: ${memberError.message}`); return }
    setChatError(null)
    await queryClient.invalidateQueries({ queryKey: ['conversations'] })
    setShowNew(false)
    navigate(`/messages/${convId}`)
  }

  function togglePerson(person: Profile) {
    setSelectedPeople((prev) =>
      prev.some((p) => p.id === person.id) ? prev.filter((p) => p.id !== person.id) : [...prev, person],
    )
  }

  async function createGroupChat() {
    if (!user || selectedPeople.length < 2 || creatingGroup) return
    setCreatingGroup(true)
    const convId = crypto.randomUUID()
    const title = groupTitle.trim()
      || selectedPeople.map((p) => p.display_name.split(' ')[0]).join(', ')
    const { error } = await supabase.from('conversations')
      .insert({ id: convId, kind: 'group', title, created_by: user.id, is_request: false })
    if (error) { setCreatingGroup(false); setChatError(`Could not create the group chat: ${error.message}`); return }
    const { error: memberError } = await supabase.from('conversation_members').insert([
      { conversation_id: convId, user_id: user.id },
      ...selectedPeople.map((p) => ({ conversation_id: convId, user_id: p.id })),
    ])
    setCreatingGroup(false)
    if (memberError) { setChatError(`Could not create the group chat: ${memberError.message}`); return }
    setChatError(null)
    await queryClient.invalidateQueries({ queryKey: ['conversations'] })
    setShowNew(false)
    setSelectedPeople([])
    setGroupTitle('')
    setPeopleQuery('')
    navigate(`/messages/${convId}`)
  }

  const toggleMenu = useCallback((id: string) => {
    setOpenMenuId((prev) => (prev === id ? null : id))
  }, [])
  const closeMenu = useCallback(() => setOpenMenuId(null), [])

  const deleteConversation = useCallback(async (conv: ConversationWithPeers) => {
    if (!user) return
    setOpenMenuId(null)
    const wasLastMember = conv.members.length <= 1
    const { error } = await supabase.from('conversation_members').delete()
      .eq('conversation_id', conv.id).eq('user_id', user.id)
    if (error) { setChatError(`Could not delete the conversation: ${error.message}`); return }
    // Remove the conversation row itself when nobody is left in it, or when
    // I created this 1:1 chat — the conversations_delete policy allows both.
    if (wasLastMember || (conv.kind === 'direct' && conv.created_by === user.id)) {
      await supabase.from('conversations').delete().eq('id', conv.id)
    }
    if (conversationId === conv.id) navigate('/messages')
    void queryClient.invalidateQueries({ queryKey: ['conversations'] })
  }, [user, conversationId, navigate, queryClient])

  async function broadcastTyping() {
    if (!conversationId || !me) return
    // Throttled to one ping per 2s, sent over the already-open chat
    // channel (see chatChannelRef) instead of building a new channel
    // per keystroke.
    const now = Date.now()
    if (now - lastTypingAt.current < 2000) return
    lastTypingAt.current = now
    const channel = chatChannelRef.current
    if (!channel) return
    await channel.send({ type: 'broadcast', event: 'typing', payload: { name: me.display_name } }).catch(() => undefined)
  }

  async function send(e: FormEvent) {
    e.preventDefault()
    if (!user || !conversationId || !draft.trim()) return
    const content = draft.trim()
    const replyId = replyTo?.id ?? null
    setDraft('')
    setReplyTo(null)
    const { error } = await supabase.from('messages').insert({
      conversation_id: conversationId,
      sender_id: user.id,
      content,
      reply_to_id: replyId,
    })
    if (error) {
      // Restore the draft so a failed send never eats the user's words.
      setDraft(content)
      setChatError(`Message not sent: ${error.message}`)
      return
    }
    setChatError(null)
    void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
    void queryClient.invalidateQueries({ queryKey: ['conversations'] })
  }

  async function sendImage(file: File) {
    if (!user || !conversationId) return
    const prepared = await compressImage(file)
    const path = `${user.id}/${crypto.randomUUID()}.jpg`
    const { error } = await supabase.storage.from('message-media').upload(path, prepared, { contentType: 'image/jpeg' })
    if (error) { setChatError(`Image not sent: ${error.message}`); return }
    const { data } = await supabase.storage.from('message-media').createSignedUrl(path, 60 * 60 * 24 * 7)
    if (!data?.signedUrl) { setChatError('Image not sent: could not create a link for it.'); return }
    const { error: msgError } = await supabase.from('messages').insert({
      conversation_id: conversationId, sender_id: user.id, content: '', media_url: data.signedUrl, media_type: 'image',
    })
    if (msgError) { setChatError(`Image not sent: ${msgError.message}`); return }
    setChatError(null)
    void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
  }

  async function deleteMessage(msg: Message) {
    const { error } = await supabase.from('messages').update({ is_deleted: true, content: '' }).eq('id', msg.id)
    if (error) { setChatError(`Could not delete the message: ${error.message}`); return }
    void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
  }

  async function acceptRequest() {
    if (!conversationId) return
    const { error } = await supabase.from('conversations').update({ is_request: false }).eq('id', conversationId)
    if (error) { setChatError(`Could not accept the request: ${error.message}`); return }
    void queryClient.invalidateQueries({ queryKey: ['conversations'] })
  }

  if (!user) return null

  return (
    <div className="mx-auto w-full max-w-5xl">
      {chatError && !conversationId && (
        <p role="alert" className="mb-3 rounded-2xl bg-red-100 px-4 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-200">{chatError}</p>
      )}
    <div className="flex gap-4">
      {/* Conversation list */}
      <section className={`card w-full shrink-0 p-3 sm:w-80 ${conversationId ? 'hidden sm:block' : ''}`} aria-label="Conversations">
        <div className="mb-2 flex items-center justify-between px-1">
          <h1 className="text-lg font-bold">Messages</h1>
          <button type="button" className="btn-ghost !p-2" aria-label="New message" onClick={() => setShowNew(!showNew)}>
            <PenSquare className="h-5 w-5" />
          </button>
        </div>
        <NotesRow onOpenChat={(person) => void startChat(person)} onEditMine={() => navigate('/')} />
        {showNew && (
          <div className="mb-3 space-y-2 px-1">
            <div className="flex gap-2" role="tablist" aria-label="New conversation type">
              <button
                type="button" role="tab" aria-selected={newMode === 'direct'}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${newMode === 'direct' ? 'bg-brand-gradient text-white' : 'bg-zinc-100 dark:bg-zinc-800'}`}
                onClick={() => setNewMode('direct')}
              >
                Direct message
              </button>
              <button
                type="button" role="tab" aria-selected={newMode === 'group'}
                className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium ${newMode === 'group' ? 'bg-brand-gradient text-white' : 'bg-zinc-100 dark:bg-zinc-800'}`}
                onClick={() => setNewMode('group')}
              >
                <Users className="h-3.5 w-3.5" /> New group chat
              </button>
            </div>
            <input className="input" placeholder={newMode === 'group' ? 'Search people to add…' : 'Search people to message…'} value={peopleQuery}
              onChange={(e) => setPeopleQuery(e.target.value)} aria-label="Search people" />
            {newMode === 'group' && selectedPeople.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedPeople.map((p) => (
                  <button key={p.id} type="button" title="Tap to remove"
                    className="flex items-center gap-1 rounded-full bg-brand-gradient-soft px-2.5 py-1 text-xs font-medium"
                    onClick={() => togglePerson(p)}>
                    {p.display_name.split(' ')[0]} <X className="h-3 w-3" />
                  </button>
                ))}
              </div>
            )}
            {people?.map((person) => {
              const picked = selectedPeople.some((p) => p.id === person.id)
              return (
                <button key={person.id} type="button" className="flex w-full items-center gap-2 rounded-2xl p-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  onClick={() => (newMode === 'group' ? togglePerson(person) : void startChat(person))}>
                  <Avatar profile={person} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{person.display_name}</span>
                    <span className="block truncate text-xs text-zinc-500">@{person.username}</span>
                  </span>
                  {newMode === 'group' && (
                    <span className={`flex h-5 w-5 items-center justify-center rounded-full border ${picked ? 'border-transparent bg-brand-gradient text-white' : 'border-zinc-300 dark:border-zinc-600'}`}>
                      {picked && <Check className="h-3.5 w-3.5" />}
                    </span>
                  )}
                </button>
              )
            })}
            {newMode === 'group' && (
              <div className="space-y-2 pt-1">
                <input className="input" placeholder="Group name (optional)" value={groupTitle} maxLength={60}
                  onChange={(e) => setGroupTitle(e.target.value)} aria-label="Group chat name" />
                <button
                  type="button"
                  className="btn-brand w-full !py-2 text-sm"
                  disabled={selectedPeople.length < 2 || creatingGroup}
                  onClick={() => void createGroupChat()}
                >
                  {creatingGroup ? 'Creating…' : selectedPeople.length < 2
                    ? `Pick at least 2 people (${selectedPeople.length}/2)`
                    : `Create group chat (${selectedPeople.length} people)`}
                </button>
              </div>
            )}
          </div>
        )}
        {conversationsLoading && <ChatListSkeleton />}
        {conversations?.length === 0 && (
          <EmptyState
            bare
            icon={MessageCircle}
            title="No conversations yet"
            subtitle="Find someone you know and say hello — your chats will live here."
            action={(
              <button type="button" className="btn-brand !px-4 !py-2 text-sm" onClick={() => setShowNew(true)}>
                <PenSquare className="h-4 w-4" /> Start a chat
              </button>
            )}
          />
        )}
        <ul className="space-y-1">
          {conversations?.map((conv) => (
            <ConversationRow
              key={conv.id}
              conv={conv}
              myId={user.id}
              active={conv.id === conversationId}
              menuOpen={openMenuId === conv.id}
              onToggleMenu={toggleMenu}
              onCloseMenu={closeMenu}
              onDelete={deleteConversation}
            />
          ))}
        </ul>
      </section>

      {/* Chat pane */}
      <section className={`card flex min-h-[70vh] flex-1 flex-col ${conversationId ? '' : 'hidden sm:flex'}`} aria-label="Chat">
        {!conversationId || !activeConv ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <p className="text-lg font-semibold">Pick a conversation 💬</p>
            <p className="text-sm text-zinc-500">Your chats are private and update in real time.</p>
          </div>
        ) : (
          <>
            <header className="flex items-center gap-3 border-b border-zinc-200 p-3 dark:border-zinc-800">
              <button type="button" className="btn-ghost !p-2 sm:hidden" onClick={() => navigate('/messages')} aria-label="Back to conversations">
                <ArrowLeft className="h-5 w-5" />
              </button>
              <Avatar profile={activeConv.kind === 'group' ? null : peerOf(activeConv, user.id)} size="sm" />
              <div>
                <p className="font-semibold leading-tight">{titleOf(activeConv, user.id)}</p>
                <p className="text-xs text-zinc-500">{typingName ? `${typingName} is typing…` : 'Active on Rifav'}</p>
              </div>
            </header>

            {activeConv.is_request && activeConv.created_by !== user.id && (
              <div className="flex items-center justify-between gap-2 bg-brand-gradient-soft px-4 py-2 text-sm">
                <span>This person isn't following you back yet.</span>
                <button type="button" className="btn-brand !px-3 !py-1.5 text-xs" onClick={() => void acceptRequest()}>Accept</button>
              </div>
            )}

            <div className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
              {messagesLoading && (
                <div className="space-y-2" aria-label="Loading messages">
                  <div className="skeleton h-10 w-2/3 !rounded-3xl" aria-hidden />
                  <div className="skeleton ml-auto h-10 w-1/2 !rounded-3xl" aria-hidden />
                  <div className="skeleton h-10 w-3/5 !rounded-3xl" aria-hidden />
                </div>
              )}
              {messagesError && (
                <div className="py-6 text-center">
                  <p role="alert" className="text-sm text-red-500">Messages couldn't load for this chat.</p>
                  <button type="button" className="btn-brand mt-2 !px-4 !py-1.5 text-sm" onClick={() => void refetchMessages()}>
                    Try again
                  </button>
                </div>
              )}
              {messages?.map((msg) => {
                const mine = msg.sender_id === user.id
                const sender = activeConv.members.find((m) => m.id === msg.sender_id)
                const replied = msg.reply_to_id ? messages.find((m) => m.id === msg.reply_to_id) : undefined
                return (
                  <div key={msg.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                    <div className={`group max-w-[78%] rounded-3xl px-4 py-2.5 text-sm shadow-soft ${
                      mine ? 'rounded-br-md bg-brand-gradient text-white' : 'rounded-bl-md bg-zinc-100 dark:bg-zinc-800'
                    }`}>
                      {!mine && activeConv.kind === 'group' && (
                        <p className="mb-0.5 text-xs font-semibold opacity-80">{sender?.display_name}</p>
                      )}
                      {replied && (
                        <p className={`mb-1 rounded-xl px-2 py-1 text-xs ${mine ? 'bg-white/20' : 'bg-zinc-200 dark:bg-zinc-700'}`}>
                          ↩ {replied.is_deleted ? 'Deleted message' : replied.content.slice(0, 80) || '📷 Photo'}
                        </p>
                      )}
                      {msg.is_deleted
                        ? <p className="italic opacity-70">This message was deleted</p>
                        : <>
                            {msg.media_url && msg.media_type === 'image' && (
                              <img src={msg.media_url} alt="Shared photo" loading="lazy" decoding="async" className="img-fade mb-1 max-h-56 rounded-2xl bg-zinc-200/70 object-cover dark:bg-zinc-800" />
                            )}
                            {msg.media_url && msg.media_type === 'audio' && <audio controls src={msg.media_url} className="mb-1" />}
                            {msg.content && <p className="whitespace-pre-wrap break-words">{msg.content}</p>}
                          </>}
                      <p className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${mine ? 'text-white/80' : 'text-zinc-400'}`}>
                        {new Date(msg.created_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                        {mine && <CheckCheck className="h-3 w-3" aria-label="Sent" />}
                      </p>
                      <span className="mt-0.5 hidden gap-2 group-hover:flex">
                        <button type="button" className="text-[11px] underline" onClick={() => setReplyTo(msg)}>Reply</button>
                        {mine && !msg.is_deleted && (
                          <button type="button" className="flex items-center gap-0.5 text-[11px] underline" onClick={() => void deleteMessage(msg)}>
                            <Trash2 className="h-3 w-3" /> Delete
                          </button>
                        )}
                      </span>
                    </div>
                  </div>
                )
              })}
              <div ref={bottomRef} />
            </div>

            {chatError && (
              <p role="alert" className="border-t border-zinc-200 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-zinc-800 dark:bg-red-950/40 dark:text-red-300">
                {chatError}
              </p>
            )}
            <form onSubmit={send} className="border-t border-zinc-200 p-3 dark:border-zinc-800">
              {replyTo && (
                <p className="mb-2 flex items-center justify-between rounded-xl bg-zinc-100 px-3 py-1.5 text-xs dark:bg-zinc-800">
                  <span>Replying to: {replyTo.content.slice(0, 60) || '📷 Photo'}</span>
                  <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply">✕</button>
                </p>
              )}
              <div className="flex items-center gap-2">
                <input ref={fileRef} type="file" accept="image/*" hidden
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void sendImage(f) }} />
                <button type="button" className="btn-ghost !p-2" aria-label="Send a photo" onClick={() => fileRef.current?.click()}>
                  <ImagePlus className="h-5 w-5" />
                </button>
                <label className="sr-only" htmlFor="chat-input">Type a message</label>
                <input id="chat-input" className="input flex-1" placeholder="Message… 😊" value={draft}
                  onChange={(e) => { setDraft(e.target.value); void broadcastTyping() }} maxLength={4000} />
                <button type="submit" className="btn-brand !p-3" aria-label="Send message" disabled={!draft.trim()}>
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </form>
          </>
        )}
      </section>
    </div>
    </div>
  )
}
