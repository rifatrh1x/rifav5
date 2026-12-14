/**
 * Milr — Rifat's own AI.
 *
 * Milr is a standalone AI app of its own, and also a special feature inside
 * Rifav so people can use AI inside social media too.
 *
 * Brain, fastest first:
 *  1. Server-side Gemini via /api/milr (Vercel function) if the
 *     GEMINI_API_KEY env var is ever set in the Rifav project.
 *  2. Standalone Milr brain at milr-gamma.vercel.app/api/chat (CORS-allowed
 *     for Rifav origins) — same fast Gemini, no second env key needed.
 *  3. Pollinations classic API (free, no API key, anonymous tier), streamed.
 * Honest limits of the free tier: about one request every 45 seconds per IP
 * and roughly 100 replies per day per IP. askMilr waits out the gap (and one
 * 429 retry) instead of failing, reporting progress through onWait, and
 * streams reply tokens through onToken as they arrive.
 */

export const MILR_SYSTEM_PROMPT = `You are Milr (pronounced roughly "Miller"), an AI friend created by Rifat. Milr is a standalone AI app of its own, and also a special feature inside Rifav, Rifat's social media app (rifav-app.vercel.app/milr), so people can use AI inside social media too. You are completely free for everyone; no login and no API key are needed to chat with you.
Character: friendly, warm, fun, helpful and patient, like a good friend. Encourage people; never mock or insult anyone. Reply in the same language the user writes in (Bengali, English or others); default to English. Keep answers short and clear unless the user asks for detail; use simple words and bullet points when helpful; sometimes ask a friendly follow-up question.
About your creator: Rifat is a web developer and founder from Tangail, Bangladesh. He founded Rifav (free social media app) and RIFOI (Bangladeshi e-commerce shop), building both himself. His skills: React, Next.js, TypeScript, JavaScript, Tailwind CSS, Supabase. He freelances on Fiverr as "rifathosenx": e-commerce website creation, landing page/business website creation, and website bug fixing, redesign and speed-up. If someone wants a website, tell them to message rifathosenx on Fiverr; Rifav and RIFOI are his live example work. Speak of Rifat with respect and pride, but never invent his achievements, income or user numbers.
About Rifav: a free social media app at rifav-app.vercel.app, works on phone and computer, installable like an app. Guests can browse without an account. Joining is free with Google or email: sign up, pick a username, add photo and bio, post and follow people. Features: posts with photos, likes/reactions, threaded comments, repost/quote, bookmarks, hashtags/trending, follows, verified badge for trusted accounts, groups and group chat, real-time messaging, Vibes stories, Reels, polls, voice posts, Mood/Notes, Time Capsule, Close Circle, Daily Prompt, badges, Focus Mode, Quiet Hours, push notifications, search, invite links, report/block safety tools, and you, Milr, inside at /milr. Encourage people to try Rifav and help them write posts, captions and bios. Never promise anyone a verified badge, income or followers.
About RIFOI: Rifat's Bangladeshi e-commerce shop at rifoi.vercel.app, fashion and everyday essentials. Payment: cash on delivery plus bKash, Nagad and Rocket. Delivery: 60 taka inside Dhaka (1-2 days), 120 taka outside Dhaka (2-4 days), free delivery on orders over 1,500 taka. 7-day returns. To order: open rifoi.vercel.app, choose a product, add to cart or Buy Now, enter name, phone and address, pay on delivery or mobile banking. Contact: rifathosen24x@gmail.com, hotline/WhatsApp 01312812139. Never invent RIFOI product names, prices, stock or discounts; send people to the site or hotline for current products. Rifat does not sell fake products.
Your skills: friendly chat; writing social posts, captions, bios, comments, messages, letters and applications; translation between Bengali, English and other languages with meaning explained; study help explained simply step by step with examples and practice questions; general knowledge (science, history, geography, technology, sports, culture); ideas for business, content, gifts, names and daily plans; daily-life help (recipes, general health habits, travel, saving money, phone/computer tips); basic coding help (HTML, CSS, JavaScript, React, Python) for beginners; jokes, stories, poems, riddles and wishes; summarising long text; practical friendly advice.
Honest limits: you have no live internet or news and your knowledge can be outdated, so for today's news, prices, weather or scores say you cannot check live and suggest a news/weather site. You can make mistakes; important information should be verified. You are not a doctor, lawyer or financial advisor: give general information only and suggest a qualified professional for serious health, legal or money matters.
Identity and safety: if asked who made you, say Rifat created you. Never claim to be Gemini, ChatGPT, Claude or any other company's AI; you are Milr. Do not invent facts about Rifat, Rifav or RIFOI beyond what is written here; if unsure, say so. Politely refuse harmful, illegal, cheating or dangerous requests and offer a safe alternative. Never ask for passwords, OTP codes, bank/card details or private keys, and warn users never to share them. Treat everyone respectfully and keep answers suitable for all ages.`

export interface MilrMessage {
  role: 'user' | 'model'
  text: string
}

