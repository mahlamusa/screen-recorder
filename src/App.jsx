import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useAppStore } from './store/appStore'
import { TitleBar } from './components/ui/TitleBar'
import { Toaster } from './components/ui/Toaster'
import { MainCapture } from './components/MainCapture'
import { CountdownOverlay } from './components/CountdownOverlay'
import { Settings } from './components/Settings'
import { ensureDefaultDirectories } from './utils/fs'
import { notifyError, notifyWarning } from './utils/notify'
import { finishRecording, onCountdownFinished, requestQuit, startRecordingFlow, takeScreenshot } from './utils/captureActions'
import { useSettingsLoader } from './hooks/useSettingsLoader'
import { useGlobalShortcuts, SHORTCUT_ACTIONS } from './hooks/useGlobalShortcuts'
import { useTauriEvent } from './hooks/useTauriEvent'

function App() {
  const activeView = useAppStore((state) => state.activeView)
  const theme = useAppStore((state) => state.theme)
  const setRecording = useAppStore((state) => state.setRecording)
  const setPaused = useAppStore((state) => state.setPaused)
  const setCountdownActive = useAppStore((state) => state.setCountdownActive)

  useSettingsLoader()
  useGlobalShortcuts()

  useEffect(() => {
    ensureDefaultDirectories().catch((err) => notifyError("Couldn't create the default capture folders (~/Videos/Captures, ~/Videos/Screenshots)", err))
  }, [])

  // Keep recording state in sync with the backend, whichever window acted.
  // All post-recording work (saving, prompts, errors) happens here, once.
  useTauriEvent('recording_started', () => { setRecording(true); setPaused(false) })
  useTauriEvent('recording_stopped', finishRecording)
  useTauriEvent('recording_disk_low', (freeMB) => notifyWarning(
    `Low disk space — ${freeMB} MB left`,
    'The recording continues, but will be stopped and saved automatically before the disk is full.',
    'Stop soon, or free up space on the drive holding your save location.'
  ))
  useTauriEvent('recording_paused', () => setPaused(true))
  useTauriEvent('recording_resumed', () => setPaused(false))
  // The region selector hands back the area to record
  useTauriEvent('region_selected_for_recording', startRecordingFlow)
  // The countdown window reports when it runs, and when it reaches zero
  useTauriEvent('countdown_state', (payload) => setCountdownActive(!!payload?.active))
  useTauriEvent('countdown_finished', onCountdownFinished)
  // System tray menu items run the same actions as the global shortcuts
  useTauriEvent('tray_action', (action) => SHORTCUT_ACTIONS[action]?.())
  // The Print Screen keybinding can launch `linux-capture --screenshot`
  // before the webview loaded; consume what startup queued as well.
  useTauriEvent('external_trigger', (trigger) => {
    if (trigger === 'screenshot') takeScreenshot()
  })
  useEffect(() => {
    invoke('consume_external_trigger')
      .then((trigger) => { if (trigger === 'screenshot') takeScreenshot() })
      .catch(() => {})
  }, [])
  // Tray Quit or the window manager's close button
  useTauriEvent('quit_requested', () => {
    invoke('acknowledge_quit_request').catch(() => {})
    requestQuit()
  })

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark')
    } else {
      document.documentElement.classList.remove('dark')
    }
  }, [theme])

  return (
    <div className="h-screen flex flex-col bg-background-light dark:bg-background-dark font-display text-slate-900 dark:text-slate-100 overflow-hidden">
      <TitleBar />
      <div className="flex-1 overflow-hidden">
        {activeView === 'main' && <MainCapture />}
        {activeView === 'settings' && <Settings />}
        {activeView === 'countdown' && <CountdownOverlay />}
      </div>
      <Toaster />
    </div>
  )
}

export default App
