import { useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { invoke } from '@tauri-apps/api/core'
import { MaterialSymbol } from './components/ui/MaterialSymbol'
import { notifyError, NOTIFICATION_MIRROR_EVENT } from './utils/notify'
import { hideWindow, restoreMainWindow } from './utils/windows'
import { useTauriEvent } from './hooks/useTauriEvent'
import { useRecordingClock, formatDuration } from './hooks/useRecordingClock'

// Floating recording-controls pill shown while recording.
function WebcamOverlayWindow() {
  const [isPaused, setIsPaused] = useState(false)
  const [pending, setPending] = useState(null) // 'pause' | 'stop' | null
  const [message, setMessage] = useState(null) // { type, message, detail }
  const messageTimer = useRef(null)
  const elapsed = useRecordingClock()

  useEffect(() => {
    getCurrentWindow().setAlwaysOnTop(true).catch(console.error)
  }, [])

  // Stay in sync with pauses/stops triggered elsewhere (main window, shortcuts)
  useTauriEvent('recording_controls_opened', () => { setIsPaused(false); setPending(null); setMessage(null) })
  useTauriEvent('recording_paused', () => setIsPaused(true))
  useTauriEvent('recording_resumed', () => setIsPaused(false))
  useTauriEvent('recording_stopped', () => setPending(null))

  // The main window is hidden while recording, so show its messages here
  // (including failures reported by this window). Hover for the full text.
  useTauriEvent(NOTIFICATION_MIRROR_EVENT, (payload) => {
    if (payload.type === 'success') return
    clearTimeout(messageTimer.current)
    setMessage({ ...payload, detail: [payload.detail, payload.hint].filter(Boolean).join(' ') })
    messageTimer.current = setTimeout(() => setMessage(null), payload.type === 'info' ? 3000 : 8000)
  })

  const act = (name, action, failure, hint) => async () => {
    if (pending) return
    setPending(name)
    try {
      await action()
    } catch (err) {
      notifyError(failure, err, hint)
    } finally {
      // 'stop' stays pending until recording_stopped arrives
      if (name !== 'stop') setPending(null)
    }
  }

  const handlePauseResume = act('pause',
    () => invoke(isPaused ? 'resume_recording' : 'pause_recording'),
    isPaused ? "Couldn't resume" : "Couldn't pause")

  const handleStopRecording = act('stop',
    () => invoke('stop_recording').catch((err) => { setPending(null); throw err }),
    "Couldn't stop", 'Open the main window (expand button) and press Stop Recording there.')

  const handleShowMainWindow = async () => {
    await hideWindow('webcam-overlay').catch(() => {})
    await restoreMainWindow()
  }

  const tone = message?.type === 'info' ? 'blue' : message?.type === 'warning' ? 'yellow' : 'red'

  return (
    <div
      className="w-full h-screen flex items-center justify-center bg-transparent"
      style={{ userSelect: 'none' }}
    >
      {/* Pill-shaped recording bar — draggable */}
      <div
        data-tauri-drag-region
        title={message ? `${message.message}: ${message.detail}` : undefined}
        className={`flex items-center gap-2 px-4 h-12 bg-black/85 backdrop-blur-md rounded-full border shadow-2xl shadow-black/50 transition-colors ${
          !message ? 'border-white/10' : { blue: 'border-blue-400/60', yellow: 'border-yellow-400/70', red: 'border-red-500/70' }[tone]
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
        {message ? (
          <span className={`text-[11px] font-semibold max-w-[140px] truncate ${{ blue: 'text-blue-300', yellow: 'text-yellow-300', red: 'text-red-400' }[tone]}`} data-tauri-drag-region>
            {message.message}
          </span>
        ) : (
          <span className="text-white/60 text-[11px] font-mono tabular-nums" data-tauri-drag-region>
            {formatDuration(elapsed)}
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
