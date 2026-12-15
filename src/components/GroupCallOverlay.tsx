import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, Mic, MicOff, Phone, PhoneOff, Users, Video, VideoOff } from 'lucide-react'
import { MAX_GROUP_CALL, useGroupCall, type GroupParticipant } from '../context/GroupCallContext'
import { formatCallDuration, type CallPeer } from '../lib/calls'
import Avatar from './Avatar'

/**
 * Full-screen group call (WhatsApp/Messenger style): incoming ring,
 * then a grid of video tiles (you + up to 4 others) with names,
 * participant count, mute / camera / leave controls.
 */
export default function GroupCallOverlay() {
  const {
    phase, title, kind, host, participants, localStream, muted, cameraOff,
    switchingCamera, callNotice,
    elapsedSec, endedMessage, acceptGroupCall, declineGroupCall,
    leaveGroupCall, toggleMute, toggleCamera,
  } = useGroupCall()

  if (phase === 'idle') return null
  const isVideo = kind === 'video'
  const total = participants.length + 1
  const statusText =
    phase === 'incoming' ? `Incoming group ${isVideo ? 'video' : 'voice'} call…`
    : phase === 'joining' ? 'Joining…'
    : phase === 'in-call'
      ? participants.length === 0
        ? 'Waiting for others to join…'
        : `${formatCallDuration(elapsedSec)} · ${total} in call`
      : endedMessage ?? 'Call ended'

  return createPortal(
    <div
      className="call-in fixed inset-0 z-[121] flex flex-col overflow-hidden bg-zinc-950 text-white"
      role="dialog" aria-modal="true" aria-label={`Group call ${title}`}
    >
      <div className="absolute inset-0 bg-gradient-to-b from-[#3b1d5e] via-zinc-950 to-zinc-950" aria-hidden />

      <div className="relative z-10 flex items-center justify-between px-5 pb-2 pt-[max(3rem,env(safe-area-inset-top))]">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-extrabold">{title}</h2>
          <p className="text-sm text-white/75" aria-live="polite">{statusText}</p>
        </div>
        {phase === 'in-call' && (
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-sm font-semibold backdrop-blur">
            <Users className="h-4 w-4" /> {total}/{MAX_GROUP_CALL}
          </span>
        )}
      </div>

      {phase === 'incoming' ? (
        <div className="relative z-10 flex flex-1 flex-col items-center justify-between px-6 pb-10 pt-10">
          <div className="flex flex-col items-center text-center">
            {host && (
              <span className="call-avatar-pulse block"><Avatar profile={host} size="xl" ring /></span>
            )}
            <p className="mt-5 text-2xl font-extrabold">{host?.display_name ?? 'Someone'}</p>
            <p className="mt-1 text-sm text-white/70">is starting a group call</p>
            <p className="mt-3 text-xs text-white/60">
              {isVideo ? 'Your camera will turn on when you join.' : 'Your microphone will turn on when you join.'}
            </p>
          </div>
          <div className="flex items-end gap-16">
            <div className="flex flex-col items-center gap-2">
              <button type="button" onClick={declineGroupCall} aria-label="Decline group call"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-red-500 shadow-2xl shadow-red-500/40 transition active:scale-90">
                <PhoneOff className="h-8 w-8" />
              </button>
              <span className="text-xs font-medium text-white/80">Decline</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <button type="button" onClick={() => void acceptGroupCall()} aria-label="Join group call"
                className="call-ring-pulse flex h-[68px] w-[68px] items-center justify-center rounded-full bg-emerald-500 shadow-2xl shadow-emerald-500/40 transition active:scale-90">
                {isVideo ? <Video className="h-8 w-8" /> : <Phone className="h-8 w-8" />}
              </button>
              <span className="text-xs font-medium text-white/80">Join</span>
            </div>
          </div>
        </div>
      ) : phase === 'ended' ? (
        <div className="relative z-10 flex flex-1 items-center justify-center">
          <p className="text-sm text-white/70">Returning to Rifav…</p>
        </div>
      ) : (
        <>
          <div className={`relative z-10 grid flex-1 gap-2 px-3 pb-3 ${
            total <= 1 ? 'grid-cols-1' : total <= 4 ? 'grid-cols-2' : 'grid-cols-2'
          }`}>
            <LocalTile stream={localStream} isVideo={isVideo} cameraOff={cameraOff} muted={muted} />
            {participants.map((p) => (
              <RemoteTile key={p.peer.id} participant={p} isVideo={isVideo} />
            ))}
            {participants.length === 0 && (
              <div className="flex items-center justify-center rounded-3xl bg-white/5 p-6 text-center text-sm text-white/70">
                Ringing the group… they can join from the notification or this chat.
              </div>
            )}
          </div>
          {callNotice && (
            <p className="call-rise relative z-20 mx-6 mb-2 rounded-2xl bg-black/70 px-4 py-3 text-center text-sm font-medium backdrop-blur" role="status">
              {callNotice}
            </p>
          )}
          <div className="call-rise relative z-10 mx-auto mb-[max(2rem,env(safe-area-inset-bottom))] flex items-end justify-center gap-3 rounded-[2rem] bg-black/30 px-4 py-3 ring-1 ring-white/10 backdrop-blur-xl sm:gap-5 sm:px-6">
            <Control label={muted ? 'Unmute' : 'Mute'} active={muted} onClick={toggleMute}
              icon={muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />} />
            <Control
              label={switchingCamera ? 'Switching…' : cameraOff ? (isVideo ? 'Camera on' : 'Video') : 'Camera off'}
              active={!cameraOff} disabled={switchingCamera} onClick={toggleCamera}
              icon={switchingCamera
                ? <Loader2 className="h-6 w-6 animate-spin" />
                : cameraOff ? <VideoOff className="h-6 w-6" /> : <Video className="h-6 w-6" />} />
            <div className="flex flex-col items-center gap-2">
              <button type="button" onClick={leaveGroupCall} aria-label="Leave group call"
                className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-red-500 shadow-2xl transition active:scale-95">
                <PhoneOff className="h-8 w-8" />
              </button>
              <span className="text-xs font-medium text-white/80">Leave</span>
            </div>
          </div>
        </>
      )}
    </div>,
    document.body,
  )
}

