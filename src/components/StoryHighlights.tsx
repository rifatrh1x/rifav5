import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Flag, Loader2, Music2, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { claimMusicPlayback, releaseMusicPlayback } from '../lib/musicPlayback'
import type { HighlightItem, Story, StoryHighlight } from '../types/database'
import { storyMediaStyle, storyStageBackground, storyTextStyle } from '../lib/storyText'
import ReportDialog from './ReportDialog'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'

/**
 * Facebook/Instagram-style profile Highlights.
 * A highlight is a named collection of the owner's EXISTING stories
 * (active or expired — own stories stay visible to the owner), picked
 * multi-select with a chosen cover; nothing is re-uploaded. Items are
 * snapshots so they survive the 24h story expiry.
 */

const GRADIENT = 'linear-gradient(135deg,#7c3aed,#ec4899,#f97316)'

export function highlightItems(h: StoryHighlight): HighlightItem[] {
  if (h.items && h.items.length > 0) return h.items
  // Legacy one-story highlight (pre highlights-multi.sql).
  return [{
    story_id: null, media_url: h.media_url, media_type: h.media_type,
    text_content: h.text_content, background: h.background,
    music_url: null, music_title: null, music_artist: null,
    music_start_sec: null, music_volume: null, music_cover_url: null,
    created_at: h.created_at,
  }]
}

function coverOf(h: StoryHighlight): HighlightItem {
  const items = highlightItems(h)
  return items.find((i) => i.media_url && i.media_url === h.cover_url) ?? items[0]
}

function storyToItem(s: Story): HighlightItem {
  return {
    story_id: s.id, media_url: s.media_url, media_type: s.media_type,
    text_content: s.text_content || null, background: s.background,
    music_url: s.music_url, music_title: s.music_title, music_artist: s.music_artist,
    music_start_sec: s.music_start_sec, music_volume: s.music_volume,
    music_cover_url: s.music_cover_url, music_scale: s.music_scale ?? null,
    music_pos_x: s.music_pos_x ?? null, music_pos_y: s.music_pos_y ?? null,
    text_pos_x: s.text_pos_x ?? null, text_pos_y: s.text_pos_y ?? null,
    text_color: s.text_color ?? null, text_font: s.text_font ?? null, created_at: s.created_at,
  }
}

function HighlightCoverMedia({ item }: { item: HighlightItem }) {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null)
  if (!item.media_url || brokenUrl === item.media_url) {
    return (
      <span className="flex h-[3.25rem] w-[3.25rem] items-center justify-center rounded-full px-1 text-center text-[10px] font-bold leading-tight text-white"
        style={{ background: storyStageBackground(item.background) }}>
        {item.text_content?.slice(0, 24) ?? '✨'}
      </span>
    )
  }
  return (item.media_type === 'video' || /\.(mp4|webm|mov)(\?|$)/i.test(item.media_url)
    ? <video src={item.media_url} muted playsInline preload="metadata" onError={() => setBrokenUrl(item.media_url)} className="h-[3.25rem] w-[3.25rem] rounded-full object-cover" />
    : <img src={item.media_url} alt="" loading="lazy" onError={() => setBrokenUrl(item.media_url)} className="img-fade h-[3.25rem] w-[3.25rem] rounded-full object-cover" />)
}

export default function StoryHighlights({ profileId, isOwn }: { profileId: string; isOwn: boolean }) {
  const queryClient = useQueryClient()
  const [viewing, setViewing] = useState<StoryHighlight | null>(null)
  const [editing, setEditing] = useState<StoryHighlight | 'new' | null>(null)

  const { data: highlights, isError: highlightsError, refetch: refetchHighlights } = useQuery({
    queryKey: ['story-highlights', profileId],
    queryFn: async () => {
      const { data, error } = await supabase.from('story_highlights').select('*')
        .eq('owner_id', profileId).order('created_at', { ascending: true }).limit(30)
      // Was swallowed as []: the owner saw only "New" and could create
      // duplicates believing their highlights were gone.
      if (error) throw error
      return (data ?? []) as unknown as StoryHighlight[]
    },
  })

  if (!isOwn && !highlightsError && (!highlights || highlights.length === 0)) return null

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['story-highlights', profileId] })

  return (
    <>
      {highlightsError && (
        <p role="alert" className="mt-4 text-sm text-zinc-500">
          Highlights couldn't load.{' '}
          <button type="button" className="font-semibold text-brand-pink underline" onClick={() => void refetchHighlights()}>Retry</button>
        </p>
      )}
      <div className="mt-3 flex gap-3 overflow-x-auto pb-1" aria-label="Story highlights">
        {isOwn && (
          <button type="button" className="flex w-16 shrink-0 flex-col items-center gap-1"
            onClick={() => setEditing('new')} aria-label="New highlight">
            <span className="flex h-[3.25rem] w-[3.25rem] items-center justify-center rounded-full border-2 border-dashed border-zinc-300 text-zinc-500 transition hover:border-brand-pink hover:text-brand-pink dark:border-zinc-700">
              <Plus className="h-6 w-6" />
            </span>
            <span className="w-full truncate text-center text-[11px] text-zinc-500">New</span>
          </button>
        )}
        {highlights?.map((h) => {
          const cover = coverOf(h)
          const count = highlightItems(h).length
          return (
            <button key={h.id} type="button" className="group flex w-16 shrink-0 flex-col items-center gap-1"
              aria-label={`Highlight: ${h.title}, ${count} ${count === 1 ? 'story' : 'stories'}`}
              onClick={() => setViewing(h)}>
              <span className="rounded-full p-[2.5px] transition group-hover:scale-105" style={{ background: GRADIENT }}>
                <span className="block rounded-full bg-white p-[2px] dark:bg-zinc-950">
                  <HighlightCoverMedia item={cover} />
                </span>
              </span>
              <span className="w-full truncate text-center text-[11px] font-medium">{h.title}</span>
            </button>
          )
        })}
      </div>

      {viewing && (
        <HighlightViewer
          highlight={viewing}
          ownerId={profileId}
          isOwn={isOwn}
          onClose={() => setViewing(null)}
          onEdit={() => { setEditing(viewing); setViewing(null) }}
          onDeleted={() => { setViewing(null); refresh() }}
        />
      )}
      {editing && isOwn && (
        <HighlightEditor
          ownerId={profileId}
          highlight={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); refresh() }}
          onDeleted={() => { setEditing(null); refresh() }}
        />
      )}
    </>
  )
}

