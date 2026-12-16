import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Loader2, Mic, MicOff, Phone, PhoneOff, Video, VideoOff, Volume2, VolumeX,
} from 'lucide-react'
import { useCall } from '../context/CallContext'
import { formatCallDuration } from '../lib/calls'
import Avatar from './Avatar'

/**
 * Full-screen call UI (WhatsApp/Messenger level): incoming ring with
 * pulsing accept, outgoing ringing, in-call remote video with tap-to-swap
 * local PiP, frosted control bar, voice<->video switch, timer pill.
 * Video elements stay mounted while in a call and re-attach srcObject
 * whenever the stream or camera state changes — unmounting the preview
 * on camera-off is what left a black box when the camera came back on.
 */
export default function CallOverlay() {
  const {
    phase, peer, kind, localStream, remoteStream, muted, cameraOff,
    remoteCameraOn, switchingCamera, callNotice,
    speakerOn, elapsedSec, reconnecting, endedMessage,
    acceptCall, declineCall, endCall, toggleMute, switchCallKind,
    toggleSpeaker, remoteAudioRef,
  } = useCall()
  const remoteVideoRef = useRef<HTMLVideoElement>(null)
  const localVideoRef = useRef<HTMLVideoElement>(null)
  const [swapped, setSwapped] = useState(false)

  useEffect(() => {
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStream
      if (remoteStream) void remoteAudioRef.current.play().catch(() => undefined)
    }
  }, [remoteAudioRef, remoteStream, phase])

  useEffect(() => {
    const el = remoteVideoRef.current
    if (el && el.srcObject !== remoteStream) el.srcObject = remoteStream
    if (el && remoteStream) void el.play().catch(() => undefined)
  }, [remoteStream, phase, remoteCameraOn, swapped])

  useEffect(() => {
    const el = localVideoRef.current
    if (el && el.srcObject !== localStream) el.srcObject = localStream
    if (el && localStream) void el.play().catch(() => undefined)
  }, [localStream, phase, cameraOff, swapped])

  useEffect(() => {
    if (phase === 'idle' || phase === 'ended') setSwapped(false)
  }, [phase])

  // Lock background scroll while the call screen is up.
  useEffect(() => {
    if (phase === 'idle') return
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
    }
  }, [phase === 'idle'])

  if (phase === 'idle') return null

  const inCall = phase === 'in-call' || phase === 'connecting'
  const localVideoOn = !cameraOff && !!localStream?.getVideoTracks().length
  const showRemoteMain = inCall && remoteCameraOn && !swapped
  const showLocalMain = inCall && localVideoOn && swapped
  const showMainVideo = showRemoteMain || showLocalMain
  const showPip = inCall && (localVideoOn || remoteCameraOn)
  const statusText =
    phase === 'incoming' ? `Incoming ${kind === 'video' ? 'video' : 'voice'} call…`
    : phase === 'outgoing' ? 'Ringing…'
    : phase === 'connecting' ? 'Connecting…'
    : phase === 'in-call' ? (reconnecting ? 'Reconnecting…' : formatCallDuration(elapsedSec))
    : endedMessage ?? 'Call ended'
  const switchLabel = switchingCamera ? 'Switching…'
    : localVideoOn ? 'Camera off'
    : kind === 'video' ? 'Camera on' : 'Video'

  return createPortal(
    <div
      className="call-in fixed inset-0 z-[120] flex flex-col overflow-hidden bg-zinc-950 text-white"
      role="dialog"
      aria-modal="true"
      aria-label={peer ? `Call with ${peer.display_name}` : 'Call'}
    >
      {/* Remote audio always plays through this element (voice + video). */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Backdrop: blurred peer avatar glow over deep gradient. */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#2a1450] via-zinc-950 to-black" aria-hidden />
      {peer?.avatar_url && !showMainVideo && (
        <img
          src={peer.avatar_url}
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full scale-125 object-cover opacity-25 blur-3xl"
        />
      )}

      {/* Main video (remote, or local when PiP tapped to swap). Both
          elements stay mounted during the call; visibility toggles. */}
      <video
        ref={remoteVideoRef}
        autoPlay
        playsInline
        muted
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
          showRemoteMain ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />
      <video
        ref={localVideoRef}
        autoPlay
        playsInline
        muted
        className={`absolute inset-0 h-full w-full -scale-x-100 object-cover transition-opacity duration-300 ${
          showLocalMain ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />
      {/* Readability scrims over video. */}
      {showMainVideo && (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-black/60 to-transparent" aria-hidden />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-52 bg-gradient-to-t from-black/70 to-transparent" aria-hidden />
        </>
      )}

      {/* PiP preview — tap to swap with the main view. */}
      {showPip && (
        <button
          type="button"
          onClick={() => setSwapped((v) => !v)}
          aria-label="Swap video views"
          className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] z-20 h-40 w-[7.5rem] overflow-hidden rounded-[1.4rem] bg-zinc-900 shadow-2xl ring-1 ring-white/30 transition active:scale-95 sm:h-48 sm:w-36"
        >
          {swapped ? (
            remoteCameraOn ? (
              <PipVideo stream={remoteStream} />
            ) : (
              <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-[11px] text-white/70">
                <VideoOff className="h-5 w-5" /> Camera off
              </span>
            )
          ) : localVideoOn ? (
            <PipVideo stream={localStream} mirrored />
          ) : (
            <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-[11px] text-white/70">
              <VideoOff className="h-5 w-5" /> Camera off
            </span>
          )}
        </button>
      )}

      <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-between gap-4 overflow-y-auto px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))] sm:px-6 sm:pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:pt-[max(4rem,env(safe-area-inset-top))]">
        <div className="call-rise flex min-w-0 max-w-full flex-col items-center text-center">
          {!showMainVideo && peer && (
            <span className={phase === 'incoming' || phase === 'outgoing' ? 'call-avatar-pulse block' : 'block'}>
              <Avatar profile={peer} size="xl" ring />
            </span>
          )}
          <h2 className="mt-5 max-w-full break-words text-[2rem] font-extrabold leading-tight tracking-tight drop-shadow-lg">
            {peer?.display_name ?? 'Rifav call'}
          </h2>
          {peer && <p className="mt-0.5 max-w-full truncate text-sm font-medium text-white/70">@{peer.username}</p>}
          <p
            className="mt-3 inline-flex items-center gap-2 rounded-full bg-black/35 px-3.5 py-1.5 text-sm font-semibold tabular-nums backdrop-blur"
            aria-live="polite"
          >
            {phase === 'in-call' && !reconnecting && (
              <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden />
            )}
            {(phase === 'connecting' || reconnecting) && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            )}
            {statusText}
            {inCall && (
              <span className="text-white/60">· {kind === 'video' ? 'Video' : 'Voice'}</span>
            )}
          </p>
          {phase === 'incoming' && (
            <p className="mt-2 text-xs text-white/60">
              {kind === 'video' ? 'Your camera will turn on when you accept.' : 'Your microphone will turn on when you accept.'}
            </p>
          )}
          {inCall && !remoteCameraOn && kind === 'video' && (
            <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-white/60">
              <VideoOff className="h-3.5 w-3.5" /> Their camera is off
            </p>
          )}
        </div>

        {callNotice && (
          <p className="call-rise absolute inset-x-6 bottom-36 z-30 mx-auto max-w-sm rounded-2xl bg-black/70 px-4 py-3 text-center text-sm font-medium backdrop-blur" role="status">
            {callNotice}
          </p>
        )}

        {phase === 'incoming' ? (
          <div className="call-rise flex items-end gap-14 pb-2 min-[380px]:gap-20">
            <div className="flex flex-col items-center gap-2.5">
              <button
                type="button"
                onClick={declineCall}
                aria-label="Decline call"
                className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-red-500 shadow-2xl shadow-red-500/40 transition active:scale-90"
              >
                <PhoneOff className="h-8 w-8" />
              </button>
              <span className="text-xs font-semibold text-white/85">Decline</span>
            </div>
            <div className="flex flex-col items-center gap-2.5">
              <button
                type="button"
                onClick={() => void acceptCall()}
                aria-label="Accept call"
                className="call-ring-pulse flex h-[68px] w-[68px] items-center justify-center rounded-full bg-emerald-500 shadow-2xl shadow-emerald-500/40 transition active:scale-90"
              >
                {kind === 'video' ? <Video className="h-8 w-8" /> : <Phone className="h-8 w-8" />}
              </button>
              <span className="text-xs font-semibold text-white/85">Accept</span>
            </div>
          </div>
        ) : phase === 'ended' ? (
          <p className="text-sm text-white/70">Returning to Rifav…</p>
        ) : (
          <div className="call-rise flex max-w-full flex-wrap items-end justify-center gap-2 rounded-[2rem] bg-black/30 px-3 py-3 backdrop-blur-xl ring-1 ring-white/10 min-[380px]:gap-3 min-[380px]:px-4 sm:gap-5 sm:px-6">
            <ControlButton
              label={muted ? 'Unmute' : 'Mute'}
              active={muted}
              onClick={toggleMute}
              icon={muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
            />
            <ControlButton
              label={switchLabel}
              active={localVideoOn}
              disabled={switchingCamera}
              onClick={switchCallKind}
              icon={switchingCamera
                ? <Loader2 className="h-6 w-6 animate-spin" />
                : localVideoOn ? <Video className="h-6 w-6" /> : <VideoOff className="h-6 w-6" />}
            />
            <ControlButton
              label={speakerOn ? 'Speaker' : 'Earpiece'}
              active={speakerOn}
              onClick={toggleSpeaker}
              icon={speakerOn ? <Volume2 className="h-6 w-6" /> : <VolumeX className="h-6 w-6" />}
            />
            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={endCall}
                aria-label={phase === 'outgoing' ? 'Cancel call' : 'End call'}
                className="flex h-16 w-16 items-center justify-center rounded-full bg-red-500 shadow-2xl shadow-red-500/40 transition active:scale-90"
              >
                <PhoneOff className="h-7 w-7" />
              </button>
              <span className="text-[11px] font-semibold text-white/85">
                {phase === 'outgoing' ? 'Cancel' : 'End'}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

/** PiP video that re-attaches whenever its stream object changes. */
function PipVideo({ stream, mirrored = false }: { stream: MediaStream | null; mirrored?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el && el.srcObject !== stream) el.srcObject = stream
    if (el && stream) void el.play().catch(() => undefined)
  }, [stream])
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={`h-full w-full object-cover ${mirrored ? '-scale-x-100' : ''}`}
    />
  )
}

function ControlButton({
  label, active, disabled = false, onClick, icon,
}: {
  label: string
  active: boolean
  disabled?: boolean
  onClick: () => void
  icon: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-pressed={active}
        className={`flex h-14 w-14 items-center justify-center rounded-full shadow-xl backdrop-blur transition active:scale-90 disabled:opacity-40 ${
          active ? 'bg-white text-zinc-950' : 'bg-white/20 text-white'
        }`}
      >
        {icon}
      </button>
      <span className="max-w-[72px] text-center text-[11px] font-semibold leading-tight text-white/85">
        {label}
      </span>
    </div>
  )
}
