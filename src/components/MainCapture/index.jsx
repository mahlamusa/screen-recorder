import { useEffect } from 'react'
import { useAppStore } from '../../store/appStore'
import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { CaptureArea } from './CaptureArea'
import { InputDevices } from './InputDevices'
import { WebcamOverlay } from './WebcamOverlay'
import { homeDir } from '@tauri-apps/api/path'
import { invoke } from '@tauri-apps/api/core'
import { mkdir } from '@tauri-apps/plugin-fs'
import { generateScreenshotFilename } from '../../utils/fs'

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))

export function MainCapture() {
  const savePath = useSettingsStore((state) => state.settings.storage.savePath)

  const {
    setActiveView,
    activeTab,
    setActiveTab,
    delaySeconds,
    setDelaySeconds,
    setCountdownValue,
    isRecording,
    setRecording,
    isPaused,
    setPaused,
    recordingElapsed,
    incrementRecordingElapsed,
    resetRecordingElapsed,
    webcamEnabled,
    captureMode,
    selectedWindow,
    selectedScreen,
  } = useAppStore()

  // Timer for recording elapsed time
  useEffect(() => {
    let interval
    if (isRecording && !isPaused) {
      interval = setInterval(() => {
        incrementRecordingElapsed()
      }, 1000)
    }
    return () => clearInterval(interval)
  }, [isRecording, isPaused, incrementRecordingElapsed])

  // Resolve the configured save path, expanding a leading ~ to the home directory
  const resolvedSavePath = async () => {
    if (savePath && !savePath.startsWith('~')) return savePath
    const home = await homeDir()
    return savePath ? savePath.replace(/^~/, home) : `${home}/Videos/Captures`
  }

  // ── Screenshot ────────────────────────────────────────────────────────────
  const handleTakeScreenshot = async () => {
    if (captureMode === 'region') {
      // Open the interactive region selector; it handles capturing,
      // opening the editor, and restoring the main window on cancel.
      try {
        // Write the screen origin so RegionSelectorWindow can translate
        // window-relative pointer coords into absolute x11grab coordinates.
        if (selectedScreen) {
          localStorage.setItem('linuxCapture_regionScreenX', String(selectedScreen.x))
          localStorage.setItem('linuxCapture_regionScreenY', String(selectedScreen.y))
        } else {
          localStorage.removeItem('linuxCapture_regionScreenX')
          localStorage.removeItem('linuxCapture_regionScreenY')
        }

        await invoke('hide_main_window')
        await delay(300)
        // Pass the selected screen bounds so the Rust side can move the
        // overlay window to the correct monitor instead of always using maximize().
        await invoke('show_region_selector', selectedScreen ? {
          screenX: selectedScreen.x,
          screenY: selectedScreen.y,
          screenWidth: selectedScreen.width,
          screenHeight: selectedScreen.height,
        } : {})
      } catch (err) {
        console.error('Failed to open region selector:', err)
        await invoke('show_main_window').catch(() => {})
      }
      return
    }

    // Window / Screen / All Screens modes: capture then open the editor
    try {
      await invoke('hide_main_window')
      await delay(300)

      const dir = await resolvedSavePath()
      await mkdir(dir, { recursive: true })
      const filePath = `${dir}/${generateScreenshotFilename()}`

      if (captureMode === 'window' && selectedWindow) {
        await invoke('take_screenshot_region', {
          x: selectedWindow.x,
          y: selectedWindow.y,
          width: selectedWindow.width,
          height: selectedWindow.height,
          outputPath: filePath,
        })
      } else if (captureMode === 'screen' && selectedScreen) {
        await invoke('take_screenshot_region', {
          x: selectedScreen.x,
          y: selectedScreen.y,
          width: selectedScreen.width,
          height: selectedScreen.height,
          outputPath: filePath,
        })
      } else {
        // 'all' mode (or no window/screen selected): full-screen capture
        await invoke('take_screenshot', { outputPath: filePath })
      }

      // Hand the captured image to the annotation editor
      localStorage.setItem('linuxCapture_editorImagePath', filePath)
      await invoke('show_screenshot_editor')
    } catch (err) {
      console.error('Screenshot failed:', err)
      await invoke('show_main_window').catch(() => {})
    }
  }

  // ── Recording ─────────────────────────────────────────────────────────────
  const handleStartRecording = async () => {
    if (activeTab === 'screenshot') {
      handleTakeScreenshot()
      return
    }

    const countdownSecs = delaySeconds > 0 ? delaySeconds : 3

    // Save config to localStorage for the countdown window to read
    localStorage.setItem('linuxCapture_countdownSeconds', String(countdownSecs))
    localStorage.setItem('linuxCapture_webcamEnabled', String(webcamEnabled))

    // Save capture region based on selected mode
    localStorage.removeItem('linuxCapture_captureX')
    localStorage.removeItem('linuxCapture_captureY')
    localStorage.setItem('linuxCapture_captureWidth', '0')
    localStorage.setItem('linuxCapture_captureHeight', '0')

    if (captureMode === 'window' && selectedWindow) {
      localStorage.setItem('linuxCapture_captureX', String(selectedWindow.x))
      localStorage.setItem('linuxCapture_captureY', String(selectedWindow.y))
      localStorage.setItem('linuxCapture_captureWidth', String(selectedWindow.width))
      localStorage.setItem('linuxCapture_captureHeight', String(selectedWindow.height))
    } else if (captureMode === 'screen' && selectedScreen) {
      localStorage.setItem('linuxCapture_captureX', String(selectedScreen.x))
      localStorage.setItem('linuxCapture_captureY', String(selectedScreen.y))
      localStorage.setItem('linuxCapture_captureWidth', String(selectedScreen.width))
      localStorage.setItem('linuxCapture_captureHeight', String(selectedScreen.height))
    }

    resetRecordingElapsed()

    try {
      await invoke('show_countdown_window')
    } catch (err) {
      console.error('Failed to show countdown window, using in-app fallback:', err)
      // Fallback: use the in-app countdown overlay
      setCountdownValue(countdownSecs)
      setActiveView('countdown')
    }
  }

  const handleStopRecording = async () => {
    // Update UI state immediately
    setRecording(false)
    setPaused(false)

    try {
      await invoke('stop_recording')
    } catch (err) {
      console.error('Failed to stop recording:', err)
    }

    // Hide overlay and make sure the main window is visible
    try { await invoke('hide_webcam_overlay') } catch (_) {}
    try { await invoke('show_main_window') } catch (_) {}

    // Open the recordings folder
    try {
      const dir = await resolvedSavePath()
      await invoke('open_folder', { path: dir })
    } catch (err) {
      console.error('Failed to open recordings folder:', err)
    }
  }

  const handlePauseResume = async () => {
    try {
      if (isPaused) {
        await invoke('resume_recording')
        setPaused(false)
      } else {
        await invoke('pause_recording')
        setPaused(true)
      }
    } catch (err) {
      console.error('Failed to pause/resume recording:', err)
    }
  }

  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }

  const handleOpenRecordings = async () => {
    try {
      const dir = await resolvedSavePath()
      await mkdir(dir, { recursive: true })
      await invoke('open_folder', { path: dir })
    } catch (err) {
      console.error('Failed to open recordings folder:', err)
    }
  }

  const handleHideToOverlay = async () => {
    try {
      await invoke('hide_and_show_overlay')
    } catch (err) {
      console.error('Failed to hide to overlay:', err)
    }
  }

  return (
    <div className="w-full max-w-5xl mx-auto glass-panel shadow-2xl overflow-hidden flex flex-col h-full max-h-full">
      {/* Recording Status Bar */}
      {isRecording && (
        <div className="flex items-center justify-between px-6 py-3 bg-red-500/10 border-b border-red-500/20">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
            </span>
            <span className="text-sm font-semibold text-red-400">Recording {formatTime(recordingElapsed)}</span>
            {isPaused && <span className="text-xs text-yellow-400 ml-2">(PAUSED)</span>}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePauseResume}
              className="px-3 py-1.5 text-sm font-medium rounded bg-slate-800 text-slate-300 hover:bg-slate-700 transition-colors"
            >
              {isPaused ? 'Resume' : 'Pause'}
            </button>
            <button
              onClick={handleHideToOverlay}
              className="px-3 py-1.5 text-sm font-medium rounded bg-primary/20 text-primary hover:bg-primary/30 transition-colors"
            >
              Hide
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto custom-scrollbar p-6">
        <div className="grid grid-cols-2 gap-6">
          <div className="space-y-6">
            <section>
              <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest mb-3">Capture Type</h3>
              <div className="flex bg-slate-800/40 p-1 rounded-lg">
                <button
                  onClick={() => setActiveTab('screenshot')}
                  className={`flex-1 px-4 py-2 text-sm font-medium rounded-md transition-all ${
                    activeTab === 'screenshot'
                      ? 'bg-background-dark text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <MaterialSymbol icon="photo_camera" className="text-sm mr-2" />
                  Screenshot
                </button>
                <button
                  onClick={() => setActiveTab('recording')}
                  className={`flex-1 px-4 py-2 text-sm font-medium rounded-md transition-all ${
                    activeTab === 'recording'
                      ? 'bg-background-dark text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <MaterialSymbol icon="videocam" className="text-sm mr-2" />
                  Screen Recording
                </button>
              </div>
            </section>

            <CaptureArea />
            <InputDevices />
          </div>

          <div>
            <WebcamOverlay />
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="p-8 border-t border-slate-800/50 bg-background-dark/60 backdrop-blur-md">
        {isRecording ? (
          <div className="flex items-center justify-between gap-6">
            <div className="flex gap-4">
              <button onClick={handleOpenRecordings} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-slate-300 transition-all">
                <MaterialSymbol icon="folder_open" className="text-lg" />
                <span className="text-sm font-medium">Recordings</span>
              </button>
            </div>

            <div className="flex gap-4">
              <button
                onClick={handlePauseResume}
                className={`flex items-center gap-3 px-8 h-14 rounded-xl font-bold text-lg transition-all ${
                  isPaused
                    ? 'bg-yellow-500 hover:bg-yellow-500/90 text-white shadow-lg shadow-yellow-500/20'
                    : 'bg-slate-700 hover:bg-slate-600 text-slate-300'
                }`}
              >
                <MaterialSymbol icon={isPaused ? "play_arrow" : "pause"} className="text-2xl" />
                {isPaused ? 'Resume' : 'Pause'}
              </button>
              <button
                onClick={handleStopRecording}
                className="flex items-center gap-3 px-8 h-14 bg-red-500 hover:bg-red-400 rounded-xl text-white font-bold text-lg shadow-2xl shadow-red-500/30 transition-all transform hover:scale-[1.02] active:scale-[0.98]"
              >
                <MaterialSymbol icon="stop" className="text-2xl" />
                Stop Recording
              </button>
            </div>

            <div className="w-[120px] text-right">
              <div className="text-xs text-slate-500 font-mono">ELAPSED</div>
              <div className="text-sm font-bold text-red-400">{formatTime(recordingElapsed)}</div>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-6">
            <div className="flex gap-4">
              <button onClick={handleOpenRecordings} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-slate-300 transition-all">
                <MaterialSymbol icon="folder_open" className="text-lg" />
                <span className="text-sm font-medium">Recordings</span>
              </button>
              {activeTab === 'recording' && (
                <div className="relative">
                  <select
                    value={delaySeconds}
                    onChange={(e) => setDelaySeconds(Number(e.target.value))}
                    className="bg-slate-800/40 border border-slate-700/50 rounded-lg h-10 px-3 pr-8 text-sm appearance-none focus:ring-2 focus:ring-primary/50 outline-none transition-all text-slate-300 cursor-pointer"
                  >
                    <option value={0}>Delay: Off</option>
                    <option value={3}>Delay: 3s</option>
                    <option value={5}>Delay: 5s</option>
                    <option value={10}>Delay: 10s</option>
                  </select>
                  <MaterialSymbol icon="expand_more" className="absolute right-2 top-2.5 pointer-events-none text-slate-500 text-sm" />
                </div>
              )}
            </div>

            <button
              onClick={handleStartRecording}
              className="flex-1 max-w-md h-14 bg-primary hover:bg-primary/90 rounded-xl flex items-center justify-center gap-3 text-white font-bold text-lg shadow-2xl shadow-primary/30 transition-all transform hover:scale-[1.02] active:scale-[0.98]"
            >
              <MaterialSymbol icon={activeTab === 'screenshot' ? "photo_camera" : "radio_button_checked"} className="animate-pulse" />
              {activeTab === 'screenshot' ? 'Take Screenshot' : 'Start Recording'}
            </button>

            <div className="w-[120px] text-right">
              <div className="text-xs text-slate-500 font-mono">AVAILABLE SPACE</div>
              <div className="text-sm font-bold text-slate-300">24.8 GB</div>
            </div>
          </div>
        )}
      </footer>
    </div>
  )
}
