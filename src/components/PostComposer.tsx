import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BarChart3, CalendarClock, Globe2, ImagePlus, Lock, Mic, Users, X } from 'lucide-react'
import { compressImage, supabase, uploadToBucket } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useGuestGate } from '../context/GuestGate'
import type { PostVisibility } from '../types/database'
import Avatar from './Avatar'
import VoiceRecorder, { type RecordedVoice } from './VoiceRecorder'

const VISIBILITY: { value: PostVisibility; label: string; icon: typeof Globe2 }[] = [
  { value: 'public', label: 'Everyone', icon: Globe2 },
  { value: 'followers', label: 'Followers', icon: Users },
  { value: 'circle', label: 'Close Circle', icon: Users },
  { value: 'private', label: 'Only me', icon: Lock },
]

export default function PostComposer({ groupId, onPosted }: { groupId?: string; onPosted?: () => void }) {
  const { user, profile } = useAuth()
  const { requireAuth } = useGuestGate()
  const queryClient = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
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

  const mutation = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error('You must be logged in.')

      // Voice clips upload first so the post row can carry the final URL.
      let audioUrl: string | null = null
      if (voice) {
        const { url } = await uploadToBucket('voice', user.id, voice.blob, voice.ext)
        audioUrl = url
      }

      const { data: post, error: postError } = await supabase
        .from('posts')
        .insert({
          author_id: user.id,
          content: content.trim(),
          kind: voice ? 'voice' : 'post',
          audio_url: audioUrl,
          audio_duration_sec: voice?.durationSec ?? null,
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
        await supabase.from('group_posts').insert({
          group_id: groupId,
          post_id: post.id,
          status: needsApproval ? 'pending' : 'approved',
        })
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
      setError(null)
      void queryClient.invalidateQueries({ queryKey: ['feed'] })
      void queryClient.invalidateQueries({ queryKey: ['discover'] })
      void queryClient.invalidateQueries({ queryKey: ['profile-posts'] })
      onPosted?.()
    },
    onError: (err: Error) => setError(err.message),
  })

  const canPost = (content.trim().length > 0 || files.length > 0 || !!voice) && !mutation.isPending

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

  return (
    <section className="card p-4" aria-label="Create a post">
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
            <button type="button" className="btn-brand !px-5 !py-2 text-sm" disabled={!canPost} onClick={() => mutation.mutate()}>
              {mutation.isPending ? 'Posting…' : scheduledFor ? 'Schedule' : 'Post'}
            </button>
          </div>
          {error && <p role="alert" className="mt-2 text-sm text-red-500">{error}</p>}
        </div>
      </div>
    </section>
  )
}
