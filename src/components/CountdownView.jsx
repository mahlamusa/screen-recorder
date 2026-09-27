import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { MaterialSymbol } from './ui/MaterialSymbol'

/**
 * Count down from `seconds` (restarting when `runId` changes) and call
 * `onDone` once at zero. Escape calls `onCancel`. Pass seconds = 0 to idle.
 */
export function useCountdown(seconds, runId, onDone, onCancel) {
  const [current, setCurrent] = useState(seconds)
  const callbacks = useRef({ onDone, onCancel })
  callbacks.current = { onDone, onCancel }

  useEffect(() => {
    setCurrent(seconds)
    if (seconds <= 0) return
    let remaining = seconds
    const timer = setInterval(() => {
      remaining -= 1
      setCurrent(remaining)
      if (remaining <= 0) {
        clearInterval(timer)
        callbacks.current.onDone()
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [seconds, runId])

  useEffect(() => {
    const onKeyDown = (e) => { if (e.key === 'Escape') callbacks.current.onCancel() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return current
}

/** Full-screen countdown UI shared by the countdown window and the in-app fallback. */
export function CountdownView({ number, isStarting, onCancel }) {
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-black/75 backdrop-blur-sm">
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

      <main className="relative z-10 flex flex-col items-center justify-center flex-grow">
        {isStarting ? (
          <div className="flex flex-col items-center gap-4">
            <MaterialSymbol icon="progress_activity" className="text-6xl text-white animate-spin" />
            <p className="text-slate-200 text-lg font-semibold">Starting recording…</p>
          </div>
        ) : (
          <>
            <div className="relative flex items-center justify-center">
              <div className="absolute size-96 rounded-full bg-primary/20 blur-3xl opacity-50" />
              <AnimatePresence mode="wait">
                <motion.div
                  key={number}
                  initial={{ scale: 0.5, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 1.5, opacity: 0 }}
                  transition={{ duration: 0.5 }}
                  className="relative"
                >
                  <span className="text-[240px] font-black text-white leading-none tracking-tighter drop-shadow-[0_0_40px_rgba(17,13,242,0.4)]">
                    {number}
                  </span>
                  <div className="absolute -inset-8 border-4 border-primary/30 rounded-full" />
                  <div className="absolute -inset-16 border-2 border-primary/10 rounded-full" />
                </motion.div>
              </AnimatePresence>
            </div>
            <p className="mt-8 text-slate-400 text-lg font-medium tracking-wide uppercase">Recording will start in...</p>
          </>
        )}
      </main>

      {!isStarting && (
        <footer className="relative z-10 w-full flex justify-center pb-16">
          <div className="flex flex-col items-center gap-6">
            <button
              onClick={onCancel}
              className="group flex items-center gap-3 px-8 py-4 bg-white/10 hover:bg-red-500/20 border border-white/20 hover:border-red-500/50 rounded-xl transition-all duration-300"
            >
              <MaterialSymbol icon="close" className="text-slate-400 group-hover:text-red-500 transition-colors" />
              <span className="text-slate-100 font-bold text-lg tracking-wide group-hover:text-red-500 transition-colors">
                Cancel Recording
              </span>
            </button>
            <div className="flex items-center gap-1.5 text-slate-500 text-sm">
              <MaterialSymbol icon="keyboard" className="text-base" />
              <span>Press <kbd className="px-1.5 py-0.5 bg-white/10 rounded text-slate-300 font-mono">ESC</kbd> to cancel</span>
            </div>
          </div>
        </footer>
      )}
    </div>
  )
}
