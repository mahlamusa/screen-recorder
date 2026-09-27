import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useTauriEvent } from './useTauriEvent'

export function formatDuration(totalSeconds) {
  const m = Math.floor(totalSeconds / 60)
  return `${String(m).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`
}

/**
 * Elapsed recording time (pauses excluded) from the backend's clock, so the
 * main window and the floating controls always agree.
 */
export function useRecordingClock(active = true) {
  const [sync, setSync] = useState({ elapsedMs: 0, isPaused: false, at: Date.now() })
  const [now, setNow] = useState(Date.now())

  const refresh = useCallback(() => {
    invoke('get_recording_status')
      .then((s) => setSync({ elapsedMs: s.elapsedMs, isPaused: s.isPaused, at: Date.now() }))
      .catch((err) => console.error('Could not read recording status:', err))
  }, [])

  // Tick only while a recording is shown, so idle screens don't re-render
  useEffect(() => {
    if (!active) return
    refresh()
    const interval = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(interval)
  }, [active, refresh])

  useTauriEvent('recording_started', refresh)
  useTauriEvent('recording_paused', refresh)
  useTauriEvent('recording_resumed', refresh)
  useTauriEvent('recording_controls_opened', refresh)

  if (!active) return 0
  const elapsedMs = sync.elapsedMs + (sync.isPaused ? 0 : Math.max(0, now - sync.at))
  return Math.floor(elapsedMs / 1000)
}