/** Full-screen highlight player: progress bars, auto-advance, tap sides. */
function HighlightViewer({ highlight, ownerId, isOwn, onClose, onEdit, onDeleted }: {
  highlight: StoryHighlight
  ownerId: string
  isOwn: boolean
  onClose: () => void
  onEdit: () => void
  onDeleted: () => void
}) {
  const items = useMemo(() => highlightItems(highlight), [highlight])
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [duration, setDuration] = useState(5)
  const [brokenIndex, setBrokenIndex] = useState<number | null>(null)
  const [reporting, setReporting] = useState(false)
  const { user } = useAuth()
  const { requireAuth } = useGuestGate()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const elapsedRef = useRef(0)
  const progressRef = useRef<HTMLSpanElement>(null)
  const item = items[Math.min(index, items.length - 1)]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Close only the top layer, not the whole viewer.
        if (reporting) setReporting(false)
        else if (confirmDelete) setConfirmDelete(false)
        else onClose()
        return
      }
      if (confirmDelete || reporting) return
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(i + 1, items.length - 1))
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(i - 1, 0))
    }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    const prevHtmlOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      document.documentElement.style.overflow = prevHtmlOverflow
    }
  }, [items.length, onClose, confirmDelete, reporting])

  // Auto-advance every 5s (paused while holding / confirming delete).
  // Elapsed time survives pauses so bar and timer stay in sync; the bar
  // previously remounted on every pause (key included `paused`) and
  // restarted from 0 while the timer also restarted in full.
  useEffect(() => { elapsedRef.current = 0; setDuration(5); setBrokenIndex(null) }, [index])
  useEffect(() => {
    const paint = () => {
      if (progressRef.current) progressRef.current.style.width = `${Math.min(100, (elapsedRef.current / duration) * 100)}%`
    }
    paint()
    if (paused || confirmDelete || reporting) return
    const startedAt = performance.now()
    const remaining = Math.max(0.2, duration - elapsedRef.current)
    const t = window.setTimeout(() => {
      if (index >= items.length - 1) onClose()
      else setIndex(index + 1)
    }, remaining * 1000)
    let raf = 0
    const tick = () => {
      const done = elapsedRef.current + (performance.now() - startedAt) / 1000
      if (progressRef.current) progressRef.current.style.width = `${Math.min(100, (done / duration) * 100)}%`
      raf = window.requestAnimationFrame(tick)
    }
    raf = window.requestAnimationFrame(tick)
    return () => {
      window.clearTimeout(t)
      window.cancelAnimationFrame(raf)
      elapsedRef.current += (performance.now() - startedAt) / 1000
      paint()
    }
  }, [index, items.length, paused, confirmDelete, reporting, duration, onClose])

  // Hold / delete-confirm pauses the video and music too, not just the timer.
  useEffect(() => {
    const v = videoRef.current
    if (v) { if (paused || confirmDelete || reporting) v.pause(); else void v.play().catch(() => undefined) }
    const a = audioRef.current
    if (a && item.music_url) {
      if (paused || confirmDelete || reporting) a.pause()
      else void a.play().catch(() => undefined)
    }
  }, [paused, confirmDelete, reporting, item])

  // Story music, single-playback registry like every other surface.
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    if (item.music_url) {
      audio.src = item.music_url
      audio.currentTime = item.music_start_sec ?? 0
      audio.volume = Math.min(1, Math.max(0, item.music_volume ?? 1))
      claimMusicPlayback(audio, () => undefined)
      if (!paused && !confirmDelete && !reporting) void audio.play().catch(() => undefined)
    } else {
      audio.pause()
      audio.removeAttribute('src')
    }
    return () => { audio.pause(); releaseMusicPlayback(audio) }
  }, [item])

  const next = () => (index >= items.length - 1 ? onClose() : setIndex(index + 1))
  const prev = () => setIndex(Math.max(index - 1, 0))

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black sm:p-3" role="dialog" aria-modal="true" aria-label={`Highlight: ${highlight.title}`}>
      <button type="button" aria-hidden tabIndex={-1} className="absolute inset-0 cursor-default" onClick={onClose} />
      <div
        className="relative flex h-dvh w-full min-w-0 select-none flex-col overflow-hidden rounded-[1.4rem] sm:aspect-[9/16] sm:h-auto sm:max-h-[94dvh] sm:max-w-[min(26rem,100vw)]"
        style={{ background: storyStageBackground(item.background) }}
        onPointerDown={() => setPaused(true)}
        onPointerUp={() => setPaused(false)}
        onPointerLeave={() => setPaused(false)}
        onPointerCancel={() => setPaused(false)}
      >
        {item.media_url && brokenIndex !== index && (item.media_type === 'video' || /\.(mp4|webm|mov)(\?|$)/i.test(item.media_url)
          ? <video key={index} ref={videoRef} src={item.media_url} autoPlay loop playsInline muted={!!item.music_url}
              onError={() => setBrokenIndex(index)}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration
                if (Number.isFinite(d) && d > 0) setDuration(Math.min(30, Math.max(5, d)))
              }}
              style={storyMediaStyle(item.background)} className="absolute inset-0 h-full w-full object-cover" aria-label="Highlight video" />
          : <img key={index} src={item.media_url} alt="" onError={() => setBrokenIndex(index)} style={storyMediaStyle(item.background)} className="absolute inset-0 h-full w-full object-cover" draggable={false} />)}
        {item.media_url && brokenIndex === index && (
          <span className="absolute inset-0 flex items-center justify-center px-8 text-center text-sm font-medium text-white/85">
            This story couldn't load
          </span>
        )}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/50 to-transparent" />

        {/* Progress bars */}
        <div className="relative flex gap-1 px-2.5 pt-[max(0.6rem,env(safe-area-inset-top))]" aria-hidden>
          {items.map((_, i) => (
            <span key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/35">
              {i < index && <span className="block h-full w-full bg-white" />}
              {i === index && (
                <span key={index} ref={progressRef} className="block h-full bg-white" style={{ width: '0%' }} />
              )}
            </span>
          ))}
        </div>

        <div className="relative z-20 flex items-center justify-between gap-2 p-3 text-white">
          <p className="min-w-0 truncate font-semibold drop-shadow">
            {highlight.title}
            <span className="ml-2 text-xs font-medium text-white/80">{index + 1}/{items.length}</span>
          </p>
          <span className="flex shrink-0 gap-1">
            {isOwn && (
              <>
                <button type="button" aria-label="Edit highlight" className="rounded-full bg-black/30 p-2"
                  onClick={(e) => { e.stopPropagation(); onEdit() }} onPointerDown={(e) => e.stopPropagation()}>
                  <Pencil className="h-4 w-4" />
                </button>
                <button type="button" aria-label="Delete highlight" className="rounded-full bg-black/30 p-2"
                  onClick={(e) => { e.stopPropagation(); setConfirmDelete(true) }} onPointerDown={(e) => e.stopPropagation()}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </>
            )}
            <button type="button" aria-label="Close" className="rounded-full bg-black/30 p-2"
              onClick={(e) => { e.stopPropagation(); onClose() }} onPointerDown={(e) => e.stopPropagation()}>
              <X className="h-4 w-4" />
            </button>
          </span>
        </div>

        {item.music_title && (item.music_pos_x ?? 50) > -50 && (
          <p className="absolute z-10 flex w-fit max-w-[85%] items-center gap-1.5 truncate rounded-full bg-black/55 px-3 py-1.5 text-xs font-semibold text-white"
            style={{ left: `${item.music_pos_x ?? 50}%`, top: `${item.music_pos_y ?? 72}%`, width: `min(88%, ${Math.round(230 * Math.min(1.8, Math.max(0.6, item.music_scale ?? 1)))}px)`, transform: 'translate(-50%,-50%)' }}>
            <Music2 className="h-3 w-3 shrink-0" />
            <span className="truncate">{item.music_title}{item.music_artist ? ` · ${item.music_artist}` : ''}</span>
          </p>
        )}

        {item.text_content && (
          <p className="absolute z-10 w-[88%] -translate-x-1/2 -translate-y-1/2 break-words text-center text-xl"
            style={{ left: `${item.text_pos_x ?? 50}%`, top: `${item.text_pos_y ?? 82}%`, ...storyTextStyle(item.text_color, item.text_font) }}>{item.text_content}</p>
        )}

        {/* Tap zones */}
        <button type="button" aria-label="Previous story" className="absolute inset-y-0 left-0 w-1/3 cursor-default"
          onClick={(e) => { e.stopPropagation(); prev() }} />
        <button type="button" aria-label="Next story" className="absolute inset-y-0 right-0 w-1/3 cursor-default"
          onClick={(e) => { e.stopPropagation(); next() }} />

        <nav aria-label="Highlight actions" className="absolute inset-x-0 bottom-0 z-20 flex items-start gap-1 bg-black/85 px-2 pb-[max(0.7rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur"
          onPointerDown={(e) => e.stopPropagation()}>
          <span className="flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-white">
            <Music2 className="h-6 w-6" /><span className="w-full truncate text-center text-[11px] font-medium leading-none">{highlight.title}</span>
          </span>
          {!isOwn && (
            <button type="button" className="flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-white active:scale-95"
              onClick={() => { if (requireAuth() && user) setReporting(true) }}>
              <Flag className="h-6 w-6" />
              <span className="text-[11px] font-medium leading-none">Report</span>
            </button>
          )}
          {isOwn && (<>
            <button type="button" className="flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-white active:scale-95" onClick={onEdit}>
              <Pencil className="h-6 w-6" /><span className="text-[11px] font-medium leading-none">Edit</span>
            </button>
            <button type="button" className="flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-white active:scale-95" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-6 w-6" /><span className="text-[11px] font-medium leading-none">Delete</span>
            </button>
          </>)}
          <button type="button" className="flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-white active:scale-95" onClick={onClose}>
            <X className="h-6 w-6" /><span className="text-[11px] font-medium leading-none">Close</span>
          </button>
        </nav>

        {confirmDelete && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 p-5" onPointerDown={(e) => e.stopPropagation()}>
            <div className="w-full max-w-xs rounded-3xl bg-white p-4 text-center shadow-soft dark:bg-zinc-900">
              <p className="font-bold">Delete this highlight?</p>
              <p className="mt-1 text-sm text-zinc-500">The stories themselves stay in your archive.</p>
              {deleteError && <p role="alert" className="mt-2 text-sm text-red-500">{deleteError}</p>}
              <div className="mt-4 flex gap-2">
                <button type="button" className="btn-ghost flex-1" disabled={deleteBusy} onClick={() => setConfirmDelete(false)}>Cancel</button>
                <button type="button" className="flex-1 rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  disabled={deleteBusy}
                  onClick={async () => {
                    // Was fire-and-forget: a failed delete closed the
                    // viewer as if it worked and the highlight returned.
                    setDeleteBusy(true); setDeleteError(null)
                    const { error: err } = await supabase.from('story_highlights').delete().eq('id', highlight.id)
                    setDeleteBusy(false)
                    if (err) { setDeleteError('Could not delete. Please try again.'); return }
                    onDeleted()
                  }}>
                  {deleteBusy ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        )}
        <audio ref={audioRef} preload="auto" />
      </div>
      {reporting && (
        <ReportDialog
          target={{
            reportedUserId: ownerId,
            storyId: item.story_id ?? undefined,
            context: `Highlight: ${highlight.title}`,
          }}
          label="highlight story"
          onClose={() => setReporting(false)}
        />
      )}
    </div>,
    document.body,
  )
}

