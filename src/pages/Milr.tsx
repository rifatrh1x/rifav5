import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Copy, Check, Mic, Plus, Send, Sparkles, Square } from 'lucide-react'
import { askMilr, milrDailyCount, MILR_DAILY_LIMIT, type MilrMessage } from '../lib/milr'
import { parseMilrCommand, commandLang, voiceErrorMessage, destinationFromText, COMMAND_EXAMPLES } from '../lib/milrCommands'
import {
  adjustAutoScrollSpeed, isAutoScrolling, prefersReducedMotion,
  requestAutoScroll, stopAutoScroll,
} from '../lib/autoScroll'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import type { Profile } from '../types/database'

/**
 * Milr inside Rifav — AI guide + Milr Commands (2026-12-14): say or write
 * a command in English / বাংলা / romanized Bengali and Milr does it inside
 * Rifav (open pages, draft a post, draft a message — always confirmed
 * before anything is sent). Voice input via Web Speech API.
 * English-only UI; replies match the user's language.
 */

const HISTORY_KEY = 'rifav_milr_history'

const CHIPS = [
  'Open Reels',
  'How do I grow on Rifav?',
  'Write a post for me',
  'How do I lock my profile?',
  'How do I create a group?',
  'Give me a Reel idea',
  'ফিড স্ক্রল করো',
]

const WELCOME =
  'Hi, I am Milr 😊 Your AI guide inside Rifav — free for everyone.\n\nAsk me anything, or give me a command: "Open Reels", "আমার প্রোফাইলে যাও", "Write a post: ..." — tap the mic and just say it. I always ask before posting or sending anything.'

type Card =
  | { type: 'nav'; path: string; label: string }
  | { type: 'askPage' }
  | { type: 'autoScrollConfirm' }
  | { type: 'postDraft'; text: string; state: 'pending' | 'posting' | 'done' | 'cancelled' }
  | { type: 'messageDraft'; who: string; text: string; state: 'resolving' | 'choose' | 'pending' | 'sending' | 'done' | 'cancelled' | 'notfound'; person?: Profile; choices?: Profile[] }

type LocalMessage = MilrMessage & { card?: Card }

function loadHistory(): LocalMessage[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]') as MilrMessage[]
    return Array.isArray(parsed) ? parsed.filter((m) => m && m.text) : []
  } catch {
    return []
  }
}

