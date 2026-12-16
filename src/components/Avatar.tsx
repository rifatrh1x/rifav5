import { useState } from 'react'
import type { Profile } from '../types/database'

const SIZES = { xxs: 'h-3.5 w-3.5 text-[7px]', xs: 'h-7 w-7 text-[10px]', sm: 'h-9 w-9 text-xs', md: 'h-11 w-11 text-sm', lg: 'h-16 w-16 text-xl', xl: 'h-24 w-24 text-3xl', profile: 'h-[4.5rem] w-[4.5rem] text-2xl' }

export default function Avatar({
  profile,
  size = 'md',
  ring = false,
}: {
  profile: Pick<Profile, 'avatar_url' | 'display_name' | 'username'> | null | undefined
  size?: keyof typeof SIZES
  ring?: boolean
}) {
  const name = profile?.display_name || profile?.username || '?'
  const initials = name.trim().slice(0, 2).toUpperCase()
  const ringCls = ring ? 'ring-2 ring-brand-pink ring-offset-2 ring-offset-white dark:ring-offset-zinc-950' : ''
  // A dead avatar URL (deleted file, expired link) used to render the
  // browser's broken-image icon; fall back to initials instead.
  const [imgFailed, setImgFailed] = useState(false)
  if (profile?.avatar_url && !imgFailed) {
    return (
      <img
        src={profile.avatar_url}
        alt={`${name}'s avatar`}
        loading="lazy"
        decoding="async"
        onError={() => setImgFailed(true)}
        className={`${SIZES[size]} ${ringCls} img-fade shrink-0 rounded-full bg-zinc-200/70 object-cover dark:bg-zinc-800`}
      />
    )
  }
  return (
    <div
      role="img"
      aria-label={`${name}'s avatar`}
      className={`${SIZES[size]} ${ringCls} flex shrink-0 items-center justify-center rounded-full bg-brand-gradient font-bold text-white`}
    >
      {initials}
    </div>
  )
}
