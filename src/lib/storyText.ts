import type { CSSProperties } from 'react'

/** Story caption colours + font styles (Instagram-style text tools).
 *  Saved on the story as text_color / text_font (story-text-style.sql);
 *  unknown/missing values fall back to white Classic, so old stories and
 *  pre-SQL inserts render exactly as before. */

export const STORY_TEXT_COLORS = [
  '#ffffff', '#111111', '#facc15', '#f472b6', '#ef4444',
  '#fb923c', '#4ade80', '#22d3ee', '#60a5fa', '#a78bfa',
] as const

export interface StoryTextFont {
  id: string
  label: string
  style: CSSProperties
}

export const STORY_TEXT_FONTS: StoryTextFont[] = [
  { id: 'classic', label: 'Classic', style: { fontFamily: "'Sora', Inter, system-ui, sans-serif", fontWeight: 800 } },
  { id: 'serif', label: 'Serif', style: { fontFamily: "Georgia, 'Times New Roman', serif", fontWeight: 700 } },
  { id: 'typewriter', label: 'Type', style: { fontFamily: "'Courier New', ui-monospace, monospace", fontWeight: 700, letterSpacing: '0.02em' } },
  { id: 'script', label: 'Script', style: { fontFamily: "'Segoe Script', 'Bradley Hand', 'Comic Sans MS', cursive", fontWeight: 700 } },
  { id: 'poster', label: 'Poster', style: { fontFamily: "'Arial Narrow', 'Helvetica Neue Condensed', Impact, sans-serif", fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase' } },
]

export function storyTextStyle(color?: string | null, font?: string | null): CSSProperties {
  const c = STORY_TEXT_COLORS.includes(color as typeof STORY_TEXT_COLORS[number]) ? color! : '#ffffff'
  const f = STORY_TEXT_FONTS.find((x) => x.id === font) ?? STORY_TEXT_FONTS[0]
  return {
    ...f.style,
    color: c,
    // Dark text needs a light halo, light text a dark one — readable on any photo.
    textShadow: c === '#111111'
      ? '0 1px 8px rgba(255,255,255,0.75), 0 0 2px rgba(255,255,255,0.9)'
      : '0 1px 8px rgba(0,0,0,0.65)',
  }
}

/** Story media zoom/pan (pinch in editor). Encoded in the existing
 *  `background` column for media stories — no DB migration needed;
 *  text stories keep their gradient. Old stories parse as no transform. */
export interface StoryMediaTransform { scale: number; x: number; y: number }
export function encodeStoryMediaTransform(t: StoryMediaTransform): string {
  return `media-transform:${t.scale.toFixed(3)},${t.x.toFixed(2)},${t.y.toFixed(2)}`
}
export function parseStoryMediaTransform(background?: string | null): StoryMediaTransform | null {
  const m = /^media-transform:([\d.]+),(-?[\d.]+),(-?[\d.]+)$/.exec(background ?? '')
  if (!m) return null
  const scale = Math.min(3, Math.max(1, parseFloat(m[1])))
  const lim = (scale - 1) * 50
  const clamp = (v: number) => Math.min(lim, Math.max(-lim, v))
  return { scale, x: clamp(parseFloat(m[2])), y: clamp(parseFloat(m[3])) }
}
export function storyMediaStyle(background?: string | null): CSSProperties {
  const t = parseStoryMediaTransform(background)
  return t ? { transform: `translate(${t.x}%, ${t.y}%) scale(${t.scale})` } : {}
}
export function storyStageBackground(background?: string | null): string {
  return parseStoryMediaTransform(background) ? '#000' : (background ?? 'linear-gradient(135deg,#7c3aed,#ec4899,#f97316)')
}
