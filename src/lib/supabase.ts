import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!url || !anonKey) {
  // Surfaced loudly in dev so a missing .env is obvious instead of silent failures.
  console.warn(
    '[Rifav] Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Copy .env.example to .env and fill in your Supabase project values.',
  )
}

export const supabase = createClient(url ?? '', anonKey ?? '', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true, // handles email verification + password reset links
  },
  realtime: {
    params: { eventsPerSecond: 10 },
  },
})

/** Public URL for a file in a public storage bucket. */
export function storageUrl(bucket: string, path: string): string {
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl
}

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i

/** True for image picks even when the phone gives an empty/odd MIME type
 *  (common for HEIC and some Android gallery files). */
export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_EXT.test(file.name)
}

export const UNSUPPORTED_IMAGE_MESSAGE =
  "This photo format isn't supported on this device. Please pick a JPG or PNG photo (a screenshot of it works too)."

type DecodedImage = { source: CanvasImageSource; width: number; height: number; close: () => void }

/** Decode a photo with every route the browser has. createImageBitmap
 *  rejects some perfectly good phone JPEGs ("The source image could not
 *  be decoded") that an <img> element displays fine, so fall back to
 *  <img> decoding before giving up. */
async function decodeImage(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    for (const options of [{ imageOrientation: 'from-image' } as ImageBitmapOptions, undefined]) {
      try {
        const bitmap = await createImageBitmap(file, options)
        if (bitmap.width > 0 && bitmap.height > 0) {
          return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
        }
        bitmap.close()
      } catch { /* try the next route */ }
    }
  }
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = objectUrl
    try {
      await img.decode()
    } catch {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve()
        img.onerror = () => reject(new Error('decode failed'))
        if (img.complete && img.naturalWidth > 0) resolve()
      })
    }
    if (img.naturalWidth === 0 || img.naturalHeight === 0) throw new Error('decode failed')
    return {
      source: img, width: img.naturalWidth, height: img.naturalHeight,
      close: () => URL.revokeObjectURL(objectUrl),
    }
  } catch (err) {
    URL.revokeObjectURL(objectUrl)
    throw err
  }
}

/**
 * Normalise + compress an image in the browser before upload: decodes
 * (with fallbacks), applies EXIF orientation, downscales very large
 * photos step by step (phone canvas limits), and re-encodes as JPEG so
 * the uploaded file displays everywhere. Only a truly undecodable file
 * (e.g. HEIC on a browser without HEIC support) throws — with a friendly
 * message, never the browser's raw decode error.
 */
export async function compressImage(file: File, maxSize = 1280, quality = 0.82): Promise<Blob> {
  if (!isImageFile(file) || file.type === 'image/gif' || file.type === 'image/svg+xml') return file
  let decoded: DecodedImage
  try {
    decoded = await decodeImage(file)
  } catch {
    // A small standard-format file the decoder choked on can still be
    // uploaded as-is and will display; anything else is unsupported.
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size < 8_000_000) return file
    throw new Error(UNSUPPORTED_IMAGE_MESSAGE)
  }
  try {
    const longest = Math.max(decoded.width, decoded.height)
    if (longest <= maxSize && file.size < 400_000 && /^image\/(jpeg|png|webp)$/.test(file.type)) {
      return file
    }
    // Step down until the canvas encode succeeds — huge photos can make
    // toBlob return null or throw on low-memory phones.
    for (const limit of [maxSize, 1024, 800, 640]) {
      if (limit > maxSize) continue
      const scale = Math.min(1, limit / longest)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(decoded.width * scale))
      canvas.height = Math.max(1, Math.round(decoded.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) break
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      try {
        ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height)
      } catch {
        continue
      }
      const blob = await new Promise<Blob | null>((resolve) => {
        try { canvas.toBlob(resolve, 'image/jpeg', quality) } catch { resolve(null) }
      })
      if (blob && blob.size > 0) return blob
    }
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size < 8_000_000) return file
    throw new Error(UNSUPPORTED_IMAGE_MESSAGE)
  } finally {
    decoded.close()
  }
}

/** Upload a file into `<bucket>/<userId>/<name>` and return its stored path + public URL. */
export async function uploadToBucket(
  bucket: string,
  userId: string,
  file: File | Blob,
  ext?: string,
): Promise<{ path: string; url: string }> {
  const extension = ext ?? (file instanceof File ? file.name.split('.').pop() ?? 'bin' : 'bin')
  const path = `${userId}/${crypto.randomUUID()}.${extension}`
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    contentType: file.type || undefined,
    upsert: false,
  })
  if (error) throw error
  return { path, url: storageUrl(bucket, path) }
}
