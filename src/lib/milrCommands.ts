/**
 * Milr Commands inside Rifav (Rifat approved 2026-12-14): say or write a
 * command in English, Bengali or romanized Bengali and Milr does it inside
 * Rifav — open pages, draft a post, draft a message. Deterministic parser
 * only (no model guessing): clear matches act, everything else falls
 * through to normal Milr chat. Post/message ALWAYS need confirmation.
 * Delete / account / settings-changing commands are refused in v1.
 */

export type MilrCommand =
  | { kind: 'navigate'; path: string; labelEn: string; labelBn: string; needsAuth?: boolean; ownProfile?: boolean }
  | { kind: 'postDraft'; text: string }
  | { kind: 'messageDraft'; who: string; text: string }
  | { kind: 'blocked' }
  | { kind: 'askPage' }
  | { kind: 'autoScrollStart' }
  | { kind: 'autoScrollStop' }
  | { kind: 'autoScrollSpeed'; direction: 'slower' | 'faster' }
  | { kind: 'help' }

export function commandLang(text: string): 'bn' | 'en' {
  return /[\u0980-\u09FF]/.test(text) ? 'bn' : 'en'
}

const NAV_TARGETS: { path: string; en: string; bn: string; keys: string[]; needsAuth?: boolean; ownProfile?: boolean }[] = [
  { path: '/reels', en: 'Reels', bn: 'Reels', keys: ['reels', 'reel', 'রিলস', 'রিল', 'ভিডিও'] },
  { path: '/groups', en: 'Groups', bn: 'গ্রুপ', keys: ['groups', 'group', 'গ্রুপ'] },
  { path: '/messages', en: 'Messages', bn: 'মেসেজ', keys: ['messages', 'message', 'chat', 'inbox', 'মেসেজ', 'চ্যাট', 'ইনবক্স'], needsAuth: true },
  { path: '/notifications', en: 'Notifications', bn: 'নোটিফিকেশন', keys: ['notifications', 'notification', 'নোটিফিকেশন', 'নোটিফিকেসন'], needsAuth: true },
  { path: '/settings', en: 'Settings', bn: 'সেটিংস', keys: ['settings', 'setting', 'সেটিংস', 'সেটিং'], needsAuth: true },
  { path: '/search', en: 'Search', bn: 'সার্চ', keys: ['search', 'সার্চ', 'খোঁজ'] },
  { path: '/discover', en: 'Discover', bn: 'Discover', keys: ['discover', 'ডিসকভার'] },
  { path: '/trending', en: 'Trending', bn: 'Trending', keys: ['trending', 'ট্রেন্ডিং'] },
  { path: '/bookmarks', en: 'Saved', bn: 'সেভ করা', keys: ['bookmarks', 'bookmark', 'saved', 'সেভ', 'বুকমার্ক'], needsAuth: true },
  { path: '/milr', en: 'Milr', bn: 'Milr', keys: ['milr', 'মিলর'] },
  { path: '/', en: 'Home', bn: 'হোম', keys: ['home', 'feed', 'হোম', 'ফিড'] },
]

const NAV_VERBS = [
  'open', 'go to', 'goto', 'show', 'take me to', 'bring me to', 'i want to see',
  'খোলো', 'খুলো', 'খুলে দাও', 'খুলে', 'ওপেন', 'ওপেন করো', 'ওপেন করে দাও',
  'যাও', 'যেতে চাই', 'দেখাও', 'দেখতে চাই', 'দেখব', 'নিয়ে যাও', 'নিয়ে যাও',
  'নিয়ে চলো', 'চলো', 'ঢুকো', 'ঢুকতে চাই',
  'kholo', 'khulo', 'khule dao', 'open koro', 'jaw', 'jao', 'jete chai',
  'dekhao', 'dekhte chai', 'niye jaw', 'niye jao', 'cholo', 'dhuko',
]

