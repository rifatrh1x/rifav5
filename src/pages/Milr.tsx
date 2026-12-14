import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Copy, Check, Plus, Send, Sparkles } from 'lucide-react'
import { askMilr, milrDailyCount, MILR_DAILY_LIMIT, type MilrMessage } from '../lib/milr'

/**
 * Milr inside Rifav — the in-app AI guide: knows Rifav deeply, explains
 * how to use everything and how to grow, and helps write posts. Milr is
 * also a standalone AI app (voice, images, web search there); here it is
 * fast text help. Free for everyone, guests included, no login needed.
 * English-only UI, like the rest of Rifav; replies match the user's
 * language (Bengali in, Bengali out).
 */

const HISTORY_KEY = 'rifav_milr_history'

const CHIPS = [
  'How do I grow on Rifav?',
  'Write a post for me',
  'How do I lock my profile?',
  'How do I create a group?',
  'Give me a Reel idea',
  'Translate my post',
]

const WELCOME =
  'Hi, I am Milr 😊 Your AI guide inside Rifav — free for everyone.\n\nAsk me how anything on Rifav works, how to grow your profile, or let me write a post, caption or bio for you. You can write in English or বাংলা.'

function loadHistory(): MilrMessage[] {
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
  const [messages, setMessages] = useState<MilrMessage[]>(loadHistory)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [waitNote, setWaitNote] = useState('')
  const [streamText, setStreamText] = useState('')
  const [copied, setCopied] = useState(-1)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-40)))
  }, [messages])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, sending, waitNote, streamText])

  async function send(text: string) {
    const trimmed = text.trim()
    if (!trimmed || sending) return
    const next: MilrMessage[] = [...messages, { role: 'user', text: trimmed }]
    setMessages(next)
    setInput('')
    if (milrDailyCount() >= MILR_DAILY_LIMIT) {
      setMessages([...next, { role: 'model', text: "I have reached today's free message limit 😴 Let's talk again tomorrow!" }])
      return
    }
    setSending(true)
    setStreamText('')
    setWaitNote('Milr is thinking…')
    try {
      const reply = await askMilr(
        next,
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

  const shown: MilrMessage[] = messages.length === 0 ? [{ role: 'model', text: WELCOME }] : messages

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col">
      <div className="card flex min-h-[calc(100dvh-11rem)] flex-col overflow-hidden md:min-h-[calc(100dvh-8rem)]">
        {/* Header */}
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
              Your Rifav AI guide • Free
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

        {/* Messages */}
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
        </div>

        {/* Quick chips */}
        <div className="flex flex-wrap gap-2 px-3.5 pb-2 sm:px-4">
          {CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              className="rounded-full border border-zinc-300 px-3 py-1.5 text-[13px] font-medium transition hover:border-[#ff6402] hover:text-[#ff6402] dark:border-zinc-700"
              onClick={() => {
                setInput(chip)
                inputRef.current?.focus()
              }}
            >
              {chip}
            </button>
          ))}
        </div>

        {/* Composer */}
        <form onSubmit={onSubmit} className="flex items-end gap-2 px-3.5 pb-3.5 sm:px-4">
          <label className="sr-only" htmlFor="milr-input">Message Milr</label>
          <textarea
            id="milr-input"
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Ask Milr anything…"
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
        Free inside Rifav • Milr can make mistakes — check important information
      </p>
    </div>
  )
}
