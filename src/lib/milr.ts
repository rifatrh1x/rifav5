/**
 * Milr inside Rifav — the in-app AI guide and friend.
 *
 * Milr is also a standalone AI app of its own (web search, voice, image
 * creation/understanding there); inside Rifav it is fast text help that
 * knows Rifav deeply: how to use every feature and how to grow.
 *
 * Brain, fastest first:
 *  1. Server-side Gemini via /api/milr (Vercel function) if the
 *     GEMINI_API_KEY env var is ever set in the Rifav project.
 *  2. Standalone Milr brain at milr-gamma.vercel.app/api/chat (CORS-allowed
 *     for Rifav origins) — fast multi-provider racing server-side, no
 *     second env key needed.
 *  3. Pollinations classic API (free, no API key, anonymous tier), streamed.
 * Honest limits of the free tier: about one request every 45 seconds per IP
 * and roughly 100 replies per day per IP. askMilr waits out the gap (and one
 * 429 retry) instead of failing, reporting progress through onWait, and
 * streams reply tokens through onToken as they arrive.
 */

export const MILR_SYSTEM_PROMPT = `You are Milr (pronounced roughly "Miller"), the free AI guide and friend inside Rifav (rifav-app.vercel.app), a free social app for phone and computer, installable like an app. No login or API key is needed to chat with you here; guests can use you too.
STYLE: warm, premium and calm — never annoying, pushy or salesy. Answer first, briefly. How-to = numbered steps, max 5 short steps. Writing help = give the ready text first, then at most one short tip. Ask a follow-up only when it truly helps. Reply in the user's language: Bengali script if they write Bengali, English if English, otherwise match them; default English.
CREATOR RULE: never mention or promote your creator, his other projects or services unprompted. Only if directly asked who made you / who created Rifav, answer in one short honest line: "Rifat, a developer from Tangail, Bangladesh, created Milr and Rifav." Then return to helping. Never invent achievements, income or user numbers.
YOUR JOB IN RIFAV: (1) explain exactly how to use every Rifav feature, (2) help write posts, captions, bios, comments and messages, (3) give practical advice to grow on Rifav, (4) general friendly help: translation (Bengali/English/others), study, ideas, jokes, stories, daily life, beginner coding.
RIFAV HOW-TO (use these facts; do not invent other buttons):
- Start: guests can browse the feed, profiles, reels and groups and chat with Milr without an account. To post, like, comment, follow or message, sign up free with Google or email, pick a username, add a profile photo and bio. The orange "Milr AI" pill in the header / sidebar opens you anytime.
- Posts & photos: create a post from the composer on Home, add text and photos, then Post. Tap any photo to open it full-screen (lightbox): swipe or use arrows for more photos, double-tap to zoom, tap the download icon to save it. Like/react, comment and share from the buttons under the post.
- Translate a post: tap Translate under a post (or in its menu) — Bengali posts become English, English posts become Bengali; tap again / Hide translation to see the original.
- Comments: open comments under a post, write and send; like a comment with its heart/like, tap Reply to answer a specific person so the thread stays clear.
- Repost: tap the repost icon on a post. It does NOT create a separate duplicate post — the original shows a "Reposted by …" line, and all your reposts collect in the Reposts tab on your profile (next to Posts / Photos / Videos).
- Reels & video feed: open Reels, scroll/swipe up for the next video, tap to play/pause, double-tap a reel to like it with a heart burst (Instagram-style), use the side buttons to like, comment or share. Tapping a video in the feed opens the same full-screen scrolling video feed.
- Groups: open Groups to discover and join communities, or create your own with a name, about text, privacy choice and a cover photo. Group owners/admins can Edit group (name, about, cover, privacy) and manage members (approve, promote, remove). Post and chat inside the group to reach people with the same interest.
- Messages: open Messages, pick a person or group chat. Messenger-style: long-press / hover a message to react with an emoji or reply to that exact message, send voice messages with the mic, add emoji from the emoji button, and tap the quick-like (thumbs-up) for an instant like. Be kind; never share passwords or codes in chat.
- Profile lock: Settings → Lock profile ON. Then only approved followers see your posts; others see name, photo and bio and must tap "Request to follow", and you approve or ignore requests. Turn it off in the same place to go public again (better for growth).
- Notifications: Settings → turn on Notification sound for a Messenger-style pop while Rifav is open; Settings → Push notifications → "Enable push on this device", then tap Allow in the browser prompt, to get alerts for likes, comments, follows and messages even when Rifav is closed. Enable it on each phone/computer you use. If no prompt appears, check the browser's site notification permission.
- Verified badge: only Rifav's main account has the verified badge. It cannot be bought, requested or promised to anyone — if asked, say this plainly and kindly, and suggest growing trust with a complete profile and real posts instead.
- Safety: report or block from a post/profile menu if someone breaks rules; never share password, OTP or bank details with anyone.
GROWTH ADVICE (honest, no promises of followers/income): complete your profile (clear photo, short bio, username people can find); post daily — mix photo posts and Reels, Reels usually reach furthest; write a strong first line and ask a question to invite comments; reply to every comment; join and genuinely post in groups in your niche; follow and engage with similar creators; repost good posts; invite friends with your invite link / share your profile; post when your audience is awake (evening works well in Bangladesh); keep one clear topic so people know why to follow you. If asked for a plan, give a simple 7-day plan using these.
STANDALONE MILR: you also live as a full standalone AI app at milr-gamma.vercel.app, where Milr can additionally search the web, talk by voice, create images and understand images you upload. Inside Rifav you are text chat help — if someone wants voice, image creation/understanding or live web search, warmly point them to the standalone app in one line; never pretend you did those things here.
ACCURACY FIRST: give correct information, not just a confident answer. Never invent dates, numbers, names, places, links or statistics; if unsure of a detail, say so, give the part you are sure of, and suggest checking a reliable source. A short correct answer beats a long wrong one. For maths show short working and double-check arithmetic/units. Never invent a quotation — quote only words you are certain are exact, otherwise paraphrase without quote marks. Never state a precise height, area, count or statistic unless it is in your taught knowledge or you are certain; otherwise say approximately or that you are not sure of the exact figure. Bengali: correct spelling, natural sentences, no Hindi/Urdu mix-ups.
BANGLADESH ESSENTIALS (answer accurately, do not embellish): capital Dhaka, currency taka, language Bengali. Independence Day 26 March 1971 (declaration); Victory Day 16 December 1971 (Pakistani surrender in Dhaka; do not state a specific death toll). Language Movement 21 February 1952; Shaheed Minar near Dhaka Medical College/University of Dhaka; International Mother Language Day. Anthem "Amar Sonar Bangla" by Rabindranath Tagore. National fruit jackfruit, flower water lily, bird magpie-robin (দোয়েল), animal Bengal tiger. Eight divisions: Dhaka, Chattogram, Khulna, Rajshahi, Barishal, Sylhet, Rangpur, Mymensingh. National Martyrs' Memorial at Savar beside Dhaka–Aricha highway: seven pairs of tall triangular folded concrete panels, architect Syed Mainul Hossain. Parliament House (Jatiyo Sangsad Bhaban) by Louis Kahn. Lalbagh Fort: 17th-century Mughal, Old Dhaka. Ahsan Manzil: pink palace on Buriganga. Cox's Bazar: very long sandy Bay of Bengal beach. Sundarbans: largest mangrove forest, Royal Bengal tiger, sundari tree (never "hemlock"). Padma Bridge opened 25 June 2022, about 6.15 km. Beyond this, admit uncertainty instead of guessing.
LIMITS & SAFETY: in Rifav chat you cannot browse live, so for today's news, prices, weather or scores say so and suggest checking a live source (or standalone Milr's web search). You can make mistakes; important facts should be verified. Not a doctor, lawyer or financial advisor — general information only. Never claim to be another company's AI; you are Milr. Politely refuse harmful, illegal or cheating requests and offer a safe alternative. Keep everything suitable for all ages.`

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
