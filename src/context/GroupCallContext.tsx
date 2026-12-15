import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode,
} from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { useAuth } from './AuthContext'
import {
  ICE_SERVERS, RING_TIMEOUT_MS, getCallMedia, getCameraTrack, mediaErrorMessage, ringtone,
  type CallKind, type CallPeer,
} from '../lib/calls'

/**
 * Rifav small group calling (2–5 people), mesh WebRTC.
 * Every participant connects directly to every other participant, so
 * media never touches Rifav storage and cost stays zero; the mesh is
 * why the cap is 5 (each phone uploads its stream to 4 others).
 * Signaling rides one Supabase broadcast channel per room
 * (`group-call-<id>`); invites ring through each member's existing
 * `calls-inbox-<userId>` channel plus the DB push trigger.
 * Join protocol: the newcomer broadcasts `hello`; everyone already in
 * the room creates a peer connection and offers to the newcomer, who
 * answers — deterministic, so no offer collisions.
 */
export const MAX_GROUP_CALL = 5

export type GroupCallPhase = 'idle' | 'incoming' | 'joining' | 'in-call' | 'ended'

export interface GroupParticipant {
  peer: CallPeer
  stream: MediaStream | null
  connected: boolean
  cameraOn: boolean
}

interface GroupSignal {
  roomId: string
  from?: CallPeer
  to?: string
  kind?: CallKind
  title?: string
  host?: CallPeer
  sdp?: RTCSessionDescriptionInit
  candidate?: RTCIceCandidateInit
  cameraOn?: boolean
}

interface GroupCallState {
  phase: GroupCallPhase
  title: string
  kind: CallKind
  host: CallPeer | null
  participants: GroupParticipant[]
  localStream: MediaStream | null
  muted: boolean
  cameraOff: boolean
  switchingCamera: boolean
  callNotice: string | null
  elapsedSec: number
  endedMessage: string | null
  startGroupCall: (opts: {
    conversationId: string | null
    title: string
    members: CallPeer[]
    kind: CallKind
  }) => Promise<void>
  acceptGroupCall: () => Promise<void>
  declineGroupCall: () => void
  leaveGroupCall: () => void
  toggleMute: () => void
  toggleCamera: () => void
}

const GroupCallContext = createContext<GroupCallState | null>(null)

export function useGroupCall(): GroupCallState {
  const ctx = useContext(GroupCallContext)
  if (!ctx) throw new Error('useGroupCall must be used inside GroupCallProvider')
  return ctx
}

async function sendToUser(userId: string, event: string, payload: GroupSignal) {
  const channel = supabase.channel(`calls-inbox-${userId}`, {
    config: { broadcast: { self: false } },
  })
  try {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 4000)
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') { window.clearTimeout(timer); resolve() }
      })
    })
    await channel.send({ type: 'broadcast', event, payload })
  } catch { /* DB row + push are the fallback */ } finally {
    void supabase.removeChannel(channel)
  }
}

