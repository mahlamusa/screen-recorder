import { useEffect, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-shell'
import { MaterialSymbol } from './components/ui/MaterialSymbol'

function WebcamOverlayWindow() {
  const [isPaused, setIsPaused] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  // Elapsed timer — derived from the timestamp saved before recording started
  useEffect(() => {
    const startedAt = parseInt(localStorage.getItem('linuxCapture_recordingStartedAt') || String(Date.now()), 10)

    const tick = () => {
      if (!isPaused) {
        setElapsed(Math.floor((Date.now() - startedAt) / 1000))
      }
    }

    tick()
    const interval = setInterval(tick, 1000)
    return () => clearInterval(interval)
  }, [isPaused])

  // Listen for pause/resume events from the main window
  useEffect(() => {
    let unlistenPaused, unlistenResumed

    listen('recording_paused', () => setIsPaused(true)).then(fn => { unlistenPaused = fn })
    listen('recording_resumed', () => setIsPaused(false)).then(fn => { unlistenResumed = fn })

    getCurrentWindow().setAlwaysOnTop(true).catch(console.error)

    return () => {
      unlistenPaused?.()
      unlistenResumed?.()
    }
  }, [])

  const formatTime = (s) => {
    const m = Math.floor(s / 60)
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  }

  const handleStopRecording = async () => {
    try {
      const outputPath = await invoke('stop_recording')
      if (outputPath) {
        const dir = outputPath.substring(0, outputPath.lastIndexOf('/'))
        await open(dir)
      }
    } catch (err) {
      console.error('Failed to stop recording:', err)
    }
    try { await invoke('show_and_hide_overlay') } catch (_) {}
  }

  const handlePauseResume = async () => {
    try {
      if (isPaused) {
        await invoke('resume_recording')
      } else {
        await invoke('pause_recording')
      }
    } catch (err) {
      console.error('Failed to pause/resume:', err)
    }
  }

  const handleShowMainWindow = async () => {
    try { await invoke('show_and_hide_overlay') } catch (_) {}
  }

  return (
    <div
      className="w-full h-screen flex items-center justify-center bg-transparent"
      style={{ userSelect: 'none' }}
    >
      {/* Pill-shaped recording bar — draggable */}
      <div
        data-tauri-drag-region
        className="flex items-center gap-2 px-4 h-12 bg-black/85 backdrop-blur-md rounded-full border border-white/10 shadow-2xl shadow-black/50"
      >
        {/* REC / PAUSED indicator */}
        <div className="flex items-center gap-1.5 select-none" data-tauri-drag-region>
          <div className={`size-2 rounded-full flex-shrink-0 ${isPaused ? 'bg-yellow-400' : 'bg-red-500 animate-pulse'}`} />
          <span className="text-white text-[11px] font-bold tracking-widest w-14" data-tauri-drag-region>
            {isPaused ? 'PAUSED' : 'REC'}
          </span>
        </div>

        {/* Elapsed time */}
        <span className="text-white/60 text-[11px] font-mono tabular-nums" data-tauri-drag-region>
          {formatTime(elapsed)}
        </span>

        {/* Divider */}
        <div className="w-px h-4 bg-white/15 mx-1 flex-shrink-0" data-tauri-drag-region />

        {/* Pause / Resume */}
        <button
          onClick={handlePauseResume}
          className="size-7 flex items-center justify-center rounded-full hover:bg-white/15 text-white/70 hover:text-white transition-colors"
          title={isPaused ? 'Resume' : 'Pause'}
        >
          <MaterialSymbol icon={isPaused ? 'play_arrow' : 'pause'} className="text-sm" />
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
          className="size-7 flex items-center justify-center rounded-full bg-red-500/80 hover:bg-red-500 text-white transition-colors"
          title="Stop Recording"
        >
          <MaterialSymbol icon="stop" className="text-sm" />
        </button>
      </div>
    </div>
  )
}

export default WebcamOverlayWindow
