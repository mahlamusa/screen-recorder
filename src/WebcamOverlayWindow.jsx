import { useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { emit, listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { MaterialSymbol } from './components/ui/MaterialSymbol'
import { STORAGE_KEYS } from './utils/captureActions'
import { notifyError, NOTIFICATION_MIRROR_EVENT } from './utils/notify'
import { explainErrorShort } from './utils/errors'

// Floating recording-controls pill shown while recording.
function WebcamOverlayWindow() {
  const [isPaused, setIsPaused] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [pending, setPending] = useState(null) // 'pause' | 'stop' | null
  const [error, setError] = useState(null)
  const pendingRef = useRef(null)
  pendingRef.current = pending
  // Paused time is excluded from the elapsed counter
  const timing = useRef({ startedAt: Date.now(), pausedAt: null, pausedTotal: 0 })

  const resetTimer = () => {
    timing.current = {
      startedAt: parseInt(localStorage.getItem(STORAGE_KEYS.recordingStartedAt) || String(Date.now()), 10),
      pausedAt: null,
      pausedTotal: 0,
    }
    setIsPaused(false)
    setPending(null)
    setError(null)
  }

  useEffect(() => {
    resetTimer()
    const tick = () => {
      const t = timing.current
      const now = t.pausedAt ?? Date.now()
      setElapsed(Math.max(0, Math.floor((now - t.startedAt - t.pausedTotal) / 1000)))
    }
    tick()
    const interval = setInterval(tick, 500)
    return () => clearInterval(interval)
  }, [])

  // Stay in sync with pauses/stops triggered elsewhere (main window, shortcuts)
  useEffect(() => {
    const unlisteners = [
      listen('recording_controls_opened', resetTimer),
      listen('recording_paused', () => {
        if (timing.current.pausedAt === null) timing.current.pausedAt = Date.now()
        setIsPaused(true)
      }),
      listen('recording_resumed', () => {
        const t = timing.current
        if (t.pausedAt !== null) {
          t.pausedTotal += Date.now() - t.pausedAt
          t.pausedAt = null
        }
        setIsPaused(false)
      }),
      listen('recording_stopped', () => setPending(null)),
      // The main window is hidden while recording — show its messages here
      listen(NOTIFICATION_MIRROR_EVENT, ({ payload }) => {
        if (payload.type === 'success') return
        showMessage(payload.type, payload.message, [payload.detail, payload.hint].filter(Boolean).join(' '))
      }),
    ]

    getCurrentWindow().setAlwaysOnTop(true).catch(console.error)

    return () => { unlisteners.forEach((p) => p.then((fn) => fn()).catch(() => {})) }
  }, [])

  // Show a short inline error (hover for the cause and fix); the full
  // explanation is also sent to the main window's notifications
  const messageTimer = useRef(null)
  const showMessage = (type, message, detail) => {
    clearTimeout(messageTimer.current)
    setError({ type, message, detail })
    messageTimer.current = setTimeout(() => setError(null), type === 'info' ? 3000 : 8000)
  }
  const fail = (message, err, hint) => {
    // notifyError is mirrored back here via the main window
    showMessage('error', message, hint ? `${explainErrorShort(err)} ${hint}` : explainErrorShort(err))
    notifyError(message, err, hint)
  }

  const formatTime = (s) => {
    const m = Math.floor(s / 60)
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  }

  const handleStopRecording = async () => {
    if (pending) return
    setPending('stop')
    try {
      // The main window stops, saves and reports the result
      await emit('request_stop_recording')
      // Don't spin forever if the main window never answers
      setTimeout(() => {
        if (pendingRef.current === 'stop') {
          setPending(null)
          fail('Stopping is taking too long', 'The main window did not confirm that the recording stopped',
            'Click the expand button to open the main window and press Stop Recording there.')
        }
      }, 20000)
    } catch (err) {
      setPending(null)
      fail("Couldn't stop", err, 'Open the main window (expand button) and press Stop Recording there.')
    }
  }

  const handlePauseResume = async () => {
    if (pending) return
    setPending('pause')
    try {
      await invoke(isPaused ? 'resume_recording' : 'pause_recording')
    } catch (err) {
      fail(isPaused ? "Couldn't resume" : "Couldn't pause", err)
    } finally {
      setPending(null)
    }
  }

  const handleShowMainWindow = async () => {
    try {
      await invoke('show_and_hide_overlay')
    } catch (err) {
      fail("Couldn't open main window", err, 'Use the Show/Hide shortcut or click the app in your taskbar.')
    }
  }

  return (
    <div
      className="w-full h-screen flex items-center justify-center bg-transparent"
      style={{ userSelect: 'none' }}
    >
      {/* Pill-shaped recording bar — draggable */}
      <div
        data-tauri-drag-region
        title={error ? `${error.message}: ${error.detail}` : undefined}
        className={`flex items-center gap-2 px-4 h-12 bg-black/85 backdrop-blur-md rounded-full border shadow-2xl shadow-black/50 transition-colors ${
          !error ? 'border-white/10' : error.type === 'info' ? 'border-blue-400/60' : error.type === 'warning' ? 'border-yellow-400/70' : 'border-red-500/70'
        }`}
      >
        {/* REC / PAUSED indicator */}
        <div className="flex items-center gap-1.5 select-none" data-tauri-drag-region>
          <div className={`size-2 rounded-full flex-shrink-0 ${isPaused ? 'bg-yellow-400' : 'bg-red-500 animate-pulse'}`} />
          <span className="text-white text-[11px] font-bold tracking-widest w-14" data-tauri-drag-region>
            {pending === 'stop' ? 'SAVING' : isPaused ? 'PAUSED' : 'REC'}
          </span>
        </div>

        {/* Elapsed time, or the error when something failed */}
        {error ? (
          <span className={`text-[11px] font-semibold max-w-[140px] truncate ${error.type === 'info' ? 'text-blue-300' : error.type === 'warning' ? 'text-yellow-300' : 'text-red-400'}`} data-tauri-drag-region>
            {error.message}
          </span>
        ) : (
          <span className="text-white/60 text-[11px] font-mono tabular-nums" data-tauri-drag-region>
            {formatTime(elapsed)}
          </span>
        )}

        {/* Divider */}
        <div className="w-px h-4 bg-white/15 mx-1 flex-shrink-0" data-tauri-drag-region />

        {/* Pause / Resume */}
        <button
          onClick={handlePauseResume}
          disabled={!!pending}
          className="size-7 flex items-center justify-center rounded-full hover:bg-white/15 text-white/70 hover:text-white transition-colors disabled:opacity-40"
          title={isPaused ? 'Resume' : 'Pause'}
        >
          <MaterialSymbol
            icon={pending === 'pause' ? 'progress_activity' : isPaused ? 'play_arrow' : 'pause'}
            className={`text-sm ${pending === 'pause' ? 'animate-spin' : ''}`}
          />
        </button>

        {/* Show main window */}
        <button
          onClick={handleShowMainWindow}
          className="size-7 flex items-center justify-center rounded-full hover:bg-white/15 text-white/70 hover:text-white transition-colors"
          title="Show Main Window"
        >
          <MaterialSymbol icon="open_in_full" className="text-sm" />
        </button>

        {/* Stop recording */}
        <button
          onClick={handleStopRecording}
          disabled={!!pending}
          className="size-7 flex items-center justify-center rounded-full bg-red-500/80 hover:bg-red-500 text-white transition-colors disabled:opacity-60"
          title="Stop Recording"
        >
          <MaterialSymbol
            icon={pending === 'stop' ? 'progress_activity' : 'stop'}
            className={`text-sm ${pending === 'stop' ? 'animate-spin' : ''}`}
          />
        </button>
      </div>
    </div>
  )
}

export default WebcamOverlayWindow
