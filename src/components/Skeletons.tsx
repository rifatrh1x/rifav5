/**
 * Shared loading skeletons (polish pass). One place for every placeholder
 * shape so lists across the app shimmer identically. All shapes use the
 * `.skeleton` shimmer from index.css and are dark-mode aware through it.
 * Deliberately dependency-light (no PostCard/framer-motion imports) so the
 * App shell can use PageSkeleton as its Suspense fallback without pulling
 * page code into the main bundle.
 */

export function PostCardSkeleton() {
  return (
    <div className="card space-y-3 p-4" aria-hidden>
      <div className="flex gap-3">
        <div className="skeleton h-11 w-11 !rounded-full" />
        <div className="flex-1 space-y-2">
          <div className="skeleton h-3 w-1/3" />
          <div className="skeleton h-3 w-1/4" />
        </div>
      </div>
      <div className="skeleton h-3 w-full" />
      <div className="skeleton h-3 w-5/6" />
      <div className="skeleton h-40 w-full" />
    </div>
  )
}

/** Avatar + two text lines — people rows, chat rows, notification rows. */
export function RowSkeleton() {
  return (
    <div className="flex items-center gap-3" aria-hidden>
      <div className="skeleton h-11 w-11 shrink-0 !rounded-full" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="skeleton h-3 w-1/2" />
        <div className="skeleton h-3 w-1/3" />
      </div>
    </div>
  )
}

/** A vertical stack of RowSkeletons inside a card (notifications, groups…). */
export function ListSkeleton({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div className="card space-y-4 p-4" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <RowSkeleton key={i} />
      ))}
    </div>
  )
}

/** Chat-list placeholder: roomier rows matching the Messages list rhythm. */
export function ChatListSkeleton() {
  return (
    <div className="space-y-3 px-1 py-2" role="status" aria-label="Loading conversations">
      {Array.from({ length: 5 }, (_, i) => (
        <RowSkeleton key={i} />
      ))}
    </div>
  )
}

/** Profile page placeholder: cover block + avatar/name lines. */
export function ProfileHeaderSkeleton() {
  return (
    <div className="card overflow-hidden" aria-hidden>
      <div className="skeleton h-36 w-full !rounded-none sm:h-44" />
      <div className="space-y-3 p-4 sm:p-5">
        <div className="skeleton -mt-16 h-24 w-24 !rounded-full ring-4 ring-white dark:ring-zinc-900" />
        <div className="skeleton h-5 w-1/3" />
        <div className="skeleton h-3 w-1/4" />
        <div className="skeleton h-3 w-2/3" />
      </div>
    </div>
  )
}

/**
 * Suspense fallback rendered INSIDE the app shell (Layout stays mounted,
 * so the nav/header never flash) while a lazy route chunk loads.
 */
export function PageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4" role="status" aria-label="Loading page">
      <div className="skeleton h-8 w-40" />
      <PostCardSkeleton />
      <PostCardSkeleton />
    </div>
  )
}
