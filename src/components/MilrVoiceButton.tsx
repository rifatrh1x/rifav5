import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Mic, Square, X } from 'lucide-react'
import { commandLang, destinationFromText, parseMilrCommand } from '../lib/milrCommands'
import {
  adjustAutoScrollSpeed, getAutoScrollState, isAutoScrolling,
  prefersReducedMotion, requestAutoScroll, stopAutoScroll,
  subscribeAutoScroll, type AutoScrollState,
} from '../lib/autoScroll'
import { speakText, startVoiceRecognition, type VoiceSession } from '../lib/voice'
import { useAuth } from '../context/AuthContext'

/**
 * Floating Milr voice button (Rifat approved 2026-12-14): on every main
 * page (not /milr itself, not auth/legal) a small orange mic sits above
 * the mobile nav. Tap, speak Bengali/English, and the transcript goes
 * through the same deterministic Milr command parser: navigation and
 * auto-scroll act immediately with a short spoken confirmation; post /
 * message drafts, help and ordinary questions go to /milr, where the
 * usual confirmation cards apply — nothing is ever sent unconfirmed.
 * The small × hides it for this browser session.
 */

const HIDDEN_KEY = 'rifav_milr_voice_hidden'
const PENDING_KEY = 'rifav_milr_pending_command'
const HIDE_ON = ['/milr', '/login', '/signup', '/privacy', '/terms', '/guidelines', '/delete-account']

type Note = { text: string; reducedMotion?: boolean } | null

