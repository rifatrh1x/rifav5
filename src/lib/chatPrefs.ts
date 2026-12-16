// Chat themes + local fallbacks for nicknames/themes.
// Nicknames and themes live in the database (conversation_members.nickname,
// conversations.theme — see update-dec10.sql) so they sync across devices.
// Until that SQL runs, these localStorage copies keep the feature working
// on this device; DB values always win when present.

export interface ChatTheme {
  id: string
  name: string
  /** CSS background for my message bubbles. */
  bubble: string
  /** Subtle tint behind the message list. */
  tint: string
  /** Swatch shown in the theme picker. */
  swatch: string
}

export const CHAT_THEMES: ChatTheme[] = [
  {
    id: 'rifav',
    name: 'Rifav',
    bubble: 'linear-gradient(135deg,#7c3aed,#db2777)',
    tint: 'transparent',
    swatch: 'linear-gradient(135deg,#7c3aed,#db2777)',
  },
  {
    id: 'orange',
    name: 'Orange',
    bubble: 'linear-gradient(135deg,#FF6402,#f59e0b)',
    tint: 'rgba(255,100,2,0.06)',
    swatch: 'linear-gradient(135deg,#FF6402,#f59e0b)',
  },
  {
    id: 'ocean',
    name: 'Ocean',
    bubble: 'linear-gradient(135deg,#0284c7,#06b6d4)',
    tint: 'rgba(2,132,199,0.06)',
    swatch: 'linear-gradient(135deg,#0284c7,#06b6d4)',
  },
  {
    id: 'forest',
    name: 'Forest',
    bubble: 'linear-gradient(135deg,#059669,#84cc16)',
    tint: 'rgba(5,150,105,0.06)',
    swatch: 'linear-gradient(135deg,#059669,#84cc16)',
  },
  {
    id: 'rose',
    name: 'Rose',
    bubble: 'linear-gradient(135deg,#e11d48,#fb7185)',
    tint: 'rgba(225,29,72,0.06)',
    swatch: 'linear-gradient(135deg,#e11d48,#fb7185)',
  },
  {
    id: 'midnight',
    name: 'Midnight',
    bubble: 'linear-gradient(135deg,#1e293b,#475569)',
    tint: 'rgba(30,41,59,0.08)',
    swatch: 'linear-gradient(135deg,#1e293b,#475569)',
  },
]

export function themeById(id: string | null | undefined): ChatTheme {
  return CHAT_THEMES.find((t) => t.id === id) ?? CHAT_THEMES[0]
}

const NICK_KEY = 'rifav-chat-nicknames'
const THEME_KEY = 'rifav-chat-themes'

function readMap(key: string): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown
    // Corrupt/legacy values (string, array, number) must not crash the
    // nickname/theme save path when written back into.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, string>
  } catch {
    return {}
  }
}

function writeMap(key: string, map: Record<string, string>) {
  try {
    localStorage.setItem(key, JSON.stringify(map))
  } catch {
    /* private mode — DB copy still applies once the SQL has run */
  }
}

/** Local nickname for a member of a conversation (fallback before SQL). */
export function localNickname(conversationId: string, userId: string): string | null {
  return readMap(NICK_KEY)[`${conversationId}:${userId}`] ?? null
}

export function setLocalNickname(conversationId: string, userId: string, nickname: string) {
  const map = readMap(NICK_KEY)
  const key = `${conversationId}:${userId}`
  if (nickname.trim()) map[key] = nickname.trim()
  else delete map[key]
  writeMap(NICK_KEY, map)
}

export function localTheme(conversationId: string): string | null {
  return readMap(THEME_KEY)[conversationId] ?? null
}

export function setLocalTheme(conversationId: string, themeId: string) {
  const map = readMap(THEME_KEY)
  map[conversationId] = themeId
  writeMap(THEME_KEY, map)
}
