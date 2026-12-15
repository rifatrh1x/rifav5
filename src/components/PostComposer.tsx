import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart3, CalendarClock, Camera, Eye, EyeOff, Globe2, ImagePlus, Lock, Mic, Music2, PenLine, StickyNote, Trash2, Users, X } from 'lucide-react'
import { compressImage, isImageFile, supabase, uploadToBucket } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import type { PostVisibility } from '../types/database'
import Avatar from './Avatar'
import VoiceRecorder, { type RecordedVoice } from './VoiceRecorder'
import MusicPicker from './MusicPicker'
import MusicSticker from './MusicSticker'
import type { SelectedMusic } from '../lib/music'
import { extractAudioFromVideo, registerTrack } from '../lib/musicTracks'

const VISIBILITY: { value: PostVisibility; label: string; icon: typeof Globe2 }[] = [
  { value: 'public', label: 'Everyone', icon: Globe2 },
  { value: 'followers', label: 'Followers', icon: Users },
  { value: 'circle', label: 'Close Circle', icon: Users },
  { value: 'private', label: 'Only me', icon: Lock },
]

export type ComposerMode = 'post' | 'story' | 'note'

/** Thumbnail preview for a picked photo/video; falls back to the file
 *  name if the browser can't render it, so a broken pick is never a
 *  silent blank box. */
