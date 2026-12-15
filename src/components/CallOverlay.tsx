import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff, Volume2, VolumeX } from 'lucide-react'
import { useCall } from '../context/CallContext'
import { formatCallDuration } from '../lib/calls'
import Avatar from './Avatar'

/**
 * Full-screen call UI (Messenger-style): incoming ring with accept /
 * decline, outgoing ringing, and the in-call screen with remote video,
 * local preview and mute / camera / speaker / end controls.
 * Rendered in a portal above everything, phone-first.
 */
export default function CallOverlay() {
  const {
    phase, peer, kind, localStream, remoteStream, muted, cameraOff,
    speakerOn, elapsedSec, reconnecting, endedMessage,
    acceptCall, declineCall, endCall, toggleMute, toggleCamera,
    toggleSpeaker, remoteAudioRef,
  } = useCall()
  const remoteVideoRef = useRef<HTMLVideoElement>(null)
  const localVideoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStream
      if (remoteStream) void remoteAudioRef.current.play().catch(() => undefined)
    }
  }, [remoteAudioRef, remoteStream, phase])

  useEffect(() => {
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream
  }, [remoteStream, phase])

  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = localStream
  }, [localStream, phase])

  if (phase === 'idle') return null

  const isVideo = kind === 'video'
  const showRemoteVideo = isVideo && (phase === 'in-call' || phase === 'connecting') && remoteStream
  const statusText =
    phase === 'incoming' ? `Incoming ${isVideo ? 'video' : 'voice'} call…`
    : phase === 'outgoing' ? 'Ringing…'
    : phase === 'connecting' ? 'Connecting…'
    : phase === 'in-call' ? (reconnecting ? 'Reconnecting…' : formatCallDuration(elapsedSec))
    : endedMessage ?? 'Call ended'

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex flex-col overflow-hidden bg-zinc-950 text-white"
      role="dialog"
      aria-modal="true"
      aria-label={peer ? `Call with ${peer.display_name}` : 'Call'}
    >
      {/* Remote audio always plays through this element (voice + video). */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {showRemoteVideo ? (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-b from-[#3b1d5e] via-zinc-950 to-zinc-950" aria-hidden />
      )}

      {/* Local preview (video calls) */}
      {isVideo && localStream && phase !== 'incoming' && phase !== 'ended' && (
        <div className="absolute right-4 top-4 z-10 h-36 w-24 overflow-hidden rounded-2xl border border-white/25 bg-zinc-900 shadow-2xl sm:h-44 sm:w-32">
          {cameraOff ? (
            <div className="flex h-full w-full items-center justify-center text-xs text-white/70">
              Camera off
            </div>
          ) : (
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full -scale-x-100 object-cover"
            />
          )}
        </div>
      )}

      <div className="relative z-10 flex flex-1 flex-col items-center justify-between px-6 pb-10 pt-16">
        <div className="flex flex-col items-center text-center">
          {!showRemoteVideo && peer && (
            <span className={phase === 'incoming' ? 'animate-pulse' : ''}>
              <Avatar profile={peer} size="xl" ring />
            </span>
          )}
          <h2 className="mt-5 flex items-center gap-2 text-3xl font-extrabold drop-shadow">
            {peer?.display_name ?? 'Rifav call'}
          </h2>
          {peer && <p className="mt-1 text-sm text-white/70">@{peer.username}</p>}
          <p className="mt-3 text-base font-medium text-white/90" aria-live="polite">
            {statusText}
          </p>
          {phase === 'incoming' && (
            <p className="mt-1 text-xs text-white/60">
              {isVideo ? 'Your camera will turn on when you accept.' : 'Your microphone will turn on when you accept.'}
            </p>
          )}
        </div>

        {phase === 'incoming' ? (
          <div className="flex items-end gap-16">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={declineCall}
                aria-label="Decline call"
                className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-red-500 shadow-2xl transition active:scale-95"
              >
                <PhoneOff className="h-8 w-8" />
              </button>
              <span className="text-xs font-medium text-white/80">Decline</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => void acceptCall()}
                aria-label="Accept call"
                className="flex h-[68px] w-[68px] animate-bounce items-center justify-center rounded-full bg-emerald-500 shadow-2xl transition active:scale-95"
              >
                {isVideo ? <Video className="h-8 w-8" /> : <Phone className="h-8 w-8" />}
              </button>
              <span className="text-xs font-medium text-white/80">Accept</span>
            </div>
          </div>
        ) : phase === 'ended' ? (
          <p className="text-sm text-white/70">Returning to Rifav…</p>
        ) : (
          <div className="flex items-end justify-center gap-4 sm:gap-6">
            <ControlButton
              label={muted ? 'Unmute' : 'Mute'}
              active={muted}
              onClick={toggleMute}
              icon={muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
            />
            {isVideo && (
              <ControlButton
                label={cameraOff ? 'Camera on' : 'Camera off'}
                active={cameraOff}
                onClick={toggleCamera}
                icon={cameraOff ? <VideoOff className="h-6 w-6" /> : <Video className="h-6 w-6" />}
              />
            )}
            <ControlButton
              label={speakerOn ? 'Speaker on' : 'Speaker off'}
              active={!speakerOn}
              onClick={toggleSpeaker}
              icon={speakerOn ? <Volume2 className="h-6 w-6" /> : <VolumeX className="h-6 w-6" />}
            />
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={endCall}
                aria-label={phase === 'outgoing' ? 'Cancel call' : 'End call'}
                className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-red-500 shadow-2xl transition active:scale-95"
              >
                <PhoneOff className="h-8 w-8" />
              </button>
              <span className="text-xs font-medium text-white/80">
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

function ControlButton({
  label, active, onClick, icon,
}: {
  label: string
  active: boolean
  onClick: () => void
  icon: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        aria-pressed={active}
        className={`flex h-14 w-14 items-center justify-center rounded-full shadow-xl backdrop-blur transition active:scale-95 ${
          active ? 'bg-white text-zinc-950' : 'bg-white/20 text-white'
        }`}
      >
        {icon}
      </button>
      <span className="max-w-[72px] text-center text-[11px] font-medium leading-tight text-white/80">
        {label}
      </span>
    </div>
  )
}
