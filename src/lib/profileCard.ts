import type { Profile } from '../types/database'

const WIDTH = 1200
const HEIGHT = 630

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/** Wrap text to a max width, returning at most `maxLines` lines (last one ellipsized). */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line)
      line = word
      if (lines.length === maxLines) break
    } else {
      line = candidate
    }
  }
  if (lines.length < maxLines && line) lines.push(line)
  if (lines.length === maxLines && words.join(' ') !== lines.join(' ')) {
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[\s.,]+$/, '')}…`
  }
  return lines
}

/**
 * Render the user's Rifav Profile Card (1200×630 PNG, sized for sharing) and
 * trigger a download: brand-gradient backdrop, white card, avatar, name,
 * @username, bio and post/follower/following counts.
 */
export async function downloadProfileCard(profile: Profile): Promise<void> {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // Brand gradient backdrop
  const gradient = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT)
  gradient.addColorStop(0, '#7c3aed')
  gradient.addColorStop(0.5, '#ec4899')
  gradient.addColorStop(1, '#f97316')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  // White card
  const cardX = 56
  const cardY = 56
  const cardW = WIDTH - cardX * 2
  const cardH = HEIGHT - cardY * 2
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.25)'
  ctx.shadowBlur = 48
  ctx.shadowOffsetY = 16
  roundRect(ctx, cardX, cardY, cardW, cardH, 40)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.restore()

  const padX = cardX + 64
  const avatarSize = 208
  const avatarX = padX
  const avatarY = cardY + 72

  // Avatar (image, or gradient initial as fallback)
  const avatarImg = profile.avatar_url ? await loadImage(profile.avatar_url) : null
  ctx.save()
  ctx.beginPath()
  ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2)
  ctx.clip()
  if (avatarImg) {
    const scale = Math.max(avatarSize / avatarImg.width, avatarSize / avatarImg.height)
    const w = avatarImg.width * scale
    const h = avatarImg.height * scale
    ctx.drawImage(avatarImg, avatarX + (avatarSize - w) / 2, avatarY + (avatarSize - h) / 2, w, h)
  } else {
    ctx.fillStyle = gradient
    ctx.fillRect(avatarX, avatarY, avatarSize, avatarSize)
    ctx.fillStyle = '#ffffff'
    ctx.font = '800 96px Inter, system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(profile.display_name.slice(0, 1).toUpperCase() || 'R', avatarX + avatarSize / 2, avatarY + avatarSize / 2 + 4)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
  }
  ctx.restore()
  ctx.beginPath()
  ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2)
  ctx.lineWidth = 6
  ctx.strokeStyle = '#ec4899'
  ctx.stroke()

  // Text block
  const textX = avatarX + avatarSize + 56
  const textW = cardX + cardW - 64 - textX
  let y = cardY + 128

  ctx.fillStyle = '#ec4899'
  ctx.font = '800 34px Inter, system-ui, sans-serif'
  ctx.fillText('Rifav', textX, cardY + 76)

  ctx.fillStyle = '#18181b'
  ctx.font = '800 62px Inter, system-ui, sans-serif'
  const nameLines = wrapText(ctx, profile.display_name, textW, 1)
  ctx.fillText(nameLines[0] ?? profile.display_name, textX, y)
  y += 52

  ctx.fillStyle = '#71717a'
  ctx.font = '500 34px Inter, system-ui, sans-serif'
  ctx.fillText(`@${profile.username}`, textX, y)
  y += 58

  if (profile.bio) {
    ctx.fillStyle = '#3f3f46'
    ctx.font = '400 30px Inter, system-ui, sans-serif'
    for (const line of wrapText(ctx, profile.bio, textW, 3)) {
      ctx.fillText(line, textX, y)
      y += 42
    }
  }

  // Stats row along the bottom of the card
  const statsY = cardY + cardH - 84
  ctx.fillStyle = '#f4f4f5'
  roundRect(ctx, padX, statsY - 52, cardW - 128, 84, 24)
  ctx.fill()
  const stats: [string, number][] = profile.hide_follow_counts
    ? [['Posts', profile.posts_count]]
    : [
        ['Posts', profile.posts_count],
        ['Followers', profile.followers_count],
        ['Following', profile.following_count],
      ]
  const colW = (cardW - 128) / stats.length
  stats.forEach(([label, value], i) => {
    const cx = padX + colW * i + colW / 2
    ctx.textAlign = 'center'
    ctx.fillStyle = '#18181b'
    ctx.font = '800 34px Inter, system-ui, sans-serif'
    ctx.fillText(String(value), cx, statsY - 14)
    ctx.fillStyle = '#71717a'
    ctx.font = '500 22px Inter, system-ui, sans-serif'
    ctx.fillText(label, cx, statsY + 16)
  })
  ctx.textAlign = 'left'

  // Tagline
  ctx.fillStyle = 'rgba(255,255,255,0.92)'
  ctx.font = '600 26px Inter, system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('Share your vibe — join me on Rifav', WIDTH / 2, HEIGHT - 18)
  ctx.textAlign = 'left'

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) return
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `rifav-${profile.username}-card.png`
  a.click()
  URL.revokeObjectURL(url)
}