function MilrAvatar({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const cls = size === 'sm' ? 'h-8 w-8 rounded-[10px] text-base' : 'h-11 w-11 rounded-2xl text-2xl'
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center bg-gradient-to-br from-[#ff6402] to-[#ff8a3d] font-extrabold text-white shadow-soft ${cls}`}
    >
      m
    </span>
  )
}

export default function Milr() {
  const navigate = useNavigate()
  const { user, profile } = useAuth()
  const [messages, setMessages] = useState<LocalMessage[]>(loadHistory)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [waitNote, setWaitNote] = useState('')
  const [streamText, setStreamText] = useState('')
  const [copied, setCopied] = useState(-1)
  const [listening, setListening] = useState(false)
  const [voiceNote, setVoiceNote] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const recognitionRef = useRef<{ stop: () => void } | null>(null)
  const busyRef = useRef(false)

  useEffect(() => {
    const plain = messages.map(({ role, text }) => ({ role, text }))
    localStorage.setItem(HISTORY_KEY, JSON.stringify(plain.slice(-40)))
  }, [messages])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, sending, waitNote, streamText, voiceNote])

  function speak(text: string, lang: 'bn' | 'en') {
    try {
      const u = new SpeechSynthesisUtterance(text.replace(/[😊🎉✅…]/g, ''))
      u.lang = lang === 'bn' ? 'bn-BD' : 'en-US'
      u.rate = 0.98
      window.speechSynthesis?.speak(u)
    } catch { /* voice is a bonus, never a blocker */ }
  }

  function updateCard(index: number, card: Card) {
    setMessages((prev) => prev.map((m, i) => (i === index ? { ...m, card } : m)))
  }

  async function resolvePerson(who: string): Promise<Profile[]> {
    const clean = who.replace(/^@/, '').trim()
    const { data: exact } = await supabase
      .from('profiles').select('*').ilike('username', clean).limit(1)
    if (exact && exact.length === 1) return exact as Profile[]
    const { data } = await supabase
      .from('profiles').select('*')
      .or(`username.ilike.%${clean}%,display_name.ilike.%${clean}%`)
      .limit(5)
    return (data ?? []) as Profile[]
  }

  /** Returns true when the input was handled as a command. */
  async function handleCommand(text: string, base: LocalMessage[], viaVoice: boolean): Promise<boolean> {
    // Persist the last destination the user mentioned so a follow-up
    // ("তুমি নিজেই ওপেন করো") still resolves after history clears.
    const mentioned = destinationFromText(text)
    if (mentioned) {
      try { localStorage.setItem('rifav_milr_last_dest', JSON.stringify(mentioned)) } catch { /* ignore */ }
    }
    let storedDest: { role: string; text: string }[] = []
    try {
      const rawDest = localStorage.getItem('rifav_milr_last_dest')
      if (rawDest) {
        const d = JSON.parse(rawDest) as { labelEn?: string; labelBn?: string }
        storedDest = [{ role: 'user', text: `${d.labelEn ?? ''} ${d.labelBn ?? ''}` }]
      }
    } catch { /* ignore */ }
    const recent = [...storedDest, ...base.slice(0, -1).slice(-8).map((m) => ({ role: m.role, text: m.text }))]
    const cmd = parseMilrCommand(text, recent)
    if (!cmd) return false
    const lang = commandLang(text)
    const bn = lang === 'bn'
    const reply = (replyText: string, card?: Card) => {
      setMessages([...base, { role: 'model', text: replyText, card }])
      if (viaVoice) speak(replyText, lang)
    }

    if (cmd.kind === 'blocked') {
      reply(bn
        ? 'দুঃখিত, এই কাজটা আমি এখনো করতে পারি না — অ্যাকাউন্ট, পাসওয়ার্ড বা ডিলিটের মতো সংবেদনশীল কাজ তোমাকে নিজে Settings থেকে করতে হবে। পেজ খোলা, পোস্ট বা মেসেজের খসড়া বানানো — এসব আমি করে দিতে পারি 😊'
        : "I can't do that yet — sensitive things like deleting, passwords or account settings stay in your own hands in Settings. I can open pages and draft posts or messages for you 😊")
      return true
    }

    if (cmd.kind === 'help') {
      reply((bn ? 'আমাকে কমান্ড দিতে পারো, যেমন:\n' : 'You can give me commands like:\n') +
        COMMAND_EXAMPLES.map((e) => `• ${e}`).join('\n') +
        (bn ? '\nপোস্ট বা মেসেজ পাঠানোর আগে আমি সবসময় তোমার অনুমতি নেব।' : '\nI always ask for your confirmation before posting or sending.'))
      return true
    }

    if (cmd.kind === 'autoScrollStart') {
      // Respect reduced-motion: ask first, "Start anyway" forces it.
      if (prefersReducedMotion()) {
        reply(bn
          ? 'তোমার ডিভাইসে নড়াচড়া কমানোর (reduced motion) সেটিং চালু আছে, তাই নিজে থেকে স্ক্রল শুরু করিনি। তবু চাইলে নিচের বাটনে চাপো:'
          : 'Your device has reduced-motion turned on, so I did not start scrolling by itself. Tap below if you still want it:',
          { type: 'autoScrollConfirm' })
        return true
      }
      requestAutoScroll()
      reply(bn
        ? 'ঠিক আছে, ফিড আস্তে আস্তে চলছে — থামাতে বলো "থামো", বা পর্দায় হাত দিলেই থেমে যাবে 😊'
        : 'Okay, the feed will slowly keep scrolling — say "stop" or just touch the screen to stop it 😊',
        { type: 'nav', path: '/', label: bn ? 'ফিডে যাও' : 'Go to feed' })
      setTimeout(() => navigate('/'), 1100)
      return true
    }

    if (cmd.kind === 'autoScrollStop') {
      const was = isAutoScrolling()
      stopAutoScroll('manual')
      reply(was
        ? (bn ? 'থামিয়ে দিলাম ✅' : 'Stopped ✅')
        : (bn ? 'এখন তো স্ক্রল চলছে না। চালু করতে বলো "ফিড স্ক্রল করো" 😊'
              : 'Nothing is scrolling right now. Say "scroll the feed" to start 😊'))
      return true
    }

    if (cmd.kind === 'autoScrollSpeed') {
      if (!isAutoScrolling()) {
        reply(bn
          ? 'এখন স্ক্রল চলছে না। আগে বলো "ফিড স্ক্রল করো", তারপর গতি বদলাতে পারবে 😊'
          : 'Nothing is scrolling right now. Say "scroll the feed" first, then I can change the speed 😊')
        return true
      }
      const speed = adjustAutoScrollSpeed(cmd.direction)
      reply(cmd.direction === 'slower'
        ? (bn ? `আরো আস্তে করে দিলাম (${speed} px/s) 🐢` : `Slower now (${speed} px/s) 🐢`)
        : (bn ? `একটু দ্রুত করে দিলাম (${speed} px/s) ⚡` : `Faster now (${speed} px/s) ⚡`))
      return true
    }

    if (cmd.kind === 'askPage') {
      reply(bn ? 'অবশ্যই! কোন পেজটা খুলব বেছে নাও:' : 'Of course! Which page should I open?',
        { type: 'askPage' })
      return true
    }

    if (cmd.kind === 'navigate') {
      if (cmd.needsAuth && !user) {
        reply(bn
          ? `${cmd.labelBn} খুলতে লগইন লাগবে। লগইন করে আবার বলো 😊`
          : `You need to log in to open ${cmd.labelEn}. Log in and ask me again 😊`,
          { type: 'nav', path: '/login', label: 'Log in' })
        return true
      }
      const path = cmd.ownProfile && profile ? `/profile/${profile.username}` : cmd.path
      const label = bn ? cmd.labelBn : cmd.labelEn
      reply(bn ? `${label} খুলছি…` : `Opening ${label}…`,
        { type: 'nav', path, label: bn ? `${label} খোলো` : `Open ${label}` })
      setTimeout(() => navigate(path), 1100)
      return true
    }

    if (cmd.kind === 'postDraft') {
      if (!user) {
        reply(bn
          ? 'পোস্ট করতে লগইন লাগবে। লগইন করে আবার বলো, খসড়া বানিয়ে দেব 😊'
          : 'You need to log in to post. Log in and ask me again — I will draft it for you 😊',
          { type: 'nav', path: '/login', label: 'Log in' })
        return true
      }
      reply(bn ? 'তোমার পোস্টের খসড়া তৈরি। ঠিক থাকলে Post now চাপো:' : 'Here is your post draft. Tap Post now if it looks right:',
        { type: 'postDraft', text: cmd.text, state: 'pending' })
      return true
    }

    if (cmd.kind === 'messageDraft') {
      if (!user) {
        reply(bn ? 'মেসেজ পাঠাতে লগইন লাগবে।' : 'You need to log in to send messages.',
          { type: 'nav', path: '/login', label: 'Log in' })
        return true
      }
      const index = base.length
      reply(bn ? `${cmd.who}-কে খুঁজছি…` : `Finding ${cmd.who}…`,
        { type: 'messageDraft', who: cmd.who, text: cmd.text, state: 'resolving' })
      const people = (await resolvePerson(cmd.who)).filter((p) => p.id !== user.id)
      if (people.length === 0) {
        updateCard(index, { type: 'messageDraft', who: cmd.who, text: cmd.text, state: 'notfound' })
        setMessages((prev) => prev.map((m, i) => i === index
          ? { ...m, text: bn ? `"${cmd.who}" নামে কাউকে পেলাম না। Messages খুলে নিজে বেছে নাও:` : `I could not find "${cmd.who}". Open Messages and pick the person:` }
          : m))
      } else if (people.length === 1) {
        updateCard(index, { type: 'messageDraft', who: cmd.who, text: cmd.text, state: 'pending', person: people[0] })
        setMessages((prev) => prev.map((m, i) => i === index
          ? { ...m, text: bn ? `${people[0].display_name} (@${people[0].username})-কে এই মেসেজটা পাঠাব?` : `Send this message to ${people[0].display_name} (@${people[0].username})?` }
          : m))
      } else {
        updateCard(index, { type: 'messageDraft', who: cmd.who, text: cmd.text, state: 'choose', choices: people })
        setMessages((prev) => prev.map((m, i) => i === index
          ? { ...m, text: bn ? 'একই নামে কয়েকজন আছে — কাকে পাঠাব বেছে নাও:' : 'A few people match — pick who should get it:' }
          : m))
      }
      return true
    }
    return false
  }

  async function confirmPost(index: number, card: Extract<Card, { type: 'postDraft' }>) {
    if (!user || card.state !== 'pending' || busyRef.current) return
    busyRef.current = true
    updateCard(index, { ...card, state: 'posting' })
    const { error } = await supabase.from('posts').insert({
      author_id: user.id,
      content: card.text,
      kind: 'post',
      visibility: 'public',
      group_id: null,
      published_at: new Date().toISOString(),
    })
    busyRef.current = false
    if (error) {
      updateCard(index, { ...card, state: 'pending' })
      setMessages((prev) => [...prev, { role: 'model', text: `Post failed: ${error.message}. Please try again.` }])
      return
    }
    updateCard(index, { ...card, state: 'done' })
    setMessages((prev) => [...prev, {
      role: 'model',
      text: commandLang(card.text) === 'bn' ? 'পোস্ট হয়ে গেছে 🎉' : 'Posted 🎉',
      card: { type: 'nav', path: '/', label: 'See it on Home' },
    }])
  }

  async function confirmMessage(index: number, card: Extract<Card, { type: 'messageDraft' }>) {
    if (!user || !card.person || card.state !== 'pending' || busyRef.current) return
    busyRef.current = true
    updateCard(index, { ...card, state: 'sending' })
    try {
      // Reuse an existing direct conversation when there is one.
      let convId: string | null = null
      const { data: theirMemberships } = await supabase
        .from('conversation_members').select('conversation_id').eq('user_id', card.person.id)
      const ids = (theirMemberships ?? []).map((r) => r.conversation_id as string)
      if (ids.length > 0) {
        const { data: convs } = await supabase
          .from('conversations').select('id').in('id', ids).eq('kind', 'direct')
        for (const conv of convs ?? []) {
          const { data: mine } = await supabase
            .from('conversation_members').select('user_id')
            .eq('conversation_id', conv.id).eq('user_id', user.id).maybeSingle()
          if (mine) { convId = conv.id as string; break }
        }
      }
      if (!convId) {
        const { data: followsBack } = await supabase.from('follows')
          .select('follower_id').eq('follower_id', card.person.id).eq('following_id', user.id).maybeSingle()
        convId = crypto.randomUUID()
        const { error } = await supabase.from('conversations')
          .insert({ id: convId, kind: 'direct', created_by: user.id, is_request: !followsBack })
        if (error) throw error
        const { error: memberError } = await supabase.from('conversation_members').insert([
          { conversation_id: convId, user_id: user.id },
          { conversation_id: convId, user_id: card.person.id },
        ])
        if (memberError) throw memberError
      }
      const { error: msgError } = await supabase.from('messages').insert({
        conversation_id: convId, sender_id: user.id, content: card.text,
      })
      if (msgError) throw msgError
      updateCard(index, { ...card, state: 'done' })
      setMessages((prev) => [...prev, {
        role: 'model',
        text: commandLang(card.text) === 'bn' ? 'মেসেজ পাঠানো হয়েছে ✅' : 'Message sent ✅',
        card: { type: 'nav', path: `/messages/${convId}`, label: 'Open chat' },
      }])
    } catch (e) {
      updateCard(index, { ...card, state: 'pending' })
      setMessages((prev) => [...prev, {
        role: 'model',
        text: `Message not sent: ${e instanceof Error ? e.message : 'please try again.'}`,
      }])
    } finally {
      busyRef.current = false
    }
  }

  async function send(text: string, viaVoice = false) {
    const trimmed = text.trim()
    if (!trimmed || sending) return
    const next: LocalMessage[] = [...messages, { role: 'user', text: trimmed }]
    setMessages(next)
    setInput('')
    if (await handleCommand(trimmed, next, viaVoice)) return
    if (milrDailyCount() >= MILR_DAILY_LIMIT) {
      setMessages([...next, { role: 'model', text: "I have reached today's free message limit 😴 Let's talk again tomorrow!" }])
      return
    }
    setSending(true)
    setStreamText('')
    setWaitNote('Milr is thinking…')
    try {
      const plain = next.map(({ role, text: t }) => ({ role, text: t }))
      const reply = await askMilr(
        plain,
        (secondsLeft, busy) => {
          setWaitNote(
            busy
              ? `Many people are chatting with Milr right now 😅 Waiting ${secondsLeft}s, then I will answer…`
              : `Milr is thinking… free brain needs a short pause (${secondsLeft}s)`,
          )
        },
        (_delta, full) => {
          setWaitNote('')
          setStreamText(full)
        },
      )
      setMessages([...next, { role: 'model', text: reply }])
      if (viaVoice) speak(reply, commandLang(trimmed))
    } catch {
      setMessages([
        ...next,
        {
          role: 'model',
          text: navigator.onLine
            ? "Milr's free brain is very busy right now 😅 Please wait about a minute and ask me again."
            : 'You seem to be offline. Check your internet connection and try again.',
        },
      ])
    } finally {
      setSending(false)
      setStreamText('')
      setWaitNote('')
      inputRef.current?.focus()
    }
  }

  function startVoice() {
    if (listening) {
      recognitionRef.current?.stop()
      return
    }
    const w = window as unknown as Record<string, unknown>
    const Ctor = (w.SpeechRecognition || w.webkitSpeechRecognition) as
      | (new () => Record<string, unknown>) | undefined
    if (!Ctor) {
      setVoiceNote(voiceErrorMessage('unsupported'))
      return
    }
    // Start recognition IMMEDIATELY inside the tap (user gesture). Do not
    // pre-open getUserMedia: awaiting it loses the gesture and holding the
    // mic stream can block recognition on Chrome/Android — the browser
    // asks for mic permission itself when recognition starts.
    let settled = false
    let triedEnglish = false
    const launch = (lang: string) => {
      const rec = new Ctor() as {
        lang: string; interimResults: boolean; continuous: boolean
        onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
        onerror: ((e: { error: string }) => void) | null
        onend: (() => void) | null
        start: () => void; stop: () => void
      }
      rec.lang = lang
      rec.interimResults = true
      rec.continuous = false
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true
          try { rec.stop() } catch { /* already stopped */ }
          setListening(false)
          setVoiceNote(voiceErrorMessage('no-speech'))
        }
      }, 9000)
      rec.onresult = (e) => {
        let interim = ''
        let finalText = ''
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i]
          if (r.isFinal) finalText += r[0].transcript
          else interim += r[0].transcript
        }
        if (interim.trim()) setVoiceNote(`🎤 ${interim.trim()}…`)
        if (finalText.trim() && !settled) {
          settled = true
          window.clearTimeout(timer)
          setListening(false)
          setVoiceNote('')
          void send(finalText.trim(), true)
        }
      }
      rec.onerror = (e) => {
        window.clearTimeout(timer)
        if (settled) return
        // bn-BD recognition is missing on some phones — one fresh English try.
        if (!triedEnglish && (e.error === 'language-not-supported' || e.error === 'no-speech' || e.error === 'network')) {
          triedEnglish = true
          launch('en-US')
          return
        }
        settled = true
        setListening(false)
        setVoiceNote(voiceErrorMessage(e.error))
      }
      rec.onend = () => {
        if (!settled && !triedEnglish) return // English retry may be starting
        if (!settled) {
          settled = true
          window.clearTimeout(timer)
          setListening(false)
          setVoiceNote((prev) => prev || voiceErrorMessage('no-speech'))
        }
      }
      recognitionRef.current = rec
      try {
        setListening(true)
        setVoiceNote('')
        rec.start()
      } catch {
        settled = true
        setListening(false)
        setVoiceNote(voiceErrorMessage('start-failed'))
      }
    }
    launch('bn-BD')
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    void send(input)
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void send(input)
    }
  }

  function copyMessage(text: string, index: number) {
    if (navigator.clipboard) void navigator.clipboard.writeText(text)
    setCopied(index)
    setTimeout(() => setCopied(-1), 1500)
  }

  function renderCard(card: Card, index: number) {
    if (card.type === 'askPage') {
      const pages = [
        { path: '/reels', label: 'Reels' }, { path: '/groups', label: 'Groups' },
        { path: '/messages', label: 'Messages' }, { path: '/notifications', label: 'Notifications' },
        { path: '/', label: 'Home' }, { path: '/settings', label: 'Settings' },
      ]
      return (
        <div className="mt-2 flex flex-wrap gap-2">
          {pages.map((pg) => (
            <button key={pg.path} type="button"
              className="rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-4 py-2 text-sm font-bold text-white shadow-soft transition active:scale-95"
              onClick={() => navigate(pg.path)}>{pg.label} →</button>
          ))}
        </div>
      )
    }
    if (card.type === 'autoScrollConfirm') {
      return (
        <button
          type="button"
          className="mt-2 rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-4 py-2 text-sm font-bold text-white shadow-soft transition active:scale-95"
          onClick={() => { requestAutoScroll({ force: true }); navigate('/') }}
        >
          Start scrolling anyway →
        </button>
      )
    }
    if (card.type === 'nav') {
      return (
        <button
          type="button"
          className="mt-2 rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-4 py-2 text-sm font-bold text-white shadow-soft transition active:scale-95"
          onClick={() => navigate(card.path)}
        >
          {card.label} →
        </button>
      )
    }
    if (card.type === 'postDraft') {
      return (
        <div className="mt-2 rounded-2xl border border-[#ff6402]/40 bg-white p-3 dark:bg-zinc-900">
          <p className="whitespace-pre-wrap break-words text-[15px]">{card.text}</p>
          {card.state === 'pending' && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-4 py-2 text-sm font-bold text-white active:scale-95"
                onClick={() => void confirmPost(index, card)}>Post now</button>
              <button type="button" className="rounded-full border border-zinc-300 px-4 py-2 text-sm font-semibold dark:border-zinc-700"
                onClick={() => { setInput(`Write a post: ${card.text}`); updateCard(index, { ...card, state: 'cancelled' }); inputRef.current?.focus() }}>Edit</button>
              <button type="button" className="rounded-full border border-zinc-300 px-4 py-2 text-sm font-semibold dark:border-zinc-700"
                onClick={() => updateCard(index, { ...card, state: 'cancelled' })}>Cancel</button>
            </div>
          )}
          {card.state === 'posting' && <p className="mt-2 text-sm text-zinc-500">Posting…</p>}
          {card.state === 'done' && <p className="mt-2 text-sm font-semibold text-green-600">✅ Posted</p>}
          {card.state === 'cancelled' && <p className="mt-2 text-sm text-zinc-500">Cancelled</p>}
        </div>
      )
    }
    // messageDraft
    return (
      <div className="mt-2 rounded-2xl border border-[#ff6402]/40 bg-white p-3 dark:bg-zinc-900">
        <p className="whitespace-pre-wrap break-words text-[15px]">“{card.text}”</p>
        {card.state === 'resolving' && <p className="mt-2 text-sm text-zinc-500">Finding…</p>}
        {card.state === 'choose' && card.choices && (
          <div className="mt-3 flex flex-col gap-2">
            {card.choices.map((p) => (
              <button key={p.id} type="button"
                className="rounded-xl border border-zinc-300 px-3 py-2 text-left text-sm font-semibold dark:border-zinc-700"
                onClick={() => updateCard(index, { ...card, state: 'pending', person: p })}>
                {p.display_name} <span className="text-zinc-500">@{p.username}</span>
              </button>
            ))}
            <button type="button" className="rounded-full border border-zinc-300 px-4 py-2 text-sm font-semibold dark:border-zinc-700"
              onClick={() => updateCard(index, { ...card, state: 'cancelled' })}>Cancel</button>
          </div>
        )}
        {card.state === 'pending' && card.person && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-4 py-2 text-sm font-bold text-white active:scale-95"
              onClick={() => void confirmMessage(index, card)}>Send to {card.person.display_name}</button>
            <button type="button" className="rounded-full border border-zinc-300 px-4 py-2 text-sm font-semibold dark:border-zinc-700"
              onClick={() => updateCard(index, { ...card, state: 'cancelled' })}>Cancel</button>
          </div>
        )}
        {card.state === 'sending' && <p className="mt-2 text-sm text-zinc-500">Sending…</p>}
        {card.state === 'done' && <p className="mt-2 text-sm font-semibold text-green-600">✅ Sent</p>}
        {card.state === 'cancelled' && <p className="mt-2 text-sm text-zinc-500">Cancelled</p>}
        {card.state === 'notfound' && (
          <button type="button" className="mt-3 rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-4 py-2 text-sm font-bold text-white active:scale-95"
            onClick={() => navigate('/messages')}>Open Messages →</button>
        )}
      </div>
    )
  }

  const shown: LocalMessage[] = messages.length === 0 ? [{ role: 'model', text: WELCOME }] : messages

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col">
      <div className="card flex min-h-[calc(100dvh-11rem)] flex-col overflow-hidden md:min-h-[calc(100dvh-8rem)]">
        <div className="flex items-center gap-3 border-b border-zinc-200/80 px-4 py-3 dark:border-zinc-800">
          <MilrAvatar />
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-1.5 text-lg font-extrabold leading-tight">
              Milr
              <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                <Sparkles className="h-3 w-3" /> AI
              </span>
            </h1>
            <p className="truncate text-xs text-zinc-500">
              <span className="mr-1 inline-block h-2 w-2 rounded-full bg-green-500" />
              Your Rifav AI guide • Say it, Milr does it
            </p>
          </div>
          <button
            type="button"
            className="btn-ghost shrink-0 border border-zinc-300 !px-3 !py-2 text-sm dark:border-zinc-700"
            onClick={() => setMessages([])}
            aria-label="New chat"
          >
            <Plus className="h-4 w-4" /> New
          </button>
        </div>

        <div ref={scrollRef} className="flex flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-4 sm:px-4">
          {shown.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="flex flex-row-reverse items-end gap-2">
                <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[18px] rounded-br-md bg-gradient-to-br from-[#ff6402] to-[#ff8a3d] px-3.5 py-2.5 text-[15px] leading-relaxed text-white">
                  {m.text}
                </div>
              </div>
            ) : (
              <div key={i} className="flex items-end gap-2">
                <MilrAvatar size="sm" />
                <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[18px] rounded-bl-md bg-zinc-100 px-3.5 py-2.5 text-[15px] leading-relaxed dark:bg-zinc-800">
                  {m.text}
                  {m.card && renderCard(m.card, i)}
                </div>
                <button
                  type="button"
                  className="shrink-0 p-1 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                  onClick={() => copyMessage(m.text, i)}
                  aria-label="Copy Milr's reply"
                >
                  {copied === i ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
                </button>
              </div>
            ),
          )}
          {sending && streamText && (
            <div className="flex items-end gap-2">
              <MilrAvatar size="sm" />
              <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[18px] rounded-bl-md bg-zinc-100 px-3.5 py-2.5 text-[15px] leading-relaxed dark:bg-zinc-800">
                {streamText}
              </div>
            </div>
          )}
          {sending && !streamText && (
            <div className="flex items-end gap-2">
              <MilrAvatar size="sm" />
              <div className="flex items-center gap-2.5 rounded-[18px] rounded-bl-md bg-zinc-100 px-3.5 py-3 dark:bg-zinc-800">
                <span className="flex gap-1" aria-hidden>
                  <span className="h-2 w-2 animate-pulse rounded-full bg-zinc-400" />
                  <span className="h-2 w-2 animate-pulse rounded-full bg-zinc-400 [animation-delay:200ms]" />
                  <span className="h-2 w-2 animate-pulse rounded-full bg-zinc-400 [animation-delay:400ms]" />
                </span>
                <span className="text-[13px] text-zinc-500">{waitNote}</span>
              </div>
            </div>
          )}
          {listening && (
            <p className="text-center text-sm font-semibold text-[#ff6402]">🎤 Listening… speak now</p>
          )}
          {voiceNote && <p className="text-center text-sm text-zinc-500">{voiceNote}</p>}
        </div>

        <div className="flex flex-wrap gap-2 px-3.5 pb-2 sm:px-4">
          {CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              className="rounded-full border border-zinc-300 px-3 py-1.5 text-[13px] font-medium transition hover:border-[#ff6402] hover:text-[#ff6402] dark:border-zinc-700"
              onClick={() => void send(chip)}
            >
              {chip}
            </button>
          ))}
        </div>

        <form onSubmit={onSubmit} className="flex items-end gap-2 px-3.5 pb-3.5 sm:px-4">
          <button
            type="button"
            onClick={startVoice}
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full border transition active:scale-95 ${
              listening
                ? 'border-red-500 bg-red-500 text-white'
                : 'border-zinc-300 text-[#ff6402] hover:border-[#ff6402] dark:border-zinc-700'
            }`}
            aria-label={listening ? 'Stop listening' : 'Voice command'}
          >
            {listening ? <Square className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </button>
          <label className="sr-only" htmlFor="milr-input">Message Milr</label>
          <textarea
            id="milr-input"
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Ask Milr, or say a command…"
            className="max-h-32 flex-1 resize-none rounded-[18px] border border-zinc-300 bg-white px-4 py-3 text-base outline-none transition placeholder:text-zinc-400 focus:border-[#ff6402] dark:border-zinc-700 dark:bg-zinc-900"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ff6402] to-[#ff8a3d] text-white shadow-soft transition hover:opacity-95 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label="Send"
          >
            <Send className="h-5 w-5" />
          </button>
        </form>
      </div>
      <p className="px-2 pb-1 pt-2 text-center text-[11px] text-zinc-400">
        Free inside Rifav • Milr asks before posting or sending • Milr can make mistakes
      </p>
    </div>
  )
}