export default function MilrVoiceButton() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { user, profile } = useAuth()
  const [hidden, setHidden] = useState(() => sessionStorage.getItem(HIDDEN_KEY) === '1')
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [note, setNote] = useState<Note>(null)
  const [scroll, setScroll] = useState<AutoScrollState>(getAutoScrollState)
  const sessionRef = useRef<VoiceSession | null>(null)
  const noteTimer = useRef(0)

  useEffect(() => subscribeAutoScroll(setScroll), [])

  // Stop listening if the page changes under us.
  useEffect(() => {
    sessionRef.current?.stop()
    setListening(false)
    setInterim('')
  }, [pathname])

  useEffect(() => () => {
    sessionRef.current?.stop()
    window.clearTimeout(noteTimer.current)
  }, [])

  // Hidden inside an open chat too — the mic would cover the send button.
  if (hidden || HIDE_ON.includes(pathname) || pathname.startsWith('/messages/')) return null

  function showNote(text: string, ms = 4500, reducedMotion = false) {
    window.clearTimeout(noteTimer.current)
    setNote({ text, reducedMotion })
    noteTimer.current = window.setTimeout(() => setNote(null), ms)
  }

  /** Hand the transcript to the Milr page (drafts/help/questions). */
  function sendToMilr(text: string) {
    try { sessionStorage.setItem(PENDING_KEY, text) } catch { /* ignore */ }
    navigate('/milr')
  }

  function handleTranscript(text: string) {
    const lang = commandLang(text)
    const bn = lang === 'bn'
    // Remember the last destination mentioned, like the Milr page does,
    // so follow-ups ("তুমি নিজেই ওপেন করো") resolve from anywhere.
    const mentioned = destinationFromText(text)
    if (mentioned) {
      try { localStorage.setItem('rifav_milr_last_dest', JSON.stringify(mentioned)) } catch { /* ignore */ }
    }
    let recent: { role: string; text: string }[] = []
    try {
      const rawDest = localStorage.getItem('rifav_milr_last_dest')
      if (rawDest) {
        const d = JSON.parse(rawDest) as { labelEn?: string; labelBn?: string }
        recent = [{ role: 'user', text: `${d.labelEn ?? ''} ${d.labelBn ?? ''}` }]
      }
    } catch { /* ignore */ }

    const cmd = parseMilrCommand(text, recent)
    const confirm = (msg: string) => { showNote(msg); speakText(msg, lang) }

    if (!cmd) { sendToMilr(text); return }

    switch (cmd.kind) {
      case 'navigate': {
        if (cmd.needsAuth && !user) {
          confirm(bn ? `${cmd.labelBn} খুলতে লগইন লাগবে` : `Log in to open ${cmd.labelEn}`)
          navigate('/login')
          return
        }
        const path = cmd.ownProfile && profile ? `/profile/${profile.username}` : cmd.path
        confirm(bn ? `${cmd.labelBn} খুলছি…` : `Opening ${cmd.labelEn}…`)
        navigate(path)
        return
      }
      case 'autoScrollStart': {
        if (prefersReducedMotion()) {
          showNote(bn
            ? 'তোমার ডিভাইসে reduced motion চালু আছে, তাই নিজে থেকে স্ক্রল শুরু করিনি।'
            : 'Reduced motion is on, so I did not start scrolling by itself.',
            8000, true)
          return
        }
        requestAutoScroll()
        confirm(bn ? 'ঠিক আছে, ফিড আস্তে আস্তে চলছে' : 'Okay, the feed will slowly keep scrolling')
        if (pathname !== '/') navigate('/')
        return
      }
      case 'autoScrollStop': {
        const was = isAutoScrolling()
        stopAutoScroll('manual')
        confirm(was
          ? (bn ? 'থামিয়ে দিলাম' : 'Stopped')
          : (bn ? 'এখন স্ক্রল চলছে না' : 'Nothing is scrolling right now'))
        return
      }
      case 'autoScrollSpeed': {
        if (!isAutoScrolling()) {
          confirm(bn ? 'এখন স্ক্রল চলছে না' : 'Nothing is scrolling right now')
          return
        }
        const speed = adjustAutoScrollSpeed(cmd.direction)
        confirm(cmd.direction === 'slower'
          ? (bn ? `আরো আস্তে (${speed} px/s)` : `Slower now (${speed} px/s)`)
          : (bn ? `একটু দ্রুত (${speed} px/s)` : `Faster now (${speed} px/s)`))
        return
      }
      default:
        // postDraft / messageDraft / help / blocked / askPage: the Milr
        // page shows the draft + confirmation card. Never auto-send.
        sendToMilr(text)
    }
  }

  function onTap() {
    if (listening) {
      sessionRef.current?.stop()
      setListening(false)
      setInterim('')
      return
    }
    setNote(null)
    setInterim('')
    sessionRef.current = startVoiceRecognition({
      onListeningChange: setListening,
      onInterim: setInterim,
      onFinal: (text) => { setInterim(''); handleTranscript(text) },
      onError: (message) => { setInterim(''); showNote(message, 7000) },
    })
  }

  // Sit above the mobile bottom nav; rise above the auto-scroll pill
  // while it is showing so "থামো" stays tappable/sayable.
  const pillShowing = pathname === '/' && (scroll.running || scroll.ended)
  const bottomCls = pillShowing
    ? 'bottom-[calc(9.5rem+env(safe-area-inset-bottom))] md:bottom-24'
    : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-6'

  // On Reels the like/comment/share rail owns the bottom-right — sit left.
  const sideCls = pathname === '/reels' ? 'left-4 items-start' : 'right-4 items-end'

  return (
    <div
      data-milr-voice
      className={`fixed z-40 flex flex-col gap-2 transition-[bottom] duration-300 ${sideCls} ${bottomCls}`}
    >
      {(listening || note) && (
        <div
          role="status"
          className="max-w-[78vw] rounded-2xl bg-zinc-900/90 px-4 py-3 text-sm font-medium text-white shadow-soft backdrop-blur dark:bg-white/90 dark:text-zinc-900 sm:max-w-sm"
        >
          {listening ? (
            <p>
              <span className="font-bold text-[#ff8a3d]">🎤 Listening…</span>{' '}
              {interim ? `${interim}…` : 'speak now — “গ্রুপ খোলো”, “ফিড স্ক্রল করো”'}
            </p>
          ) : note ? (
            <>
              <p>{note.text}</p>
              {note.reducedMotion && (
                <button
                  type="button"
                  className="mt-2 rounded-full bg-gradient-to-r from-[#ff6402] to-[#ff8a3d] px-4 py-2 text-[13px] font-bold text-white transition active:scale-95"
                  onClick={() => {
                    requestAutoScroll({ force: true })
                    setNote(null)
                    if (pathname !== '/') navigate('/')
                  }}
                >
                  Start scrolling anyway →
                </button>
              )}
            </>
          ) : null}
        </div>
      )}
      <div className="relative">
        <button
          type="button"
          onClick={onTap}
          aria-label={listening ? 'Stop listening' : 'Milr voice command'}
          aria-pressed={listening}
          className={`flex h-14 w-14 items-center justify-center rounded-full text-white shadow-soft transition active:scale-95 ${
            listening
              ? 'animate-pulse bg-red-500'
              : 'bg-gradient-to-br from-[#ff6402] to-[#ff8a3d] hover:opacity-95'
          }`}
        >
          {listening ? <Square className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
        </button>
        {!listening && (
          <button
            type="button"
            aria-label="Hide voice button for this session"
            className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-700 text-white shadow transition active:scale-90 dark:bg-zinc-200 dark:text-zinc-900"
            onClick={() => {
              sessionStorage.setItem(HIDDEN_KEY, '1')
              setHidden(true)
            }}
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  )
}