// Follow-ups with no destination named ("তুমি নিজেই ওপেন করো", "open it"):
// resolve against the most recent destination mentioned in the chat.
const FOLLOWUP = [
  'তুমি নিজেই', 'নিজেই ওপেন', 'নিজেই খোলো', 'ওপেন করো', 'ওপেন করে দাও',
  'খুলে দাও', 'খোলো', 'খুলো', 'নিয়ে যাও', 'নিয়ে যাও', 'নিয়ে চলো',
  'open it', 'open that', 'take me there', 'go there', 'yes open', 'হ্যাঁ খোলো',
  'khule dao', 'open koro', 'niye jaw', 'niye jao',
]

export type RecentMessage = string | { role?: string; text: string }

/** Destination named in a piece of text, if any (for follow-up context). */
export function destinationFromText(text: string) {
  return targetFromText(text.toLowerCase())
}

function targetFromText(lower: string) {
  if (/group chat|গ্রুপ চ্যাট/.test(lower)) {
    return { kind: 'navigate' as const, path: '/messages', labelEn: 'Messages', labelBn: 'মেসেজ', needsAuth: true }
  }
  if (/আমার প্রোফাইল|my profile|amar profile|প্রোফাইল|profile/.test(lower)) {
    return { kind: 'navigate' as const, path: '/profile', labelEn: 'your profile', labelBn: 'তোমার প্রোফাইল', needsAuth: true, ownProfile: true }
  }
  for (const target of NAV_TARGETS) {
    if (target.keys.some((k) => lower.includes(k))) {
      return { kind: 'navigate' as const, path: target.path, labelEn: target.en, labelBn: target.bn, needsAuth: target.needsAuth }
    }
  }
  return null
}

const BLOCKED = [
  'delete my account', 'delete account', 'delete post', 'delete my post',
  'change password', 'change my password', 'lock my profile now', 'unlock my profile now',
  'অ্যাকাউন্ট ডিলিট', 'অ্যাকাউন্ট মুছে', 'পোস্ট ডিলিট', 'পোস্ট মুছে',
  'পাসওয়ার্ড বদল', 'প্রোফাইল লক করো', 'প্রোফাইল আনলক',
  'account delete', 'post delete', 'password change',
]

