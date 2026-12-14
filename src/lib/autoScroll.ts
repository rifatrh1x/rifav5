/**
 * Milr auto-scroll (Rifat approved 2026-12-14): say "ফিড স্ক্রল করো" /
 * "scroll the feed" to Milr and the Home feed (all posts) slowly keeps
 * scrolling on its own, hands-free. Singleton engine:
 *  - requestAnimationFrame, ~80 px/s default (adjustable 10–480 px/s)
 *  - user drag / wheel / keypress stops it — never fight the user;
 *    a simple tap (Like/Comment) does NOT stop it
 *    (the floating pill's own buttons are exempt)
 *  - pauses at the bottom while the feed loads more; stops with a
 *    "reached the end" state if nothing new arrives
 *  - respects prefers-reduced-motion: start() refuses unless forced
 *    (Milr asks first, then the user can tap "Start anyway")
 *  - a pending request survives the Milr -> Home navigation; the pill
 *    component consumes it once Home is mounted, and any route change
 *    away from Home stops/clears it.
 */

export type AutoScrollStopReason = 'user' | 'bottom' | 'route' | 'manual' | 'hidden'

export interface AutoScrollState {
  running: boolean
  /** User dragged the feed: scrolling paused, pill offers Resume. */
  paused: boolean
  /** A start was requested (e.g. from Milr) and waits for Home. */
  pending: boolean
  speed: number
  /** Set when scrolling stopped at the page bottom (pill shows a note). */
  ended: boolean
  lastStopReason: AutoScrollStopReason | null
}

export const AUTO_SCROLL_DEFAULT_SPEED = 80
/** Phones: taller posts + narrower viewport — 80px/s feels stuck (Rifat
 *  maxed the old 160 cap on mobile and still called it slow). */
export const AUTO_SCROLL_MOBILE_DEFAULT_SPEED = 180

export function defaultAutoScrollSpeed(): number {
  if (typeof window === 'undefined') return AUTO_SCROLL_DEFAULT_SPEED
  const small = window.matchMedia('(max-width: 767px)').matches
  const touch = window.matchMedia('(pointer: coarse)').matches
  return small || touch ? AUTO_SCROLL_MOBILE_DEFAULT_SPEED : AUTO_SCROLL_DEFAULT_SPEED
}
export const AUTO_SCROLL_MIN_SPEED = 10
export const AUTO_SCROLL_MAX_SPEED = 480

let state: AutoScrollState = {
  running: false,
  paused: false,
  pending: false,
  speed: AUTO_SCROLL_DEFAULT_SPEED,
  ended: false,
  lastStopReason: null,
}

const listeners = new Set<(s: AutoScrollState) => void>()

function emit() {
  for (const fn of listeners) fn(state)
}

function setState(patch: Partial<AutoScrollState>) {
  state = { ...state, ...patch }
  emit()
}

export function getAutoScrollState(): AutoScrollState {
  return state
}

