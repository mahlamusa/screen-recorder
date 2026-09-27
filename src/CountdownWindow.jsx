import { useEffect, useRef, useState } from 'react'
import { emit, listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { MaterialSymbol } from './components/ui/MaterialSymbol'
import { motion, AnimatePresence } from 'framer-motion'
import { beginRecording, STORAGE_KEYS } from './utils/captureActions'
import { notifyError } from './utils/notify'
import { explainError } from './utils/errors'

function CountdownWindow() {
  const [isActive, setIsActive] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [currentNumber, setCurrentNumber] = useState(3)
  const [error, setError] = useState(null)
  const startedRef = useRef(false)

  const startRecording = async () => {
    if (startedRef.current) return
    startedRef.current = true
    setIsStarting(true)
    try {
      await beginRecording()
      setIsActive(false)
    } catch (err) {
      console.error('Failed to start recording:', err)
      setError(explainError(err))
      notifyError("Couldn't start the recording", err)
    } finally {
      setIsStarting(false)
    }
  }

  // Listen for the start_countdown event emitted when the window is shown
  useEffect(() => {
    const unlistenPromise = listen('start_countdown', () => {
      const seconds = parseInt(localStorage.getItem(STORAGE_KEYS.countdownSeconds) || '3', 10)
      startedRef.current = false
      setCurrentNumber(seconds)
      setError(null)
      setIsActive(true)
    })
    return () => { unlistenPromise.then((fn) => fn()).catch(() => {}) }
  }, [])

  // Let the main window know, so the Start/Stop shortcut cancels instead of restarting
  useEffect(() => {
    emit('countdown_state', { active: isActive || isStarting }).catch(() => {})
  }, [isActive, isStarting])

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
    if (isStarting) return // ffmpeg is already being launched
    setIsActive(false)
    setError(null)
    startedRef.current = true // stop a pending tick from starting the recording
    await invoke('hide_countdown_window').catch(() => {})
    await invoke('show_main_window').catch((err) => notifyError("Couldn't bring back the main window", err, 'Click the app in your taskbar or use the Show/Hide shortcut.'))
  }

  // Keep the latest handler in a ref so the listeners never go stale
  const cancelRef = useRef(handleCancel)
  cancelRef.current = handleCancel
  useEffect(() => {
    const onKeyDown = (e) => { if (e.key === 'Escape') cancelRef.current() }
    window.addEventListener('keydown', onKeyDown)
    const unlistenPromise = listen('cancel_countdown', () => cancelRef.current())
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      unlistenPromise.then((fn) => fn()).catch(() => {})
    }
  }, [])

  // Show nothing when not active (window is hidden anyway)
  if (!isActive && !error && !isStarting) return null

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
            <p className="text-slate-200 text-lg font-semibold">Couldn't start the recording</p>
            <p className="text-slate-400 text-sm whitespace-pre-wrap">{error.detail}</p>
            <p className="text-slate-200 text-sm flex items-start gap-2 text-left">
              <MaterialSymbol icon="lightbulb" className="text-lg text-yellow-400" />
              <span>{error.hint}</span>
            </p>
            <button
              onClick={handleCancel}
              className="px-8 py-3 bg-primary text-white font-bold rounded-xl"
            >
              Go Back
            </button>
          </div>
        ) : isStarting ? (
          <div className="flex flex-col items-center gap-4">
            <MaterialSymbol icon="progress_activity" className="text-6xl text-white animate-spin" />
            <p className="text-slate-200 text-lg font-semibold">Starting recording…</p>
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
        {!error && !isStarting && (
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