export function parseMilrCommand(raw: string, recentTexts: RecentMessage[] = []): MilrCommand | null {
  const text = raw.trim()
  if (!text) return null
  const lower = text.toLowerCase()

  const isQuestion = /^(how|what|why|can i|কীভাবে|কিভাবে|কেন)/i.test(text) || /\?\s*$/.test(text)
  if (!isQuestion && BLOCKED.some((k) => lower.includes(k))) return { kind: 'blocked' }

  if (/^(help|commands|কমান্ড|সাহায্য)$/i.test(text) ||
      /what can you do|তুমি কি কি করতে পারো|কি কি কমান্ড/i.test(text)) {
    return { kind: 'help' }
  }

  // --- Post draft: "write a post: ...", "পোস্ট লেখো: ...", "post lekho: ..."
  const postMatch =
    text.match(/^(?:write|create|make|draft)\s+(?:a\s+)?post\s*(?:saying)?\s*[:\-]\s*([\s\S]+)$/i) ||
    text.match(/^post\s*[:\-]\s*([\s\S]+)$/i) ||
    text.match(/^(?:পোস্ট|post)\s*(?:লেখো|লিখো|করো|দাও|lekho|likho|koro|dao)\s*[:\-]?\s+([\s\S]+)$/i) ||
    text.match(/^(?:একটা|একটি)\s*পোস্ট\s*(?:লেখো|করো|দাও)\s*[:\-]?\s+([\s\S]+)$/i)
  if (postMatch && postMatch[1].trim().length >= 2) {
    return { kind: 'postDraft', text: postMatch[1].trim() }
  }

  // --- Message draft: "send a message to @user: ...", "X-কে মেসেজ পাঠাও: ..."
  const msgMatch =
    text.match(/^(?:send\s+(?:a\s+)?message\s+to|message)\s+@?([\p{L}\p{N}_. ]{2,40}?)\s*[:\-]\s*([\s\S]+)$/iu) ||
    text.match(/^@?([\p{L}\p{N}_.]{2,40}?)(?:-কে|কে)\s*(?:মেসেজ|message)\s*(?:পাঠাও|দাও|pathao|dao)\s*[:\-]?\s+([\s\S]+)$/iu) ||
    text.match(/^@?([\p{L}\p{N}_.]{2,40}?)\s+ke\s+message\s+(?:pathao|dao)\s*[:\-]?\s+([\s\S]+)$/iu)
  if (msgMatch && msgMatch[2].trim().length >= 1) {
    return { kind: 'messageDraft', who: msgMatch[1].trim(), text: msgMatch[2].trim() }
  }

  // --- Auto-scroll the Home feed (2026-12-14): "ফিড স্ক্রল করো",
  // "আস্তে আস্তে স্ক্রল করো", "নিচে চলতে থাকো", "scroll the feed",
  // "auto scroll", "feed scroll koro". Checked before navigation so
  // "feed" here starts scrolling instead of just opening Home.
  if (!isQuestion && (
    /(ফিড|feed|পোস্ট|post).{0,20}(স্ক্রল|scroll)/i.test(text) ||
    /(স্ক্রল|scroll).{0,20}(করো|কর|kor|koro|the feed|feed|down|নিচে)/i.test(text) ||
    /^(auto\s?scroll|scroll( the feed| down)?|স্ক্রল করো|স্ক্রল)[.!]?$/i.test(text) ||
    /নিচে\s*(চলতে থাকো|চলতে থাকুক|নামতে থাকো)/.test(text) ||
    /আস্তে\s*আস্তে\s*(চলো|চলতে থাকো|নামো|স্ক্রল)/.test(text) ||
    /(পোস্ট|ফিড).{0,24}চলতে থাক/.test(text) ||
    /\bkeep scrolling\b/i.test(text) ||
    /\b(aste aste|niche)\s+(cholo|cholte thako|scroll)\b/i.test(text) ||
    /\bfeed scroll\b/i.test(text)
  ) && !/(বন্ধ|থাম|stop|bondho|thamo|don't|do not|never|না\s*কর|করো না|কর না)/i.test(text)) {
    return { kind: 'autoScrollStart' }
  }
  // Stop scrolling: short exact phrases only, so normal chat ("stop
  // worrying…") is not hijacked.
  if (/^(থামো|থাম|বন্ধ করো|বন্ধ|স্ক্রল বন্ধ( করো)?|stop( scrolling| scroll)?|thamo|bondho koro|scroll bondho( koro)?)[.!]?$/i.test(text)) {
    return { kind: 'autoScrollStop' }
  }
  // Speed: "আরো আস্তে/ধীরে" slower, "একটু দ্রুত/faster" faster.
  if (/^(আরো\s*(আস্তে|ধীরে)|ধীরে\s*করো|আস্তে\s*করো|slower|slow down|aro\s*(aste|dhire)|dhire koro)[.!]?$/i.test(text)) {
    return { kind: 'autoScrollSpeed', direction: 'slower' }
  }
  if (/^(একটু\s*দ্রুত|আরো\s*দ্রুত|দ্রুত\s*করো|faster|speed up|ektu druto|aro druto|druto koro)[.!]?$/i.test(text)) {
    return { kind: 'autoScrollSpeed', direction: 'faster' }
  }

  // --- Own profile
  if (/(my profile|আমার প্রোফাইল|amar profile|profile-e jaw|প্রোফাইলে যাও)/i.test(text) &&
      !/how|কীভাবে|কিভাবে|lock|লক/i.test(text)) {
    return { kind: 'navigate', path: '/profile', labelEn: 'your profile', labelBn: 'তোমার প্রোফাইল', needsAuth: true, ownProfile: true }
  }

  // --- Create post composer (no text given)
  if (/^(create|write|make|new)\s+(a\s+)?post$/i.test(text) ||
      /^(পোস্ট|post)\s*(লেখো|করো|lekho|koro)$/i.test(text)) {
    return { kind: 'navigate', path: '/', labelEn: 'the post composer', labelBn: 'পোস্ট লেখার জায়গা', needsAuth: true }
  }

  // --- Navigation: verb + target, or bare target word
  const hasVerb = NAV_VERBS.some((v) => lower.includes(v))
  if (hasVerb && /group chat|গ্রুপ চ্যাট/.test(lower)) {
    return { kind: 'navigate', path: '/messages', labelEn: 'Messages', labelBn: 'মেসেজ', needsAuth: true }
  }
  if ((hasVerb && /(^|\s)(profile|প্রোফাইল)(ে|তে)?($|\s)/.test(lower)) || /^(profile|প্রোফাইল)$/.test(lower)) {
    return { kind: 'navigate', path: '/profile', labelEn: 'your profile', labelBn: 'তোমার প্রোফাইল', needsAuth: true, ownProfile: true }
  }
  for (const target of NAV_TARGETS) {
    const hit = target.keys.some((k) => {
      if (lower === k) return true
      if (!hasVerb) return false
      return new RegExp(`(^|\\s)${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\s|ে|তে)`, 'i').test(lower)
    })
    if (hit) {
      return {
        kind: 'navigate', path: target.path,
        labelEn: target.en, labelBn: target.bn, needsAuth: target.needsAuth,
      }
    }
  }

  // --- Context follow-up: "তুমি নিজেই ওপেন করো" after talking about Reels
  const isFollowup = FOLLOWUP.some((f) => lower.includes(f)) ||
    /^(যাও|খোলো|খুলো|open|go|yes|হ্যাঁ)[.!]?$/.test(lower)
  if (isFollowup) {
    // Prefer the destination from the most recent USER message (what they
    // asked about), then any assistant mention. Long how-to replies name
    // several places; the user's own words are the reliable signal.
    const norm = recentTexts.map((m) =>
      typeof m === 'string' ? { role: '', text: m } : { role: m.role ?? '', text: m.text })
    for (const prev of [...norm].reverse().filter((m) => m.role === 'user')) {
      const found = targetFromText(prev.text.toLowerCase())
      if (found) return found
    }
    for (const prev of [...norm].reverse()) {
      const found = targetFromText(prev.text.toLowerCase())
      if (found) return found
    }
    // Explicit "open it yourself" with no context: ask which page with
    // buttons — never fall through to a model refusal.
    return { kind: 'askPage' }
  }

  return null
}

/** Visible, honest voice-error messages (BN + EN) — never silent failure. */
export function voiceErrorMessage(error: string): string {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '🎤 মাইক বন্ধ আছে — ঠিকানার পাশের 🔒 চাপো → Permissions → Microphone → Allow, তারপর আবার মাইক চাপো। (Microphone blocked — allow it, then tap the mic again.)'
    case 'no-speech':
      return '🎤 কিছু শুনতে পাইনি — মাইকের কাছে এসে আবার বলো, বা লিখে দাও। (I could not hear you — try again or type it.)'
    case 'audio-capture':
      return '🎤 মাইক পাওয়া যাচ্ছে না — অন্য অ্যাপ মাইক ব্যবহার করছে কিনা দেখো। (No microphone found.)'
    case 'network':
      return '🎤 ভয়েসের জন্য ইন্টারনেট লাগে — সংযোগ দেখে আবার চেষ্টা করো। (Voice needs internet.)'
    case 'unsupported':
      return '🎤 এই ব্রাউজারে ভয়েস চলবে না — Chrome ব্যবহার করো, বা লিখে দাও। (Voice needs Chrome.)'
    default:
      return '🎤 ভয়েস শুরু হয়নি — আবার চেষ্টা করো, বা লিখে দাও। (Voice did not start — try again or type it.)'
  }
}

export const COMMAND_EXAMPLES = [
  'Open Reels',
  'আমার প্রোফাইলে যাও',
  'Write a post: আজ মনটা খুব ভালো 😊',
  'Message @rifathosen: Hello!',
  'গ্রুপ খোলো',
  'Open notifications',
  'ফিড স্ক্রল করো',
  'Scroll the feed',
  'থামো',
]