export function subscribeAutoScroll(fn: (s: AutoScrollState) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// --- engine internals -------------------------------------------------------

let rafId = 0
let lastTs = 0
let bottomSince = 0
let lastDocHeight = 0
let forceNextStart = false
let pendingSince = 0
let remainder = 0
let speedTouched = false

/** A pending request older than this is stale (user wandered off). */
export const AUTO_SCROLL_PENDING_TTL_MS = 20_000

function docHeight(): number {
  return Math.max(
    document.documentElement.scrollHeight,
    document.body?.scrollHeight ?? 0,
  )
}

function atBottom(): boolean {
  return window.scrollY + window.innerHeight >= docHeight() - 4
}

function isPillEvent(e: Event): boolean {
  const t = e.target as HTMLElement | null
  // The pill and the feed toggle.
  return !!t?.closest?.('[data-autoscroll-pill]')
}

function onUserInterrupt(e: Event) {
  if (!state.running || isPillEvent(e)) return
  // The user grabbed the feed: PAUSE (pill offers Resume / Stop)
  // instead of killing auto-scroll outright.
  pauseAutoScroll()
}

export function pauseAutoScroll() {
  if (!state.running) return
  cancelAnimationFrame(rafId)
  detachInterruptListeners()
  setState({ running: false, paused: true, lastStopReason: 'user' })
}

export function resumeAutoScroll() {
  if (!state.paused) return
  setState({ paused: false })
  startAutoScroll({ force: true })
}

function onVisibility() {
  if (document.hidden && state.running) stopAutoScroll('hidden')
}

const INTERRUPT_EVENTS = ['wheel', 'touchmove', 'keydown'] as const

function attachInterruptListeners() {
  for (const ev of INTERRUPT_EVENTS) {
    window.addEventListener(ev, onUserInterrupt, { passive: true, capture: true })
  }
  document.addEventListener('visibilitychange', onVisibility)
}

function detachInterruptListeners() {
  for (const ev of INTERRUPT_EVENTS) {
    window.removeEventListener(ev, onUserInterrupt, { capture: true })
  }
  document.removeEventListener('visibilitychange', onVisibility)
}

function tick(ts: number) {
  if (!state.running) return
  const dt = lastTs ? Math.min((ts - lastTs) / 1000, 0.1) : 0
  lastTs = ts

  if (atBottom()) {
    // Feed may be loading more posts — wait for the page to grow.
    const h = docHeight()
    if (h > lastDocHeight + 8) {
      lastDocHeight = h
      bottomSince = 0
    } else {
      if (!bottomSince) bottomSince = ts
      if (ts - bottomSince > 2500) {
        stopAutoScroll('bottom')
        return
      }
    }
  } else {
    bottomSince = 0
    lastDocHeight = docHeight()
    /* Advance from the ACTUAL position every frame, in whole pixels,
       with behavior:'instant'. Two mobile killers fixed here:
       1. index.css sets html{scroll-behavior:smooth} — a plain
          scrollTo(0,y) per frame starts a smooth animation that the
          next frame retargets, so the feed crawled/juddered far below
          the set speed on phones (laptop masked it).
       2. The old virtualY target ran ahead of reality whenever layout
          shifted (images loading) or the user nudged the feed, then
          yanked the page back down. Actual-position + fractional
          remainder can never fight the user or the layout. */
    remainder += state.speed * dt
    const step = Math.floor(remainder)
    if (step > 0) {
      remainder -= step
      window.scrollTo({ top: window.scrollY + step, behavior: 'instant' as ScrollBehavior })
    }
  }
  rafId = requestAnimationFrame(tick)
}

/**
 * Ask for auto-scroll (from Milr). If Home is not mounted yet the request
 * stays pending and the pill starts it on arrival. Returns false when
 * reduced-motion blocks it and it was not forced.
 */
export function requestAutoScroll(opts: { force?: boolean } = {}): boolean {
  if (prefersReducedMotion() && !opts.force) return false
  forceNextStart = !!opts.force
  pendingSince = Date.now()
  setState({ pending: true, ended: false })
  return true
}

/**
 * Route guard (called by the pill on every route / pending change).
 * Returns 'start' when Home should consume a pending request.
 *
 * REGRESSION 2026-12-14: the guard used to stopAutoScroll('route') on
 * any non-Home page, which cleared the pending request while the user
 * was still on /milr (Milr requests, then navigates ~1.1s later) — so
 * Home arrived with nothing pending, no pill, no scrolling. The guard
 * now only stops ACTIVE scrolling when leaving Home; a pending request
 * survives until Home mounts (or goes stale after the TTL).
 */
export function handleAutoScrollRoute(pathname: string): 'start' | 'none' {
  const stale = state.pending && Date.now() - pendingSince > AUTO_SCROLL_PENDING_TTL_MS
  if (pathname !== '/') {
    if (state.running || state.paused) stopAutoScroll('route')
    if (state.ended) setState({ ended: false })
    if (stale) setState({ pending: false })
    return 'none'
  }
  if (!state.pending) return 'none'
  if (stale) {
    setState({ pending: false })
    return 'none'
  }
  return 'start'
}

/** Start now (Home mounted). Returns false if reduced-motion blocks it. */
export function startAutoScroll(opts: { force?: boolean } = {}): boolean {
  if (state.running) return true
  if (prefersReducedMotion() && !opts.force && !forceNextStart) return false
  forceNextStart = false
  if (!speedTouched) setState({ speed: defaultAutoScrollSpeed() })
  remainder = 0
  lastTs = 0
  bottomSince = 0
  lastDocHeight = docHeight()
  setState({ running: true, paused: false, pending: false, ended: false, lastStopReason: null })
  attachInterruptListeners()
  rafId = requestAnimationFrame(tick)
  return true
}

export function stopAutoScroll(reason: AutoScrollStopReason = 'manual') {
  if (!state.running && !state.pending && !state.paused) return
  cancelAnimationFrame(rafId)
  detachInterruptListeners()
  setState({
    running: false,
    paused: false,
    pending: false,
    ended: reason === 'bottom',
    lastStopReason: reason,
  })
}

/** Dismiss the "reached the end" note. */
export function dismissAutoScrollEnd() {
  if (state.ended) setState({ ended: false })
}

export function setAutoScrollSpeed(pxPerSec: number): number {
  speedTouched = true
  const speed = Math.round(
    Math.min(AUTO_SCROLL_MAX_SPEED, Math.max(AUTO_SCROLL_MIN_SPEED, pxPerSec)),
  )
  setState({ speed })
  return speed
}

/** Slower = ×0.7, faster = ×1.45 (clamped). Returns the new speed. */
export function adjustAutoScrollSpeed(direction: 'slower' | 'faster'): number {
  return setAutoScrollSpeed(state.speed * (direction === 'slower' ? 0.7 : 1.45))
}

export function isAutoScrolling(): boolean {
  return state.running
}
