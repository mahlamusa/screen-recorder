import { useEffect } from 'react'
import { register, unregisterAll } from '@tauri-apps/plugin-global-shortcut'
import { useSettingsStore } from '../store/settingsStore'
import { useAppStore } from '../store/appStore'
import { notify } from '../utils/notify'
import {
  startRecordingFlow, stopRecording, cancelCountdown, togglePause, takeScreenshot,
  toggleWebcam, toggleMicMute, toggleMainWindow,
} from '../utils/captureActions'

export const SHORTCUT_ACTIONS = {
  startStop: () => {
    const { isRecording, countdownActive } = useAppStore.getState()
    if (isRecording) return stopRecording()
    if (countdownActive) return cancelCountdown()
    return startRecordingFlow()
  },
  pauseResume: togglePause,
  screenshot: takeScreenshot,
  toggleWebcam,
  muteMic: toggleMicMute,
  showHide: toggleMainWindow,
}

/** Register the configured global shortcuts; re-register whenever they change. */
export function useGlobalShortcuts() {
  const shortcuts = useSettingsStore((s) => s.settings.shortcuts)
  const suspended = useAppStore((s) => s.capturingShortcut)

  useEffect(() => {
    let cancelled = false

    const apply = async () => {
      try {
        await unregisterAll()
      } catch (err) {
        console.error('Could not clear global shortcuts:', err)
      }
      if (suspended) return
      const failures = []
      for (const [id, action] of Object.entries(SHORTCUT_ACTIONS)) {
        const combo = shortcuts[id]
        if (!combo || cancelled) continue
        try {
          await register(combo, (event) => {
            if (event?.state && event.state !== 'Pressed') return
            action()
          })
        } catch (err) {
          failures.push(`${combo}: ${err?.message || err}`)
        }
      }
      if (failures.length > 0 && !cancelled) {
        notify(
          'error',
          `${failures.length} keyboard shortcut${failures.length > 1 ? 's' : ''} could not be registered`,
          failures.join('\n'),
          'Another application may already use these keys, or you are in a Wayland session (global shortcuts need X11). Choose different keys in Settings → Shortcuts.'
        )
      }
    }

    apply()
    return () => { cancelled = true }
  }, [shortcuts, suspended])

  useEffect(() => () => { unregisterAll().catch(() => {}) }, [])
}
