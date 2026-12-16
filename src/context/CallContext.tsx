import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode,
} from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { stopMusicPlayback } from '../lib/musicPlayback'
import { useAuth } from './AuthContext'
import {
  ICE_SERVERS, RING_TIMEOUT_MS, getCallMedia, getCameraTrack, mediaErrorMessage, ringtone,
  type CallKind, type CallPeer,
} from '../lib/calls'
import type { CallRow, CallStatus } from '../types/database'

/**
 * Rifav voice + video calling.
 *
 * Media: WebRTC peer-to-peer (direct phone-to-phone, never stored).
 * Signaling: Supabase Realtime broadcast —
 *   • `calls-inbox-<userId>` carries invite / decline / cancel / busy /
 *     hangup so a peer can be reached before a call channel exists.
 *   • `call-<callId>` carries ready / offer / answer / ICE once both
 *     sides have joined. The callee sends "ready" after accepting and
 *     only then does the caller send the offer, so no offer is lost
 *     while the callee is still ringing.
 * The `calls` table row is the durable record (history, missed calls,
 * multi-tab sync, and the DB trigger that fires the incoming-call
 * push). Honest limit: a closed PWA cannot ring full-screen — the
 * push notification opens Rifav, and if the call is still ringing the
 * incoming screen appears. Full-screen closed-app ringing arrives
 * with the Play Store app.
 */

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'in-call' | 'ended'

interface SignalPayload {
  callId: string
  kind?: CallKind
  cameraOn?: boolean
  from?: CallPeer
  sdp?: RTCSessionDescriptionInit
  candidate?: RTCIceCandidateInit
}

interface CallState {
  phase: CallPhase
  peer: CallPeer | null
  kind: CallKind
  localStream: MediaStream | null
  remoteStream: MediaStream | null
  muted: boolean
  cameraOff: boolean
  /** Peer's camera is currently sending video. */
  remoteCameraOn: boolean
  /** Camera switch (voice<->video) is in flight. */
  switchingCamera: boolean
  /** Transient in-call notice (e.g. camera permission denied). */
  callNotice: string | null
  speakerOn: boolean
  elapsedSec: number
  reconnecting: boolean
  endedMessage: string | null
  startCall: (peer: CallPeer, kind: CallKind) => Promise<void>
  acceptCall: () => Promise<void>
  declineCall: () => void
  endCall: () => void
  toggleMute: () => void
  /** Turn own camera on/off. In a voice call this upgrades to video;
   *  turning it off in a video call downgrades own side to voice. */
  toggleCamera: () => void
  /** Explicit voice<->video switch (same as toggleCamera, named for UI). */
  switchCallKind: () => void
  toggleSpeaker: () => void
  remoteAudioRef: React.RefObject<HTMLAudioElement>
}

const CallContext = createContext<CallState | null>(null)

export function useCall(): CallState {
  const ctx = useContext(CallContext)
  if (!ctx) throw new Error('useCall must be used inside CallProvider')
  return ctx
}

async function updateCallRow(id: string, patch: Partial<CallRow>) {
  await supabase.from('calls').update(patch).eq('id', id)
}

