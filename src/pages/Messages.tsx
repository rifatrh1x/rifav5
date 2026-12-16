import { memo, useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, Camera, Check, CheckCheck, ChevronDown, Copy, ImagePlus, Info, Mic, MoreHorizontal, PenSquare, Phone, Reply, Search, Send, Smile, ThumbsUp, Trash2, UserPlus, Users, Video, X } from 'lucide-react'
import { compressImage, supabase, uploadToBucket } from '../lib/supabase'
import { CHAT_THEMES, localNickname, localTheme, setLocalNickname, setLocalTheme, themeById } from '../lib/chatPrefs'
import { onPresenceChange } from '../lib/presence'
import { playMessageSound } from '../lib/sound'
import VoiceRecorder, { type RecordedVoice } from '../components/VoiceRecorder'
import VoicePlayer from '../components/VoicePlayer'
import { useAuth } from '../context/AuthContext'
import type { ConversationWithPeers, Message, Profile } from '../types/database'
import Avatar from '../components/Avatar'
import VerifiedBadge from '../components/VerifiedBadge'
import { RichText } from '../components/RichText'
import EmptyState from '../components/EmptyState'
import { ChatListSkeleton } from '../components/Skeletons'
import { Flag, MessageCircle } from 'lucide-react'
import ReportDialog from '../components/ReportDialog'
import AnchoredMenu from '../components/AnchoredMenu'
import MediaLightbox from '../components/MediaLightbox'
import { blockUser, unblockUser, useBlockedIds } from '../lib/moderation'
import { useCall } from '../context/CallContext'
import { peerFromProfile } from '../lib/calls'
import { sanitizeSearchQuery } from '../lib/text'

function peerOf(conv: ConversationWithPeers, myId: string): Profile | undefined {
  return conv.members.find((m) => m.id !== myId) ?? conv.members[0]
}

/** Nickname for a member: DB value wins, localStorage fallback pre-SQL. */
function nickOf(conv: ConversationWithPeers, userId: string): string | null {
  return conv.member_meta?.[userId]?.nickname ?? localNickname(conv.id, userId)
}

function displayNameOf(conv: ConversationWithPeers, person: Profile | undefined): string {
  if (!person) return 'Someone'
  return nickOf(conv, person.id) ?? person.display_name
}

function titleOf(conv: ConversationWithPeers, myId: string): string {
  if (conv.kind === 'group') return conv.title ?? 'Group chat'
  return displayNameOf(conv, peerOf(conv, myId))
}

