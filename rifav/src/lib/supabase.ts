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

/** Compress an image in the browser before upload (keeps free-tier storage small). */
export async function compressImage(file: File, maxSize = 1280, quality = 0.82): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height))
  if (scale === 1 && file.size < 400_000) return file
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) return file
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob ?? file), 'image/jpeg', quality)
  })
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