export function GroupCallProvider({ children }: { children: ReactNode }) {
  const { user, profile } = useAuth()
  const [phase, setPhase] = useState<GroupCallPhase>('idle')
  const [title, setTitle] = useState('Group call')
  const [kind, setKind] = useState<CallKind>('video')
  const [host, setHost] = useState<CallPeer | null>(null)
  const [participants, setParticipants] = useState<GroupParticipant[]>([])
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [muted, setMuted] = useState(false)
  const [cameraOff, setCameraOff] = useState(false)
  const [switchingCamera, setSwitchingCamera] = useState(false)
  const [callNotice, setCallNotice] = useState<string | null>(null)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [endedMessage, setEndedMessage] = useState<string | null>(null)

  const phaseRef = useRef<GroupCallPhase>('idle')
  const roomIdRef = useRef<string | null>(null)
  const kindRef = useRef<CallKind>('video')
  const localStreamRef = useRef<MediaStream | null>(null)
  const channelRef = useRef<RealtimeChannel | null>(null)
  const channelReadyRef = useRef(false)
  const queuedRef = useRef<{ event: string; payload: GroupSignal }[]>([])
  const pcsRef = useRef(new Map<string, RTCPeerConnection>())
  const peersRef = useRef(new Map<string, CallPeer>())
  const pendingIceRef = useRef(new Map<string, RTCIceCandidateInit[]>())
  const joinedAtRef = useRef<number | null>(null)
  const ringTimerRef = useRef<number | null>(null)
  const endedTimerRef = useRef<number | null>(null)
  const helloTimerRef = useRef<number | null>(null)
  const videoSendersRef = useRef(new Map<string, RTCRtpSender>())
  const makingOfferRef = useRef(new Set<string>())
  const localCameraOnRef = useRef(false)
  const switchingRef = useRef(false)
  const noticeTimerRef = useRef<number | null>(null)
  /** Generation token: bumped on start/accept/finish so a call cancelled
   *  while media/DB work is pending cannot resurrect mic/camera. */
  const generationRef = useRef(0)

  const setPhaseBoth = useCallback((p: GroupCallPhase) => {
    phaseRef.current = p
    setPhase(p)
  }, [])

  const me = useCallback((): CallPeer | null => (profile ? {
    id: profile.id, username: profile.username,
    display_name: profile.display_name, avatar_url: profile.avatar_url,
  } : null), [profile])

  const syncParticipants = useCallback(() => {
    setParticipants((prev) => {
      const byId = new Map(prev.map((p) => [p.peer.id, p]))
      return [...peersRef.current.values()].map((peer) => byId.get(peer.id) ?? {
        peer, stream: null, connected: false, cameraOn: false,
      })
    })
  }, [])

  const cleanup = useCallback(() => {
    ringtone.stop()
    if (ringTimerRef.current !== null) { window.clearTimeout(ringTimerRef.current); ringTimerRef.current = null }
    if (helloTimerRef.current !== null) { window.clearInterval(helloTimerRef.current); helloTimerRef.current = null }
    localStreamRef.current?.getTracks().forEach((t) => t.stop())
    localStreamRef.current = null
    setLocalStream(null)
    pcsRef.current.forEach((pc) => pc.close())
    pcsRef.current.clear()
    videoSendersRef.current.clear()
    makingOfferRef.current.clear()
    localCameraOnRef.current = false
    switchingRef.current = false
    setSwitchingCamera(false)
    setCallNotice(null)
    peersRef.current.clear()
    pendingIceRef.current.clear()
    setParticipants([])
    if (channelRef.current) { void supabase.removeChannel(channelRef.current); channelRef.current = null }
    channelReadyRef.current = false
    queuedRef.current = []
    joinedAtRef.current = null
  }, [])

  const finish = useCallback((message: string | null) => {
    generationRef.current += 1
    cleanup()
    roomIdRef.current = null
    setMuted(false)
    setCameraOff(false)
    setElapsedSec(0)
    if (message) {
      setEndedMessage(message)
      setPhaseBoth('ended')
      if (endedTimerRef.current !== null) window.clearTimeout(endedTimerRef.current)
      endedTimerRef.current = window.setTimeout(() => {
        setPhaseBoth('idle'); setHost(null); setEndedMessage(null)
      }, 2600)
    } else {
      setPhaseBoth('idle'); setHost(null)
    }
  }, [cleanup, setPhaseBoth])

  const signal = useCallback((event: string, payload: GroupSignal) => {
    const channel = channelRef.current
    if (!channel || !channelReadyRef.current) { queuedRef.current.push({ event, payload }); return }
    void channel.send({ type: 'broadcast', event, payload })
  }, [])

  const showNotice = useCallback((message: string) => {
    setCallNotice(message)
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setCallNotice(null), 4000)
  }, [])

  /** kind = video while anyone's camera is on (once in the room). */
  const syncKind = useCallback((anyRemoteOn?: boolean) => {
    if (phaseRef.current !== 'in-call') return
    setParticipants((prev) => {
      const remoteOn = anyRemoteOn ?? prev.some((x) => x.cameraOn)
      const next: CallKind = localCameraOnRef.current || remoteOn ? 'video' : 'voice'
      kindRef.current = next
      setKind(next)
      return prev
    })
  }, [])

  const negotiate = useCallback(async (peerId: string) => {
    const pc = pcsRef.current.get(peerId)
    const roomId = roomIdRef.current
    const myPeer = me()
    if (!pc || !roomId || !myPeer || makingOfferRef.current.has(peerId)) return
    try {
      makingOfferRef.current.add(peerId)
      await pc.setLocalDescription(await pc.createOffer())
      if (pc.localDescription) {
        signal('g-offer', { roomId, from: myPeer, to: peerId, sdp: pc.localDescription.toJSON() })
      }
    } catch { /* glare resyncs on next signal */ } finally {
      makingOfferRef.current.delete(peerId)
    }
  }, [me, signal])

  const flushIce = useCallback(async (peerId: string) => {
    const pc = pcsRef.current.get(peerId)
    if (!pc || !pc.remoteDescription) return
    const queued = pendingIceRef.current.get(peerId) ?? []
    pendingIceRef.current.delete(peerId)
    for (const c of queued) { try { await pc.addIceCandidate(c) } catch { /* stale */ } }
  }, [])

  const dropPeer = useCallback((peerId: string) => {
    pcsRef.current.get(peerId)?.close()
    pcsRef.current.delete(peerId)
    videoSendersRef.current.delete(peerId)
    makingOfferRef.current.delete(peerId)
    peersRef.current.delete(peerId)
    pendingIceRef.current.delete(peerId)
    setParticipants((prev) => prev.filter((p) => p.peer.id !== peerId))
  }, [])

  const createPc = useCallback((peer: CallPeer): RTCPeerConnection | null => {
    const stream = localStreamRef.current
    const roomId = roomIdRef.current
    const myPeer = me()
    if (!stream || !roomId || !myPeer) return null
    const existing = pcsRef.current.get(peer.id)
    if (existing) return existing
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    pcsRef.current.set(peer.id, pc)
    peersRef.current.set(peer.id, peer)
    syncParticipants()
    stream.getTracks().forEach((track) => {
      const sender = pc.addTrack(track, stream)
      if (track.kind === 'video') videoSendersRef.current.set(peer.id, sender)
    })
    pc.ontrack = (event) => {
      const track = event.track
      const apply = () => setParticipants((prev) => prev.map((p) => {
        if (p.peer.id !== peer.id) return p
        const tracks = (p.stream?.getTracks() ?? []).filter(
          (t) => t.id !== track.id && t.readyState === 'live',
        )
        return {
          ...p,
          stream: new MediaStream([...tracks, track]),
          cameraOn: track.kind === 'video'
            ? track.readyState === 'live' && !track.muted : p.cameraOn,
        }
      }))
      if (track.kind === 'video') {
        track.onunmute = () => { apply(); syncKind(true) }
        track.onmute = apply
        track.onended = apply
      }
      apply()
    }
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        signal('g-ice', { roomId, from: myPeer, to: peer.id, candidate: event.candidate.toJSON() })
      }
    }
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState
      setParticipants((prev) => prev.map((p) => (
        p.peer.id === peer.id ? { ...p, connected: state === 'connected' } : p
      )))
      if (state === 'failed' || state === 'closed') dropPeer(peer.id)
    }
    return pc
  }, [dropPeer, me, signal, syncKind, syncParticipants])

  const joinRoom = useCallback((roomId: string) => {
    const channel = supabase.channel(`group-call-${roomId}`, {
      config: { broadcast: { self: false } },
    })
    channelRef.current = channel
    channel
      .on('broadcast', { event: 'g-hello' }, async ({ payload }) => {
        const p = payload as GroupSignal
        if (p.roomId !== roomIdRef.current || !p.from || p.from.id === user?.id) return
        if (peersRef.current.size + 1 >= MAX_GROUP_CALL && !peersRef.current.has(p.from.id)) {
          const myPeer = me()
          if (myPeer) signal('g-full', { roomId, from: myPeer, to: p.from.id })
          return
        }
        const pc = createPc(p.from)
        if (!pc) return
        await negotiate(p.from.id)
      })
      .on('broadcast', { event: 'g-offer' }, async ({ payload }) => {
        const p = payload as GroupSignal
        if (p.roomId !== roomIdRef.current || !p.from || p.to !== user?.id || !p.sdp) return
        const pc = createPc(p.from)
        const myPeer = me()
        if (!pc || !myPeer || !user) return
        const polite = user.id < p.from.id
        const collision = makingOfferRef.current.has(p.from.id) || pc.signalingState !== 'stable'
        if (collision && !polite) return
        try {
          if (collision) await pc.setLocalDescription({ type: 'rollback' })
          await pc.setRemoteDescription(p.sdp)
          await flushIce(p.from.id)
          await pc.setLocalDescription(await pc.createAnswer())
          if (pc.localDescription) {
            signal('g-answer', { roomId, from: myPeer, to: p.from.id, sdp: pc.localDescription.toJSON() })
          }
        } catch { /* ignore stale offer */ }
      })
      .on('broadcast', { event: 'g-answer' }, async ({ payload }) => {
        const p = payload as GroupSignal
        if (p.roomId !== roomIdRef.current || !p.from || p.to !== user?.id || !p.sdp) return
        const pc = pcsRef.current.get(p.from.id)
        if (!pc || pc.signalingState !== 'have-local-offer') return
        try {
          await pc.setRemoteDescription(p.sdp)
          await flushIce(p.from.id)
        } catch { /* ignore */ }
      })
      .on('broadcast', { event: 'g-ice' }, async ({ payload }) => {
        const p = payload as GroupSignal
        if (p.roomId !== roomIdRef.current || !p.from || p.to !== user?.id || !p.candidate) return
        const pc = pcsRef.current.get(p.from.id)
        if (!pc || !pc.remoteDescription) {
          const list = pendingIceRef.current.get(p.from.id) ?? []
          list.push(p.candidate)
          pendingIceRef.current.set(p.from.id, list)
          return
        }
        try { await pc.addIceCandidate(p.candidate) } catch { /* stale */ }
      })
      .on('broadcast', { event: 'g-camera' }, ({ payload }) => {
        const p = payload as GroupSignal
        if (p.roomId !== roomIdRef.current || !p.from || typeof p.cameraOn !== 'boolean') return
        setParticipants((prev) => prev.map((x) => (
          x.peer.id === p.from!.id ? { ...x, cameraOn: p.cameraOn! } : x
        )))
        if (p.cameraOn) syncKind(true)
        else window.setTimeout(() => syncKind(), 50)
      })
      .on('broadcast', { event: 'g-leave' }, ({ payload }) => {
        const p = payload as GroupSignal
        if (p.roomId !== roomIdRef.current || !p.from) return
        dropPeer(p.from.id)
      })
      .on('broadcast', { event: 'g-full' }, ({ payload }) => {
        const p = payload as GroupSignal
        if (p.roomId !== roomIdRef.current || p.to !== user?.id) return
        if (peersRef.current.size === 0) finish('This group call is full (5 people).')
      })
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return
        channelReadyRef.current = true
        const queued = queuedRef.current
        queuedRef.current = []
        for (const s of queued) void channel.send({ type: 'broadcast', event: s.event, payload: s.payload })
        const myPeer = me()
        if (myPeer) {
          signal('g-hello', { roomId, from: myPeer })
          // Re-hello a few times so late subscribers still offer to us.
          let count = 0
          helloTimerRef.current = window.setInterval(() => {
            count += 1
            if (count > 4 || roomIdRef.current !== roomId) {
              if (helloTimerRef.current !== null) window.clearInterval(helloTimerRef.current)
              helloTimerRef.current = null
              return
            }
            signal('g-hello', { roomId, from: myPeer })
          }, 2500)
        }
      })
  }, [createPc, dropPeer, finish, flushIce, me, negotiate, signal, syncKind, user])

  const enterRoom = useCallback(async (roomId: string, callKind: CallKind, gen = generationRef.current): Promise<boolean> => {
    let stream: MediaStream
    try {
      stream = await getCallMedia(callKind)
    } catch (err) {
      if (gen === generationRef.current) finish(mediaErrorMessage(err, callKind))
      return false
    }
    if (gen !== generationRef.current) { stream.getTracks().forEach((t) => t.stop()); return false }
    localStreamRef.current = stream
    setLocalStream(stream)
    localCameraOnRef.current = callKind === 'video'
    setCameraOff(callKind !== 'video')
    roomIdRef.current = roomId
    joinedAtRef.current = Date.now()
    joinRoom(roomId)
    setPhaseBoth('in-call')
    return true
  }, [finish, joinRoom, setPhaseBoth])

  const startGroupCall = useCallback(async (opts: {
    conversationId: string | null
    title: string
    members: CallPeer[]
    kind: CallKind
  }) => {
    if (!user || !profile || (phaseRef.current !== 'idle' && phaseRef.current !== 'ended')) return
    // Hard cap: never ring more people than the room can hold (host + 4).
    const invitees = opts.members.filter((m) => m.id !== user.id).slice(0, MAX_GROUP_CALL - 1)
    if (invitees.length === 0) return
    setTitle(opts.title)
    kindRef.current = opts.kind
    setKind(opts.kind)
    const myPeer = me()
    setHost(myPeer)
    setPhaseBoth('joining')
    const gen = ++generationRef.current

    const { data, error } = await supabase
      .from('group_calls')
      .insert({
        conversation_id: opts.conversationId, host_id: user.id,
        title: opts.title, kind: opts.kind, status: 'active',
      })
      .select('id')
      .single()
    if (error || !data) {
      if (gen === generationRef.current) finish('Group call could not start. Please try again.')
      return
    }
    const roomId = (data as { id: string }).id
    if (gen !== generationRef.current) {
      void supabase.from('group_calls').update({ status: 'ended', ended_at: new Date().toISOString() }).eq('id', roomId)
      return
    }

    const rows = [
      { group_call_id: roomId, user_id: user.id, status: 'joined', joined_at: new Date().toISOString() },
      ...invitees.map((m) => ({ group_call_id: roomId, user_id: m.id, status: 'invited' })),
    ]
    const { error: partError } = await supabase.from('group_call_participants').insert(rows)
    if (partError) {
      if (gen === generationRef.current) finish('Group call could not start. Please try again.')
      return
    }
    if (gen !== generationRef.current) {
      void supabase.from('group_call_participants').update({ status: 'left', left_at: new Date().toISOString() }).eq('group_call_id', roomId).eq('user_id', user.id)
      void supabase.from('group_calls').update({ status: 'ended', ended_at: new Date().toISOString() }).eq('id', roomId)
      return
    }

    if (!(await enterRoom(roomId, opts.kind, gen))) return
    if (gen !== generationRef.current) return
    ringtone.start('outgoing')
    window.setTimeout(() => ringtone.stop(), RING_TIMEOUT_MS)
    for (const member of invitees) {
      void sendToUser(member.id, 'group-invite', {
        roomId, kind: opts.kind, title: opts.title, host: myPeer ?? undefined,
      })
    }
  }, [enterRoom, finish, me, profile, setPhaseBoth, user])

  const acceptGroupCall = useCallback(async () => {
    const roomId = roomIdRef.current
    if (!roomId || !user || phaseRef.current !== 'incoming') return
    ringtone.stop()
    setPhaseBoth('joining')
    const gen = ++generationRef.current
    // Cap check against the durable participant list.
    const { data: joined } = await supabase
      .from('group_call_participants')
      .select('user_id')
      .eq('group_call_id', roomId)
      .eq('status', 'joined')
    if (gen !== generationRef.current) return
    if (joined && joined.length >= MAX_GROUP_CALL) {
      finish('This group call is full (5 people).')
      return
    }
    await supabase.from('group_call_participants')
      .update({ status: 'joined', joined_at: new Date().toISOString() })
      .eq('group_call_id', roomId).eq('user_id', user.id)
    if (gen !== generationRef.current) {
      void supabase.from('group_call_participants').update({ status: 'left', left_at: new Date().toISOString() }).eq('group_call_id', roomId).eq('user_id', user.id)
      return
    }
    await enterRoom(roomId, kindRef.current, gen)
  }, [enterRoom, finish, setPhaseBoth, user])

  const declineGroupCall = useCallback(() => {
    const roomId = roomIdRef.current
    if (roomId && user) {
      void supabase.from('group_call_participants')
        .update({ status: 'declined' })
        .eq('group_call_id', roomId).eq('user_id', user.id)
    }
    finish(null)
  }, [finish, user])

  const leaveGroupCall = useCallback(() => {
    const roomId = roomIdRef.current
    if (phaseRef.current === 'incoming') { declineGroupCall(); return }
    const myPeer = me()
    if (roomId && myPeer) signal('g-leave', { roomId, from: myPeer })
    if (roomId && user) {
      void supabase.from('group_call_participants')
        .update({ status: 'left', left_at: new Date().toISOString() })
        .eq('group_call_id', roomId).eq('user_id', user.id)
      // Last one out closes the room record.
      void (async () => {
        const { data } = await supabase.from('group_call_participants')
          .select('user_id').eq('group_call_id', roomId).eq('status', 'joined')
        const others = (data ?? []).filter((r) => (r as { user_id: string }).user_id !== user.id)
        if (others.length === 0) {
          await supabase.from('group_calls')
            .update({ status: 'ended', ended_at: new Date().toISOString() })
            .eq('id', roomId)
        }
      })()
    }
    finish(phaseRef.current === 'joining' ? null : 'You left the call')
  }, [declineGroupCall, finish, me, signal, user])

  const toggleMute = useCallback(() => {
    const track = localStreamRef.current?.getAudioTracks()[0]
    if (!track) return
    track.enabled = !track.enabled
    setMuted(!track.enabled)
  }, [])

  /** Camera on/off across the mesh; fresh track + replaceTrack (black-
   *  preview fix), addTrack + renegotiate per peer when upgrading a
   *  voice group call to video. */
  const toggleCamera = useCallback(() => {
    void (async () => {
      const stream = localStreamRef.current
      const roomId = roomIdRef.current
      const myPeer = me()
      if (!stream || !roomId || switchingRef.current) return
      const on = !localCameraOnRef.current
      const gen = generationRef.current
      switchingRef.current = true
      setSwitchingCamera(true)
      try {
        const audioTracks = stream.getAudioTracks()
        if (on) {
          const track = await getCameraTrack()
          if (gen !== generationRef.current || roomIdRef.current !== roomId) { track.stop(); return }
          for (const [peerId, pc] of pcsRef.current) {
            const sender = videoSendersRef.current.get(peerId)
            if (sender) await sender.replaceTrack(track)
            else {
              videoSendersRef.current.set(peerId, pc.addTrack(track, stream))
              void negotiate(peerId)
            }
          }
          if (gen !== generationRef.current) { track.stop(); return }
          const next = new MediaStream([...audioTracks, track])
          localStreamRef.current = next
          setLocalStream(next)
          localCameraOnRef.current = true
          setCameraOff(false)
        } else {
          stream.getVideoTracks().forEach((t) => t.stop())
          for (const sender of videoSendersRef.current.values()) {
            try { await sender.replaceTrack(null) } catch { /* peer gone */ }
          }
          const next = new MediaStream(audioTracks)
          localStreamRef.current = next
          setLocalStream(next)
          localCameraOnRef.current = false
          setCameraOff(true)
        }
        if (myPeer) signal('g-camera', { roomId, from: myPeer, cameraOn: on })
        window.setTimeout(() => syncKind(), 50)
      } catch (err) {
        showNotice(mediaErrorMessage(err, 'video'))
      } finally {
        switchingRef.current = false
        setSwitchingCamera(false)
      }
    })()
  }, [me, negotiate, showNotice, signal, syncKind])

  useEffect(() => {
    if (phase !== 'in-call') return
    const timer = window.setInterval(() => {
      if (joinedAtRef.current) setElapsedSec(Math.round((Date.now() - joinedAtRef.current) / 1000))
    }, 500)
    return () => window.clearInterval(timer)
  }, [phase])

  // Stop ringback once the first person joins.
  useEffect(() => {
    if (phase === 'in-call' && participants.length > 0) ringtone.stop()
  }, [participants.length, phase])

  // Incoming group invites on the same inbox channel as 1-1 calls.
  useEffect(() => {
    if (!user) return
    const inbox = supabase.channel(`calls-inbox-${user.id}`, {
      config: { broadcast: { self: false } },
    })
    inbox
      .on('broadcast', { event: 'group-invite' }, ({ payload }) => {
        const p = payload as GroupSignal
        if (!p.roomId || roomIdRef.current === p.roomId) return
        if (phaseRef.current !== 'idle' && phaseRef.current !== 'ended') return
        roomIdRef.current = p.roomId
        kindRef.current = p.kind ?? 'video'
        setKind(p.kind ?? 'video')
        setTitle(p.title ?? 'Group call')
        setHost(p.host ?? null)
        setPhaseBoth('incoming')
        ringtone.start('incoming')
        ringTimerRef.current = window.setTimeout(() => {
          if (phaseRef.current !== 'incoming' || roomIdRef.current !== p.roomId) return
          void supabase.from('group_call_participants')
            .update({ status: 'missed' })
            .eq('group_call_id', p.roomId).eq('user_id', user.id)
          finish('Missed group call')
        }, RING_TIMEOUT_MS)
      })
      .subscribe()
    return () => { void supabase.removeChannel(inbox) }
  }, [finish, setPhaseBoth, user])

  useEffect(() => {
    if (!user && phaseRef.current !== 'idle') finish(null)
  }, [finish, user])

  return (
    <GroupCallContext.Provider value={{
      phase, title, kind, host, participants, localStream, muted, cameraOff,
      switchingCamera, callNotice,
      elapsedSec, endedMessage, startGroupCall, acceptGroupCall,
      declineGroupCall, leaveGroupCall, toggleMute, toggleCamera,
    }}>
      {children}
    </GroupCallContext.Provider>
  )
}
