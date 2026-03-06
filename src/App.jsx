import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useAppStore } from './store/appStore'
import { TitleBar } from './components/ui/TitleBar'
import { MainCapture } from './components/MainCapture'
import { CountdownOverlay } from './components/CountdownOverlay'
import { Settings } from './components/Settings'
import { PostCapturePrompt } from './PostCapturePrompt'
import { ensureDefaultDirectories } from './utils/fs'
import { useSettingsLoader } from './hooks/useSettingsLoader'

function App() {
  const activeView = useAppStore((state) => state.activeView)
  const theme = useAppStore((state) => state.theme)
  const setRecording = useAppStore((state) => state.setRecording)
  const setPaused = useAppStore((state) => state.setPaused)
  const resetRecordingElapsed = useAppStore((state) => state.resetRecordingElapsed)
  const postCaptureData = useAppStore((state) => state.postCaptureData)
  const setPostCaptureData = useAppStore((state) => state.setPostCaptureData)
  const clearPostCaptureData = useAppStore((state) => state.clearPostCaptureData)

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

    listen('recording_stopped', (event) => {
      setRecording(false)
      setPaused(false)
      // The webcam overlay stores these values in localStorage before calling
      // show_and_hide_overlay; read them here to populate the post-capture prompt.
      const outputPath = (event.payload && typeof event.payload === 'string')
        ? event.payload
        : localStorage.getItem('linuxCapture_lastRecordingPath')
      const elapsed = parseInt(
        localStorage.getItem('linuxCapture_lastRecordingElapsed') || '0', 10
      )
      if (outputPath) {
        setPostCaptureData({ outputPath, elapsed })
      }
    }).then(fn => { unlistenStopped = fn })

    listen('recording_started', () => {
      setRecording(true)
      resetRecordingElapsed()
      clearPostCaptureData()
    }).then(fn => { unlistenStarted = fn })

    return () => {
      unlistenStopped?.()
      unlistenStarted?.()
    }
  }, [setRecording, setPaused, resetRecordingElapsed, setPostCaptureData, clearPostCaptureData])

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
      <div className="flex-1 overflow-hidden relative">
        {activeView === 'main' && <MainCapture />}
        {activeView === 'settings' && <Settings />}
        {activeView === 'countdown' && <CountdownOverlay />}
      </div>

      {/* Post-capture prompt — shown after recording stops */}
      {postCaptureData && (
        <PostCapturePrompt
          outputPath={postCaptureData.outputPath}
          elapsed={postCaptureData.elapsed}
          onDismiss={clearPostCaptureData}
        />
      )}
    </div>
  )
}

export default App