/** Messenger-style timestamp for the chat list: time today, weekday this week, date after that. */
function formatListTime(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  }
  if (now.getTime() - d.getTime() >= 0 && now.getTime() - d.getTime() < 7 * 86400_000) {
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
  peerOnline,
}: {
  conv: ConversationWithPeers
  myId: string
  active: boolean
  menuOpen: boolean
  onToggleMenu: (id: string) => void
  onCloseMenu: () => void
  onDelete: (conv: ConversationWithPeers) => void
  peerOnline: boolean
}) {
  const peer = peerOf(conv, myId)
  const title = titleOf(conv, myId)
  const menuBtnRef = useRef<HTMLButtonElement>(null)
  return (
    <li className="relative flex items-center">
      <Link to={`/messages/${conv.id}`}
        className={`flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-2 transition hover:bg-zinc-100 dark:hover:bg-zinc-800 ${active ? 'bg-brand-gradient-soft' : ''}`}>
        <span className="relative shrink-0">
          {conv.kind === 'group' && conv.photo_url ? (
            <img src={conv.photo_url} alt="" loading="lazy" className="img-fade h-11 w-11 rounded-full bg-zinc-200/70 object-cover dark:bg-zinc-800" />
          ) : (
            <Avatar profile={conv.kind === 'group' ? null : peer} />
          )}
          {peerOnline && conv.kind === 'direct' && (
            <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white bg-emerald-500 dark:border-zinc-950" aria-label="Active now" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className={`flex min-w-0 items-center gap-1 text-sm ${conv.unread_count > 0 ? 'font-bold' : 'font-semibold'}`}>
              <span className="truncate">{title}</span>
              {conv.kind === 'direct' && <VerifiedBadge profile={peer} className="h-4 w-4" />}
            </span>
            <span className="shrink-0 text-[11px] text-zinc-400">{formatListTime(conv.last_message_at)}</span>
          </span>
          <span className="flex items-center justify-between gap-2">
            <span className={`block truncate text-xs ${conv.unread_count > 0 ? 'font-semibold text-zinc-800 dark:text-zinc-100' : 'text-zinc-500'}`}>
              {conv.last_message?.sender_id === myId ? 'You: ' : ''}
              {conv.is_request ? 'Message request · ' : ''}
              {previewOf(conv.last_message)}
            </span>
            {conv.unread_count > 0 && (
              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-pink px-1 text-[11px] font-bold text-white">
                {conv.unread_count > 99 ? '99+' : conv.unread_count}
              </span>
            )}
          </span>
        </span>
      </Link>
      <button
        ref={menuBtnRef}
        type="button"
        className="btn-ghost shrink-0 !p-2.5"
        aria-label={`Options for ${title}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => onToggleMenu(conv.id)}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      <AnchoredMenu anchorRef={menuBtnRef} open={menuOpen} onClose={onCloseMenu} label="Conversation options">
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
      </AnchoredMenu>
    </li>
  )
})

/** Message row plus the optional voice-duration column (added by the
 *  Part C SQL; absent until then, so always read it defensively). */
type ChatMessage = Message & { audio_duration_sec?: number | null }
type MessageReaction = { message_id: string; user_id: string; emoji: string }
const REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '😡', '👍']
const EMOJI_PICKER = ['😀','😂','🥰','😍','😊','😎','🤔','😴','😢','😭','😡','🥳','👍','👏','🙏','💪','🔥','❤️','💯','🎉','👀','🤝','🌹','☕','🍕','⚽','🎵','✨','😅','🙂','😉','🤗']

/** Chat-list preview text for a message (photo/voice/deleted aware). */
function previewOf(msg: Message | null | undefined): string {
  if (!msg) return 'Say hello 👋'
  if (msg.is_deleted) return 'Message deleted'
  if (msg.content) return msg.content
  if (msg.media_type === 'audio') return '🎤 Voice message'
  if (msg.media_type === 'image') return '📷 Photo'
  if (msg.media_type === 'video') return '🎬 Video'
  return 'Message'
}

/** Date-separator label: Today / Yesterday / weekday / full date. */
function dayLabel(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  if (now.getTime() - d.getTime() >= 0 && now.getTime() - d.getTime() < 7 * 86400_000) return d.toLocaleDateString(undefined, { weekday: 'long' })
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
}

type MoodNote = { user_id: string; emoji: string; text: string; created_at: string }

/** Chat photo whose signed URL is refreshed from its storage path —
 *  the URL stored on the message expires after 7 days, after which
 *  every older photo rendered as a broken image. */
function MessageImage({ url }: { url: string }) {
  const [src, setSrc] = useState(url)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    setSrc(url)
    setFailed(false)
    const match = url.match(/\/storage\/v1\/object\/sign\/message-media\/(.+?)\?/)
    if (!match) return
    let cancelled = false
    void supabase.storage.from('message-media')
      .createSignedUrl(decodeURIComponent(match[1]), 60 * 60 * 24 * 7)
      .then(({ data }) => { if (!cancelled && data?.signedUrl) setSrc(data.signedUrl) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [url])
  if (failed) {
    return <p className="mb-1 rounded-2xl bg-black/10 px-3 py-4 text-center text-xs opacity-80">📷 Photo unavailable</p>
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="View photo full screen"
        className="mb-1 block max-w-full cursor-zoom-in">
        <img src={src} alt="Shared photo" loading="lazy" decoding="async"
          onError={() => setFailed(true)}
          className="img-fade max-h-56 max-w-full rounded-2xl bg-zinc-200/70 object-cover dark:bg-zinc-800" />
      </button>
      <MediaLightbox open={open} items={[{ url: src, alt: 'Shared photo' }]}
        allowDownload={false} onClose={() => setOpen(false)} />
    </>
  )
}

/**
 * Messenger-style Notes row: the latest unexpired mood/note
 * (mood_statuses — set from the profile Note) for me and everyone
 * else, as a bubble over each avatar. Tapping someone's note opens a chat
 * with them; tapping mine goes to my profile to edit it.
 */
function NotesRow({ onOpenChat, onEditMine }: { onOpenChat: (person: Profile) => void; onEditMine: () => void }) {
  const { user } = useAuth()
  const { data: notes } = useQuery({
    queryKey: ['mood-notes'],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('mood_statuses')
        .select('user_id, emoji, text, created_at')
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        // Latest-per-user is deduped client-side, so scan wider than
        // the row shows — at 50, busy note-posters could push a still
        // -valid note out of the row entirely.
        .limit(200)
      if (error) throw error
      const latest = new Map<string, MoodNote>()
      for (const row of (data ?? []) as MoodNote[]) {
        if (!latest.has(row.user_id)) latest.set(row.user_id, row)
      }
      const ids = [...latest.keys()]
      if (ids.length === 0) return []
      const { data: profs, error: profsError } = await supabase.from('profiles').select('*').in('id', ids)
      if (profsError) throw profsError
      const byId = new Map(((profs ?? []) as unknown as Profile[]).map((p) => [p.id, p]))
      return [...latest.values()]
        .map((note) => ({ note, profile: byId.get(note.user_id) }))
        .filter((x): x is { note: MoodNote; profile: Profile } => !!x.profile)
        .sort((a, b) => (a.profile.id === user!.id ? -1 : b.profile.id === user!.id ? 1 : 0))
    },
    // Notes expire after 24h; refresh so they leave the row on time.
    refetchInterval: 60_000,
  })
  if (!notes?.length) return null
  return (
    <div className="no-scrollbar mb-2 flex gap-4 overflow-x-auto px-6 pb-1 pt-4" aria-label="Notes from people">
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
              <span className="absolute -top-3.5 left-1/2 z-10 max-w-[5.5rem] -translate-x-1/2 truncate min-[360px]:max-w-[6.5rem] whitespace-nowrap rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium shadow-soft dark:bg-zinc-700">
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
  const [showInfo, setShowInfo] = useState(false)
  const [showReportPeer, setShowReportPeer] = useState(false)
  const blockedIds = useBlockedIds()
  const { startCall, phase: callPhase } = useCall()
  const [onlineIds, setOnlineIds] = useState<Set<string>>(new Set())
  useEffect(() => onPresenceChange(setOnlineIds), [])
  const [peopleQuery, setPeopleQuery] = useState('')
  const [chatSearch, setChatSearch] = useState('')
  const [showEmoji, setShowEmoji] = useState(false)
  const [showVoice, setShowVoice] = useState(false)
  const [pendingVoice, setPendingVoice] = useState<RecordedVoice | null>(null)
  const [voiceReset, setVoiceReset] = useState(0)
  const [sendingVoice, setSendingVoice] = useState(false)
  const [openMsgMenuId, setOpenMsgMenuId] = useState<string | null>(null)
  const msgMenuBtnRef = useRef<HTMLButtonElement>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const draft = conversationId ? (drafts[conversationId] ?? '') : ''
  const setDraft = (value: string | ((d: string) => string)) => {
    if (!conversationId) return
    setDrafts((prev) => ({
      ...prev,
      [conversationId]: typeof value === 'function'
        ? (value as (d: string) => string)(prev[conversationId] ?? '')
        : value,
    }))
  }
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [typingName, setTypingName] = useState<string | null>(null)
  // Round 8: chat actions used to fail silently (a typed message simply
  // vanished). Errors now show above the composer and drafts are restored.
  const [chatError, setChatError] = useState<string | null>(null)
  const busyRef = useRef(new Set<string>())
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set())
  const runOnce = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current.has(key)) return
    busyRef.current.add(key); setBusyKeys(new Set(busyRef.current))
    try { await fn() } finally { busyRef.current.delete(key); setBusyKeys(new Set(busyRef.current)) }
  }
  const bottomRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  // Composer grows with the draft (it was stuck at one row, hiding text).
  useEffect(() => {
    const el = composerRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`
  }, [draft, conversationId])
  const fileRef = useRef<HTMLInputElement>(null)
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The open chat's realtime channel, reused by the typing broadcast —
  // broadcastTyping used to create and tear down a brand-new channel
  // on every single keystroke.
  const chatChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)
  const lastTypingAt = useRef(0)
  useEffect(() => { setReplyTo(null); setPendingVoice(null); setShowVoice(false); setShowEmoji(false); setChatError(null); setOpenMsgMenuId(null); setShowInfo(false); setTypingName(null) }, [conversationId])

  const { data: conversations, isLoading: conversationsLoading, isError: conversationsError, refetch: refetchConversations } = useQuery({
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

      const { data: memberRows, error: memberError } = await supabase
        .from('conversation_members')
        .select('conversation_id, user_id, last_read_at, profile:profiles!conversation_members_user_id_fkey(*)')
        .in('conversation_id', convIds)
      if (memberError) throw memberError
      const membersByConv = new Map<string, Profile[]>()
      const metaByConv = new Map<string, Record<string, { last_read_at: string; nickname: string | null }>>()
      for (const m of (memberRows ?? []) as unknown as {
        conversation_id: string; user_id: string; last_read_at: string; profile: Profile
      }[]) {
        if (!m.profile) continue
        const list = membersByConv.get(m.conversation_id) ?? []
        list.push(m.profile)
        membersByConv.set(m.conversation_id, list)
        const meta = metaByConv.get(m.conversation_id) ?? {}
        meta[m.user_id] = { last_read_at: m.last_read_at, nickname: null }
        metaByConv.set(m.conversation_id, meta)
      }
      // Nicknames live in a column added by update-dec10.sql; until it
      // runs this query errors and we quietly use localStorage nicknames.
      const { data: nickRows } = await supabase
        .from('conversation_members')
        .select('conversation_id, user_id, nickname')
        .in('conversation_id', convIds)
      for (const n of (nickRows ?? []) as unknown as {
        conversation_id: string; user_id: string; nickname: string | null
      }[]) {
        const meta = metaByConv.get(n.conversation_id)
        if (meta?.[n.user_id]) meta[n.user_id].nickname = n.nickname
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
            .eq('is_deleted', false)
            .gt('created_at', row.last_read_at),
        ])
        return {
          ...conv,
          members: membersByConv.get(conv.id) ?? [],
          member_meta: metaByConv.get(conv.id) ?? {},
          last_message: ((lastMsgs ?? [])[0] as Message | undefined) ?? null,
          unread_count: count ?? 0,
        } as ConversationWithPeers
      }))
      return enriched.sort((a, b) => (a.last_message_at < b.last_message_at ? 1 : -1))
    },
  })

  const { data: people, isLoading: peopleLoading, isError: peopleError } = useQuery({
    queryKey: ['people-search', peopleQuery],
    enabled: showNew && peopleQuery.trim().length >= 2,
    queryFn: async () => {
      const q = sanitizeSearchQuery(peopleQuery)
      if (q.length < 2) return [] as Profile[]
      const { data, error } = await supabase.from('profiles').select('*')
        .or(`display_name.ilike.%${q}%,username.ilike.%${q}%`)
        .neq('id', user!.id).limit(8)
      if (error) throw error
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
        .select('*')
        .eq('conversation_id', conversationId!)
        .order('created_at', { ascending: false }).limit(100)
      if (error) throw error
      return ((data ?? []) as unknown as ChatMessage[]).reverse()
    },
  })

  // Message reactions (message_reactions table, Part C SQL). Until
  // that SQL runs the query errors — we then hide reaction chips and
  // explain on tap instead of breaking the chat.
  const { data: reactionData } = useQuery({
    queryKey: ['message-reactions', conversationId],
    enabled: !!conversationId,
    queryFn: async () => {
      const { data, error } = await supabase.from('message_reactions')
        .select('message_id, user_id, emoji')
        .eq('conversation_id', conversationId!)
      if (error) return { rows: [] as MessageReaction[], available: false }
      return { rows: (data ?? []) as MessageReaction[], available: true }
    },
  })
  const reactionsByMessage = new Map<string, MessageReaction[]>()
  for (const r of reactionData?.rows ?? []) {
    const list = reactionsByMessage.get(r.message_id) ?? []
    list.push(r)
    reactionsByMessage.set(r.message_id, list)
  }

  const activeConv = conversations?.find((c) => c.id === conversationId)
  const lastMessageId = messages?.[messages.length - 1]?.id

  // Mark the open conversation as read when it opens and when a new
  // message lands. The unread badge is zeroed directly in the cache —
  // this used to invalidate the whole conversations query, which
  // refetched the entire list after EVERY message (a refetch storm
  // on top of the already-heavy list query).
  const [tabVisible, setTabVisible] = useState(() => !document.hidden)
  useEffect(() => {
    const onVis = () => setTabVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])
  useEffect(() => {
    // A chat open in a background tab must not clear its unread badge
    // for messages nobody has actually seen yet.
    if (!conversationId || !user || !lastMessageId || !tabVisible) return
    void supabase.from('conversation_members')
      .update({ last_read_at: new Date().toISOString() })
      .eq('conversation_id', conversationId).eq('user_id', user.id)
      .then(({ error }) => {
        if (error) {
          void queryClient.invalidateQueries({ queryKey: ['conversations'] })
          return
        }
        queryClient.setQueryData<ConversationWithPeers[]>(['conversations', user.id], (old) =>
          old?.map((c) => (c.id === conversationId ? { ...c, unread_count: 0 } : c)))
        void queryClient.invalidateQueries({ queryKey: ['unread-messages'] })
      })
  }, [conversationId, user, lastMessageId, queryClient, tabVisible])

  // Realtime: keep the conversation list itself fresh (a message in
  // another chat, a brand-new conversation, a delete) while this page
  // is open — previously only the open chat updated.
  useEffect(() => {
    if (!user) return
    const channel = supabase.channel(`conversation-list-${user.id}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'messages' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['conversations'] })
          void queryClient.invalidateQueries({ queryKey: ['unread-messages'] })
        })
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'conversation_members', filter: `user_id=eq.${user.id}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['conversations'] }) })
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [user?.id, queryClient])

  // Realtime: new messages + typing indicators for the open conversation.
  useEffect(() => {
    if (!conversationId) return
    const channel = supabase.channel(`chat-${conversationId}`, { config: { broadcast: { self: false } } })
    chatChannelRef.current = channel
    channel
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
          const row = payload.new as { sender_id?: string }
          if (!document.hidden && row.sender_id && row.sender_id !== user?.id) playMessageSound()
        })
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] }) })
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'message_reactions', filter: `conversation_id=eq.${conversationId}` },
        () => { void queryClient.invalidateQueries({ queryKey: ['message-reactions', conversationId] }) })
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
  }, [conversationId, queryClient, user?.id])

  const messagesScrollRef = useRef<HTMLDivElement>(null)
  const nearBottomRef = useRef(true)
  const scrolledConvRef = useRef<string | null>(null)
  useEffect(() => { nearBottomRef.current = true }, [conversationId])
  useEffect(() => {
    const el = messagesScrollRef.current
    if (!el || !messages?.length) return
    const firstOpen = scrolledConvRef.current !== conversationId
    const lastMine = messages[messages.length - 1]?.sender_id === user?.id
    if (firstOpen || nearBottomRef.current || lastMine) {
      el.scrollTo({ top: el.scrollHeight, behavior: firstOpen ? 'auto' : 'smooth' })
      if (firstOpen) scrolledConvRef.current = conversationId ?? null
    }
  }, [messages?.length, typingName, conversationId, user?.id])

  async function startChat(person: Profile) {
    await runOnce(`start-chat-${person.id}`, () => startChatInner(person))
  }
  async function startChatInner(person: Profile) {
    if (!user) return
    // Reuse an existing direct conversation with this person when there is one.
    const existing = conversations?.find(
      (c) => c.kind === 'direct' && c.members.some((m) => m.id === person.id),
    )
    if (existing) { setShowNew(false); navigate(`/messages/${existing.id}`); return }
    const { data: followsBack, error: followsBackError } = await supabase.from('follows')
      .select('follower_id').eq('follower_id', person.id).eq('following_id', user.id).maybeSingle()
    if (followsBackError) { setChatError('Could not start the chat — please check your connection and try again.'); return }
    const convId = crypto.randomUUID()
    const { error } = await supabase.from('conversations')
      .insert({ id: convId, kind: 'direct', created_by: user.id, is_request: !followsBack })
    if (error) { setChatError(`Could not start the chat: ${error.message}`); return }
    const { error: memberError } = await supabase.from('conversation_members').insert([
      { conversation_id: convId, user_id: user.id },
      { conversation_id: convId, user_id: person.id },
    ])
    if (memberError) {
      // Remove the orphan conversation row so retries don't pile them up.
      await supabase.from('conversations').delete().eq('id', convId)
      setChatError(`Could not start the chat: ${memberError.message}`)
      return
    }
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
    if (memberError) {
      await supabase.from('conversations').delete().eq('id', convId)
      setChatError(`Could not create the group chat: ${memberError.message}`)
      return
    }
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
    if (!window.confirm('Delete this conversation from your list?')) return
    setOpenMenuId(null)
    const wasLastMember = conv.members.length <= 1
    const { error } = await supabase.from('conversation_members').delete()
      .eq('conversation_id', conv.id).eq('user_id', user.id)
    if (error) { setChatError(`Could not delete the conversation: ${error.message}`); return }
    // Remove the conversation row itself when nobody is left in it, or when
    // I created this 1:1 chat — the conversations_delete policy allows both.
    if (wasLastMember) {
      await supabase.from('conversations').delete().eq('id', conv.id)
    }
    if (conversationId === conv.id) navigate('/messages')
    void queryClient.invalidateQueries({ queryKey: ['conversations'] })
    void queryClient.invalidateQueries({ queryKey: ['unread-messages'] })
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

  const sendingRef = useRef(false)
  async function send(e: FormEvent) {
    e.preventDefault()
    if (!user || !conversationId || !draft.trim() || sendingRef.current) return
    sendingRef.current = true
    const convId = conversationId
    const content = draft.trim()
    const reply = replyTo
    setDraft('')
    setReplyTo(null)
    setShowEmoji(false)
    try {
      const { error } = await supabase.from('messages').insert({
        conversation_id: convId,
        sender_id: user.id,
        content,
        reply_to_id: reply?.id ?? null,
      })
      if (error) {
        // Restore draft + reply into THAT chat (the user may have
        // switched chats or typed something new meanwhile).
        setDrafts((prev) => ({ ...prev, [convId]: prev[convId]?.trim() ? `${content}\n${prev[convId]}` : content }))
        if (conversationId === convId) setReplyTo(reply)
        setChatError(`Message not sent: ${error.message}`)
        return
      }
      setChatError(null)
      void queryClient.invalidateQueries({ queryKey: ['messages', convId] })
      void queryClient.invalidateQueries({ queryKey: ['conversations'] })
    } finally {
      sendingRef.current = false
    }
  }

  async function sendImage(file: File) {
    if (!user || !conversationId) return
    await runOnce('send-image', () => sendImageInner(file))
  }
  async function sendImageInner(file: File) {
    if (!user || !conversationId) return
    let prepared: Blob
    try {
      prepared = await compressImage(file)
    } catch {
      setChatError('Image not sent: that photo could not be read. Try a different one.')
      return
    }
    const path = `${user.id}/${crypto.randomUUID()}.jpg`
    const { error } = await supabase.storage.from('message-media').upload(path, prepared, { contentType: 'image/jpeg' })
    if (error) { setChatError(`Image not sent: ${error.message}`); return }
    const { data } = await supabase.storage.from('message-media').createSignedUrl(path, 60 * 60 * 24 * 7)
    if (!data?.signedUrl) { setChatError('Image not sent: could not create a link for it.'); return }
    const { error: msgError } = await supabase.from('messages').insert({
      conversation_id: conversationId, sender_id: user.id, content: '', media_url: data.signedUrl, media_type: 'image',
      reply_to_id: replyTo?.id ?? null,
    })
    if (msgError) { setChatError(`Image not sent: ${msgError.message}`); return }
    setChatError(null)
    setReplyTo(null)
    void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
    void queryClient.invalidateQueries({ queryKey: ['conversations'] })
  }

  async function deleteMessage(msg: Message) {
    if (!window.confirm('Delete this message for everyone? This cannot be undone.')) return
    await runOnce(`delete-message-${msg.id}`, async () => {
      const { error } = await supabase.from('messages').update({ is_deleted: true, content: '' }).eq('id', msg.id)
      if (error) { setChatError(`Could not delete the message: ${error.message}`); return }
      setChatError(null)
      void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
      void queryClient.invalidateQueries({ queryKey: ['conversations'] })
    })
  }

  /** Quick 👍 when the composer is empty (Messenger's like button). */
  async function sendLike() {
    if (!user || !conversationId) return
    await runOnce('send-like', async () => {
    const { error } = await supabase.from('messages').insert({
      conversation_id: conversationId, sender_id: user.id, content: '👍',
    })
    if (error) { setChatError(`Message not sent: ${error.message}`); return }
    void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
    void queryClient.invalidateQueries({ queryKey: ['conversations'] })
    })
  }

  /**
   * Voice message: upload the recording to the public 'voice' bucket
   * (same as voice posts), then insert a message with
   * media_type='audio'. audio_duration_sec is sent when the Part C
   * SQL has run; if that column does not exist yet the insert is
   * retried without it, so voice messages work either way.
   */
  async function sendVoice() {
    if (!user || !conversationId || !pendingVoice || sendingVoice) return
    setSendingVoice(true)
    try {
      const { url } = await uploadToBucket('voice', user.id, pendingVoice.blob, pendingVoice.ext)
      const base = {
        conversation_id: conversationId, sender_id: user.id, content: '',
        media_url: url, media_type: 'audio', reply_to_id: replyTo?.id ?? null,
      }
      let { error } = await supabase.from('messages')
        .insert({ ...base, audio_duration_sec: pendingVoice.durationSec })
      if (error) {
        // Pre-SQL database: no audio_duration_sec column yet.
        ;({ error } = await supabase.from('messages').insert(base))
      }
      if (error) { setChatError(`Voice message not sent: ${error.message}`); return }
      setChatError(null)
      setPendingVoice(null)
      setReplyTo(null)
      setShowVoice(false)
      setVoiceReset((n) => n + 1)
      void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
      void queryClient.invalidateQueries({ queryKey: ['conversations'] })
    } catch (err) {
      setChatError(`Voice message not sent: ${err instanceof Error ? err.message : 'upload failed'}`)
    } finally {
      setSendingVoice(false)
    }
  }

  /** Toggle my reaction on a message (same emoji again removes it). */
  async function toggleReaction(msg: Message, emoji: string) {
    if (!user || !conversationId) return
    setOpenMsgMenuId(null)
    if (reactionData && !reactionData.available) {
      setChatError('Message reactions need the latest database update — they will work once it runs.')
      return
    }
    const mine = (reactionsByMessage.get(msg.id) ?? []).find((r) => r.user_id === user.id)
    const { error } = mine?.emoji === emoji
      ? await supabase.from('message_reactions').delete()
          .eq('message_id', msg.id).eq('user_id', user.id)
      : await supabase.from('message_reactions').upsert(
          { message_id: msg.id, conversation_id: conversationId, user_id: user.id, emoji },
          { onConflict: 'message_id,user_id' })
    if (error) {
      setChatError('Reactions need the latest database update — they will work once it runs.')
      return
    }
    void queryClient.invalidateQueries({ queryKey: ['message-reactions', conversationId] })
  }

  async function copyMessage(msg: Message) {
    setOpenMsgMenuId(null)
    try {
      await navigator.clipboard.writeText(msg.content)
    } catch {
      setChatError('Copy is not available in this browser.')
    }
  }

  async function acceptRequest() {
    if (!conversationId) return
    await runOnce('accept-request', async () => {
      const { error } = await supabase.from('conversations').update({ is_request: false }).eq('id', conversationId)
      if (error) { setChatError(`Could not accept the request: ${error.message}`); return }
      setChatError(null)
      void queryClient.invalidateQueries({ queryKey: ['conversations'] })
    })
  }

  // Dec 10: theme, presence, seen/delivered state for the open chat.
  const activeTheme = themeById(activeConv ? (activeConv.theme ?? localTheme(activeConv.id)) : null)
  const others = activeConv ? activeConv.members.filter((m) => m.id !== user?.id) : []
  const peerOnlineNow = others.some((m) => onlineIds.has(m.id))
  const lastOwnMessageId = [...(messages ?? [])].reverse().find((m) => m.sender_id === user?.id)?.id
  const seenByFor = (msg: Message) =>
    others.filter((m) => {
      const readAt = activeConv?.member_meta?.[m.id]?.last_read_at
      return !!readAt && new Date(readAt).getTime() >= new Date(msg.created_at).getTime()
    })
  // @mention suggestions while typing (group chat especially).
  const mentionMatch = draft.match(/@([a-z0-9_.]*)$/i)
  const mentionSuggestions = mentionMatch && activeConv
    ? others.filter((m) => m.username.startsWith(mentionMatch[1].toLowerCase())).slice(0, 5)
    : []

  const peerBlocked = !!(activeConv?.kind === 'direct' && peerOf(activeConv, user?.id ?? '')
    && blockedIds.has(peerOf(activeConv, user?.id ?? '')!.id))
  async function toggleBlockPeer() {
    if (!user || !activeConv) return
    const peer = peerOf(activeConv, user.id)
    if (!peer) return
    if (!blockedIds.has(peer.id) && !window.confirm(`Block ${peer.display_name}? Their posts will be hidden from you.`)) return
    await runOnce('block', async () => {
      const err = blockedIds.has(peer.id)
        ? await unblockUser(user.id, peer.id)
        : await blockUser(user.id, peer.id)
      if (err) { setChatError(`Could not update block: ${err}`); return }
      setChatError(null)
      void queryClient.invalidateQueries({ queryKey: ['blocked-ids'] })
      void queryClient.invalidateQueries({ queryKey: ['blocked'] })
    })
  }


  const chatQuery = chatSearch.trim().toLowerCase()
  const filteredConversations = (conversations ?? []).filter((conv) => {
    if (!chatQuery) return true
    const peer = peerOf(conv, user?.id ?? '')
    return titleOf(conv, user?.id ?? '').toLowerCase().includes(chatQuery)
      || (peer?.username ?? '').toLowerCase().includes(chatQuery)
      || previewOf(conv.last_message).toLowerCase().includes(chatQuery)
  })

  if (!user) return null

  return (
    <div className="mx-auto w-full max-w-5xl">
      {chatError && !conversationId && (
        <p role="alert" className="mb-3 rounded-2xl bg-red-100 px-4 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-200">{chatError}</p>
      )}
    <div className="flex gap-3">
      {/* Conversation list */}
      <section className={`card min-h-[calc(100dvh-9.25rem-env(safe-area-inset-bottom))] w-full shrink-0 p-3 sm:min-h-0 sm:max-h-[calc(100dvh-9.25rem-env(safe-area-inset-bottom))] sm:w-80 sm:overflow-y-auto sm:overscroll-contain md:max-h-[calc(100dvh-6.75rem)] ${conversationId ? 'hidden sm:block' : ''}`} aria-label="Conversations">
        <div className="mb-2 flex items-center justify-between px-1">
          <h1 className="text-lg font-bold">Messages</h1>
          <span className="flex items-center gap-1">
            <Link to="/calls" className="btn-ghost !p-2" aria-label="Call history" title="Calls">
              <Phone className="h-5 w-5" />
            </Link>
            <button type="button" className="btn-ghost !p-2" aria-label="New message" onClick={() => setShowNew(!showNew)}>
              <PenSquare className="h-5 w-5" />
            </button>
          </span>
        </div>
        <div className="relative mb-2 px-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
          <input className="input !pl-9" placeholder="Search chats…" value={chatSearch}
            onChange={(e) => setChatSearch(e.target.value)} aria-label="Search chats" />
        </div>
        <NotesRow onOpenChat={(person) => void startChat(person)} onEditMine={() => me && navigate(`/profile/${me.username}`)} />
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
            {peopleError && <p role="alert" className="px-1 text-sm text-red-500">People search couldn't load — check your connection and try again.</p>}
            {peopleQuery.trim().length >= 2 && peopleLoading && <p className="px-1 text-sm text-zinc-500" role="status">Searching…</p>}
            {peopleQuery.trim().length >= 2 && !peopleLoading && !peopleError && people?.length === 0 && (
              <p className="px-1 text-sm text-zinc-500">No one found for “{peopleQuery.trim()}”.</p>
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
        {conversationsError && (
          <div className="px-2 py-6 text-center text-sm">
            <p className="font-medium">Conversations couldn't load.</p>
            <p className="mt-1 text-zinc-500">Check your connection and try again.</p>
            <button type="button" className="btn-brand mt-3 !px-4 !py-1.5 text-xs" onClick={() => void refetchConversations()}>Try again</button>
          </div>
        )}
        {!conversationsError && conversations?.length === 0 && (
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
        {chatSearch.trim() && conversations && filteredConversations.length === 0 && (
          <p className="px-2 py-4 text-center text-sm text-zinc-500">No chats match “{chatSearch.trim()}”.</p>
        )}
        <ul className="space-y-1">
          {filteredConversations.map((conv) => (
            <ConversationRow
              key={conv.id}
              conv={conv}
              myId={user.id}
              active={conv.id === conversationId}
              menuOpen={openMenuId === conv.id}
              onToggleMenu={toggleMenu}
              onCloseMenu={closeMenu}
              onDelete={deleteConversation}
              peerOnline={conv.kind === 'direct' && !!peerOf(conv, user.id) && onlineIds.has(peerOf(conv, user.id)!.id)}
            />
          ))}
        </ul>
      </section>

      {/* Chat pane */}
      <section className={`card flex h-[calc(100dvh-9.25rem-env(safe-area-inset-bottom))] min-h-0 min-w-0 flex-1 flex-col md:h-[calc(100dvh-6.75rem)] ${conversationId ? '' : 'hidden sm:flex'}`} aria-label="Chat">
        {!conversationId ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <p className="text-lg font-semibold">Pick a conversation 💬</p>
            <p className="text-sm text-zinc-500">Your chats are private and update in real time.</p>
          </div>
        ) : !activeConv ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            {conversationsLoading ? (
              <>
                <div className="skeleton h-12 w-12 !rounded-full" aria-hidden />
                <p className="text-sm text-zinc-500" role="status">Loading this chat…</p>
              </>
            ) : (
              <>
                <p className="text-lg font-semibold">This chat isn't available</p>
                <p className="max-w-xs text-sm text-zinc-500">
                  It may have been deleted, or you may no longer be a member of it.
                </p>
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  <button type="button" className="btn-brand !px-4 !py-2 text-sm" onClick={() => navigate('/messages')}>
                    Back to messages
                  </button>
                  <button type="button" className="btn-ghost border border-zinc-300 !px-4 text-sm dark:border-zinc-700" onClick={() => void refetchConversations()}>
                    Try again
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            {/* Messenger-style header: avatar + name + presence on the
                left (tap opens chat details); in 1-1 chats, clear filled
                phone + video buttons on the right. Group chats are
                chat-only — no group call buttons. Block/Report live in
                the info sheet, so the header stays uncluttered. */}
            <header className="flex items-center gap-0.5 border-b border-zinc-200 px-1.5 py-2 dark:border-zinc-800 min-[400px]:gap-1.5 min-[400px]:px-3">
              <button type="button" className="btn-ghost h-11 w-11 shrink-0 !p-0 sm:hidden" onClick={() => navigate('/messages')} aria-label="Back to conversations">
                <ArrowLeft className="h-6 w-6" />
              </button>
              <button type="button" onClick={() => setShowInfo(true)}
                aria-label={`Chat details for ${titleOf(activeConv, user.id)}`}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl px-1 py-0.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800">
                <span className="relative shrink-0">
                  {activeConv.kind === 'group' && activeConv.photo_url ? (
                    <img src={activeConv.photo_url} alt="" className="img-fade h-11 w-11 rounded-full bg-zinc-200/70 object-cover dark:bg-zinc-800" />
                  ) : (
                    <Avatar profile={activeConv.kind === 'group' ? null : peerOf(activeConv, user.id)} size="md" />
                  )}
                  {activeConv.kind === 'direct' && peerOnlineNow && (
                    <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500 dark:border-zinc-950" aria-label="Active now" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1 text-[15px] font-bold leading-tight">
                    <span className="truncate">{titleOf(activeConv, user.id)}</span>
                    {activeConv.kind === 'direct' && <VerifiedBadge profile={peerOf(activeConv, user.id)} className="h-4 w-4 shrink-0" />}
                  </span>
                  {typingName ? (
                    <span className="block truncate text-xs font-medium text-brand-pink">{typingName} is typing…</span>
                  ) : activeConv.kind === 'group' ? (
                    <span className="block truncate text-xs text-zinc-500">
                      {activeConv.members.length} members{peerOnlineNow ? ' · Active now' : ''}
                    </span>
                  ) : peerOnlineNow ? (
                    <span className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden /> Active now
                    </span>
                  ) : (
                    <span className="block truncate text-xs text-zinc-500">@{peerOf(activeConv, user.id)?.username ?? ''}</span>
                  )}
                </span>
              </button>
              {activeConv.kind === 'direct' && peerOf(activeConv, user.id) && (
                <>
                  <button type="button"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-pink/10 text-brand-pink transition hover:bg-brand-pink/20 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={`Voice call ${peerOf(activeConv, user.id)!.display_name}`}
                    title="Voice call"
                    disabled={callPhase !== 'idle' || peerBlocked}
                    onClick={() => void startCall(peerFromProfile(peerOf(activeConv, user.id)!), 'voice')}>
                    <Phone className="h-[22px] w-[22px]" strokeWidth={2.2} />
                  </button>
                  <button type="button"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-pink/10 text-brand-pink transition hover:bg-brand-pink/20 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={`Video call ${peerOf(activeConv, user.id)!.display_name}`}
                    title="Video call"
                    disabled={callPhase !== 'idle' || peerBlocked}
                    onClick={() => void startCall(peerFromProfile(peerOf(activeConv, user.id)!), 'video')}>
                    <Video className="h-[24px] w-[24px]" strokeWidth={2.2} />
                  </button>
                </>
              )}
              <button type="button" className="btn-ghost h-11 w-11 shrink-0 !p-0" aria-label="Chat settings, members, nicknames and theme" title="Chat details"
                onClick={() => setShowInfo(true)}>
                <Info className="h-6 w-6" />
              </button>
            </header>

            {activeConv.kind === 'direct' && peerOf(activeConv, user.id) && blockedIds.has(peerOf(activeConv, user.id)!.id) && (
              <p className="bg-red-100 px-4 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-200">
                You blocked this user. Their posts are hidden from you, and messaging is paused. Unblock from chat settings (ⓘ) to message again.
              </p>
            )}
            {showReportPeer && activeConv.kind === 'direct' && peerOf(activeConv, user.id) && (
              <ReportDialog
                target={{ reportedUserId: peerOf(activeConv, user.id)!.id }}
                label={`@${peerOf(activeConv, user.id)!.username}`}
                onClose={() => setShowReportPeer(false)}
              />
            )}
            {activeConv.is_request && activeConv.created_by !== user.id && (
              <div className="flex items-center justify-between gap-2 bg-brand-gradient-soft px-4 py-2 text-sm">
                <span>This person isn't following you back yet.</span>
                <button type="button" className="btn-brand !px-3 !py-1.5 text-xs" disabled={busyKeys.has('accept-request')} onClick={() => void acceptRequest()}>Accept</button>
              </div>
            )}

            <div ref={messagesScrollRef}
              onScroll={(e) => {
                const el = e.currentTarget
                nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
              }}
              className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain p-3" style={{ background: activeTheme.tint }} aria-live="polite">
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
              {!messagesLoading && !messagesError && messages?.length === 0 && (
                <p className="py-10 text-center text-sm text-zinc-500">No messages yet. Say hello 👋</p>
              )}
              {messages?.map((msg, i) => {
                const mine = msg.sender_id === user.id
                const sender = activeConv.members.find((m) => m.id === msg.sender_id)
                const replied = msg.reply_to_id ? messages.find((m) => m.id === msg.reply_to_id) : undefined
                // Grouping: consecutive messages from the same person
                // within 5 minutes share tight corners + one avatar.
                const prev = messages[i - 1]
                const next = messages[i + 1]
                const sameDayPrev = prev && new Date(prev.created_at).toDateString() === new Date(msg.created_at).toDateString()
                const prevSame = !!prev && sameDayPrev && prev.sender_id === msg.sender_id
                  && new Date(msg.created_at).getTime() - new Date(prev.created_at).getTime() < 5 * 60_000
                const nextSame = !!next && next.sender_id === msg.sender_id
                  && new Date(next.created_at).toDateString() === new Date(msg.created_at).toDateString()
                  && new Date(next.created_at).getTime() - new Date(msg.created_at).getTime() < 5 * 60_000
                const msgReactions = reactionsByMessage.get(msg.id) ?? []
                const reactionSummary = REACTION_EMOJIS
                  .map((emoji) => ({ emoji, count: msgReactions.filter((r) => r.emoji === emoji).length }))
                  .filter((r) => r.count > 0)
                const menuOpen = openMsgMenuId === msg.id
                return (
                  <div key={msg.id}>
                    {!sameDayPrev && (
                      <div className="flex justify-center py-2" aria-label={dayLabel(msg.created_at)}>
                        <span className="rounded-full bg-zinc-200/80 px-3 py-0.5 text-[11px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                          {dayLabel(msg.created_at)}
                        </span>
                      </div>
                    )}
                    <div className={`group/row flex items-end gap-1.5 ${mine ? 'justify-end' : 'justify-start'} ${msgReactions.length ? 'pb-3' : ''} ${prevSame ? 'mt-0.5' : 'mt-2'}`}>
                      {!mine && (
                        <span className="w-7 shrink-0">
                          {!nextSame && <Avatar profile={sender} size="xs" />}
                        </span>
                      )}
                      <div className="relative max-w-[78%]">
                        <div
                          className={`rounded-[20px] px-3.5 py-2 text-sm shadow-soft ${
                            mine
                              ? `text-white ${prevSame ? 'rounded-tr-md' : ''} ${nextSame ? 'rounded-br-md' : 'rounded-br-md'}`
                              : `bg-zinc-100 dark:bg-zinc-800 ${prevSame ? 'rounded-tl-md' : ''} ${nextSame ? 'rounded-bl-md' : 'rounded-bl-md'}`
                          }`}
                          style={mine ? { background: activeTheme.bubble } : undefined}
                        >
                          {!mine && activeConv.kind === 'group' && !prevSame && (
                            <p className="mb-0.5 flex min-w-0 items-center gap-1 text-xs font-semibold opacity-80">
                              <span className="truncate">{displayNameOf(activeConv, sender)}</span>
                              <VerifiedBadge profile={sender} className="h-3.5 w-3.5" />
                            </p>
                          )}
                          {replied && (
                            <p className={`mb-1 break-words rounded-xl px-2 py-1 text-xs ${mine ? 'bg-white/20' : 'bg-zinc-200 dark:bg-zinc-700'}`}>
                              ↩ {replied.is_deleted ? 'Deleted message' : previewOf(replied).slice(0, 80)}
                            </p>
                          )}
                          {msg.is_deleted
                            ? <p className="italic opacity-70">This message was deleted</p>
                            : <>
                                {msg.media_url && msg.media_type === 'image' && (
                                  <MessageImage url={msg.media_url} />
                                )}
                                {msg.media_url && msg.media_type === 'audio' && (
                                  <VoicePlayer src={msg.media_url} durationHint={msg.audio_duration_sec ?? null}
                                    variant={mine ? 'own' : 'other'} />
                                )}
                                {msg.content && (
                                  <RichText
                                    text={msg.content}
                                    className="whitespace-pre-wrap break-words text-sm"
                                    linkClassName={mine ? 'font-semibold underline decoration-white/70' : undefined}
                                  />
                                )}
                              </>}
                          {!nextSame && (
                            <p className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] ${mine ? 'text-white/80' : 'text-zinc-400'}`}>
                              {new Date(msg.created_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                              {mine && (() => {
                                const seenBy = seenByFor(msg)
                                if (seenBy.length > 0) {
                                  return (
                                    <span className="flex items-center gap-0.5" title={`Seen by ${seenBy.map((m) => displayNameOf(activeConv, m)).join(', ')}`}>
                                      <CheckCheck className="h-3 w-3 text-sky-200" aria-label="Seen" />
                                      <Avatar profile={seenBy[0]} size="xxs" />
                                    </span>
                                  )
                                }
                                if (peerOnlineNow) return <CheckCheck className="h-3 w-3" aria-label="Delivered" />
                                return <Check className="h-3 w-3" aria-label="Sent" />
                              })()}
                            </p>
                          )}
                          {mine && msg.id === lastOwnMessageId && seenByFor(msg).length > 0 && (
                            <p className="mt-px text-right text-[9px] leading-tight text-white/75">
                              Seen{activeConv.kind === 'group'
                                ? ` by ${seenByFor(msg).map((m) => displayNameOf(activeConv, m).split(' ')[0]).join(', ')}`
                                : ''}
                            </p>
                          )}
                        </div>
                        {reactionSummary.length > 0 && (
                          <span className={`absolute -bottom-3 ${mine ? 'right-2' : 'left-2'} z-10 flex items-center gap-0.5 rounded-full bg-white px-1.5 py-0.5 text-xs shadow-soft ring-1 ring-zinc-200 dark:bg-zinc-800 dark:ring-zinc-700`}
                            aria-label={`Reactions: ${reactionSummary.map((r) => `${r.emoji} ${r.count}`).join(', ')}`}>
                            {reactionSummary.map((r) => (
                              <span key={r.emoji}>{r.emoji}{r.count > 1 ? <span className="text-[10px] font-semibold"> {r.count}</span> : null}</span>
                            ))}
                          </span>
                        )}
                        {!msg.is_deleted && (
                          <button ref={menuOpen ? msgMenuBtnRef : undefined} type="button" aria-label="Message options" aria-haspopup="menu" aria-expanded={menuOpen}
                            className={`absolute top-1 ${mine ? '-left-7' : '-right-7'} rounded-full p-1 text-zinc-400 transition hover:bg-zinc-200 hover:text-zinc-600 dark:hover:bg-zinc-800 ${menuOpen ? 'opacity-100' : 'opacity-0 focus:opacity-100 group-hover/row:opacity-100 max-sm:opacity-60'}`}
                            onClick={() => setOpenMsgMenuId(menuOpen ? null : msg.id)}>
                            <ChevronDown className="h-4 w-4" />
                          </button>
                        )}
                        <AnchoredMenu anchorRef={msgMenuBtnRef} open={menuOpen} onClose={() => setOpenMsgMenuId(null)} align={mine ? 'right' : 'left'} width={224} label="Message options">
                              <div className="flex items-center justify-between px-1 py-1" role="group" aria-label="React to this message">
                                {REACTION_EMOJIS.map((emoji) => {
                                  const active = msgReactions.some((r) => r.user_id === user.id && r.emoji === emoji)
                                  return (
                                    <button key={emoji} type="button" aria-label={`React with ${emoji}`} aria-pressed={active}
                                      className={`rounded-full p-1 text-xl transition hover:scale-125 ${active ? 'bg-brand-gradient-soft ring-1 ring-brand-pink' : ''}`}
                                      onClick={() => void toggleReaction(msg, emoji)}>
                                      {emoji}
                                    </button>
                                  )
                                })}
                              </div>
                              <button type="button" role="menuitem"
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                                onClick={() => { setReplyTo(msg); setOpenMsgMenuId(null) }}>
                                <Reply className="h-4 w-4" /> Reply
                              </button>
                              {msg.content && (
                                <button type="button" role="menuitem"
                                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                                  onClick={() => void copyMessage(msg)}>
                                  <Copy className="h-4 w-4" /> Copy text
                                </button>
                              )}
                              {mine && !msg.is_deleted && (
                                <button type="button" role="menuitem"
                                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-red-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                                  onClick={() => { setOpenMsgMenuId(null); void deleteMessage(msg) }}>
                                  <Trash2 className="h-4 w-4" /> Delete message
                                </button>
                              )}
                        </AnchoredMenu>
                      </div>
                    </div>
                  </div>
                )
              })}
              {typingName && (
                <div className="mt-2 flex items-end gap-1.5" aria-live="polite" aria-label={`${typingName} is typing`}>
                  <span className="w-7 shrink-0">
                    <Avatar profile={others.find((m) => displayNameOf(activeConv, m) === typingName || m.display_name === typingName)} size="xs" />
                  </span>
                  <span className="flex items-center gap-1 rounded-[20px] rounded-bl-md bg-zinc-100 px-3.5 py-3 dark:bg-zinc-800" aria-hidden>
                    <span className="h-2 w-2 animate-bounce rounded-full bg-zinc-400 [animation-delay:0ms]" />
                    <span className="h-2 w-2 animate-bounce rounded-full bg-zinc-400 [animation-delay:150ms]" />
                    <span className="h-2 w-2 animate-bounce rounded-full bg-zinc-400 [animation-delay:300ms]" />
                  </span>
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            {chatError && (
              <p role="alert" className="border-t border-zinc-200 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-zinc-800 dark:bg-red-950/40 dark:text-red-300">
                {chatError}
              </p>
            )}
            <form onSubmit={send} className="border-t border-zinc-200 p-2.5 dark:border-zinc-800">
              {mentionSuggestions.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Mention a member">
                  {mentionSuggestions.map((person) => (
                    <button
                      key={person.id}
                      type="button"
                      className="flex items-center gap-1.5 rounded-full bg-zinc-100 py-1 pl-1 pr-2.5 text-xs font-medium hover:bg-brand-gradient-soft dark:bg-zinc-800"
                      onClick={() => setDraft(draft.replace(/@[a-z0-9_.]*$/i, `@${person.username} `))}
                    >
                      <Avatar profile={person} size="xs" />
                      {displayNameOf(activeConv, person)}
                      <VerifiedBadge profile={person} className="h-3.5 w-3.5" />
                      <span className="text-zinc-500">@{person.username}</span>
                    </button>
                  ))}
                </div>
              )}
              {replyTo && (
                <p className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-zinc-100 py-1 pl-3 pr-1 text-xs dark:bg-zinc-800">
                  <span className="min-w-0 truncate">Replying to: {previewOf(replyTo).slice(0, 60)}</span>
                  <button type="button" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full" onClick={() => setReplyTo(null)} aria-label="Cancel reply">✕</button>
                </p>
              )}
              {showEmoji && (
                <div className="mb-2 grid grid-cols-6 gap-1 rounded-2xl bg-zinc-100 p-2 dark:bg-zinc-800 min-[420px]:grid-cols-8" role="group" aria-label="Emoji picker">
                  {EMOJI_PICKER.map((emoji) => (
                    <button key={emoji} type="button" aria-label={`Add ${emoji}`}
                      className="flex min-h-[44px] items-center justify-center rounded-xl p-1.5 text-2xl transition hover:scale-110 hover:bg-white dark:hover:bg-zinc-700"
                      onClick={() => setDraft((d) => (d + emoji).slice(0, 4000))}>
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
              {showVoice && (
                <div className="mb-2">
                  <VoiceRecorder onChange={setPendingVoice} resetSignal={voiceReset} />
                  {pendingVoice && (
                    <button type="button" className="btn-brand w-full !py-2.5 text-sm" disabled={sendingVoice}
                      onClick={() => void sendVoice()}>
                      <Send className="h-4 w-4" /> {sendingVoice ? 'Sending voice message…' : `Send voice message (${pendingVoice.durationSec}s)`}
                    </button>
                  )}
                </div>
              )}
              <div className="flex items-end gap-1.5">
                <input ref={fileRef} type="file" accept="image/*" hidden
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void sendImage(f); e.target.value = '' }} />
                {/* Photo send: filled gradient circle (was a faint ghost
                    icon people couldn't find) — always clearly visible. */}
                <button type="button"
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-gradient text-white shadow-soft transition hover:opacity-95 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${busyKeys.has('send-image') ? 'animate-pulse' : ''}`}
                  aria-label="Send a photo" title="Send a photo"
                  disabled={peerBlocked || busyKeys.has('send-image')} onClick={() => fileRef.current?.click()}>
                  <ImagePlus className="h-6 w-6" strokeWidth={2.2} />
                </button>
                <button type="button" className={`btn-ghost h-11 w-11 shrink-0 !p-0 ${showVoice ? 'text-brand-pink' : ''}`}
                  aria-label="Record a voice message" aria-expanded={showVoice} disabled={peerBlocked}
                  onClick={() => setShowVoice((v) => !v)}>
                  <Mic className="h-6 w-6" />
                </button>
                <label className="sr-only" htmlFor="chat-input">Type a message</label>
                <textarea id="chat-input" ref={composerRef} className="input max-h-32 min-w-0 flex-1 resize-none overflow-y-auto"
                  placeholder={peerBlocked ? 'Messaging paused — you blocked this user' : 'Message… 😊'}
                  value={draft} rows={1} disabled={peerBlocked}
                  onChange={(e) => { setDraft(e.target.value); void broadcastTyping() }} maxLength={4000}
                  onKeyDown={(e) => {
                    // Enter during IME composition (Bengali/Japanese input)
                    // confirms the composition — it must not send.
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      e.currentTarget.form?.requestSubmit()
                    }
                  }} />
                <button type="button" className={`btn-ghost h-11 w-11 shrink-0 !p-0 ${showEmoji ? 'text-brand-pink' : ''}`}
                  aria-label="Add an emoji" aria-expanded={showEmoji} disabled={peerBlocked}
                  onClick={() => setShowEmoji((v) => !v)}>
                  <Smile className="h-6 w-6" />
                </button>
                {draft.trim() ? (
                  <button type="submit" className="btn-brand shrink-0 !p-3" aria-label="Send message" disabled={peerBlocked}>
                    <Send className="h-4 w-4" />
                  </button>
                ) : (
                  <button type="button" className="btn-brand shrink-0 !p-3" aria-label="Send a thumbs up" disabled={peerBlocked || busyKeys.has('send-like')}
                    onClick={() => void sendLike()}>
                    <ThumbsUp className="h-4 w-4" />
                  </button>
                )}
              </div>
            </form>
          </>
        )}
      </section>
    </div>
    {showInfo && activeConv && (
      <ChatInfo
        conv={activeConv}
        myId={user.id}
        onlineIds={onlineIds}
        peerBlocked={peerBlocked}
        onToggleBlock={() => void toggleBlockPeer()}
        onReportPeer={() => { setShowInfo(false); setShowReportPeer(true) }}
        onClose={() => setShowInfo(false)}
        onChanged={() => void queryClient.invalidateQueries({ queryKey: ['conversations'] })}
      />
    )}
    </div>
  )
}

/**
 * Messenger-style chat settings sheet (Dec 10): members list, invite
 * people (group), group photo, per-person nicknames, chat theme.
 * Nickname/theme save to the DB when update-dec10.sql has run and fall
 * back to localStorage on this device until then — never an error wall.
 */
function ChatInfo({
  conv,
  myId,
  onlineIds,
  peerBlocked,
  onToggleBlock,
  onReportPeer,
  onClose,
  onChanged,
}: {
  conv: ConversationWithPeers
  myId: string
  onlineIds: Set<string>
  peerBlocked: boolean
  onToggleBlock: () => void
  onReportPeer: () => void
  onClose: () => void
  onChanged: () => void
}) {
  // Escape closes + body scroll-lock (sheet basics; was missing here).
  useEffect(() => {
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  const [note, setNote] = useState<string | null>(null)
  const [nickDrafts, setNickDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(conv.members.map((m) => [m.id, nickOf(conv, m.id) ?? ''])),
  )
  const [themeId, setThemeId] = useState(conv.theme ?? localTheme(conv.id) ?? 'rifav')
  const [inviteQuery, setInviteQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const photoRef = useRef<HTMLInputElement>(null)
  const isGroup = conv.kind === 'group'

  const { data: inviteResults, isError: inviteSearchError } = useQuery({
    queryKey: ['invite-search', conv.id, inviteQuery],
    enabled: isGroup && inviteQuery.trim().length >= 2,
    queryFn: async () => {
      const q = sanitizeSearchQuery(inviteQuery)
      if (q.length < 2) return [] as Profile[]
      const { data, error } = await supabase.from('profiles').select('*')
        .or(`display_name.ilike.%${q}%,username.ilike.%${q}%`)
        .limit(8)
      if (error) throw error
      return ((data ?? []) as unknown as Profile[])
        .filter((p) => !conv.members.some((m) => m.id === p.id))
    },
  })

  async function saveNickname(person: Profile) {
    const nickname = (nickDrafts[person.id] ?? '').trim().slice(0, 40)
    setLocalNickname(conv.id, person.id, nickname)
    const { error } = await supabase.rpc('set_conversation_nickname', {
      p_conversation_id: conv.id,
      p_target_user_id: person.id,
      p_nickname: nickname,
    })
    setNote(error
      ? 'Nickname saved on this device. It will sync everywhere once the Dec 10 database update runs.'
      : nickname ? `Nickname set for ${person.display_name}.` : 'Nickname cleared.')
    onChanged()
  }

  async function saveTheme(id: string) {
    setThemeId(id)
    setLocalTheme(conv.id, id)
    const { error } = await supabase.from('conversations').update({ theme: id }).eq('id', conv.id)
    setNote(error
      ? 'Theme saved on this device. It will sync everywhere once the Dec 10 database update runs.'
      : 'Theme updated for everyone in this chat.')
    onChanged()
  }

  async function changeGroupPhoto(file: File) {
    if (busy) return
    setBusy(true)
    try {
      const prepared = await compressImage(file)
      const { url } = await uploadToBucket('avatars', myId, prepared, 'jpg')
      const { error } = await supabase.from('conversations').update({ photo_url: url }).eq('id', conv.id)
      setNote(error
        ? 'Photo uploaded, but saving it needs the Dec 10 database update.'
        : 'Group photo updated.')
      onChanged()
    } catch (err) {
      setNote(`Could not set the group photo: ${err instanceof Error ? err.message : 'upload failed'}`)
    } finally {
      setBusy(false)
    }
  }

  async function removeGroupPhoto() {
    if (busy) return
    if (!window.confirm('Remove the group photo?')) return
    setBusy(true)
    const { error } = await supabase.from('conversations').update({ photo_url: null }).eq('id', conv.id)
    setBusy(false)
    setNote(error ? `Could not remove the group photo: ${error.message}` : 'Group photo removed.')
    if (!error) onChanged()
  }

  async function invite(person: Profile) {
    setBusy(true)
    const { error } = await supabase.from('conversation_members')
      .insert({ conversation_id: conv.id, user_id: person.id })
    setBusy(false)
    if (error) {
      setNote(`Could not add ${person.display_name}: ${error.message}`)
      return
    }
    setNote(`${person.display_name} added to the group.`)
    setInviteQuery('')
    onChanged()
  }

  // Portal to body + z above the sticky header/bottom nav: in place it
  // sat inside the page-enter wrapper at z-50, level with the header.
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/50 sm:items-center" role="dialog" aria-modal="true" aria-label="Chat settings">
      <button type="button" aria-hidden tabIndex={-1} className="absolute inset-0 cursor-default" onClick={onClose} />
      <div className="glass modal-pop relative max-h-[88dvh] w-full min-w-0 max-w-[min(28rem,100vw)] overflow-x-hidden overflow-y-auto rounded-t-3xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-soft sm:rounded-3xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold">{isGroup ? 'Group settings' : 'Chat settings'}</h2>
          <button type="button" className="btn-ghost !p-2" aria-label="Close chat settings" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-4 flex flex-col items-center gap-1.5 text-center">
          {isGroup && conv.photo_url ? (
            <img src={conv.photo_url} alt="" className="h-16 w-16 rounded-full object-cover" />
          ) : (
            <Avatar profile={isGroup ? null : peerOf(conv, myId)} size="lg" />
          )}
          <p className="flex max-w-full items-center justify-center gap-1 break-words text-center font-semibold">
            <span className="min-w-0 break-words">{titleOf(conv, myId)}</span>
            {!isGroup && <VerifiedBadge profile={peerOf(conv, myId)} className="h-4 w-4" />}
          </p>
          {isGroup && (
            <>
              <input ref={photoRef} type="file" accept="image/*" hidden
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void changeGroupPhoto(f) }} />
              <span className="flex flex-wrap items-center justify-center gap-1">
                <button type="button" className="btn-ghost !px-3 !py-1.5 text-sm" disabled={busy}
                  onClick={() => photoRef.current?.click()}>
                  <Camera className="h-4 w-4" /> {conv.photo_url ? 'Change group photo' : 'Set group photo'}
                </button>
                {conv.photo_url && (
                  <button type="button" className="btn-ghost !px-3 !py-1.5 text-sm text-red-500" disabled={busy}
                    onClick={() => void removeGroupPhoto()}>
                    Remove photo
                  </button>
                )}
              </span>
            </>
          )}
        </div>

        {note && (
          <p role="status" className="mb-3 rounded-2xl bg-brand-gradient-soft px-3 py-2 text-xs">{note}</p>
        )}

        {!isGroup && peerOf(conv, myId) && (
          <div className="mb-4 flex flex-wrap gap-2">
            <button type="button" className="btn-ghost border border-zinc-300 !px-4 text-sm text-red-500 dark:border-zinc-700"
              onClick={onToggleBlock}>
              <Ban className="h-4 w-4" /> {peerBlocked ? 'Unblock user' : 'Block user'}
            </button>
            <button type="button" className="btn-ghost border border-zinc-300 !px-4 text-sm text-red-500 dark:border-zinc-700"
              onClick={onReportPeer}>
              <Flag className="h-4 w-4" /> Report user
            </button>
          </div>
        )}

        <h3 className="mb-2 text-sm font-bold">Theme</h3>
        <div className="mb-4 flex flex-wrap gap-2.5" role="radiogroup" aria-label="Chat theme">
          {CHAT_THEMES.map((theme) => (
            <button
              key={theme.id}
              type="button"
              role="radio"
              aria-checked={themeId === theme.id}
              title={theme.name}
              aria-label={`${theme.name} theme`}
              className={`h-11 w-11 shrink-0 rounded-full transition ${themeId === theme.id ? 'ring-2 ring-brand-pink ring-offset-2 ring-offset-white dark:ring-offset-zinc-950' : ''}`}
              style={{ background: theme.swatch }}
              onClick={() => void saveTheme(theme.id)}
            />
          ))}
        </div>

        <h3 className="mb-2 text-sm font-bold">Nicknames</h3>
        <ul className="mb-4 space-y-2">
          {conv.members.map((person) => (
            <li key={person.id} className="flex flex-wrap items-center gap-2">
              <Avatar profile={person} size="sm" />
              <span className="min-w-[6rem] flex-1">
                <span className="flex items-center gap-1 truncate text-sm font-semibold">
                  {person.display_name}{person.id === myId ? ' (you)' : ''}
                  <VerifiedBadge profile={person} className="h-3.5 w-3.5" />
                </span>
                <span className="block truncate text-xs text-zinc-500">@{person.username}</span>
              </span>
              <input
                className="input min-w-[7rem] flex-1 !py-1.5 text-sm sm:!w-32 sm:flex-none"
                placeholder="Nickname"
                maxLength={40}
                aria-label={`Nickname for ${person.display_name}`}
                value={nickDrafts[person.id] ?? ''}
                onChange={(e) => setNickDrafts((prev) => ({ ...prev, [person.id]: e.target.value }))}
              />
              <button type="button" className="btn-brand shrink-0 !px-3 !py-1.5 text-xs"
                onClick={() => void saveNickname(person)}>
                Save
              </button>
            </li>
          ))}
        </ul>

        {isGroup && (
          <>
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold">
              <Users className="h-4 w-4" /> Members ({conv.members.length})
            </h3>
            <ul className="mb-4 space-y-1.5">
              {conv.members.map((person) => (
                <li key={person.id} className="flex items-center gap-2.5 rounded-2xl px-1 py-1">
                  <span className="relative shrink-0">
                    <Avatar profile={person} size="sm" />
                    {onlineIds.has(person.id) && (
                      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500 dark:border-zinc-950" aria-label="Active now" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <Link to={`/profile/${person.username}`} className="flex items-center gap-1 truncate text-sm font-semibold hover:underline">
                      {displayNameOf(conv, person)}
                      <VerifiedBadge profile={person} className="h-3.5 w-3.5" />
                    </Link>
                    <span className="block truncate text-xs text-zinc-500">
                      @{person.username}{onlineIds.has(person.id) ? ' · Active now' : ''}
                    </span>
                  </span>
                </li>
              ))}
            </ul>

            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold">
              <UserPlus className="h-4 w-4" /> Invite people
            </h3>
            <input
              className="input mb-2"
              placeholder="Search people to add…"
              aria-label="Search people to invite"
              value={inviteQuery}
              onChange={(e) => setInviteQuery(e.target.value)}
            />
            <ul className="space-y-1">
              {inviteResults?.map((person) => (
                <li key={person.id} className="flex items-center gap-2.5 rounded-2xl px-1 py-1">
                  <Avatar profile={person} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1 truncate text-sm font-semibold">
                      {person.display_name}
                      <VerifiedBadge profile={person} className="h-3.5 w-3.5" />
                    </span>
                    <span className="block truncate text-xs text-zinc-500">@{person.username}</span>
                  </span>
                  <button type="button" className="btn-brand shrink-0 !px-3 !py-1.5 text-xs" disabled={busy}
                    onClick={() => void invite(person)}>
                    Add
                  </button>
                </li>
              ))}
              {inviteSearchError && (
                <li className="px-1 py-1 text-sm text-red-500" role="alert">Search couldn't load — check your connection.</li>
              )}
              {inviteQuery.trim().length >= 2 && !inviteSearchError && inviteResults?.length === 0 && (
                <li className="px-1 py-1 text-sm text-zinc-500">No one found who isn't already in the group.</li>
              )}
            </ul>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