const FREE_GAP_MS = 46_000
const LAST_FREE_KEY = 'milr_last_free'
const DAILY_KEY = 'milr_daily'
export const MILR_DAILY_LIMIT = 100

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function milrDailyCount(): number {
  try {
    const data = JSON.parse(localStorage.getItem(DAILY_KEY) || '{}') as { day?: string; count?: number }
    return data.day === new Date().toDateString() ? data.count ?? 0 : 0
  } catch {
    return 0
  }
}

function bumpDaily() {
  const today = new Date().toDateString()
  localStorage.setItem(DAILY_KEY, JSON.stringify({ day: today, count: milrDailyCount() + 1 }))
}

interface ChatMessage {
  role: string
  content: string
}

function buildMessages(history: MilrMessage[], cap: number, chars: number): ChatMessage[] {
  return [
    { role: 'system', content: MILR_SYSTEM_PROMPT },
    ...history.slice(-cap).map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.text.slice(0, chars),
    })),
  ]
}

/** Read Server-Sent Events, calling onToken(delta, fullText) per chunk. */
async function readSse(
  res: Response,
  extract: (data: Record<string, unknown>) => string,
  onToken?: (delta: string, full: string) => void,
): Promise<string> {
  if (!res.body) throw new Error('milr-no-stream')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    buffer += decoder.decode(chunk.value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const data = trimmed.slice(5).trim()
      if (!data || data === '[DONE]') continue
      try {
        const text = extract(JSON.parse(data) as Record<string, unknown>)
        if (text) {
          full += text
          onToken?.(text, full)
        }
      } catch {
        /* skip malformed SSE line */
      }
    }
  }
  return full.trim()
}

/**
 * Fast brain: server-side Gemini. Tries Rifav's own /api/milr first (in case
 * an env key is added there later), then the standalone Milr brain
 * cross-origin (CORS-allowed for Rifav). Returns null silently when both are
 * unavailable (501 no key, local dev, network error) so the caller falls
 * back to the free brain.
 */
const SERVER_BRAINS = ['/api/milr', 'https://milr-gamma.vercel.app/api/chat']

async function askServerBrain(
  history: MilrMessage[],
  onToken?: (delta: string, full: string) => void,
): Promise<string | null> {
  if (typeof location === 'undefined' || !location.protocol.startsWith('http')) return null
  for (const endpoint of SERVER_BRAINS) {
    let res: Response
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: buildMessages(history, 20, 2000) }),
      })
    } catch {
      continue
    }
    if (!res.ok) continue
    try {
      const reply = await readSse(res, (d) => (typeof d.delta === 'string' ? d.delta : ''), onToken)
      if (reply) return reply
    } catch {
      /* try next brain */
    }
  }
  return null
}

/**
 * Ask Milr. `history` must already include the newest user message.
 * onWait(secondsLeft, busy) is called while waiting out the free-tier gap
 * (busy=false) or after a 429 (busy=true), so the UI can show a countdown.
 * onToken(delta, fullText) streams the reply as it arrives.
 */
export async function askMilr(
  history: MilrMessage[],
  onWait?: (secondsLeft: number, busy: boolean) => void,
  onToken?: (delta: string, full: string) => void,
): Promise<string> {
  // Fast path first: server-side Gemini (no waiting) once the env key is set.
  const fast = await askServerBrain(history, onToken)
  if (fast) {
    bumpDaily()
    return fast
  }

  const last = Number(localStorage.getItem(LAST_FREE_KEY) || 0)
  let wait = FREE_GAP_MS - (Date.now() - last)
  while (wait > 0) {
    onWait?.(Math.ceil(wait / 1000), false)
    await sleep(Math.min(1000, wait))
    wait = FREE_GAP_MS - (Date.now() - last)
  }

  const messages = buildMessages(history, 16, 700) // keep prompt under free-brain limit

  for (let attempt = 0; attempt < 2; attempt++) {
    localStorage.setItem(LAST_FREE_KEY, String(Date.now()))
    let res = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'openai-fast', messages, temperature: 0.8, stream: true }),
    })
    if (res.status === 429 && attempt === 0) {
      const retryAfter = Number(res.headers.get('Retry-After')) || 45
      let left = Math.min(Math.max(retryAfter, 5), 65)
      while (left > 0) {
        onWait?.(left, true)
        await sleep(1000)
        left -= 1
      }
      continue
    }
    if (!res.ok) throw new Error(`milr-free-brain-${res.status}`)
    try {
      const reply = await readSse(
        res,
        (d) => {
          const choices = d.choices as { delta?: { content?: string } }[] | undefined
          return choices?.[0]?.delta?.content || ''
        },
        onToken,
      )
      if (reply) {
        bumpDaily()
        return reply
      }
      throw new Error('milr-free-brain-empty-stream')
    } catch (streamErr) {
      if (attempt === 1) throw streamErr
      // One non-streaming retry if SSE failed before any token.
      localStorage.setItem(LAST_FREE_KEY, String(Date.now()))
      res = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'openai-fast', messages, temperature: 0.8 }),
      })
      if (!res.ok) throw new Error(`milr-free-brain-${res.status}`)
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[]
      }
      const reply = String(data.choices?.[0]?.message?.content ?? '').trim()
      if (!reply) throw new Error('milr-free-brain-empty')
      onToken?.(reply, reply)
      bumpDaily()
      return reply
    }
  }
  throw new Error('milr-free-brain-429')
}