/** Broadcast one signal to another user's inbox channel. */
async function sendToUser(userId: string, event: string, payload: SignalPayload) {
  const channel = supabase.channel(`calls-inbox-${userId}`, {
    config: { broadcast: { self: false } },
  })
  try {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 4000)
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          window.clearTimeout(timer)
          resolve()
        }
      })
    })
    await channel.send({ type: 'broadcast', event, payload })
  } catch {
    // The calls-table row + postgres_changes listener is the fallback path.
  } finally {
    void supabase.removeChannel(channel)
  }
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { user, profile } = useAuth()
  const [phase, setPhase] = useState<CallPhase>('idle')
  const [peer, setPeer] = useState<CallPeer | null>(null)
  const [kind, setKind] = useState<CallKind>('voice')
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null)
  const [muted, setMuted] = useState(false)
  const [cameraOff, setCameraOff] = useState(false)
  const [remoteCameraOn, setRemoteCameraOn] = useState(false)
  const [switchingCamera, setSwitchingCamera] = useState(false)
  const [callNotice, setCallNotice] = useState<string | null>(null)
  const [speakerOn, setSpeakerOn] = useState(true)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [reconnecting, setReconnecting] = useState(false)
  const [endedMessage, setEndedMessage] = useState<string | null>(null)

  const phaseRef = useRef<CallPhase>('idle')
  const callIdRef = useRef<string | null>(null)
  const peerRef = useRef<CallPeer | null>(null)
  const kindRef = useRef<CallKind>('voice')
  const roleRef = useRef<'caller' | 'callee' | null>(null)
  const pcRef = useRef<RTCPeerConnection | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const callChannelRef = useRef<RealtimeChannel | null>(null)
  const channelReadyRef = useRef(false)
  const pendingSignalsRef = useRef<{ event: string; payload: SignalPayload }[]>([])
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([])
  const offerSentRef = useRef(false)
  const answeredAtRef = useRef<number | null>(null)
  const ringTimerRef = useRef<number | null>(null)
  const readyTimerRef = useRef<number | null>(null)
  const connectTimerRef = useRef<number | null>(null)
  const endedTimerRef = useRef<number | null>(null)
  const remoteAudioRef = useRef<HTMLAudioElement>(null)
  const videoSenderRef = useRef<RTCRtpSender | null>(null)
  const localCameraOnRef = useRef(false)
  const remoteCameraOnRef = useRef(false)
  const makingOfferRef = useRef(false)
  const switchingRef = useRef(false)
  const noticeTimerRef = useRef<number | null>(null)
  /** Incremented on every start/accept/finish; async continuations capture
   *  it and bail if it moved — a call cancelled while the mic/camera or
   *  the DB insert was still pending must never resurrect media. */
  const generationRef = useRef(0)

  const setPhaseBoth = useCallback((p: CallPhase) => {
    phaseRef.current = p
    setPhase(p)
    // A ringing call must not fight a song/voice note for the speaker.
    if (p === 'incoming' || p === 'outgoing') stopMusicPlayback()
  }, [])

  /** kind = video while either side's camera is on (once connected). */
  const syncKind = useCallback(() => {
    if (phaseRef.current === 'outgoing' || phaseRef.current === 'incoming') return
    const next: CallKind = localCameraOnRef.current || remoteCameraOnRef.current ? 'video' : 'voice'
    kindRef.current = next
    setKind(next)
  }, [])

  const showNotice = useCallback((message: string) => {
    setCallNotice(message)
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setCallNotice(null), 4000)
  }, [])

  const cleanupMedia = useCallback(() => {
    ringtone.stop()
    if (ringTimerRef.current !== null) {
      window.clearTimeout(ringTimerRef.current)
      ringTimerRef.current = null
    }
    if (readyTimerRef.current !== null) {
      window.clearInterval(readyTimerRef.current)
      readyTimerRef.current = null
    }
    if (connectTimerRef.current !== null) {
      window.clearTimeout(connectTimerRef.current)
      connectTimerRef.current = null
    }
    localStreamRef.current?.getTracks().forEach((t) => t.stop())
    localStreamRef.current = null
    setLocalStream(null)
    setRemoteStream(null)
    pcRef.current?.close()
    pcRef.current = null
    videoSenderRef.current = null
    localCameraOnRef.current = false
    remoteCameraOnRef.current = false
    makingOfferRef.current = false
    switchingRef.current = false
    setRemoteCameraOn(false)
    setSwitchingCamera(false)
    setCallNotice(null)
    if (callChannelRef.current) {
      void supabase.removeChannel(callChannelRef.current)
      callChannelRef.current = null
    }
    channelReadyRef.current = false
    pendingSignalsRef.current = []
    pendingIceRef.current = []
    offerSentRef.current = false
    answeredAtRef.current = null
  }, [])

  /** Tear the call down and show a brief end message (or go straight idle). */
  const finish = useCallback((message: string | null) => {
    generationRef.current += 1
    cleanupMedia()
    callIdRef.current = null
    roleRef.current = null
    setMuted(false)
    setCameraOff(false)
    setReconnecting(false)
    setElapsedSec(0)
    if (message) {
      setEndedMessage(message)
      setPhaseBoth('ended')
      if (endedTimerRef.current !== null) window.clearTimeout(endedTimerRef.current)
      endedTimerRef.current = window.setTimeout(() => {
        setPhaseBoth('idle')
        setPeer(null)
        peerRef.current = null
        setEndedMessage(null)
      }, 2600)
    } else {
      setPhaseBoth('idle')
      setPeer(null)
      peerRef.current = null
    }
  }, [cleanupMedia, setPhaseBoth])

  const signal = useCallback((event: string, payload: SignalPayload) => {
    const channel = callChannelRef.current
    if (!channel || !channelReadyRef.current) {
      pendingSignalsRef.current.push({ event, payload })
      return
    }
    void channel.send({ type: 'broadcast', event, payload })
  }, [])

  const flushIce = useCallback(async () => {
    const pc = pcRef.current
    if (!pc || !pc.remoteDescription) return
    const queued = pendingIceRef.current
    pendingIceRef.current = []
    for (const candidate of queued) {
      try { await pc.addIceCandidate(candidate) } catch { /* stale candidate */ }
    }
  }, [])

  const createPeerConnection = useCallback((stream: MediaStream) => {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    pcRef.current = pc
    stream.getTracks().forEach((track) => {
      const sender = pc.addTrack(track, stream)
      if (track.kind === 'video') videoSenderRef.current = sender
    })
    pc.ontrack = (event) => {
      const track = event.track
      if (track.kind === 'video') {
        const updateRemoteCamera = () => {
          const on = track.readyState === 'live' && !track.muted
          remoteCameraOnRef.current = on
          setRemoteCameraOn(on)
          syncKind()
        }
        track.onunmute = updateRemoteCamera
        track.onmute = updateRemoteCamera
        track.onended = updateRemoteCamera
        updateRemoteCamera()
      }
      setRemoteStream((prev) => {
        const tracks = (prev?.getTracks() ?? []).filter(
          (t) => t.id !== track.id && t.readyState === 'live',
        )
        return new MediaStream([...tracks, track])
      })
    }
    pc.onicecandidate = (event) => {
      if (event.candidate && callIdRef.current) {
        signal('ice', { callId: callIdRef.current, candidate: event.candidate.toJSON() })
      }
    }
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState
      if (state === 'connected') {
        setReconnecting(false)
        if (!answeredAtRef.current) answeredAtRef.current = Date.now()
        if (phaseRef.current === 'connecting' || phaseRef.current === 'outgoing') {
          ringtone.stop()
          setPhaseBoth('in-call')
        }
      } else if (state === 'disconnected') {
        setReconnecting(true)
      } else if (state === 'failed') {
        const id = callIdRef.current
        if (id && (phaseRef.current === 'in-call' || phaseRef.current === 'connecting')) {
          void updateCallRow(id, {
            status: 'failed' as CallStatus,
            ended_at: new Date().toISOString(),
            duration_sec: answeredAtRef.current
              ? Math.round((Date.now() - answeredAtRef.current) / 1000) : 0,
          })
        }
        finish('Call could not connect. Check both connections and try again.')
      }
    }
    return pc
  }, [finish, setPhaseBoth, signal, syncKind])

  /** Send an offer (initial connect or renegotiation for added video). */
  const negotiate = useCallback(async () => {
    const pc = pcRef.current
    const callId = callIdRef.current
    if (!pc || !callId || makingOfferRef.current) return
    try {
      makingOfferRef.current = true
      const gen = generationRef.current
      await pc.setLocalDescription(await pc.createOffer())
      if (gen !== generationRef.current || pcRef.current !== pc) return
      if (pc.localDescription) signal('offer', { callId, sdp: pc.localDescription.toJSON() })
    } catch {
      /* signalingState race — the peer's next signal resyncs */
    } finally {
      makingOfferRef.current = false
    }
  }, [signal])

  const joinCallChannel = useCallback((callId: string) => {
    const channel = supabase.channel(`call-${callId}`, {
      config: { broadcast: { self: false } },
    })
    callChannelRef.current = channel
    channel
      .on('broadcast', { event: 'ready' }, async ({ payload }) => {
        const p = payload as SignalPayload
        if (p.callId !== callIdRef.current || roleRef.current !== 'caller') return
        const pc = pcRef.current
        if (!pc) return
        ringtone.stop()
        setPhaseBoth('connecting')
        if (connectTimerRef.current !== null) window.clearTimeout(connectTimerRef.current)
        connectTimerRef.current = window.setTimeout(() => {
          if (phaseRef.current !== 'connecting' || callIdRef.current !== callId) return
          void updateCallRow(callId, { status: 'failed', ended_at: new Date().toISOString() })
          finish('Call could not connect. Check both connections and try again.')
        }, 30_000)
        offerSentRef.current = true
        await negotiate()
      })
      .on('broadcast', { event: 'offer' }, async ({ payload }) => {
        const p = payload as SignalPayload
        if (p.callId !== callIdRef.current || !p.sdp) return
        const pc = pcRef.current
        if (!pc) return
        if (readyTimerRef.current !== null) {
          window.clearInterval(readyTimerRef.current)
          readyTimerRef.current = null
        }
        // Perfect negotiation: callee is polite and rolls back on glare
        // (both sides switching to video at once); caller ignores.
        const polite = roleRef.current === 'callee'
        const collision = makingOfferRef.current || pc.signalingState !== 'stable'
        if (collision && !polite) return
        try {
          if (collision) await pc.setLocalDescription({ type: 'rollback' })
          await pc.setRemoteDescription(p.sdp)
          await flushIce()
          await pc.setLocalDescription(await pc.createAnswer())
          if (pc.localDescription) signal('answer', { callId, sdp: pc.localDescription.toJSON() })
        } catch {
          if (phaseRef.current === 'connecting') finish('Call could not connect. Please try again.')
        }
      })
      .on('broadcast', { event: 'answer' }, async ({ payload }) => {
        const p = payload as SignalPayload
        if (p.callId !== callIdRef.current || !p.sdp) return
        const pc = pcRef.current
        if (!pc || pc.signalingState !== 'have-local-offer') return
        if (readyTimerRef.current !== null) {
          window.clearInterval(readyTimerRef.current)
          readyTimerRef.current = null
        }
        try {
          await pc.setRemoteDescription(p.sdp)
          await flushIce()
        } catch {
          if (phaseRef.current === 'connecting') finish('Call could not connect. Please try again.')
        }
      })
      .on('broadcast', { event: 'camera' }, ({ payload }) => {
        const p = payload as SignalPayload
        if (p.callId !== callIdRef.current || typeof p.cameraOn !== 'boolean') return
        remoteCameraOnRef.current = p.cameraOn
        setRemoteCameraOn(p.cameraOn)
        syncKind()
      })
      .on('broadcast', { event: 'ice' }, async ({ payload }) => {
        const p = payload as SignalPayload
        if (p.callId !== callIdRef.current || !p.candidate) return
        const pc = pcRef.current
        if (!pc || !pc.remoteDescription) {
          pendingIceRef.current.push(p.candidate)
          return
        }
        try { await pc.addIceCandidate(p.candidate) } catch { /* stale candidate */ }
      })
      .on('broadcast', { event: 'hangup' }, ({ payload }) => {
        const p = payload as SignalPayload
        if (p.callId !== callIdRef.current) return
        finish(phaseRef.current === 'in-call' ? 'Call ended' : 'Call cancelled')
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          channelReadyRef.current = true
          const queued = pendingSignalsRef.current
          pendingSignalsRef.current = []
          for (const s of queued) void channel.send({ type: 'broadcast', event: s.event, payload: s.payload })
        }
      })
  }, [finish, flushIce, negotiate, setPhaseBoth, signal, syncKind])

  const startCall = useCallback(async (target: CallPeer, callKind: CallKind) => {
    if (!user || (phaseRef.current !== 'idle' && phaseRef.current !== 'ended')) return
    if (!profile) {
      peerRef.current = target
      setPeer(target)
      finish('Your profile is still loading — try the call again in a moment.')
      return
    }
    if (target.id === user.id) return
    peerRef.current = target
    setPeer(target)
    kindRef.current = callKind
    setKind(callKind)
    roleRef.current = 'caller'
    setPhaseBoth('outgoing')
    const gen = ++generationRef.current

    let stream: MediaStream
    try {
      stream = await getCallMedia(callKind)
    } catch (err) {
      if (gen === generationRef.current) finish(mediaErrorMessage(err, callKind))
      return
    }
    if (gen !== generationRef.current) { stream.getTracks().forEach((t) => t.stop()); return }
    localStreamRef.current = stream
    setLocalStream(stream)
    localCameraOnRef.current = callKind === 'video'
    setCameraOff(callKind !== 'video')

    const { data, error } = await supabase
      .from('calls')
      .insert({ caller_id: user.id, callee_id: target.id, kind: callKind, status: 'ringing' })
      .select('id')
      .single()
    if (gen !== generationRef.current) {
      stream.getTracks().forEach((t) => t.stop())
      if (data) {
        void updateCallRow((data as { id: string }).id, { status: 'cancelled', ended_at: new Date().toISOString() })
        void sendToUser(target.id, 'cancel', { callId: (data as { id: string }).id })
      }
      return
    }
    if (error || !data) {
      finish(error?.message?.includes('blocked')
        ? 'You cannot call this person.'
        : 'Call could not start. Please try again.')
      return
    }
    const callId = (data as { id: string }).id
    callIdRef.current = callId
    createPeerConnection(stream)
    joinCallChannel(callId)
    ringtone.start('outgoing')
    void sendToUser(target.id, 'invite', {
      callId,
      kind: callKind,
      from: {
        id: profile.id,
        username: profile.username,
        display_name: profile.display_name,
        avatar_url: profile.avatar_url,
      },
    })
    ringTimerRef.current = window.setTimeout(() => {
      if (phaseRef.current !== 'outgoing' || callIdRef.current !== callId) return
      void updateCallRow(callId, { status: 'missed', ended_at: new Date().toISOString() })
      void sendToUser(target.id, 'cancel', { callId })
      finish('No answer')
    }, RING_TIMEOUT_MS)
  }, [createPeerConnection, finish, joinCallChannel, profile, setPhaseBoth, user])

  const acceptCall = useCallback(async () => {
    const callId = callIdRef.current
    if (!callId || phaseRef.current !== 'incoming') return
    setPhaseBoth('connecting')
    ringtone.stop()
    const gen = ++generationRef.current
    let stream: MediaStream
    try {
      stream = await getCallMedia(kindRef.current)
    } catch (err) {
      if (gen !== generationRef.current) return
      void updateCallRow(callId, { status: 'declined', ended_at: new Date().toISOString() })
      if (peerRef.current) void sendToUser(peerRef.current.id, 'decline', { callId })
      finish(mediaErrorMessage(err, kindRef.current))
      return
    }
    if (gen !== generationRef.current || callIdRef.current !== callId) {
      stream.getTracks().forEach((t) => t.stop()); return
    }
    localStreamRef.current = stream
    setLocalStream(stream)
    localCameraOnRef.current = kindRef.current === 'video'
    setCameraOff(kindRef.current !== 'video')
    createPeerConnection(stream)
    joinCallChannel(callId)
    answeredAtRef.current = Date.now()
    void updateCallRow(callId, { status: 'accepted', answered_at: new Date().toISOString() })
    signal('ready', { callId })
    // Re-send "ready" until the offer lands, in case the first one raced
    // the caller's channel subscription.
    readyTimerRef.current = window.setInterval(() => {
      if (phaseRef.current === 'connecting' && !pcRef.current?.remoteDescription) {
        signal('ready', { callId })
      }
    }, 2000)
    connectTimerRef.current = window.setTimeout(() => {
      if (phaseRef.current !== 'connecting' || callIdRef.current !== callId) return
      void updateCallRow(callId, { status: 'failed', ended_at: new Date().toISOString() })
      finish('Call could not connect. Check both connections and try again.')
    }, 30_000)
  }, [createPeerConnection, finish, joinCallChannel, setPhaseBoth, signal])

  const declineCall = useCallback(() => {
    const callId = callIdRef.current
    if (!callId) return
    void updateCallRow(callId, { status: 'declined', ended_at: new Date().toISOString() })
    if (peerRef.current) void sendToUser(peerRef.current.id, 'decline', { callId })
    finish(null)
  }, [finish])

  const endCall = useCallback(() => {
    const callId = callIdRef.current
    const currentPhase = phaseRef.current
    if (!callId) { finish(null); return }
    if (currentPhase === 'incoming') { declineCall(); return }
    const duration = answeredAtRef.current
      ? Math.round((Date.now() - answeredAtRef.current) / 1000) : 0
    void updateCallRow(callId, {
      status: currentPhase === 'outgoing' ? 'cancelled' : 'ended',
      ended_at: new Date().toISOString(),
      duration_sec: duration,
    })
    signal('hangup', { callId })
    if (peerRef.current) {
      void sendToUser(peerRef.current.id, currentPhase === 'outgoing' ? 'cancel' : 'hangup', { callId })
    }
    finish(currentPhase === 'in-call' ? 'Call ended' : null)
  }, [declineCall, finish, signal])

  const toggleMute = useCallback(() => {
    const track = localStreamRef.current?.getAudioTracks()[0]
    if (!track) return
    track.enabled = !track.enabled
    setMuted(!track.enabled)
  }, [])

  /**
   * Camera on/off = voice<->video switch for own side.
   * OFF: replaceTrack(null) + stop the track (camera light really goes
   * out; peer's video track mutes). ON: acquire a FRESH camera track —
   * re-enabling the old one is what left the black preview — and
   * replaceTrack it in; if this call started as voice (no video sender
   * yet) addTrack + renegotiate so the peer receives the new m-line.
   */
  const setCamera = useCallback(async (on: boolean) => {
    const pc = pcRef.current
    const stream = localStreamRef.current
    const callId = callIdRef.current
    if (!pc || !stream || !callId || switchingRef.current) return
    if (on === localCameraOnRef.current) return
    const gen = generationRef.current
    switchingRef.current = true
    setSwitchingCamera(true)
    try {
      const audioTracks = stream.getAudioTracks()
      if (on) {
        const track = await getCameraTrack()
        if (gen !== generationRef.current || callIdRef.current !== callId || pcRef.current !== pc) { track.stop(); return }
        if (videoSenderRef.current) {
          await videoSenderRef.current.replaceTrack(track)
        } else {
          videoSenderRef.current = pc.addTrack(track, stream)
          await negotiate()
        }
        if (gen !== generationRef.current) { track.stop(); return }
        const next = new MediaStream([...audioTracks, track])
        localStreamRef.current = next
        setLocalStream(next)
        localCameraOnRef.current = true
        setCameraOff(false)
      } else {
        stream.getVideoTracks().forEach((t) => t.stop())
        if (videoSenderRef.current) {
          try { await videoSenderRef.current.replaceTrack(null) } catch { /* sender gone */ }
        }
        const next = new MediaStream(audioTracks)
        localStreamRef.current = next
        setLocalStream(next)
        localCameraOnRef.current = false
        setCameraOff(true)
      }
      syncKind()
      signal('camera', { callId, cameraOn: on })
    } catch (err) {
      showNotice(mediaErrorMessage(err, 'video'))
    } finally {
      switchingRef.current = false
      setSwitchingCamera(false)
    }
  }, [negotiate, showNotice, signal, syncKind])

  const toggleCamera = useCallback(() => {
    void setCamera(!localCameraOnRef.current)
  }, [setCamera])

  const switchCallKind = toggleCamera

  const toggleSpeaker = useCallback(() => {
    setSpeakerOn((prev) => {
      const next = !prev
      const el = remoteAudioRef.current as (HTMLAudioElement & {
        setSinkId?: (id: string) => Promise<void>
      }) | null
      // Best effort: most mobile browsers route call audio themselves
      // and ignore sink selection; the toggle still reflects intent.
      if (el?.setSinkId) void el.setSinkId(next ? '' : 'default').catch(() => undefined)
      return next
    })
  }, [])

  // In-call timer.
  useEffect(() => {
    if (phase !== 'in-call') return
    const timer = window.setInterval(() => {
      if (answeredAtRef.current) {
        setElapsedSec(Math.round((Date.now() - answeredAtRef.current) / 1000))
      }
    }, 500)
    return () => window.clearInterval(timer)
  }, [phase])

  // Incoming-call listeners: inbox broadcast (fast path) + calls-table
  // changes (fallback if the broadcast was missed, multi-tab sync, and
  // status updates like decline/end when a signal is lost).
  useEffect(() => {
    if (!user) return
    const myId = user.id

    const onInvite = (payload: SignalPayload) => {
      if (!payload.callId || !payload.from) return
      if (callIdRef.current === payload.callId) return
      if (phaseRef.current !== 'idle' && phaseRef.current !== 'ended') {
        // Already in a 1-to-1 call — auto-decline as busy. (Groups are chat only.)
        void updateCallRow(payload.callId, { status: 'busy', ended_at: new Date().toISOString() })
        void sendToUser(payload.from.id, 'busy', { callId: payload.callId })
        return
      }
      callIdRef.current = payload.callId
      peerRef.current = payload.from
      setPeer(payload.from)
      kindRef.current = payload.kind ?? 'voice'
      setKind(payload.kind ?? 'voice')
      roleRef.current = 'callee'
      setCameraOff((payload.kind ?? 'voice') !== 'video')
      setPhaseBoth('incoming')
      ringtone.start('incoming')
      ringTimerRef.current = window.setTimeout(() => {
        if (phaseRef.current !== 'incoming' || callIdRef.current !== payload.callId) return
        void updateCallRow(payload.callId, { status: 'missed', ended_at: new Date().toISOString() })
        finish('Missed call')
      }, RING_TIMEOUT_MS)
    }

    const inbox = supabase.channel(`calls-inbox-${myId}`, {
      config: { broadcast: { self: false } },
    })
    inbox
      .on('broadcast', { event: 'invite' }, ({ payload }) => onInvite(payload as SignalPayload))
      .on('broadcast', { event: 'decline' }, ({ payload }) => {
        const p = payload as SignalPayload
        if (p.callId === callIdRef.current) finish('Call declined')
      })
      .on('broadcast', { event: 'busy' }, ({ payload }) => {
        const p = payload as SignalPayload
        if (p.callId === callIdRef.current) finish('Busy — they are on another call')
      })
      .on('broadcast', { event: 'cancel' }, ({ payload }) => {
        const p = payload as SignalPayload
        if (p.callId === callIdRef.current && phaseRef.current === 'incoming') finish('Missed call')
      })
      .on('broadcast', { event: 'hangup' }, ({ payload }) => {
        const p = payload as SignalPayload
        if (p.callId === callIdRef.current && phaseRef.current !== 'idle') finish('Call ended')
      })
      .subscribe()

    const dbChannel = supabase
      .channel(`calls-db-${myId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'calls', filter: `callee_id=eq.${myId}` },
        async ({ new: row }) => {
          const call = row as CallRow
          if (call.status !== 'ringing') return
          if (Date.now() - new Date(call.created_at).getTime() > RING_TIMEOUT_MS) return
          if (callIdRef.current === call.id) return
          const { data } = await supabase
            .from('profiles')
            .select('id, username, display_name, avatar_url')
            .eq('id', call.caller_id)
            .single()
          if (!data) return
          onInvite({ callId: call.id, kind: call.kind, from: data as CallPeer })
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'calls', filter: `callee_id=eq.${myId}` },
        ({ new: row }) => {
          const call = row as CallRow
          if (call.id !== callIdRef.current) return
          // Answered/declined in another tab, or the caller gave up.
          if (phaseRef.current === 'incoming' && call.status !== 'ringing') {
            finish(call.status === 'missed' || call.status === 'cancelled' ? 'Missed call' : null)
          } else if (phaseRef.current === 'in-call' && call.status === 'ended') {
            finish('Call ended')
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'calls', filter: `caller_id=eq.${myId}` },
        ({ new: row }) => {
          const call = row as CallRow
          if (call.id !== callIdRef.current) return
          if (phaseRef.current === 'outgoing' && call.status === 'declined') finish('Call declined')
          else if (phaseRef.current === 'outgoing' && call.status === 'busy') finish('Busy — they are on another call')
          else if (phaseRef.current === 'in-call' && call.status === 'ended') finish('Call ended')
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(inbox)
      void supabase.removeChannel(dbChannel)
    }
  }, [finish, setPhaseBoth, user])

  // Signing out mid-call ends it cleanly for the other side.
  useEffect(() => {
    if (!user && phaseRef.current !== 'idle') finish(null)
  }, [finish, user])

  return (
    <CallContext.Provider
      value={{
        phase, peer, kind, localStream, remoteStream, muted, cameraOff,
        remoteCameraOn, switchingCamera, callNotice,
        speakerOn, elapsedSec, reconnecting, endedMessage,
        startCall, acceptCall, declineCall, endCall,
        toggleMute, toggleCamera, switchCallKind, toggleSpeaker, remoteAudioRef,
      }}
    >
      {children}
    </CallContext.Provider>
  )
}
