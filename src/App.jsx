import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useAppStore } from './store/appStore'
import { TitleBar } from './components/ui/TitleBar'
import { Toaster } from './components/ui/Toaster'
import { MainCapture } from './components/MainCapture'
import { CountdownOverlay } from './components/CountdownOverlay'
import { Settings } from './components/Settings'
import { ensureDefaultDirectories } from './utils/fs'
import { notifyError } from './utils/notify'
import { startRecordingFlow, stopRecording } from './utils/captureActions'
import { useSettingsLoader } from './hooks/useSettingsLoader'
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts'

function App() {
  const activeView = useAppStore((state) => state.activeView)
  const theme = useAppStore((state) => state.theme)
  const setRecording = useAppStore((state) => state.setRecording)
  const setPaused = useAppStore((state) => state.setPaused)
  const resetRecordingElapsed = useAppStore((state) => state.resetRecordingElapsed)

  useSettingsLoader()
  useGlobalShortcuts()

  useEffect(() => {
    ensureDefaultDirectories().catch((err) => notifyError("Couldn't create the default capture folders (~/Videos/Captures, ~/Videos/Screenshots)", err))
  }, [])

  // Keep recording state in sync with the backend and the overlay windows
  useEffect(() => {
    const unlisteners = [
      listen('recording_started', () => { setRecording(true); setPaused(false); resetRecordingElapsed() }),
      listen('recording_stopped', () => { setRecording(false); setPaused(false) }),
      listen('recording_paused', () => setPaused(true)),
      listen('recording_resumed', () => setPaused(false)),
      // The controls pill asks the main window to stop so saving/prompting happens in one place
      listen('request_stop_recording', () => stopRecording()),
      // The region selector hands back the area to record
      listen('region_selected_for_recording', (event) => startRecordingFlow(event.payload)),
      // The countdown window reports when it runs so Start/Stop can cancel it
      listen('countdown_state', (event) => useAppStore.getState().setCountdownActive(!!event.payload?.active)),
    ]
    return () => { unlisteners.forEach((p) => p.then((fn) => fn()).catch(() => {})) }
  }, [setRecording, setPaused, resetRecordingElapsed])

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
