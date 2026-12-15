import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart3, CalendarClock, Camera, Clock, Globe2, ImagePlus, Lock, Mic, Music2, PenLine, StickyNote, Users, X } from 'lucide-react'
import { compressImage, supabase, uploadToBucket } from '../lib/supabase'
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
  const [storyFile, setStoryFile] = useState<File | null>(null)
  const [storyError, setStoryError] = useState<string | null>(null)
  const [storyDone, setStoryDone] = useState(false)
  // Note (mood) mode state
  const [noteEmoji, setNoteEmoji] = useState('😊')
  const [noteText, setNoteText] = useState('')
  const [noteError, setNoteError] = useState<string | null>(null)
  const [noteDone, setNoteDone] = useState(false)
  const [music, setMusic] = useState<SelectedMusic | null>(null)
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
      }
      if (storyFile) {
        const prepared = await compressImage(storyFile)
        const { url } = await uploadToBucket('stories', user.id, prepared, 'jpg')
        const { error: err } = await supabase.from('stories').insert({
          author_id: user.id, media_type: 'image', media_url: url, ...musicFields,
        })
        if (err) throw err
      } else {
        const { error: err } = await supabase.from('stories').insert({
          author_id: user.id, media_type: 'text', text_content: storyText.trim(), ...musicFields,
        })
        if (err) throw err
      }
    },
    onSuccess: () => {
      setStoryText('')
      setStoryFile(null)
      setMusic(null)
      setStoryError(null)
      setStoryDone(true)
      void queryClient.invalidateQueries({ queryKey: ['stories'] })
    },
    onError: (err: Error) => { setStoryDone(false); setStoryError(err.message) },
    onSettled: () => { submittingRef.current = false },
  })
  const canStory = (!!storyFile || storyText.trim().length > 0) && !storyMutation.isPending

  // ---- Note mode: note + mood, stored exactly like the old MoodSetter
  // (mood_statuses: delete the current row, insert the new one; 24h expiry).
  const { data: myNote } = useQuery({
    queryKey: ['my-mood', user?.id],
    enabled: !!user && !groupId,
    queryFn: async () => {
      const { data } = await supabase.from('mood_statuses').select('*')
        .eq('user_id', user!.id).gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      return data
    },
  })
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
      void queryClient.invalidateQueries({ queryKey: ['my-mood'] })
      void queryClient.invalidateQueries({ queryKey: ['mood-notes'] })
      void queryClient.invalidateQueries({ queryKey: ['profile-mood'] })
    },
    onError: (err: Error) => { setNoteDone(false); setNoteError(err.message) },
    onSettled: () => { submittingRef.current = false },
  })
  const canNote = (noteText.trim().length > 0 || noteEmoji !== (myNote?.emoji ?? '')) && !noteMutation.isPending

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
          <span className="flex-1 rounded-full bg-zinc-100 px-4 py-2.5 text-[15px] text-zinc-400 dark:bg-zinc-800">
            Share your vibe…
          </span>
          <span className="btn-brand !px-5 !py-2 text-sm">Post</span>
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
            <div className="mb-2 flex flex-wrap gap-2">
              {files.map((file, i) => (
                <span key={i} className="flex items-center gap-2 rounded-full bg-zinc-100 px-3 py-1 text-xs dark:bg-zinc-800">
                  {file.name.slice(0, 22)}
                  <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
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
              {pollOptions.length < 4 && (
                <button type="button" className="text-sm font-medium text-brand-pink" onClick={() => setPollOptions([...pollOptions, ''])}>
                  + Add option
                </button>
              )}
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
                const next = [...files, ...Array.from(e.target.files ?? [])].slice(0, 4)
                setFiles(next)
                e.target.value = ''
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
                min={new Date().toISOString().slice(0, 16)}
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
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as PostVisibility)}
              className="ml-auto rounded-full bg-zinc-100 px-3 py-1.5 text-sm dark:bg-zinc-800"
              aria-label="Who can see this post"
            >
              {VISIBILITY.map((v) => (
                <option key={v.value} value={v.value}>{v.label}</option>
              ))}
            </select>
            <button type="button" className="btn-brand !px-5 !py-2 text-sm" disabled={!canPost} onClick={() => submitOnce(() => mutation.mutate())}>
              {mutation.isPending ? 'Posting…' : scheduledFor ? 'Schedule' : 'Post'}
            </button>
          </div>
          {error && <p role="alert" className="mt-2 text-sm text-red-500">{error}</p>}
        </div>
      </div>
      )}

      {mode === 'story' && (
        <div className="flex gap-3">
          <Avatar profile={profile} />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              <Clock className="h-4 w-4 text-brand-pink" /> Vibe for 24 hours
            </p>
            <p className="mt-0.5 text-xs text-zinc-500">Your Story shows in the Vibes strip and disappears after 24 hours.</p>
            <label className="sr-only" htmlFor="composer-story-text">Write a text Story</label>
            <textarea
              id="composer-story-text"
              value={storyText}
              onChange={(e) => { setStoryText(e.target.value); setStoryDone(false) }}
              rows={2}
              maxLength={STORY_TEXT_MAX}
              placeholder="Write a text Vibe…"
              disabled={!!storyFile}
              className="mt-2 w-full resize-none bg-transparent text-[15px] outline-none placeholder:text-zinc-400 disabled:opacity-50"
            />
            {storyFile && (
              <p className="mb-2 flex items-center gap-2 rounded-full bg-zinc-100 px-3 py-1 text-xs dark:bg-zinc-800">
                📷 {storyFile.name.slice(0, 26)}
                <button type="button" aria-label="Remove photo" onClick={() => setStoryFile(null)}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </p>
            )}
            <div className="flex flex-wrap items-center gap-1 border-t border-zinc-200/70 pt-3 dark:border-zinc-800">
              <input
                ref={storyFileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) { setStoryFile(f); setStoryDone(false) } e.target.value = '' }}
              />
              <button type="button" className="btn-ghost !px-2.5" onClick={() => storyFileRef.current?.click()} aria-label="Add a photo Story">
                <ImagePlus className="h-5 w-5 text-brand-violet" />
              </button>
              <button type="button" className={`btn-ghost min-h-[44px] min-w-[44px] !px-2.5 ${music ? 'bg-brand-gradient-soft' : ''}`} onClick={() => setShowMusic(true)} aria-label="Add music to Story" aria-pressed={!!music}>
                <Music2 className="h-5 w-5 text-brand-violet" />
              </button>
              {music && (
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="min-w-0"><MusicSticker url={music.url} title={music.title} artist={music.artist} coverUrl={music.coverUrl} startSec={music.startSec} volume={music.volume} showActions={false} /></span>
                  <button type="button" aria-label="Remove music from Story" onClick={() => setMusic(null)}
                    className="flex h-11 shrink-0 items-center gap-1 rounded-full bg-zinc-100 px-3 text-sm font-semibold text-zinc-600 transition active:scale-95 dark:bg-zinc-800 dark:text-zinc-300">
                    <X className="h-4 w-4" /> Remove
                  </button>
                </span>
              )}
              <span className="text-xs text-zinc-400">{storyText.trim().length}/{STORY_TEXT_MAX}</span>
              <button
                type="button"
                className="btn-brand ml-auto !px-5 !py-2 text-sm"
                disabled={!canStory}
                onClick={() => submitOnce(() => storyMutation.mutate())}
              >
                {storyMutation.isPending ? 'Sharing…' : 'Share Story'}
              </button>
            </div>
            {storyDone && <p className="mt-2 text-sm font-medium text-emerald-500">Your Vibe is live for 24 hours 🎉</p>}
            {storyError && <p role="alert" className="mt-2 text-sm text-red-500">{storyError}</p>}
          </div>
        </div>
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
                  onClick={() => { setNoteEmoji(m); setNoteDone(false) }}>{m}</button>
              ))}
            </div>
            <label className="sr-only" htmlFor="composer-note-text">Write a short note</label>
            <input
              id="composer-note-text"
              className="input mt-2"
              placeholder="Write a short note…"
              maxLength={NOTE_MAX}
              value={noteText}
              onChange={(e) => { setNoteText(e.target.value); setNoteDone(false) }}
            />
            <div className="mt-2 flex items-center gap-2">
              <span className="text-xs text-zinc-400">{noteText.trim().length}/{NOTE_MAX}</span>
              <button
                type="button"
                className="btn-brand ml-auto !px-5 !py-2 text-sm"
                disabled={!canNote}
                onClick={() => submitOnce(() => noteMutation.mutate())}
              >
                {noteMutation.isPending ? 'Saving…' : myNote ? 'Update note' : 'Set note'}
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
