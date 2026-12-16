import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

/** Dropdown menu rendered in a portal to document.body, fixed-positioned
 *  from its anchor button. This escapes card clipping (content-visibility
 *  containment / overflow) that cut menus off inside post cards.
 *  Flips above the anchor near the viewport bottom, clamps horizontally,
 *  closes on outside tap, Escape, scroll or resize. */
export default function AnchoredMenu({
  anchorRef, open, onClose, align = 'right', width = 208, label, children,
}: {
  anchorRef: RefObject<HTMLElement | null>
  open: boolean
  onClose: () => void
  align?: 'left' | 'right'
  width?: number
  label?: string
  children: ReactNode
}) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const [measuredH, setMeasuredH] = useState(0)

  useLayoutEffect(() => {
    if (!open) { setPos(null); setMeasuredH(0); return }
    const anchor = anchorRef.current
    if (!anchor) return
    const r = anchor.getBoundingClientRect()
    const menuH = measuredH || menuRef.current?.offsetHeight || 240
    const gap = 6
    const spaceBelow = window.innerHeight - r.bottom
    const top = spaceBelow >= menuH + gap || r.top < menuH + gap
      ? Math.min(r.bottom + gap, window.innerHeight - menuH - 8)
      : r.top - menuH - gap
    const effectiveWidth = Math.min(width, window.innerWidth - 16)
    let left = align === 'right' ? r.right - effectiveWidth : r.left
    left = Math.max(8, Math.min(left, window.innerWidth - effectiveWidth - 8))
    setPos({ top: Math.max(8, top), left })
  }, [open, anchorRef, align, width, children, measuredH])

  useEffect(() => {
    if (!open) return
    // Scrolling INSIDE the menu (long menus overflow-y-auto) must not
    // close it — the capture-phase listener used to catch that too.
    const close = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current?.contains(e.target as Node)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null
  return createPortal(
    <>
      <button type="button" aria-hidden tabIndex={-1}
        className="fixed inset-0 z-[90] cursor-default" onClick={onClose} />
      <div ref={(el) => {
          menuRef.current = el
          // Second pass with the real height: the first render is
          // positioned from a guess, which clipped tall menus.
          if (el && el.offsetHeight && el.offsetHeight !== measuredH) setMeasuredH(el.offsetHeight)
        }} role="menu" aria-label={label}
        className="glass modal-pop fixed z-[91] max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-2xl border border-zinc-200 p-1.5 shadow-soft dark:border-zinc-700"
        style={{
          width: `min(${width}px, calc(100vw - 1rem))`,
          top: pos?.top ?? -9999,
          left: pos?.left ?? -9999,
          visibility: pos ? 'visible' : 'hidden',
        }}>
        {children}
      </div>
    </>,
    document.body,
  )
}
