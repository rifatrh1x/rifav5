import { useState } from 'react'
import { Music2 } from 'lucide-react'

/**
 * Song cover art: the uploaded cover image when there is one, otherwise a
 * generated gradient tile with the title's initial (library tracks) — the
 * FB/IG look without needing artwork for every beat.
 */
export default function MusicCover({ coverUrl, title, size = 40, rounded = 'rounded-lg' }: {
  coverUrl?: string | null
  title: string
  size?: number
  rounded?: string
}) {
  // A dead cover URL falls back to the generated tile instead of a
  // broken-image icon (keyed by URL so a new cover is not hidden).
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  if (coverUrl && failedUrl !== coverUrl) {
    return (
      <img src={coverUrl} alt={`Cover of ${title}`} loading="lazy" decoding="async"
        onError={() => setFailedUrl(coverUrl)}
        className={`${rounded} shrink-0 object-cover`} style={{ width: size, height: size }} />
    )
  }
  let hash = 0
  for (let i = 0; i < title.length; i++) hash = (hash * 31 + title.charCodeAt(i)) % 360
  const initial = title.trim().charAt(0).toUpperCase() || '♪'
  return (
    <span aria-hidden className={`${rounded} relative flex shrink-0 items-center justify-center overflow-hidden font-black text-white`}
      style={{
        width: size, height: size, fontSize: size * 0.42,
        background: `linear-gradient(135deg, hsl(${hash} 85% 55%), hsl(${(hash + 70) % 360} 85% 45%))`,
      }}>
      {initial}
      <Music2 className="absolute bottom-0.5 right-0.5 opacity-70" style={{ width: size * 0.28, height: size * 0.28 }} />
    </span>
  )
}
