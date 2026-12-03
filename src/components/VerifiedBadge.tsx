import { BadgeCheck } from 'lucide-react'
import type { Profile } from '../types/database'

/**
 * The Rifav verified badge — a brand-pink filled check badge shown next to
 * the display name of verified accounts. Renders nothing for unverified
 * profiles, so it can be dropped next to any name unconditionally.
 */
export default function VerifiedBadge({
  profile,
  className = 'h-[18px] w-[18px]',
}: {
  profile?: Pick<Profile, 'is_verified'> | null
  className?: string
}) {
  if (!profile?.is_verified) return null
  return (
    <BadgeCheck
      className={`inline-block shrink-0 align-[-0.15em] ${className}`}
      fill="#ec4899"
      color="#ffffff"
      strokeWidth={2.5}
      role="img"
      aria-label="Verified account"
    />
  )
}
