import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface ConfirmOptions {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}

/**
 * In-app replacement for window.confirm (which looks broken inside the
 * installed PWA and can't be styled / labelled). Usage:
 *
 *   const { ask, confirmDialog } = useConfirm()
 *   if (!(await ask({ title: 'Delete?', danger: true }))) return
 *   ...render {confirmDialog} somewhere in the JSX...
 *
 * Escape / backdrop tap cancels, the page behind is scroll-locked, and
 * focus starts on Cancel so an accidental Enter never confirms a
 * destructive action. Only one dialog at a time: asking again resolves
 * the previous request as cancelled.
 */
export function useConfirm(): {
  ask: (options: ConfirmOptions) => Promise<boolean>
  confirmDialog: ReactNode
} {
  const [options, setOptions] = useState<ConfirmOptions | null>(null)
  const resolverRef = useRef<((value: boolean) => void) | null>(null)

  const settle = useCallback((value: boolean) => {
    resolverRef.current?.(value)
    resolverRef.current = null
    setOptions(null)
  }, [])

  const ask = useCallback((next: ConfirmOptions) => {
    resolverRef.current?.(false)
    setOptions(next)
    return new Promise<boolean>((resolve) => { resolverRef.current = resolve })
  }, [])

  // Unmounting with a dialog open must not leave the caller awaiting.
  useEffect(() => () => { resolverRef.current?.(false); resolverRef.current = null }, [])

  useEffect(() => {
    if (!options) return
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      settle(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey, true)
    }
  }, [options, settle])

  const confirmDialog = options ? createPortal(
    <div
      className="overlay-fade fixed inset-0 z-[120] flex items-end justify-center bg-black/50 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:items-center"
      role="alertdialog"
      aria-modal="true"
      aria-label={options.title}
      onClick={(e) => { if (e.target === e.currentTarget) settle(false) }}
    >
      <div className="modal-pop w-full min-w-0 max-w-[min(24rem,calc(100vw-1.5rem))] rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-soft dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="break-words font-bold">{options.title}</h2>
        {options.message && (
          <p className="mt-1 break-words text-sm text-zinc-500">{options.message}</p>
        )}
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            autoFocus
            className="btn-ghost min-h-[44px] flex-1 border border-zinc-300 dark:border-zinc-700"
            onClick={() => settle(false)}
          >
            {options.cancelLabel ?? 'Cancel'}
          </button>
          <button
            type="button"
            className={`min-h-[44px] flex-1 rounded-full px-4 py-2.5 text-sm font-semibold text-white transition active:scale-95 ${
              options.danger ? 'bg-red-600' : 'bg-brand-gradient'
            }`}
            onClick={() => settle(true)}
          >
            {options.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  ) : null

  return { ask, confirmDialog }
}
