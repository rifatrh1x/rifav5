import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

/**
 * Shared empty state (polish pass): gradient icon medallion, one friendly
 * line, and an optional helpful action. Use `bare` when rendering inside
 * an existing card (e.g. the Messages conversation list) so cards don't
 * nest.
 */
export default function EmptyState({
  icon: Icon,
  title,
  subtitle,
  action,
  bare = false,
}: {
  icon: LucideIcon
  title: string
  subtitle?: string
  action?: ReactNode
  bare?: boolean
}) {
  return (
    <div className={bare ? 'px-5 py-7 text-center sm:p-8' : 'card px-5 py-7 text-center sm:p-8'}>
      <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-brand-gradient-soft">
        <Icon className="h-7 w-7 text-brand-pink" aria-hidden />
      </div>
      <p className="break-words text-lg font-semibold">{title}</p>
      {subtitle && <p className="mx-auto mt-1 max-w-sm break-words text-sm text-zinc-500">{subtitle}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}
