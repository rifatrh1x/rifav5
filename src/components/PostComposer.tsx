import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BarChart3, CalendarClock, Eye, EyeOff, Globe2, ImagePlus, Lock, Mic, Palette, Type, Video, Music2, Trash2, Users, X } from 'lucide-react'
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
import { STORY_TEXT_COLORS, STORY_TEXT_FONTS, encodeStoryMediaTransform, storyTextStyle } from '../lib/storyText'

const VISIBILITY: { value: PostVisibility; label: string; icon: typeof Globe2 }[] = [
  { value: 'public', label: 'Everyone', icon: Globe2 },
  { value: 'followers', label: 'Followers', icon: Users },
  { value: 'circle', label: 'Close Circle', icon: Users },
  { value: 'private', label: 'Only me', icon: Lock },
]

export type ComposerMode = 'post' | 'story'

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
        className="absolute right-1.5 top-1.5 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white transition active:scale-90">
        <X className="h-4 w-4" />
      </button>
    </span>
  )
}

const STORY_TEXT_MAX = 120

/**
 * Post composer only (Instagram-style): no Story/Note tabs here.
 * Story opens as a full-screen editor from "Your Vibe +" (mode='story');
 * the mood Note lives on the profile.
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
  // Caption text position on the story (drag anywhere, saved on story)
  const [textPos, setTextPos] = useState({ x: 50, y: 58 })
  // Caption colour + font style (saved on the story)
  const [textColor, setTextColor] = useState<string>('#ffffff')
  const [textFont, setTextFont] = useState<string>('classic')
  const [textFocused, setTextFocused] = useState(false)
  const textDragRef = useRef<{ id: number; sx: number; sy: number; moved: boolean; pos: { x: number; y: number } } | null>(null)
  const [textDragging, setTextDragging] = useState(false)
  // Prepared (decoded + compressed JPEG) story photo and its preview URL.
  // Preparing at pick time means a decode problem is reported immediately
  // with a friendly message, and the preview is exactly what uploads.
  const [storyPhoto, setStoryPhoto] = useState<{ blob: Blob; url: string } | null>(null)
  const [storyVideo, setStoryVideo] = useState<{ file: File; url: string } | null>(null)
  // Pinch-zoom + pan for the story photo/video (saved with the story)
  const [mediaScale, setMediaScale] = useState(1)
  const [mediaPos, setMediaPos] = useState({ x: 0, y: 0 })
  const mediaPointers = useRef(new Map<number, { x: number; y: number }>())
  const mediaPinchRef = useRef<{ dist: number; scale: number; cx: number; cy: number; pos: { x: number; y: number } } | null>(null)
  const mediaDragRef = useRef<{ id: number; sx: number; sy: number; pos: { x: number; y: number } } | null>(null)
  const storyTextRef = useRef<HTMLTextAreaElement>(null)
  const STORY_BG = [
    'linear-gradient(135deg,#7c3aed,#ec4899,#f97316)',
    'linear-gradient(135deg,#0ea5e9,#2563eb,#7c3aed)',
    'linear-gradient(135deg,#059669,#0d9488,#0ea5e9)',
    'linear-gradient(135deg,#111827,#374151,#6b7280)',
    'linear-gradient(135deg,#db2777,#e11d48,#f59e0b)',
  ]
  const [storyBg, setStoryBg] = useState(0)
  const [storyPreparing, setStoryPreparing] = useState(false)
  const [storyError, setStoryError] = useState<string | null>(null)
  const [storyDone, setStoryDone] = useState(false)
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
  // Snapshot of what was submitted: onSuccess clears ONLY fields that
  // are unchanged since submit, so anything typed/picked while a slow
  // upload was in flight is not wiped when the post lands.
  const submittedPostRef = useRef<{ content: string; files: File[]; voice: RecordedVoice | null; scheduledFor: string; pollQuestion: string; pollOptions: string[]; music: SelectedMusic | null } | null>(null)
  const submittedStoryRef = useRef<{ storyText: string; storyPhoto: { blob: Blob; url: string } | null; storyVideo: { file: File; url: string } | null; music: SelectedMusic | null } | null>(null)
  const latestRef = useRef({ content, files, voice, scheduledFor, pollQuestion, pollOptions, music, storyText, storyPhoto, storyVideo })
  latestRef.current = { content, files, voice, scheduledFor, pollQuestion, pollOptions, music, storyText, storyPhoto, storyVideo }

  // Caption draft survives navigation / PWA kill / service-worker
  // reload (caption text only — File objects cannot be persisted).
  // Keyed per user + feed/group so drafts never leak between accounts
  // or groups.
  const draftKey = user ? `rifav-composer-draft:${user.id}:${groupId ?? 'feed'}` : null
  const [draftReadyKey, setDraftReadyKey] = useState<string | null>(null)
  useEffect(() => {
    if (!draftKey || draftReadyKey === draftKey) return
    try {
      const saved = localStorage.getItem(draftKey)
      if (saved) setContent((prev) => prev || saved)
    } catch { /* storage unavailable — draft just won't persist */ }
    setDraftReadyKey(draftKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey])
  useEffect(() => {
    if (!draftKey || draftReadyKey !== draftKey) return
    try {
      if (content) localStorage.setItem(draftKey, content)
      else localStorage.removeItem(draftKey)
    } catch { /* ignore */ }
  }, [content, draftKey, draftReadyKey])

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
      let createdPostId: string | null = null
      try {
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
        createdPostId = post.id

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
              expires_at: new Date((scheduledFor ? new Date(scheduledFor).getTime() : Date.now()) + 24 * 3600_000).toISOString(),
            })
            if (pollError) throw pollError
          }
        }
        return post.id
      } catch (err) {
        // Half-made post (media/group/poll failed): roll it back so
        // tapping Post again retries cleanly instead of duplicating it.
        if (createdPostId) {
          await supabase.from('posts').delete().eq('id', createdPostId).eq('author_id', user.id)
          void queryClient.invalidateQueries({ queryKey: ['feed'] })
          void queryClient.invalidateQueries({ queryKey: ['discover'] })
        }
        throw err
      }
    },
    onSuccess: () => {
      const snap = submittedPostRef.current
      submittedPostRef.current = null
      const now = latestRef.current
      if (!snap || now.content === snap.content) setContent('')
      if (!snap || now.files === snap.files) setFiles([])
      if (!snap || now.voice === snap.voice) { setVoice(null); setShowVoice(false); setVoiceReset((n) => n + 1) }
      if (!snap || now.scheduledFor === snap.scheduledFor) setScheduledFor('')
      if (!snap || now.pollQuestion === snap.pollQuestion) { setShowPoll(false); setPollQuestion('') }
      if (!snap || now.pollOptions === snap.pollOptions) setPollOptions(['', ''])
      if (!snap || now.music === snap.music) setMusic(null)
      setError(null)
      void queryClient.invalidateQueries({ queryKey: ['feed'] })
      void queryClient.invalidateQueries({ queryKey: ['discover'] })
      void queryClient.invalidateQueries({ queryKey: ['profile-posts'] })
      onPosted?.()
    },
    onError: (err: Error) => setError(err.message),
    onSettled: () => { submittingRef.current = false },
  })

  const canPost = (content.trim().length > 0 || files.length > 0 || !!voice || !!music ||
    (showPoll && pollQuestion.trim().length > 0 &&
      pollOptions.map((o) => o.trim()).filter(Boolean).length >= 2)) && !mutation.isPending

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
        text_pos_x: textPos.x, text_pos_y: textPos.y,
        text_color: textColor, text_font: textFont,
      }
      const insertStory = async (row: Record<string, unknown>) => {
        let { error: err } = await supabase.from('stories').insert(row)
        if (err && /music_scale|music_pos|text_pos|text_color|text_font|column|schema/i.test(err.message)) {
          // story-text-style.sql (etc.) not run yet: drop the optional
          // style/position columns and save the story without them.
          const { music_scale: _s, music_pos_x: _x, music_pos_y: _y, text_pos_x: _tx, text_pos_y: _ty, text_color: _tc, text_font: _tf, ...rest } = row
          ;({ error: err } = await supabase.from('stories').insert(rest))
        }
        if (err) throw err
      }
      if (storyVideo) {
        const ext = (storyVideo.file.name.split('.').pop() || 'mp4').toLowerCase()
        const { url } = await uploadToBucket('stories', user.id, storyVideo.file, ext)
        try {
          await insertStory({
            author_id: user.id, media_type: 'video', media_url: url,
            text_content: storyText.trim(), background: (mediaScale > 1.01 || mediaPos.x || mediaPos.y) ? encodeStoryMediaTransform({ scale: mediaScale, x: mediaPos.x, y: mediaPos.y }) : STORY_BG[storyBg], ...musicFields,
          })
        } catch (e) {
          // story-video.sql not run yet (old check constraint): store as
          // 'image' — viewers detect video by file extension and play it.
          if (!/media_type|check|constraint/i.test(e instanceof Error ? e.message : '')) throw e
          await insertStory({
            author_id: user.id, media_type: 'image', media_url: url,
            text_content: storyText.trim(), background: (mediaScale > 1.01 || mediaPos.x || mediaPos.y) ? encodeStoryMediaTransform({ scale: mediaScale, x: mediaPos.x, y: mediaPos.y }) : STORY_BG[storyBg], ...musicFields,
          })
        }
      } else if (storyPhoto) {
        const { url } = await uploadToBucket('stories', user.id, storyPhoto.blob, 'jpg')
        await insertStory({
          author_id: user.id, media_type: 'image', media_url: url,
          text_content: storyText.trim(), background: (mediaScale > 1.01 || mediaPos.x || mediaPos.y) ? encodeStoryMediaTransform({ scale: mediaScale, x: mediaPos.x, y: mediaPos.y }) : STORY_BG[storyBg], ...musicFields,
        })
      } else {
        await insertStory({
          author_id: user.id, media_type: 'text', text_content: storyText.trim(),
          background: STORY_BG[storyBg], ...musicFields,
        })
      }
    },
    onSuccess: () => {
      const snap = submittedStoryRef.current
      submittedStoryRef.current = null
      const now = latestRef.current
      const textUnchanged = !snap || now.storyText === snap.storyText
      if (textUnchanged) { setStoryText(''); setTextPos({ x: 50, y: 58 }); setTextColor('#ffffff'); setTextFont('classic') }
      if (!snap || now.storyPhoto === snap.storyPhoto) {
        if (now.storyPhoto) URL.revokeObjectURL(now.storyPhoto.url)
        setStoryPhoto(null)
      }
      if (!snap || now.storyVideo === snap.storyVideo) {
        if (now.storyVideo) URL.revokeObjectURL(now.storyVideo.url)
        setStoryVideo(null)
      }
      if (!snap || now.music === snap.music) { setMusic(null); setMusicPos({ x: 50, y: 72 }); setMusicScale(1) }
      setStoryError(null)
      setStoryDone(true)
      if (textUnchanged) setMode('post')
      void queryClient.invalidateQueries({ queryKey: ['stories'] })
    },
    onError: (err: Error) => { setStoryDone(false); setStoryError(err.message) },
    onSettled: () => { submittingRef.current = false },
  })
  const canStory = (!!storyPhoto || !!storyVideo || storyText.trim().length > 0) && !storyMutation.isPending && !storyPreparing


  // ---- Full-screen Story editor (Instagram-direct) ----
  async function pickStoryPhoto(f: File) {
    if (f.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(f.name)) {
      if (f.size > 20 * 1024 * 1024) { setStoryError('Video is too large — please pick one under 20 MB.'); return }
      setStoryError(null); setStoryDone(false)
      const url = URL.createObjectURL(f)
      setMediaScale(1); setMediaPos({ x: 0, y: 0 })
      setStoryVideo((prev) => { if (prev) URL.revokeObjectURL(prev.url); return { file: f, url } })
      setStoryPhoto((prev) => { if (prev) URL.revokeObjectURL(prev.url); return null })
      return
    }
    if (!isImageFile(f)) { setStoryError('Please pick a photo or a video.'); return }
    setStoryPreparing(true)
    setStoryError(null)
    setStoryDone(false)
    try {
      // Decode + compress now (1600px JPEG): large/odd phone photos are
      // normalised here, so Share never fails on decode.
      const blob = await compressImage(f, 1600, 0.85)
      const url = URL.createObjectURL(blob)
      setMediaScale(1); setMediaPos({ x: 0, y: 0 })
      setStoryPhoto((prev) => { if (prev) URL.revokeObjectURL(prev.url); return { blob, url } })
      setStoryVideo((prev) => { if (prev) URL.revokeObjectURL(prev.url); return null })
    } catch (err) {
      setStoryError(err instanceof Error ? err.message : 'Could not open that photo. Please pick another one.')
    } finally {
      setStoryPreparing(false)
    }
  }
  function removeStoryPhoto() {
    setMediaScale(1); setMediaPos({ x: 0, y: 0 })
    setStoryPhoto((prev) => { if (prev) URL.revokeObjectURL(prev.url); return null })
    setStoryVideo((prev) => { if (prev) URL.revokeObjectURL(prev.url); return null })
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

  function clampMediaPos(scale: number, x: number, y: number) {
    const lim = Math.max(0, (scale - 1) * 50)
    return { x: Math.min(lim, Math.max(-lim, x)), y: Math.min(lim, Math.max(-lim, y)) }
  }
  function zoomMedia(next: number) {
    const scale = Math.min(3, Math.max(1, next))
    setMediaScale(scale)
    setMediaPos((pos) => clampMediaPos(scale, pos.x, pos.y))
  }
  function onMediaPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!(storyPhoto || storyVideo)) return
    e.currentTarget.setPointerCapture(e.pointerId)
    mediaPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (mediaPointers.current.size === 2) {
      const [a, b] = [...mediaPointers.current.values()]
      mediaPinchRef.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: mediaScale, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, pos: mediaPos }
      mediaDragRef.current = null
    } else {
      mediaDragRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, pos: mediaPos }
    }
  }
  function onMediaPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!mediaPointers.current.has(e.pointerId) || !stickerStageRef.current) return
    mediaPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const r = stickerStageRef.current.getBoundingClientRect()
    const pts = [...mediaPointers.current.values()]
    if (pts.length === 2 && mediaPinchRef.current && mediaPinchRef.current.dist > 0) {
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      const scale = Math.min(3, Math.max(1, mediaPinchRef.current.scale * (dist / mediaPinchRef.current.dist)))
      const cx = (pts[0].x + pts[1].x) / 2, cy = (pts[0].y + pts[1].y) / 2
      setMediaScale(scale)
      setMediaPos(clampMediaPos(scale,
        mediaPinchRef.current.pos.x + ((cx - mediaPinchRef.current.cx) / r.width) * 100,
        mediaPinchRef.current.pos.y + ((cy - mediaPinchRef.current.cy) / r.height) * 100))
    } else if (mediaDragRef.current?.id === e.pointerId && mediaScale > 1.01) {
      const d = mediaDragRef.current
      setMediaPos(clampMediaPos(mediaScale,
        d.pos.x + ((e.clientX - d.sx) / r.width) * 100,
        d.pos.y + ((e.clientY - d.sy) / r.height) * 100))
    }
  }
  function onMediaPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    mediaPointers.current.delete(e.pointerId)
    if (mediaPointers.current.size < 2) mediaPinchRef.current = null
    if (mediaDragRef.current?.id === e.pointerId) mediaDragRef.current = null
  }
  // Lock page scroll + Escape closes while the editor is open.
  useEffect(() => {
    if (mode !== 'story') return
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    // When the music picker is open, Escape closes only the picker
    // (its own handler), not the whole story editor.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !showMusic) setMode('post') }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, showMusic])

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


  return (
    <section className="card p-4" aria-label="Share your vibe">
      {storyDone && mode !== 'story' && (
        <p className="mb-3 rounded-2xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400">
          Your Story is live for 24 hours 🎉
        </p>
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
            className="w-full resize-none bg-transparent text-base outline-none placeholder:text-zinc-400 sm:text-[15px]"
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
                e.target.value = ''
                const isUsable = (f: File) =>
                  (isImageFile(f) && f.type !== 'image/gif' && f.type !== 'image/svg+xml') ||
                  f.type === 'video/mp4' || f.type === 'video/webm'
                const usable = picked.filter(isUsable)
                const sized = usable.filter((f) => f.size <= 50 * 1024 * 1024)
                const fresh = sized.filter((f) =>
                  !files.some((x) => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified))
                const next = [...files, ...fresh].slice(0, 4)
                setFiles(next)
                if (sized.length < usable.length) setError('That file is over 50 MB — please pick a smaller photo or video.')
                else if (usable.length < picked.length) setError('Only photos and MP4/WebM videos can be added (no GIFs).')
                else if (files.length + fresh.length > 4) setError('You can add up to 4 photos or videos per post.')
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
              <span className="min-w-0 basis-full break-words text-xs font-medium text-brand-orange sm:basis-auto">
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
                submittedPostRef.current = { content, files, voice, scheduledFor, pollQuestion, pollOptions, music }
                submitOnce(() => mutation.mutate())
              }}>
              {mutation.isPending ? 'Posting…' : scheduledFor ? 'Schedule' : 'Post'}
            </button>
          </div>
          {error && <p role="alert" className="mt-2 break-words text-sm text-red-500">{error}</p>}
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
            className="relative flex h-[min(100dvh,177.78vw)] w-[min(100vw,56.25dvh)] min-w-0 flex-col overflow-hidden sm:h-[min(94dvh,177.78vw)] sm:w-[min(26rem,52.88dvh)] sm:rounded-[1.75rem]" style={{ background: STORY_BG[storyBg] }}>
            {(storyPhoto || storyVideo) && (
              <div className="absolute inset-0 touch-none overflow-hidden"
                onPointerDown={onMediaPointerDown} onPointerMove={onMediaPointerMove}
                onPointerUp={onMediaPointerUp} onPointerCancel={onMediaPointerUp}
                onWheel={(e) => zoomMedia(mediaScale * (e.deltaY < 0 ? 1.1 : 0.9))}
                onDoubleClick={() => zoomMedia(mediaScale > 1.01 ? 1 : 2)}>
                {storyPhoto && (
                  <img src={storyPhoto.url} alt="Your Story photo" draggable={false}
                    style={{ transform: `translate(${mediaPos.x}%, ${mediaPos.y}%) scale(${mediaScale})` }}
                    className="absolute inset-0 h-full w-full object-cover" />
                )}
                {storyVideo && (
                  <video src={storyVideo.url} autoPlay loop muted playsInline
                    style={{ transform: `translate(${mediaPos.x}%, ${mediaPos.y}%) scale(${mediaScale})` }}
                    className="absolute inset-0 h-full w-full object-cover" aria-label="Your Story video" />
                )}
              </div>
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
                accept="image/*,video/mp4,video/webm,video/quicktime,.heic,.heif,.mov"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void pickStoryPhoto(f)
                }}
              />
              <button type="button" onClick={() => storyFileRef.current?.click()}
                aria-label={storyPhoto || storyVideo ? 'Change Story photo or video' : 'Add a photo or video'}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur transition active:scale-90">
                <ImagePlus className="h-5 w-5" />
              </button>
              <button type="button" onClick={() => setShowMusic(true)}
                aria-label={music ? 'Change music' : 'Add music'} aria-pressed={!!music}
                className={`flex h-11 w-11 items-center justify-center rounded-full text-white backdrop-blur transition active:scale-90 ${music ? 'bg-brand-gradient' : 'bg-black/35'}`}>
                <Music2 className="h-5 w-5" />
              </button>
              {!storyPhoto && !storyVideo && (
                <button type="button" onClick={() => setStoryBg((v) => (v + 1) % STORY_BG.length)} aria-label="Change background colour"
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur transition active:scale-90">
                  <Palette className="h-5 w-5" />
                </button>
              )}
              {(storyPhoto || storyVideo) && (
                <button type="button" onClick={removeStoryPhoto} aria-label="Remove photo or video"
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur transition active:scale-90">
                  <Trash2 className="h-5 w-5" />
                </button>
              )}
            </div>

            {(storyPhoto || storyVideo) && (
              <div className="absolute right-3 top-20 z-20 flex flex-col overflow-hidden rounded-full bg-black/35 text-white backdrop-blur">
                <button type="button" aria-label="Zoom in" onClick={() => zoomMedia(mediaScale * 1.25)} className="flex h-10 w-10 items-center justify-center text-xl font-bold active:scale-90">+</button>
                <button type="button" aria-label="Zoom out" onClick={() => zoomMedia(mediaScale / 1.25)} className="flex h-10 w-10 items-center justify-center text-xl font-bold active:scale-90">−</button>
              </div>
            )}
            {/* Empty state: pick a photo, or just write */}
            {!storyPhoto && !storyVideo && !storyPreparing && (
              <div className="absolute left-1/2 top-[30%] z-10 flex -translate-x-1/2 gap-3">
                <button type="button" onClick={() => storyFileRef.current?.click()}
                  className="flex flex-col items-center gap-2 rounded-3xl bg-black/30 px-5 py-5 text-white backdrop-blur transition active:scale-95">
                  <span className="flex items-center gap-1"><ImagePlus className="h-8 w-8" /><Video className="h-8 w-8" /></span>
                  <span className="text-sm font-semibold">Photo / Video</span>
                </button>
                <button type="button" onClick={() => storyTextRef.current?.focus()}
                  className="flex flex-col items-center gap-2 rounded-3xl bg-black/30 px-5 py-5 text-white backdrop-blur transition active:scale-95">
                  <Type className="h-8 w-8" />
                  <span className="text-sm font-semibold">Write text</span>
                </button>
              </div>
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

            {/* Caption written on the photo — drag it anywhere
                (tap to type, drag to move, like Instagram) */}
            <div className={`absolute z-10 w-[min(88%,22rem)] -translate-x-1/2 -translate-y-1/2 touch-none rounded-3xl px-3 py-2 ${textDragging ? 'cursor-grabbing bg-black/25 ring-2 ring-white/70' : 'cursor-grab'}`}
              style={{ left: `${textPos.x}%`, top: `${textPos.y}%` }}
              onPointerDown={(e) => {
                textDragRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false, pos: textPos }
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                const d = textDragRef.current
                if (!d || d.id !== e.pointerId || !stickerStageRef.current) return
                if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return
                if (!d.moved) { d.moved = true; setTextDragging(true); (document.activeElement as HTMLElement | null)?.blur() }
                const r = stickerStageRef.current.getBoundingClientRect()
                setTextPos({
                  x: Math.min(94, Math.max(6, d.pos.x + ((e.clientX - d.sx) / r.width) * 100)),
                  y: Math.min(94, Math.max(6, d.pos.y + ((e.clientY - d.sy) / r.height) * 100)),
                })
              }}
              onPointerUp={() => { textDragRef.current = null; setTextDragging(false) }}
              onPointerCancel={() => { textDragRef.current = null; setTextDragging(false) }}>
              <label className="sr-only" htmlFor="composer-story-text">
                {storyPhoto || storyVideo ? 'Add a caption to your Story' : 'Write a text Story'}
              </label>
              <textarea
                ref={storyTextRef}
                id="composer-story-text"
                value={storyText}
                onChange={(e) => { setStoryText(e.target.value); setStoryDone(false) }}
                onFocus={() => setTextFocused(true)}
                onBlur={() => setTextFocused(false)}
                style={storyTextStyle(textColor, textFont)}
                rows={2}
                maxLength={STORY_TEXT_MAX}
                placeholder={storyPhoto || storyVideo ? 'Add text…' : 'Write your Vibe…'}
                className="w-full resize-none bg-transparent text-center text-xl outline-none placeholder:text-white/75"
              />
            </div>

            {/* Bottom bar: sticker controls + Share Story */}
            <div className="relative z-20 mt-auto space-y-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {storyError && (
                <p role="alert" className="rounded-2xl bg-red-500/90 px-3 py-2 text-center text-sm font-medium text-white">
                  {storyError}
                </p>
              )}
              {(textFocused || storyText.length > 0) && (
                <div className="space-y-1.5 rounded-3xl bg-black/45 px-2.5 py-2 backdrop-blur">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="radiogroup" aria-label="Text font">
                    {STORY_TEXT_FONTS.map((f) => (
                      <button key={f.id} type="button" role="radio" aria-checked={textFont === f.id}
                        onClick={() => setTextFont(f.id)}
                        className={`min-h-9 shrink-0 rounded-full px-3 text-sm text-white transition active:scale-95 ${textFont === f.id ? 'bg-white/90 !text-black' : 'bg-white/15'}`}
                        style={f.style}>
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="radiogroup" aria-label="Text colour">
                    {STORY_TEXT_COLORS.map((c) => (
                      <button key={c} type="button" role="radio" aria-checked={textColor === c}
                        aria-label={`Text colour ${c}`} onClick={() => setTextColor(c)}
                        className={`h-8 w-8 shrink-0 rounded-full border transition active:scale-90 ${textColor === c ? 'ring-2 ring-white ring-offset-2 ring-offset-black/60' : 'border-white/40'}`}
                        style={{ background: c }} />
                    ))}
                  </div>
                </div>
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
                  onClick={() => { submittedStoryRef.current = { storyText, storyPhoto, storyVideo, music }; submitOnce(() => storyMutation.mutate()) }}
                >
                  {storyMutation.isPending ? 'Sharing…' : storyPreparing ? 'Preparing photo…' : 'Share Story'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {showMusic && <MusicPicker value={music} onChange={setMusic} onClose={() => setShowMusic(false)} />}
    </section>
  )
}
