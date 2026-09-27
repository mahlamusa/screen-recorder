import { useEffect, useState } from 'react'
import { useAppStore } from '../store/appStore'
import { useSettingsStore, countdownSeconds } from '../store/settingsStore'
import { CountdownView, useCountdown } from './CountdownView'
import { beginRecording } from '../utils/captureActions'
import { notifyError } from '../utils/notify'

// In-app fallback used when the separate countdown window can't be shown.
export function CountdownOverlay() {
  const setActiveView = useAppStore((s) => s.setActiveView)
  const setCountdownActive = useAppStore((s) => s.setCountdownActive)
  const [seconds] = useState(() => countdownSeconds(useSettingsStore.getState().settings) || 3)
  const [isStarting, setIsStarting] = useState(false)

  useEffect(() => {
    setCountdownActive(true)
    return () => setCountdownActive(false)
  }, [setCountdownActive])

  const handleCancel = () => {
    if (!isStarting) setActiveView('main')
  }

  const number = useCountdown(seconds, 0, async () => {
    setIsStarting(true)
    try {
      await beginRecording()
    } catch (err) {
      notifyError("Couldn't start the recording", err)
    }
    setActiveView('main')
  }, handleCancel)

  return <CountdownView number={number} isStarting={isStarting} onCancel={handleCancel} />
}