function TileShell({ name, sub, children }: { name: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="relative min-h-[160px] overflow-hidden rounded-3xl bg-zinc-900">
      {children}
      <span className="absolute bottom-2 left-2 max-w-[85%] truncate rounded-full bg-black/55 px-2.5 py-1 text-xs font-semibold backdrop-blur">
        {name}{sub ? ` · ${sub}` : ''}
      </span>
    </div>
  )
}

function LocalTile({ stream, isVideo, cameraOff, muted }: {
  stream: MediaStream | null; isVideo: boolean; cameraOff: boolean; muted: boolean
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const showVideo = isVideo && !!stream && !cameraOff
  useEffect(() => {
    const el = ref.current
    if (el && el.srcObject !== stream) el.srcObject = stream
    if (el && stream) void el.play().catch(() => undefined)
  }, [stream, cameraOff])
  return (
    <TileShell name="You" sub={muted ? 'muted' : undefined}>
      <video ref={ref} autoPlay playsInline muted
        className={`absolute inset-0 h-full w-full -scale-x-100 object-cover transition-opacity duration-300 ${showVideo ? 'opacity-100' : 'pointer-events-none opacity-0'}`} />
      {!showVideo && (
        <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-2 text-sm text-white/70">
          <VideoOff className="h-6 w-6" />
          {isVideo ? 'Camera off' : 'Voice call'}
        </div>
      )}
    </TileShell>
  )
}

function RemoteTile({ participant, isVideo }: { participant: GroupParticipant; isVideo: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const { peer, stream, connected, cameraOn } = participant
  useEffect(() => {
    const v = videoRef.current
    if (v && v.srcObject !== stream) v.srcObject = stream
    if (v && stream) void v.play().catch(() => undefined)
    if (audioRef.current) {
      audioRef.current.srcObject = stream
      if (stream) void audioRef.current.play().catch(() => undefined)
    }
  }, [stream, cameraOn])
  const hasVideo = isVideo && cameraOn && !!stream && stream.getVideoTracks().length > 0
  return (
    <TileShell name={peer.display_name} sub={connected ? undefined : 'connecting…'}>
      <audio ref={audioRef} autoPlay playsInline className="hidden" />
      <video ref={videoRef} autoPlay playsInline muted
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${hasVideo ? 'opacity-100' : 'pointer-events-none opacity-0'}`} />
      {!hasVideo && (
        <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-2">
          <Avatar profile={peer as CallPeer} size="lg" ring />
          <span className="text-xs text-white/60">{connected ? 'In call' : 'Connecting…'}</span>
        </div>
      )}
    </TileShell>
  )
}

function Control({ label, active, disabled = false, onClick, icon }: {
  label: string; active: boolean; disabled?: boolean; onClick: () => void; icon: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-2">
      <button type="button" onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={active}
        className={`flex h-14 w-14 items-center justify-center rounded-full shadow-xl backdrop-blur transition active:scale-90 disabled:opacity-40 ${
          active ? 'bg-white text-zinc-950' : 'bg-white/20 text-white'}`}>
        {icon}
      </button>
      <span className="max-w-[72px] text-center text-[11px] font-medium leading-tight text-white/80">{label}</span>
    </div>
  )
}