function FilePreview({ file, onRemove, removeLabel }: {
  file: File
  onRemove: () => void
  removeLabel: string
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    setBroken(false)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])
  const isVideo = file.type.startsWith('video/')
  return (
    <span className="relative block min-w-0 overflow-hidden rounded-2xl bg-zinc-100 dark:bg-zinc-800">
      {url && !broken ? (
        isVideo ? (
          <video src={url} muted playsInline preload="metadata" onError={() => setBroken(true)}
            className="aspect-[4/3] w-full object-cover" aria-label={file.name} />
        ) : (
          <img src={url} alt={file.name} onError={() => setBroken(true)}
            className="aspect-[4/3] w-full object-cover" />
        )
      ) : (
        <span className="flex aspect-[4/3] w-full items-center justify-center px-3 text-center text-xs text-zinc-500">
          {isVideo ? '🎬' : '📷'} <span className="ml-1 min-w-0 truncate">{file.name}</span>
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 truncate bg-black/45 px-2 py-1 text-[11px] font-medium text-white">
        {file.name}
      </span>
      <button type="button" aria-label={removeLabel} onClick={onRemove}
        className="absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white transition active:scale-90">
        <X className="h-4 w-4" />
      </button>
    </span>
  )
}

const MOODS = ['😊', '😌', '🤩', '😴', '🥰', '🤔', '😎', '🌧️']
/** mood_statuses.text is capped at 60 chars in the database, so Notes are too. */
const NOTE_MAX = 60
const STORY_TEXT_MAX = 120

/**
 * The one unified composer: Post | Story (Vibe) | Note (mood).
 * In a group context only Post mode exists. `mode`/`onModeChange` let the
 * Feed open it straight into Story mode from the Vibes strip.
 */
export default function PostComposer({
  groupId,
  onPosted,
  mode: modeProp,
  onModeChange,
}: {
  groupId?: string
  onPosted?: () => void
  mode?: ComposerMode
  onModeChange?: (mode: ComposerMode) => void
}) {
  const { user, profile } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const storyFileRef = useRef<HTMLInputElement>(null)
  const [internalMode, setInternalMode] = useState<ComposerMode>('post')
  const mode: ComposerMode = groupId ? 'post' : (modeProp ?? internalMode)
  function setMode(next: ComposerMode) {
    setInternalMode(next)
    onModeChange?.(next)
  }
  const [content, setContent] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [visibility, setVisibility] = useState<PostVisibility>('public')
  const [scheduledFor, setScheduledFor] = useState('')
  const [showVoice, setShowVoice] = useState(false)
  const [voice, setVoice] = useState<RecordedVoice | null>(null)
  const [voiceReset, setVoiceReset] = useState(0)
  const [showPoll, setShowPoll] = useState(false)
  const [pollQuestion, setPollQuestion] = useState('')
  const [pollOptions, setPollOptions] = useState(['', ''])
  const [error, setError] = useState<string | null>(null)
  // Story (Vibe) mode state
  const [storyText, setStoryText] = useState('')
  // Prepared (decoded + compressed JPEG) story photo and its preview URL.
  // Preparing at pick time means a decode problem is reported immediately
  // with a friendly message, and the preview is exactly what uploads.
  const [storyPhoto, setStoryPhoto] = useState<{ blob: Blob; url: string } | null>(null)
  const [storyPreparing, setStoryPreparing] = useState(false)
  const [storyError, setStoryError] = useState<string | null>(null)
  const [storyDone, setStoryDone] = useState(false)
  // Note (mood) mode state
  const [noteEmoji, setNoteEmoji] = useState('😊')
  const [noteText, setNoteText] = useState('')
  const [noteError, setNoteError] = useState<string | null>(null)
  const [noteDone, setNoteDone] = useState(false)
  // Which note fields the user has actually edited, so loading the current
  // note can prefill the rest without overwriting their typing.
  const [noteTextTouched, setNoteTextTouched] = useState(false)
  const [noteEmojiTouched, setNoteEmojiTouched] = useState(false)
  const [confirmClearNote, setConfirmClearNote] = useState(false)
  const noteSyncedIdRef = useRef<string | null | undefined>(undefined)
  const [music, setMusic] = useState<SelectedMusic | null>(null)
  // Story music sticker size/position (Instagram-style, saved on story)
  const [musicScale, setMusicScale] = useState(1)
  const [musicPos, setMusicPos] = useState({ x: 50, y: 72 })
  const stickerStageRef = useRef<HTMLDivElement>(null)
  const stickerRef = useRef<HTMLDivElement>(null)
  const stickerPointers = useRef(new Map<number, { x: number; y: number }>())
  const pinchRef = useRef<{ dist: number; scale: number } | null>(null)
  const [showMusic, setShowMusic] = useState(false)
  // Music-video original audio: register the video's own sound so others
  // can reuse it (FB/IG "Original audio"), credited to the artist name.
  const [shareOriginalAudio, setShareOriginalAudio] = useState(true)
  const [originalArtist, setOriginalArtist] = useState('')
  const videoFile = files.find((f) => f.type.startsWith('video/')) ?? null
  // Synchronous submit guard: isPending only disables after a re-render,
  // so a fast double-tap could fire mutate() twice and duplicate the post.
  const submittingRef = useRef(false)
  const submitOnce = (fn: () => void) => {
    if (submittingRef.current) return
    submittingRef.current = true
    fn()
  }

  // "Use this audio" from an audio page: music arrives pre-attached.
  useEffect(() => {
    if (groupId) return
    const take = () => {
      try {
        const raw = sessionStorage.getItem('rifav-use-music')
        if (!raw) return
        sessionStorage.removeItem('rifav-use-music')
        const m = JSON.parse(raw) as SelectedMusic
        if (m?.url && m?.title) {
          setMusic({ url: m.url, title: m.title, artist: m.artist ?? 'Rifav Beats', coverUrl: m.coverUrl, startSec: 0, volume: 0.8 })
          setMode('post')
          document.getElementById('composer-text')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        }
      } catch { /* ignore malformed handoff */ }
    }
    take()
    window.addEventListener('rifav:use-music', take)
    return () => window.removeEventListener('rifav:use-music', take)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId])

  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!user) throw new Error('You must be logged in.')

      // Voice clips upload first so the post row can carry the final URL.
      let audioUrl: string | null = null
      if (voice) {
        const { url } = await uploadToBucket('voice', user.id, voice.blob, voice.ext)
        audioUrl = url
      }

      let musicUrl = music?.url ?? null
      if (music?.file) {
        const ext = music.file.name.split('.').pop() ?? 'mp3'
        musicUrl = (await uploadToBucket('music', user.id, music.file, ext)).url
      }

      // No chosen music + a video + sharing on: take the video's audio as
      // Original audio. Extract a WAV in the browser when possible; if the
      // codec cannot be decoded here, register the video URL itself after
      // upload (players read its audio track) — see fallback below.
      const artistCredit = originalArtist.trim() || profile?.display_name || (profile ? `@${profile.username}` : 'Original audio')
      let originalTitle: string | null = null
      let originalFallbackVideo = false
      if (!music && shareOriginalAudio && videoFile && !scheduledFor) {
        originalTitle = 'Original audio'
        try {
          const wav = await extractAudioFromVideo(videoFile)
          musicUrl = (await uploadToBucket('music', user.id, wav, 'wav')).url
          await registerTrack({
            userId: user.id, title: originalTitle, artist: artistCredit,
            audioUrl: musicUrl, source: 'video',
          }).catch(() => undefined)
          void queryClient.invalidateQueries({ queryKey: ['music-tracks'] })
        } catch {
          originalFallbackVideo = true
        }
      }
      const { data: post, error: postError } = await supabase
        .from('posts')
        .insert({
          author_id: user.id,
          content: content.trim(),
          kind: voice ? 'voice' : 'post',
          audio_url: audioUrl,
          audio_duration_sec: voice?.durationSec ?? null,
          music_url: musicUrl,
          music_title: music?.title ?? originalTitle,
          music_artist: music ? (music.file && profile ? `@${profile.username}` : music.artist) : (originalTitle ? artistCredit : null),
          music_cover_url: music?.coverUrl ?? null,
          music_start_sec: music?.startSec ?? 0,
          music_volume: music?.volume ?? 0.8,
          visibility,
          group_id: groupId ?? null,
          scheduled_for: scheduledFor ? new Date(scheduledFor).toISOString() : null,
          published_at: scheduledFor ? new Date(scheduledFor).toISOString() : new Date().toISOString(),
        })
        .select('id')
        .single()
      if (postError) throw postError

      for (let i = 0; i < files.length; i++) {
        const file = files[i]
        const isVideo = file.type.startsWith('video/')
        const prepared = isVideo ? file : await compressImage(file)
        const { url } = await uploadToBucket('post-media', user.id, prepared, isVideo ? 'mp4' : 'jpg')
        const { error: mediaError } = await supabase.from('post_media').insert({
          post_id: post.id,
          media_type: isVideo ? 'video' : 'image',
          url,
          position: i,
        })
        if (mediaError) throw mediaError
        if (originalFallbackVideo && isVideo && !musicUrl) {
          musicUrl = url
          await registerTrack({
            userId: user.id, title: originalTitle ?? 'Original audio', artist: artistCredit,
            audioUrl: url, source: 'video',
          }).catch(() => undefined)
          await supabase.from('posts').update({
            music_url: url, music_title: originalTitle ?? 'Original audio', music_artist: artistCredit,
          }).eq('id', post.id)
          void queryClient.invalidateQueries({ queryKey: ['music-tracks'] })
        }
      }

      if (groupId) {
        // In private groups, posts from plain members wait for a moderator to
        // approve them; owners/admins/moderators publish immediately.
        const [{ data: grp }, { data: membership }] = await Promise.all([
          supabase.from('groups').select('privacy').eq('id', groupId).single(),
          supabase.from('group_members').select('role').eq('group_id', groupId).eq('user_id', user.id).maybeSingle(),
        ])
        const needsApproval =
          grp?.privacy === 'private' && (!membership || membership.role === 'member')
        const { error: gpErr } = await supabase.from('group_posts').insert({
          group_id: groupId,
          post_id: post.id,
          status: needsApproval ? 'pending' : 'approved',
        })
        if (gpErr) throw new Error(`Post created but could not add to the group: ${gpErr.message}`)
      }

      if (showPoll && pollQuestion.trim()) {
        const options = pollOptions.map((o) => o.trim()).filter(Boolean)
        if (options.length >= 2) {
          const { error: pollError } = await supabase.from('polls').insert({
            post_id: post.id,
            question: pollQuestion.trim(),
            options,
            expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
          })
          if (pollError) throw pollError
        }
      }
      return post.id
    },
    onSuccess: () => {
      setContent('')
      setFiles([])
      setVoice(null)
      setShowVoice(false)
      setVoiceReset((n) => n + 1)
      setScheduledFor('')
      setShowPoll(false)
      setPollQuestion('')
      setPollOptions(['', ''])
      setMusic(null)
      setError(null)
      void queryClient.invalidateQueries({ queryKey: ['feed'] })
      void queryClient.invalidateQueries({ queryKey: ['discover'] })
      void queryClient.invalidateQueries({ queryKey: ['profile-posts'] })
      onPosted?.()
    },
    onError: (err: Error) => setError(err.message),
    onSettled: () => { submittingRef.current = false },
  })

  const canPost = (content.trim().length > 0 || files.length > 0 || !!voice) && !mutation.isPending

  // ---- Story mode: a Vibe in the stories table (24 hours) ----
  const storyMutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!user) throw new Error('You must be logged in.')
      let musicUrl = music?.url ?? null
      if (music?.file) {
        const ext = music.file.name.split('.').pop() ?? 'mp3'
        musicUrl = (await uploadToBucket('music', user.id, music.file, ext)).url
      }
      const musicFields = {
        music_url: musicUrl, music_title: music?.title ?? null, music_artist: music?.file && profile ? `@${profile.username}` : music?.artist ?? null,
        music_cover_url: music?.coverUrl ?? null,
        music_start_sec: music?.startSec ?? 0, music_volume: music?.volume ?? 0.8,
        music_scale: musicScale, music_pos_x: musicPos.x, music_pos_y: musicPos.y,
      }
      const insertStory = async (row: Record<string, unknown>) => {
        let { error: err } = await supabase.from('stories').insert(row)
        if (err && /music_scale|music_pos|column|schema/i.test(err.message)) {
          const { music_scale: _s, music_pos_x: _x, music_pos_y: _y, ...rest } = row
          ;({ error: err } = await supabase.from('stories').insert(rest))
        }
        if (err) throw err
      }
      if (storyPhoto) {
        const { url } = await uploadToBucket('stories', user.id, storyPhoto.blob, 'jpg')
        await insertStory({
          author_id: user.id, media_type: 'image', media_url: url,
          text_content: storyText.trim(), ...musicFields,
        })
      } else {
        await insertStory({
          author_id: user.id, media_type: 'text', text_content: storyText.trim(), ...musicFields,
        })
      }
    },
    onSuccess: () => {
      setStoryText('')
      setStoryPhoto((prev) => { if (prev) URL.revokeObjectURL(prev.url); return null })
      setMusic(null)
      setStoryError(null)
      setStoryDone(true)
      setMode('post')
      void queryClient.invalidateQueries({ queryKey: ['stories'] })
    },
    onError: (err: Error) => { setStoryDone(false); setStoryError(err.message) },
    onSettled: () => { submittingRef.current = false },
  })
  const canStory = (!!storyPhoto || storyText.trim().length > 0) && !storyMutation.isPending && !storyPreparing


  // ---- Full-screen Story editor (Instagram-direct) ----
  async function pickStoryPhoto(f: File) {
    if (!isImageFile(f)) { setStoryError('Stories support photos — please pick an image.'); return }
    setStoryPreparing(true)
    setStoryError(null)
    setStoryDone(false)
    try {
      // Decode + compress now (1600px JPEG): large/odd phone photos are
      // normalised here, so Share never fails on decode.
      const blob = await compressImage(f, 1600, 0.85)
      const url = URL.createObjectURL(blob)
      setStoryPhoto((prev) => { if (prev) URL.revokeObjectURL(prev.url); return { blob, url } })
    } catch (err) {
      setStoryError(err instanceof Error ? err.message : 'Could not open that photo. Please pick another one.')
    } finally {
      setStoryPreparing(false)
    }
  }
  function removeStoryPhoto() {
    setStoryPhoto((prev) => { if (prev) URL.revokeObjectURL(prev.url); return null })
    setStoryDone(false)
  }
  function closeStoryEditor() { setMode('post') }
  // The sticker may be dragged partly or fully off the story if Rifat
  // wants (Instagram behaviour — the song still plays); only keep it
  // from being lost far beyond the stage.
  function clampStickerPos(x: number, y: number) {
    return {
      x: Math.min(135, Math.max(-35, x)),
      y: Math.min(115, Math.max(-15, y)),
    }
  }
  function onStickerPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    stickerPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (stickerPointers.current.size === 2) {
      const [a, b] = [...stickerPointers.current.values()]
      pinchRef.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: musicScale }
    }
  }
  function onStickerPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!stickerPointers.current.has(e.pointerId) || !stickerStageRef.current) return
    stickerPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...stickerPointers.current.values()]
    if (pts.length === 2 && pinchRef.current && pinchRef.current.dist > 0) {
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      setMusicScale(Math.min(1.8, Math.max(0.6, pinchRef.current.scale * (dist / pinchRef.current.dist))))
    }
    const cx = pts.reduce((sum, pt) => sum + pt.x, 0) / pts.length
    const cy = pts.reduce((sum, pt) => sum + pt.y, 0) / pts.length
    const r = stickerStageRef.current.getBoundingClientRect()
    setMusicPos(clampStickerPos(((cx - r.left) / r.width) * 100, ((cy - r.top) / r.height) * 100))
  }
  function onStickerPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    stickerPointers.current.delete(e.pointerId)
    if (stickerPointers.current.size < 2) pinchRef.current = null
  }
  // Lock page scroll + Escape closes while the editor is open.
  useEffect(() => {
    if (mode !== 'story') return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMode('post') }
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  // ---- Note mode: note + mood, stored exactly like the old MoodSetter
  // (mood_statuses: delete the current row, insert the new one; 24h expiry).
  const { data: myNote, isLoading: noteLoading, isError: noteLoadError, refetch: refetchNote } = useQuery({
    queryKey: ['my-mood', user?.id],
    enabled: !!user && !groupId,
    queryFn: async () => {
      const { data, error } = await supabase.from('mood_statuses').select('*')
        .eq('user_id', user!.id).gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (error) throw error
      return data
    },
  })
  // Prefill the form from the current note (once per note row, and only
  // the fields the user hasn't edited yet). Without this the form started
  // blank with a default emoji, so tapping "Update note" — or just picking
  // a new emoji — silently wiped the existing note text.
  useEffect(() => {
    if (myNote === undefined) return // still loading
    const noteId = myNote?.id ?? null
    if (noteSyncedIdRef.current === noteId) return
    noteSyncedIdRef.current = noteId
    if (!noteEmojiTouched) setNoteEmoji(myNote?.emoji || '😊')
    if (!noteTextTouched) setNoteText(myNote?.text ?? '')
  }, [myNote, noteEmojiTouched, noteTextTouched])
  const noteMutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!user) throw new Error('You must be logged in.')
      const { error: delError } = await supabase.from('mood_statuses').delete().eq('user_id', user.id)
      if (delError) throw delError
      const { error: err } = await supabase.from('mood_statuses').insert({
        user_id: user.id, emoji: noteEmoji, text: noteText.trim(),
      })
      if (err) throw err
    },
    onSuccess: () => {
      setNoteError(null)
      setNoteDone(true)
      setConfirmClearNote(false)
      setNoteTextTouched(false)
      setNoteEmojiTouched(false)
      void queryClient.invalidateQueries({ queryKey: ['my-mood'] })
      void queryClient.invalidateQueries({ queryKey: ['mood-notes'] })
      void queryClient.invalidateQueries({ queryKey: ['profile-mood'] })
    },
    onError: (err: Error) => { setNoteDone(false); setNoteError(err.message) },
    onSettled: () => { submittingRef.current = false },
  })
  const noteChanged = myNote
    ? noteText.trim() !== (myNote.text ?? '').trim() || noteEmoji !== myNote.emoji
    : noteText.trim().length > 0 || noteEmoji.length > 0
  // Never save blind: while the current note is loading or failed to load,
  // saving could wipe a note we simply haven't seen yet.
  const canNote = noteChanged && !noteMutation.isPending && !noteLoading && !noteLoadError
  function submitNote() {
    // Clearing the text of an existing note needs an explicit confirm.
    if (myNote?.text?.trim() && !noteText.trim() && !confirmClearNote) {
      setConfirmClearNote(true)
      return
    }
    submitOnce(() => noteMutation.mutate())
  }

  // Guests see a teaser instead of the editor — tapping it opens the
  // "Log in to continue" prompt rather than a dead form.
  if (!user) {
    return (
      <section className="card p-4" aria-label="Create a post">
        <button
          type="button"
          className="flex w-full items-center gap-3 text-left"
          onClick={() => requireAuth()}
        >
          <Avatar profile={null} />
          <span className="min-w-0 flex-1 truncate rounded-full bg-zinc-100 px-4 py-2.5 text-[15px] text-zinc-400 dark:bg-zinc-800">
            Share your vibe…
          </span>
          <span className="btn-brand shrink-0 !px-5 !py-2 text-sm">Post</span>
        </button>
      </section>
    )
  }

  const TABS: { value: ComposerMode; label: string; icon: typeof PenLine }[] = [
    { value: 'post', label: 'Post', icon: PenLine },
    { value: 'story', label: 'Story', icon: Camera },
    { value: 'note', label: 'Note', icon: StickyNote },
  ]

  return (
    <section className="card p-4" aria-label="Share your vibe">
      {storyDone && mode !== 'story' && (
        <p className="mb-3 rounded-2xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400">
          Your Story is live for 24 hours 🎉
        </p>
      )}
      {!groupId && (
        <div className="mb-3 flex gap-1 rounded-full bg-zinc-100 p-1 dark:bg-zinc-800" role="tablist" aria-label="What do you want to share?">
          {TABS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition ${
                mode === value ? 'bg-brand-gradient text-white shadow-soft' : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
              onClick={() => setMode(value)}
            >
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </div>
      )}
      {mode === 'post' && (
      <div className="flex gap-3">
        <Avatar profile={profile} />
        <div className="min-w-0 flex-1">
          <label className="sr-only" htmlFor="composer-text">Write a post</label>
          <textarea
            id="composer-text"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="Share your vibe… use #hashtags and @mentions"
            className="w-full resize-none bg-transparent text-[15px] outline-none placeholder:text-zinc-400"
          />

          {files.length > 0 && (
            <div className="mb-2 grid grid-cols-2 gap-2">
              {files.map((file, i) => (
                <FilePreview key={`${file.name}-${file.lastModified}-${i}`} file={file}
                  removeLabel={`Remove ${file.name}`}
                  onRemove={() => setFiles(files.filter((_, j) => j !== i))} />
              ))}
            </div>
          )}

          {videoFile && !music && (
            <div className="mb-2 rounded-2xl bg-zinc-100 p-3 dark:bg-zinc-800">
              <label className="flex items-start gap-2 text-sm font-medium">
                <input type="checkbox" checked={shareOriginalAudio}
                  onChange={(e) => setShareOriginalAudio(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-pink-500" />
                <span>
                  Share this video's audio as Original audio
                  <span className="block text-xs font-normal text-zinc-500">
                    Others can use this sound in their posts, credited to the artist name below — like Facebook / Instagram.
                  </span>
                </span>
              </label>
              {shareOriginalAudio && (
                <input className="input mt-2 w-full" maxLength={80} value={originalArtist}
                  placeholder={`Artist name (credit)${profile ? ` — default: ${profile.display_name}` : ''}`}
                  onChange={(e) => setOriginalArtist(e.target.value)} aria-label="Original audio artist name" />
              )}
            </div>
          )}

          {showVoice && (
            <VoiceRecorder
              resetSignal={voiceReset}
              onChange={(v) => {
                setVoice(v)
                if (v) setFiles([])
              }}
            />
          )}

          {showPoll && (
            <div className="mb-3 space-y-2 rounded-2xl bg-zinc-100 p-3 dark:bg-zinc-800">
              <input
                className="input"
                placeholder="Poll question"
                value={pollQuestion}
                maxLength={200}
                onChange={(e) => setPollQuestion(e.target.value)}
                aria-label="Poll question"
              />
              {pollOptions.map((opt, i) => (
                <input
                  key={i}
                  className="input"
                  placeholder={`Option ${i + 1}`}
                  value={opt}
                  maxLength={40}
                  onChange={(e) => setPollOptions(pollOptions.map((o, j) => (j === i ? e.target.value : o)))}
                  aria-label={`Poll option ${i + 1}`}
                />
              ))}
              <div className="flex flex-wrap items-center gap-3">
                {pollOptions.length < 4 && (
                  <button type="button" className="text-sm font-medium text-brand-pink" onClick={() => setPollOptions([...pollOptions, ''])}>
                    + Add option
                  </button>
                )}
                <button type="button" className="ml-auto flex items-center gap-1 text-sm font-medium text-zinc-500 hover:text-red-500"
                  onClick={() => { setShowPoll(false); setPollQuestion(''); setPollOptions(['', '']) }}>
                  <X className="h-4 w-4" /> Remove poll
                </button>
              </div>
            </div>
          )}

          {music && mode === 'post' && (
            <div className="mb-2 flex min-w-0 items-center gap-2">
              <span className="min-w-0"><MusicSticker url={music.url} title={music.title} artist={music.artist} coverUrl={music.coverUrl} startSec={music.startSec} volume={music.volume} showActions={false} /></span>
              <button type="button" aria-label="Remove music" onClick={() => setMusic(null)}
                className="flex h-11 shrink-0 items-center gap-1 rounded-full bg-zinc-100 px-3 text-sm font-semibold text-zinc-600 transition active:scale-95 dark:bg-zinc-800 dark:text-zinc-300">
                <X className="h-4 w-4" /> Remove
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1 border-t border-zinc-200/70 pt-3 dark:border-zinc-800">
            <input
              ref={fileRef}
              type="file"
              accept="image/*,video/mp4,video/webm"
              multiple
              hidden
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? [])
                const usable = picked.filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'))
                const next = [...files, ...usable].slice(0, 4)
                setFiles(next)
                e.target.value = ''
                if (usable.length < picked.length) setError('Only photos and videos can be added.')
                else if (files.length + usable.length > 4) setError('You can add up to 4 photos or videos per post.')
                else setError(null)
                if (next.length > 0) { setVoice(null); setShowVoice(false) }
              }}
            />
            <button type="button" className="btn-ghost !px-2.5" onClick={() => fileRef.current?.click()} aria-label="Add photos or video">
              <ImagePlus className="h-5 w-5 text-brand-violet" />
            </button>
            <button
              type="button"
              className={`btn-ghost !px-2.5 ${showVoice ? 'bg-brand-gradient-soft' : ''}`}
              onClick={() => setShowVoice(!showVoice)}
              aria-label="Record a voice post"
              aria-pressed={showVoice}
            >
              <Mic className="h-5 w-5 text-brand-pink" />
            </button>
            <button type="button" className="btn-ghost !px-2.5" onClick={() => setShowPoll(!showPoll)} aria-label="Add a poll" aria-pressed={showPoll}>
              <BarChart3 className="h-5 w-5 text-brand-pink" />
            </button>
            <button type="button" className={`btn-ghost min-h-[44px] min-w-[44px] !px-2.5 ${music ? 'bg-brand-gradient-soft' : ''}`} onClick={() => setShowMusic(true)} aria-label="Add music" aria-pressed={!!music}>
              <Music2 className="h-5 w-5 text-brand-violet" />
            </button>
            <label className="btn-ghost !px-2.5" aria-label="Schedule this post (Time Capsule)">
              <CalendarClock className="h-5 w-5 text-brand-orange" />
              <input
                type="datetime-local"
                value={scheduledFor}
                min={(() => { const d = new Date(Date.now() + 60_000); const pad = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` })()}
                onChange={(e) => setScheduledFor(e.target.value)}
                className="w-0 opacity-0"
                aria-label="Publish at"
              />
            </label>
            {scheduledFor && (
              <span className="text-xs font-medium text-brand-orange">
                Time Capsule: {new Date(scheduledFor).toLocaleString()}
              </span>
            )}
            {content.length > 0 && (
              <span className={`text-xs ${content.length >= 2000 ? 'font-semibold text-red-500' : 'text-zinc-400'}`}>
                {content.length.toLocaleString()}/2,000
              </span>
            )}
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as PostVisibility)}
              className="ml-auto min-w-0 max-w-[8.5rem] rounded-full bg-zinc-100 px-3 py-1.5 text-sm dark:bg-zinc-800 sm:max-w-none"
              aria-label="Who can see this post"
            >
              {VISIBILITY.map((v) => (
                <option key={v.value} value={v.value}>{v.label}</option>
              ))}
            </select>
            <button type="button" className="btn-brand shrink-0 !px-5 !py-2 text-sm" disabled={!canPost}
              onClick={() => {
                // A half-filled poll or a past schedule time used to be
                // silently dropped / published immediately — say so instead.
                if (showPoll && pollQuestion.trim() && pollOptions.map((o) => o.trim()).filter(Boolean).length < 2) {
                  setError('Add at least 2 poll options, or remove the poll.')
                  return
                }
                if (showPoll && !pollQuestion.trim() && pollOptions.some((o) => o.trim())) {
                  setError('Add a poll question, or remove the poll.')
                  return
                }
                if (scheduledFor && new Date(scheduledFor).getTime() <= Date.now()) {
                  setError('Pick a future time for your Time Capsule post.')
                  return
                }
                setError(null)
                submitOnce(() => mutation.mutate())
              }}>
              {mutation.isPending ? 'Posting…' : scheduledFor ? 'Schedule' : 'Post'}
            </button>
          </div>
          {error && <p role="alert" className="mt-2 text-sm text-red-500">{error}</p>}
        </div>
      </div>
      )}

      {mode === 'story' && createPortal(
        <div className="fixed inset-0 z-[90] flex items-center justify-center overflow-hidden bg-black"
          role="dialog" aria-modal="true" aria-label="Create your Story">
          {storyPhoto && (
            <img src={storyPhoto.url} alt="" aria-hidden
              className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-50 blur-3xl saturate-150" />
          )}
          {/* 9:16 stage — the photo fills it, exactly like Instagram */}
          <div ref={stickerStageRef}
            className="relative flex h-[min(100dvh,177.78vw)] w-[min(100vw,56.25dvh)] min-w-0 flex-col overflow-hidden bg-gradient-to-br from-violet-600 via-pink-500 to-orange-400 sm:h-[min(94dvh,177.78vw)] sm:w-[min(26rem,52.88dvh)] sm:rounded-[1.75rem]">
            {storyPhoto && (
              <img src={storyPhoto.url} alt="Your Story photo" draggable={false}
                className="absolute inset-0 h-full w-full object-cover" />
            )}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/50 to-transparent" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-black/60 to-transparent" />

            {/* Top bar: close + tools */}
            <div className="relative z-20 flex items-center gap-1 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
              <button type="button" aria-label="Close Story editor" onClick={closeStoryEditor}
                className="flex h-11 w-11 items-center justify-center rounded-full text-white transition active:scale-90">
                <X className="h-7 w-7 drop-shadow" />
              </button>
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white drop-shadow">Your Story · 24 hours</span>
              <input
                ref={storyFileRef}
                type="file"
                accept="image/*,.heic,.heif"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void pickStoryPhoto(f)
                }}
              />
              <button type="button" onClick={() => storyFileRef.current?.click()}
                aria-label={storyPhoto ? 'Change Story photo' : 'Add a photo'}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur transition active:scale-90">
                <ImagePlus className="h-5 w-5" />
              </button>
              <button type="button" onClick={() => setShowMusic(true)}
                aria-label={music ? 'Change music' : 'Add music'} aria-pressed={!!music}
                className={`flex h-11 w-11 items-center justify-center rounded-full text-white backdrop-blur transition active:scale-90 ${music ? 'bg-brand-gradient' : 'bg-black/35'}`}>
                <Music2 className="h-5 w-5" />
              </button>
              {storyPhoto && (
                <button type="button" onClick={removeStoryPhoto} aria-label="Remove photo"
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur transition active:scale-90">
                  <Trash2 className="h-5 w-5" />
                </button>
              )}
            </div>

            {/* Empty state: pick a photo, or just write */}
            {!storyPhoto && !storyPreparing && (
              <button type="button" onClick={() => storyFileRef.current?.click()}
                className="absolute left-1/2 top-[34%] z-10 flex -translate-x-1/2 flex-col items-center gap-2 rounded-3xl bg-black/30 px-6 py-5 text-white backdrop-blur transition active:scale-95">
                <ImagePlus className="h-9 w-9" />
                <span className="text-sm font-semibold">Add photo</span>
              </button>
            )}
            {storyPreparing && (
              <p className="absolute left-1/2 top-[38%] z-10 -translate-x-1/2 rounded-full bg-black/60 px-4 py-2 text-sm font-medium text-white">
                Preparing photo…
              </p>
            )}

            {/* Music sticker — drag anywhere, even partly/fully off the
                story (the song keeps playing, like Instagram); pinch or
                use the slider to resize. Title always truncates inside. */}
            {music && musicPos.x > -50 && (
              <div ref={stickerRef}
                className="absolute z-10 cursor-grab touch-none select-none active:cursor-grabbing"
                style={{
                  left: `${musicPos.x}%`, top: `${musicPos.y}%`,
                  width: `min(88%, ${Math.round(230 * musicScale)}px)`,
                  transform: 'translate(-50%,-50%)',
                }}
                onPointerDown={onStickerPointerDown}
                onPointerMove={onStickerPointerMove}
                onPointerUp={onStickerPointerUp}
                onPointerCancel={onStickerPointerUp}>
                <MusicSticker url={music.url} title={music.title} artist={music.artist}
                  coverUrl={music.coverUrl} startSec={music.startSec} volume={music.volume}
                  dark showActions={false} />
              </div>
            )}

            {/* Caption written on the photo */}
            <div className="absolute inset-x-4 bottom-36 z-10 sm:bottom-40">
              <label className="sr-only" htmlFor="composer-story-text">
                {storyPhoto ? 'Add a caption to your photo Story' : 'Write a text Story'}
              </label>
              <textarea
                id="composer-story-text"
                value={storyText}
                onChange={(e) => { setStoryText(e.target.value); setStoryDone(false) }}
                rows={2}
                maxLength={STORY_TEXT_MAX}
                placeholder={storyPhoto ? 'Add text…' : 'Write your Vibe…'}
                className="w-full resize-none bg-transparent text-center text-xl font-bold text-white outline-none [text-shadow:0_1px_8px_rgba(0,0,0,0.65)] placeholder:text-white/75"
              />
            </div>

            {/* Bottom bar: sticker controls + Share Story */}
            <div className="relative z-20 mt-auto space-y-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {storyError && (
                <p role="alert" className="rounded-2xl bg-red-500/90 px-3 py-2 text-center text-sm font-medium text-white">
                  {storyError}
                </p>
              )}
              {music && (
                <div className="flex items-center gap-1 rounded-full bg-black/45 py-1 pl-2 pr-1 text-white backdrop-blur">
                  <button type="button" aria-label="Smaller sticker"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg transition active:scale-90"
                    onClick={() => setMusicScale((v) => Math.max(0.6, +(v - 0.1).toFixed(2)))}>−</button>
                  <input type="range" min={0.6} max={1.8} step={0.05} value={musicScale}
                    aria-label="Music sticker size" className="min-w-0 flex-1 accent-pink-500"
                    onChange={(e) => setMusicScale(Number(e.target.value))} />
                  <button type="button" aria-label="Bigger sticker"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg transition active:scale-90"
                    onClick={() => setMusicScale((v) => Math.min(1.8, +(v + 0.1).toFixed(2)))}>+</button>
                  <button type="button"
                    aria-label={musicPos.x <= -50 ? 'Show music sticker' : 'Hide music sticker (song still plays)'}
                    className="flex h-10 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-semibold transition active:scale-95"
                    onClick={() => setMusicPos(musicPos.x <= -50 ? { x: 50, y: 72 } : { x: -100, y: 72 })}>
                    {musicPos.x <= -50 ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                    {musicPos.x <= -50 ? 'Show' : 'Hide'}
                  </button>
                  <button type="button" aria-label="Remove music from Story"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition active:scale-90"
                    onClick={() => { setMusic(null); setMusicPos({ x: 50, y: 72 }) }}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-xs font-medium text-white/80 drop-shadow">
                  {storyText.length}/{STORY_TEXT_MAX}
                </span>
                <button
                  type="button"
                  className="btn-brand min-h-[48px] flex-1 !py-3 text-[15px]"
                  disabled={!canStory}
                  onClick={() => submitOnce(() => storyMutation.mutate())}
                >
                  {storyMutation.isPending ? 'Sharing…' : storyPreparing ? 'Preparing photo…' : 'Share Story'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {mode === 'note' && (
        <div className="flex gap-3">
          <Avatar profile={profile} />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              <span aria-hidden>{myNote?.emoji ?? noteEmoji}</span> Set your mood today
            </p>
            <p className="mt-0.5 text-xs text-zinc-500">
              {myNote
                ? <>Your note now: {myNote.emoji}{myNote.text ? ` — ${myNote.text}` : ''} · disappears in 24 hours and shows above your chats.</>
                : 'Add a short note with your mood — it shows above your chats for 24 hours.'}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1" role="group" aria-label="Pick your mood">
              {MOODS.map((m) => (
                <button key={m} type="button" aria-label={`Mood ${m}`} aria-pressed={noteEmoji === m}
                  className={`rounded-full p-1 text-xl transition hover:scale-125 ${noteEmoji === m ? 'bg-brand-gradient-soft' : ''}`}
                  disabled={noteLoading}
                onClick={() => { setNoteEmoji(m); setNoteEmojiTouched(true); setNoteDone(false) }}>{m}</button>
              ))}
            </div>
            <label className="sr-only" htmlFor="composer-note-text">Write a short note</label>
            <input
              id="composer-note-text"
              className="input mt-2"
              placeholder={noteLoading ? 'Loading your current note…' : 'Write a short note…'}
              maxLength={NOTE_MAX}
              value={noteText}
              disabled={noteLoading}
              onChange={(e) => { setNoteText(e.target.value); setNoteTextTouched(true); setNoteDone(false); setConfirmClearNote(false) }}
            />
            {noteLoadError && (
              <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-red-500">
                Couldn't load your current note, so saving is paused to avoid wiping it.
                <button type="button" className="font-semibold underline" onClick={() => void refetchNote()}>Retry</button>
              </p>
            )}
            {confirmClearNote && myNote?.text && (
              <div className="mt-2 rounded-2xl bg-amber-50 p-3 text-sm dark:bg-amber-950/40" role="alert">
                <p className="break-words">
                  This will clear the text of your current note (“{myNote.text}”). Your mood emoji will stay.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="btn-brand !px-4 !py-1.5 text-sm" disabled={noteMutation.isPending} onClick={submitNote}>
                    {noteMutation.isPending ? 'Saving…' : 'Clear note text'}
                  </button>
                  <button type="button" className="btn-ghost border border-zinc-300 !px-4 !py-1.5 text-sm dark:border-zinc-700"
                    onClick={() => { setConfirmClearNote(false); setNoteText(myNote.text ?? ''); setNoteTextTouched(false) }}>
                    Keep my note
                  </button>
                </div>
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-xs text-zinc-400">{noteText.length}/{NOTE_MAX}</span>
              {myNote && !noteChanged && !noteLoading && (
                <span className="text-xs text-zinc-500">This is your current note — edit it to update.</span>
              )}
              <button
                type="button"
                className="btn-brand ml-auto shrink-0 !px-5 !py-2 text-sm"
                disabled={!canNote}
                onClick={submitNote}
              >
                {noteMutation.isPending ? 'Saving…' : noteLoading ? 'Loading…' : myNote ? 'Update note' : 'Set note'}
              </button>
            </div>
            {noteDone && <p className="mt-2 text-sm font-medium text-emerald-500">Note set for 24 hours ✨</p>}
            {noteError && <p role="alert" className="mt-2 text-sm text-red-500">Could not save your note: {noteError}</p>}
          </div>
        </div>
      )}
      {showMusic && <MusicPicker value={music} onChange={setMusic} onClose={() => setShowMusic(false)} />}
    </section>
  )
}