/** Create / edit a highlight from existing stories — multi-pick + cover. */
function HighlightEditor({ ownerId, highlight, onClose, onSaved, onDeleted }: {
  ownerId: string
  highlight: StoryHighlight | null
  onClose: () => void
  onSaved: () => void
  onDeleted: () => void
}) {
  const existingItems = useMemo(() => (highlight ? highlightItems(highlight) : []), [highlight])
  const [title, setTitle] = useState(highlight?.title ?? '')
  // Ordered selection of story ids (play order = pick order).
  const [selected, setSelected] = useState<string[]>(() =>
    [...new Set(existingItems.map((i) => i.story_id).filter((id): id is string => !!id))])
  const [removedLegacy, setRemovedLegacy] = useState<ReadonlySet<number>>(new Set())
  const [coverId, setCoverId] = useState<string | null>(() => {
    const cover = highlight ? coverOf(highlight) : null
    return cover?.story_id ?? null
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedLegacy, setSavedLegacy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const { data: stories, isLoading, isError: storiesError, refetch: refetchStories } = useQuery({
    queryKey: ['my-all-stories', ownerId],
    queryFn: async () => {
      // Own stories stay visible to me after expiry (RLS), so highlights
      // are made from stories I already posted — never a re-upload.
      const { data, error: err } = await supabase.from('stories').select('*')
        .eq('author_id', ownerId).order('created_at', { ascending: false }).limit(60)
      if (err) throw err
      return (data ?? []) as unknown as Story[]
    },
  })

  // Legacy items without a story_id can't be re-picked; keep them as-is.
  // Same for existing items whose story is beyond the 60-story fetch
  // window: editing used to silently drop them from the highlight.
  const byId = useMemo(() => new Map((stories ?? []).map((s) => [s.id, s])), [stories])
  const legacyEntries = existingItems
    .map((item, i) => ({ item, i }))
    .filter(({ item, i }) => !removedLegacy.has(i)
      && (!item.story_id || (stories !== undefined && !byId.has(item.story_id) && selected.includes(item.story_id))))
  const legacyItems = legacyEntries.map(({ item }) => item)
  const selectedStories = selected.map((id) => byId.get(id)).filter((s): s is Story => !!s)
  const totalCount = selectedStories.length + legacyItems.length

  function toggle(story: Story) {
    if (selected.includes(story.id)) {
      const next = selected.filter((id) => id !== story.id)
      setSelected(next)
      if (coverId === story.id) setCoverId(next.find((id) => byId.has(id)) ?? null)
    } else {
      setSelected([...selected, story.id])
      if (!coverId) setCoverId(story.id)
    }
  }

  async function save() {
    if (!title.trim() || totalCount === 0 || busy) return
    setBusy(true)
    setError(null)
    const items: HighlightItem[] = [...legacyItems, ...selectedStories.map(storyToItem)]
    const coverStory = selectedStories.find((s) => s.id === coverId) ?? selectedStories[0]
    const coverItem = coverStory ? storyToItem(coverStory) : items[0]
    const payload: Record<string, unknown> = {
      owner_id: ownerId,
      title: title.trim().slice(0, 30),
      items,
      cover_url: coverItem.media_url,
      // Legacy columns mirror the cover so old clients still render it.
      media_url: coverItem.media_url,
      media_type: coverItem.media_type,
      text_content: coverItem.text_content,
      background: coverItem.background,
    }
    const run = (p: Record<string, unknown>) => highlight
      ? supabase.from('story_highlights').update(p).eq('id', highlight.id)
      : supabase.from('story_highlights').insert(p)
    let { error: err } = await run(payload)
    if (err && /items|cover_url|column|schema/i.test(err.message)) {
      // highlights-multi.sql not run yet: save the cover as a legacy
      // one-story highlight instead of failing outright.
      const { items: _i, cover_url: _c, ...legacy } = payload
      ;({ error: err } = await run(legacy))
      if (!err) {
        // Keep the sheet open with the warning visible (it used to be
        // set and immediately closed over by onSaved).
        setBusy(false)
        setSavedLegacy(true)
        setError('Saved the cover story only — run highlights-multi.sql to keep every picked story.')
        return
      }
    }
    setBusy(false)
    if (err) {
      setError('Could not save this highlight. Please try again.')
      return
    }
    onSaved()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return
      if (confirmDelete) setConfirmDelete(false)
      else onClose()
    }
    document.addEventListener('keydown', onKey)
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
    }
  }, [busy, onClose, confirmDelete])

  async function remove() {
    if (!highlight || busy) return
    setBusy(true)
    const { error: err } = await supabase.from('story_highlights').delete().eq('id', highlight.id)
    setBusy(false)
    if (err) { setError('Could not delete this highlight.'); setConfirmDelete(false); return }
    onDeleted()
  }

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center" role="dialog" aria-modal="true"
      aria-label={highlight ? 'Edit highlight' : 'New highlight'}>
      <button type="button" aria-hidden tabIndex={-1} className="absolute inset-0 cursor-default" onClick={onClose} />
      <div className="glass modal-pop relative max-h-[90dvh] w-full min-w-0 max-w-[min(30rem,100vw)] overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-3xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-soft sm:rounded-3xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold">{highlight ? 'Edit highlight' : 'New highlight'}</h2>
          <button type="button" className="btn-ghost !p-2" aria-label="Close" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <label className="mb-1 block text-sm font-medium" htmlFor="hl-title">Highlight name</label>
        <input id="hl-title" className="input mb-3" maxLength={30} placeholder="e.g. Travel, Family, Work"
          value={title} onChange={(e) => setTitle(e.target.value)} />

        <p className="mb-2 text-sm font-medium">
          Pick your stories {totalCount > 0 && <span className="text-brand-pink">· {totalCount} selected</span>}
        </p>
        <p className="mb-2 text-xs text-zinc-500">From stories you already posted — no need to upload again.</p>
        {isLoading && <div className="skeleton h-24 w-full" aria-hidden />}
        {storiesError && (
          <p role="alert" className="text-sm text-red-500">
            Your stories couldn't load.{' '}
            <button type="button" className="font-semibold underline" onClick={() => void refetchStories()}>Retry</button>
          </p>
        )}
        {stories?.length === 0 && legacyItems.length === 0 && (
          <p className="text-sm text-zinc-500">You have no stories yet — add a Vibe first, then highlight it here.</p>
        )}
        {legacyEntries.length > 0 && (
          <div className="mb-3 rounded-2xl bg-zinc-100 p-3 dark:bg-zinc-800">
            <p className="text-xs font-medium text-zinc-500">
              {legacyEntries.length} earlier {legacyEntries.length === 1 ? 'story is' : 'stories are'} kept in this highlight
              (outside the list below). Remove any you no longer want:
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {legacyEntries.map(({ item, i }) => (
                <span key={i} className="flex items-center gap-1.5 rounded-full bg-white py-1 pl-3 pr-1 text-xs font-medium dark:bg-zinc-900">
                  <span className="max-w-[10rem] truncate">{item.text_content || 'Story'}</span>
                  <button type="button" aria-label="Remove this story from the highlight"
                    className="flex h-7 w-7 items-center justify-center rounded-full text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                    onClick={() => {
                      setRemovedLegacy((prev) => new Set(prev).add(i))
                      if (item.story_id) setSelected((prev) => prev.filter((id) => id !== item.story_id))
                    }}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          {stories?.map((story) => {
            const order = selected.indexOf(story.id)
            const isSelected = order >= 0
            return (
              <button key={story.id} type="button"
                aria-label={`Story from ${new Date(story.created_at).toLocaleDateString()}`}
                aria-pressed={isSelected}
                className={`relative aspect-[9/16] overflow-hidden rounded-2xl transition ${isSelected ? 'ring-[3px] ring-brand-pink ring-offset-2 ring-offset-white dark:ring-offset-zinc-950' : 'opacity-90 hover:opacity-100'}`}
                style={{ background: story.background }}
                onClick={() => toggle(story)}>
                {story.media_url && (story.media_type === 'video' || /\.(mp4|webm|mov)(\?|$)/i.test(story.media_url)
                  ? <video src={story.media_url} muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-cover" />
                  : <img src={story.media_url} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />)}
                {story.text_content && (
                  <span className="absolute inset-x-1 bottom-1 truncate text-[11px] font-semibold text-white drop-shadow">{story.text_content}</span>
                )}
                {isSelected && (
                  <span className="absolute right-1.5 top-1.5 flex h-6 min-w-6 items-center justify-center gap-0.5 rounded-full bg-brand-pink px-1 text-[11px] font-bold text-white shadow">
                    <Check className="h-3.5 w-3.5" />{order + 1}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {selectedStories.length > 0 && (
          <>
            <p className="mb-2 mt-4 text-sm font-medium">Cover</p>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {selectedStories.map((story) => (
                <button key={story.id} type="button" className="flex shrink-0 flex-col items-center gap-1"
                  aria-label="Use as highlight cover" aria-pressed={coverId === story.id}
                  onClick={() => setCoverId(story.id)}>
                  <span className={`rounded-full p-[2px] ${coverId === story.id ? '' : 'bg-zinc-300 dark:bg-zinc-700'}`}
                    style={coverId === story.id ? { background: GRADIENT } : undefined}>
                    {story.media_url ? (
                      (story.media_type === 'video' || /\.(mp4|webm|mov)(\?|$)/i.test(story.media_url)
                        ? <video src={story.media_url} muted playsInline preload="metadata" className="h-14 w-14 rounded-full object-cover" />
                        : <img src={story.media_url} alt="" loading="lazy" className="h-14 w-14 rounded-full object-cover" />)
                    ) : (
                      <span className="flex h-14 w-14 items-center justify-center rounded-full text-sm" style={{ background: story.background }}>✨</span>
                    )}
                  </span>
                  <span className={`text-[10px] font-semibold ${coverId === story.id ? 'text-brand-pink' : 'text-zinc-400'}`}>
                    {coverId === story.id ? 'Cover' : 'Use'}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        {error && <p role="alert" className="mt-3 text-sm text-red-500">{error}</p>}
        {savedLegacy ? (
          <button type="button" className="btn-brand mt-4 w-full" onClick={onSaved}>Done</button>
        ) : (
          <button type="button" className="btn-brand mt-4 w-full" disabled={!title.trim() || totalCount === 0 || busy || isLoading}
            onClick={() => void save()}>
            {busy ? 'Saving…' : highlight ? 'Save changes' : 'Add highlight'}
          </button>
        )}
        {highlight && !confirmDelete && (
          <button type="button" className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-full py-2 text-sm font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
            onClick={() => setConfirmDelete(true)}>
            <Trash2 className="h-4 w-4" /> Delete highlight
          </button>
        )}
        {highlight && confirmDelete && (
          <div className="mt-3 rounded-2xl bg-red-50 p-3 text-center dark:bg-red-950/40">
            <p className="text-sm font-semibold">Delete this highlight?</p>
            <div className="mt-2 flex gap-2">
              <button type="button" className="btn-ghost flex-1" onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button type="button" className="flex-1 rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white"
                disabled={busy} onClick={() => void remove()}>
                Delete
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

/** True when this story snapshot is already inside the highlight. */
function highlightContains(h: StoryHighlight, story: Story): boolean {
  return highlightItems(h).some((item) => {
    if (item.story_id) return item.story_id === story.id
    // Legacy one-story highlight (no story_id): match the snapshot itself.
    return item.media_url === story.media_url
      && (item.text_content ?? '') === (story.text_content ?? '')
      && (item.music_url ?? null) === (story.music_url ?? null)
      && (item.background ?? null) === (story.background ?? null)
  })
}

function HighlightCoverCircle({ highlight, size = 'h-12 w-12' }: { highlight: StoryHighlight; size?: string }) {
  const cover = coverOf(highlight)
  return (
    <span className="shrink-0 rounded-full p-[2px]" style={{ background: GRADIENT }}>
      <span className="block rounded-full bg-white p-[2px] dark:bg-zinc-950">
        {cover.media_url ? (
          (cover.media_type === 'video' || /\.(mp4|webm|mov)(\?|$)/i.test(cover.media_url)
            ? <video src={cover.media_url} muted playsInline preload="metadata" className={`${size} rounded-full object-cover`} />
            : <img src={cover.media_url} alt="" loading="lazy" className={`${size} rounded-full object-cover`} />)
        ) : (
          <span className={`flex ${size} items-center justify-center rounded-full px-1 text-center text-[9px] font-bold leading-tight text-white`}
            style={{ background: cover.background ?? GRADIENT }}>
            {cover.text_content?.slice(0, 18) ?? '✨'}
          </span>
        )}
      </span>
    </span>
  )
}

/**
 * Facebook/Instagram-style "Highlight" action for my OWN current story:
 * tap Highlight in the story viewer → bottom sheet → add this story to an
 * existing highlight (covers shown) or create a New highlight with a title.
 * The story is snapshotted (incl. music) into the highlight's items, so it
 * stays after the 24h story expires. Duplicates are refused.
 */
export function StoryHighlightAction({ story, className = '', variant = 'pill', onOpenChange }: {
  story: Story; className?: string; variant?: 'pill' | 'menu'; onOpenChange?: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<number | null>(null)

  const { data: highlights, isLoading, isError, refetch } = useQuery({
    queryKey: ['story-highlights', story.author_id],
    enabled: open,
    queryFn: async () => {
      const { data, error: err } = await supabase.from('story_highlights').select('*')
        .eq('owner_id', story.author_id).order('created_at', { ascending: true }).limit(30)
      if (err) throw err
      return (data ?? []) as unknown as StoryHighlight[]
    },
  })

  // No highlights yet → go straight to the New highlight form.
  useEffect(() => {
    if (open && highlights && highlights.length === 0) setShowNew(true)
  }, [open, highlights])

  useEffect(() => { onOpenChange?.(open) }, [open, onOpenChange])
  useEffect(() => () => { onOpenChange?.(false) }, [onOpenChange])

  // Sheet behaviour: Escape closes, page behind doesn't scroll.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    const prevHtmlOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      document.documentElement.style.overflow = prevHtmlOverflow
    }
  }, [open])

  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
  }, [])

  function showToast(message: string) {
    setToast(message)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 3200)
  }

  function finish(message: string) {
    void queryClient.invalidateQueries({ queryKey: ['story-highlights', story.author_id] })
    setOpen(false)
    setShowNew(false)
    setNewTitle('')
    setError(null)
    showToast(message)
  }

  async function addToExisting(highlight: StoryHighlight) {
    if (busyId) return
    if (highlightContains(highlight, story)) {
      finish(`Already in “${highlight.title}”`)
      return
    }
    setBusyId(highlight.id)
    setError(null)
    try {
      // Re-read the row first so a highlight edited elsewhere isn't clobbered.
      const { data, error: readErr } = await supabase.from('story_highlights').select('*')
        .eq('id', highlight.id).eq('owner_id', story.author_id).single()
      if (readErr) throw readErr
      const fresh = data as unknown as StoryHighlight
      if (highlightContains(fresh, story)) {
        finish(`Already in “${fresh.title}”`)
        return
      }
      const items = [...highlightItems(fresh), storyToItem(story)]
      const { error: err } = await supabase.from('story_highlights')
        .update({ items, cover_url: fresh.cover_url ?? coverOf(fresh).media_url })
        .eq('id', fresh.id).eq('owner_id', story.author_id)
      if (err) throw err
      finish(`Added to “${fresh.title}”`)
    } catch {
      setError('Could not add this story. Please try again.')
    } finally {
      setBusyId(null)
    }
  }

  async function createNew() {
    const title = newTitle.trim().slice(0, 30)
    if (!title || busyId) return
    setBusyId('new')
    setError(null)
    try {
      const item = storyToItem(story)
      const payload: Record<string, unknown> = {
        owner_id: story.author_id,
        title,
        items: [item],
        cover_url: item.media_url,
        // Legacy columns mirror the cover so old clients still render it.
        media_url: item.media_url,
        media_type: item.media_type,
        text_content: item.text_content,
        background: item.background,
      }
      let { error: err } = await supabase.from('story_highlights').insert(payload)
      if (err && /items|cover_url|column|schema/i.test(err.message)) {
        // highlights-multi.sql not run yet: legacy one-story highlight.
        const { items: _i, cover_url: _c, ...legacy } = payload
        ;({ error: err } = await supabase.from('story_highlights').insert(legacy))
      }
      if (err) throw err
      finish(`Highlight “${title}” created`)
    } catch {
      setError('Could not create this highlight. Please try again.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="Add this story to a highlight"
        aria-haspopup="dialog"
        className={variant === 'menu'
          ? `flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-white transition hover:bg-white/10 active:bg-white/15 ${className}`
          : `flex min-h-11 items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-white/25 active:scale-95 ${className}`}
        onClick={(e) => { e.stopPropagation(); setError(null); setOpen(true) }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <Sparkles className="h-5 w-5" />
        Highlight
      </button>

      {open && createPortal(
        <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
          role="dialog" aria-modal="true" aria-label="Add to highlight">
          <button type="button" aria-hidden tabIndex={-1} className="absolute inset-0 cursor-default"
            onClick={() => setOpen(false)} />
          <div className="glass modal-pop relative box-border max-h-[88dvh] w-full min-w-0 max-w-[min(28rem,100vw)] overflow-x-hidden overflow-y-auto rounded-t-3xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-soft sm:rounded-3xl">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700 sm:hidden" aria-hidden />
            <div className="mb-1 flex items-center gap-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white" style={{ background: GRADIENT }}>
                <Sparkles className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-bold leading-tight">Add to highlight</h2>
                <p className="truncate text-xs text-zinc-500">Keep this story on your profile</p>
              </div>
              <button type="button" aria-label="Close" onClick={() => setOpen(false)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-800">
                <X className="h-5 w-5" />
              </button>
            </div>

            {isLoading && (
              <div className="space-y-2 py-2" aria-hidden>
                <div className="skeleton h-16 w-full" />
                <div className="skeleton h-16 w-full" />
              </div>
            )}
            {isError && (
              <div className="py-3 text-center">
                <p className="text-sm text-zinc-500">Could not load your highlights.</p>
                <button type="button" className="btn-ghost mt-2" onClick={() => void refetch()}>Try again</button>
              </div>
            )}

            {highlights && highlights.length > 0 && (
              <div className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
                {highlights.map((h) => {
                  const already = highlightContains(h, story)
                  const count = highlightItems(h).length
                  return (
                    <button key={h.id} type="button" disabled={already || !!busyId}
                      aria-label={already ? `Already in ${h.title}` : `Add to ${h.title}`}
                      className="flex min-h-[4.25rem] w-full min-w-0 items-center gap-3 rounded-2xl px-1 py-2 text-left transition enabled:hover:bg-zinc-50 enabled:active:scale-[0.99] disabled:opacity-70 dark:enabled:hover:bg-zinc-800/60"
                      onClick={() => void addToExisting(h)}>
                      <HighlightCoverCircle highlight={h} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{h.title}</span>
                        <span className="block text-xs text-zinc-500">
                          {count} {count === 1 ? 'story' : 'stories'}
                        </span>
                      </span>
                      {busyId === h.id
                        ? <Loader2 className="h-5 w-5 shrink-0 animate-spin text-brand-pink" aria-hidden />
                        : already
                          ? <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"><Check className="h-3.5 w-3.5" /> Added</span>
                          : <Plus className="h-5 w-5 shrink-0 text-zinc-400" aria-hidden />}
                    </button>
                  )
                })}
              </div>
            )}
            {highlights && highlights.length === 0 && !showNew && (
              <p className="py-2 text-sm text-zinc-500">You have no highlights yet — create your first one.</p>
            )}

            {!showNew ? (
              <button type="button" disabled={!!busyId}
                className="mt-2 flex min-h-[4.25rem] w-full min-w-0 items-center gap-3 rounded-2xl px-1 py-2 text-left transition hover:bg-zinc-50 active:scale-[0.99] dark:hover:bg-zinc-800/60"
                onClick={() => setShowNew(true)}>
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-zinc-300 text-zinc-500 dark:border-zinc-700">
                  <Plus className="h-6 w-6" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">New highlight</span>
                  <span className="block text-xs text-zinc-500">Start a new collection with this story</span>
                </span>
              </button>
            ) : (
              <form className="mt-3 rounded-3xl bg-zinc-50 p-3 dark:bg-zinc-800/60"
                onSubmit={(e) => { e.preventDefault(); void createNew() }}>
                <label className="mb-1 block text-sm font-medium" htmlFor="new-highlight-title">Highlight name</label>
                <div className="flex min-w-0 gap-2">
                  <input id="new-highlight-title" className="input min-w-0 flex-1" maxLength={30}
                    placeholder="e.g. Travel, Family, Work" autoFocus
                    value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
                  <button type="submit" className="btn-brand shrink-0" disabled={!newTitle.trim() || !!busyId}>
                    {busyId === 'new' ? 'Creating…' : 'Create'}
                  </button>
                </div>
                {highlights && highlights.length > 0 && (
                  <button type="button" className="mt-2 text-sm font-medium text-zinc-500"
                    onClick={() => { setShowNew(false); setNewTitle('') }}>
                    Cancel
                  </button>
                )}
              </form>
            )}

            {error && <p role="alert" className="mt-3 text-sm text-red-500">{error}</p>}
          </div>
        </div>,
        document.body,
      )}

      {toast && createPortal(
        <p role="status"
          className="modal-pop fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-[130] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-white shadow-soft dark:bg-white dark:text-zinc-900">
          <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden />
          <span className="truncate">{toast}</span>
        </p>,
        document.body,
      )}
    </>
  )
}
