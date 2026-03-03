import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { homeDir } from '@tauri-apps/api/path'
import { mkdir } from '@tauri-apps/plugin-fs'
import { useSettingsStore } from './store/settingsStore'
import { MaterialSymbol } from './components/ui/MaterialSymbol'
import { motion, AnimatePresence } from 'framer-motion'

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))

function CountdownWindow() {
  const settings = useSettingsStore((state) => state.settings)
  const [isActive, setIsActive] = useState(false)
  const [currentNumber, setCurrentNumber] = useState(3)
  const [error, setError] = useState(null)

  const resolveSavePath = async () => {
    const raw = settings.storage.savePath
    if (raw && !raw.startsWith('~')) return raw
    const home = await homeDir()
    return raw ? raw.replace(/^~/, home) : `${home}/Videos/Captures`
  }

  const startRecording = async () => {
    setIsActive(false)
    try {
      const capturesDir = await resolveSavePath()
      await mkdir(capturesDir, { recursive: true })

      const now = new Date()
      const pad = (n) => String(n).padStart(2, '0')
      const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
      const outputPath = `${capturesDir}/recording_${ts}.mp4`

      const captureXRaw = localStorage.getItem('linuxCapture_captureX')
      const captureYRaw = localStorage.getItem('linuxCapture_captureY')
      const captureWidth = parseInt(localStorage.getItem('linuxCapture_captureWidth') || '0', 10)
      const captureHeight = parseInt(localStorage.getItem('linuxCapture_captureHeight') || '0', 10)

      localStorage.setItem('linuxCapture_recordingStartedAt', String(Date.now()))

      await invoke('start_recording', {
        config: {
          width: captureWidth,
          height: captureHeight,
          fps: settings.video.fps || 30,
          outputPath,
          audioEnabled: !settings.audio.muteSystemAudio,
          captureX: captureXRaw !== null ? parseInt(captureXRaw, 10) : undefined,
          captureY: captureYRaw !== null ? parseInt(captureYRaw, 10) : undefined,
        },
      })

      // Hide countdown and main windows
      await invoke('hide_countdown_window').catch(() => {})
      await delay(150)
      await invoke('hide_main_window').catch(() => {})

      // Show webcam overlay if enabled
      const webcamEnabled = localStorage.getItem('linuxCapture_webcamEnabled') === 'true'
      if (webcamEnabled) {
        await invoke('show_webcam_overlay').catch(e => console.error('Could not show webcam overlay:', e))
      }
    } catch (err) {
      console.error('Failed to start recording:', err)
      setError(err?.message || String(err))
    }
  }

  // Listen for the start_countdown event emitted when the window is shown
  useEffect(() => {
    let unlisten
    listen('start_countdown', () => {
      const seconds = parseInt(localStorage.getItem('linuxCapture_countdownSeconds') || '3', 10)
      setCurrentNumber(seconds)
      setError(null)
      setIsActive(true)
    }).then(fn => { unlisten = fn })

    return () => { unlisten?.() }
  }, [])

  // Countdown timer
  useEffect(() => {
    if (!isActive) return

    const timer = setInterval(() => {
      setCurrentNumber(prev => {
        if (prev <= 1) {
          clearInterval(timer)
          startRecording()
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => clearInterval(timer)
  }, [isActive])

  const handleCancel = async () => {
    setIsActive(false)
    await invoke('hide_countdown_window').catch(() => {})
    await invoke('show_main_window').catch(() => {})
  }

  const handleEscape = (e) => {
    if (e.key === 'Escape') handleCancel()
  }

  useEffect(() => {
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [])

  // Show nothing when not active (window is hidden anyway)
  if (!isActive && !error) return null

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-black/75 backdrop-blur-sm">
      {/* Top Bar */}
      <header className="relative z-10 w-full flex items-center justify-between px-8 py-4 bg-black/40 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="size-8 bg-primary rounded-lg flex items-center justify-center text-white">
            <MaterialSymbol icon="videocam" className="text-xl" />
          </div>
          <h2 className="text-slate-100 text-lg font-bold">Screen Recorder</h2>
        </div>
        <div className="flex items-center gap-2 px-3 py-1.5 bg-white/10 rounded-lg border border-white/20">
          <MaterialSymbol icon="fiber_manual_record" className="text-sm text-red-500" />
          <span className="text-xs font-medium text-slate-300 uppercase tracking-widest">Ready</span>
        </div>
      </header>

      {/* Main content */}
      <main className="relative z-10 flex flex-col items-center justify-center flex-grow">
        {error ? (
          <div className="flex flex-col items-center gap-6 max-w-md text-center px-8">
            <MaterialSymbol icon="error" className="text-6xl text-red-400" />
            <p className="text-slate-200 text-lg font-semibold">Could not start recording</p>
            <p className="text-slate-400 text-sm">{error}</p>
            <button
              onClick={handleCancel}
              className="px-8 py-3 bg-primary text-white font-bold rounded-xl"
            >
              Go Back
            </button>
          </div>
        ) : (
          <div className="relative flex items-center justify-center">
            <div className="absolute size-96 rounded-full bg-primary/20 blur-3xl opacity-50" />
            <AnimatePresence mode="wait">
              <motion.div
                key={currentNumber}
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 1.5, opacity: 0 }}
                transition={{ duration: 0.5 }}
                className="relative"
              >
                <span className="text-[240px] font-black text-white leading-none tracking-tighter drop-shadow-[0_0_40px_rgba(17,13,242,0.4)]">
                  {currentNumber}
                </span>
                <div className="absolute -inset-8 border-4 border-primary/30 rounded-full" />
                <div className="absolute -inset-16 border-2 border-primary/10 rounded-full" />
              </motion.div>
            </AnimatePresence>
          </div>
        )}
        {!error && (
          <p className="mt-8 text-slate-400 text-lg font-medium tracking-wide uppercase">
            Recording will start in...
          </p>
        )}
      </main>

      {/* Footer / Cancel */}
      {!error && (
        <footer className="relative z-10 w-full flex justify-center pb-16">
          <div className="flex flex-col items-center gap-6">
            <button
              onClick={handleCancel}
              className="group flex items-center gap-3 px-8 py-4 bg-white/10 hover:bg-red-500/20 border border-white/20 hover:border-red-500/50 rounded-xl transition-all duration-300"
            >
              <MaterialSymbol icon="close" className="text-slate-400 group-hover:text-red-500 transition-colors" />
              <span className="text-slate-100 font-bold text-lg tracking-wide group-hover:text-red-500 transition-colors">
                Cancel Recording
              </span>
            </button>
            <div className="flex gap-4 text-slate-500 text-sm">
              <div className="flex items-center gap-1.5">
                <MaterialSymbol icon="keyboard" className="text-base" />
                <span>Press <kbd className="px-1.5 py-0.5 bg-white/10 rounded text-slate-300 font-mono">ESC</kbd> to cancel</span>
              </div>
            </div>
          </div>
        </footer>
      )}
    </div>
  )
}

export default CountdownWindow
