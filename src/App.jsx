import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useAppStore } from './store/appStore'
import { TitleBar } from './components/ui/TitleBar'
import { MainCapture } from './components/MainCapture'
import { CountdownOverlay } from './components/CountdownOverlay'
import { Settings } from './components/Settings'
import { ensureDefaultDirectories } from './utils/fs'
import { useSettingsLoader } from './hooks/useSettingsLoader'

function App() {
  const activeView = useAppStore((state) => state.activeView)
  const theme = useAppStore((state) => state.theme)
  const setRecording = useAppStore((state) => state.setRecording)
  const setPaused = useAppStore((state) => state.setPaused)
  const resetRecordingElapsed = useAppStore((state) => state.resetRecordingElapsed)

  useSettingsLoader()

  useEffect(() => {
    ensureDefaultDirectories().catch(err => {
      console.error('Failed to initialize directories:', err)
    })
  }, [])

  // Keep recording state in sync with the backend — handles the case where
  // the user stops recording from the webcam overlay window.
  useEffect(() => {
    let unlistenStopped, unlistenStarted

    listen('recording_stopped', () => {
      setRecording(false)
      setPaused(false)
    }).then(fn => { unlistenStopped = fn })

    listen('recording_started', () => {
      setRecording(true)
      resetRecordingElapsed()
    }).then(fn => { unlistenStarted = fn })

    return () => {
      unlistenStopped?.()
      unlistenStarted?.()
    }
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
    </div>
  )
}

export default App
