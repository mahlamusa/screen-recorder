import { useEffect, useState } from 'react'
import { emit } from '@tauri-apps/api/event'
import { CountdownView, useCountdown } from './components/CountdownView'
import { useTauriEvent } from './hooks/useTauriEvent'
import { hideWindow, restoreMainWindow } from './utils/windows'

// Separate always-on-top countdown window. When it reaches zero it tells the
// main window, which starts the recording and reports any failure.
function CountdownWindow() {
  // { seconds, id } while counting; `id` restarts the countdown on re-open
  const [run, setRun] = useState(null)
  const [isStarting, setIsStarting] = useState(false)

  useTauriEvent('start_countdown', (seconds) => {
    setIsStarting(false)
    setRun({ seconds: seconds || 3, id: Date.now() })
  })

  const handleCancel = async () => {
    if (!run || isStarting) return // ffmpeg is already being launched
    setRun(null)
    await hideWindow('countdown-overlay').catch(() => {})
    await restoreMainWindow()
  }
  useTauriEvent('cancel_countdown', handleCancel)

  const number = useCountdown(run?.seconds || 0, run?.id, () => {
    setIsStarting(true)
    emit('countdown_finished').catch(() => {})
  }, handleCancel)

  // Let the main window know, so the Start/Stop shortcut cancels instead of restarting
  useEffect(() => {
    // Still active while the recording is being started
    emit('countdown_state', { active: !!run }).catch(() => {})
  }, [run, isStarting])

  // The main window hides this window once ffmpeg is starting
  useTauriEvent('window_hidden', (label) => {
    if (label === 'countdown-overlay') { setRun(null); setIsStarting(false) }
  })

  if (!run) return null
  return <CountdownView number={number} isStarting={isStarting} onCancel={handleCancel} />
}

export default CountdownWindow
