import { useEffect } from 'react'
import { useAppStore } from '../../store/appStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { CaptureArea } from './CaptureArea'
import { InputDevices } from './InputDevices'
import { WebcamOverlay } from './WebcamOverlay'
import { open } from '@tauri-apps/plugin-shell'
import { homeDir } from '@tauri-apps/api/path'
import { invoke } from '@tauri-apps/api/core'

export function MainCapture() {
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

  const handleStartRecording = () => {
    setCountdownValue(delaySeconds > 0 ? delaySeconds : 3)
    setActiveView('countdown')
  }

  const handleStopRecording = () => {
    setRecording(false)
    setPaused(false)
  }

  const handlePauseResume = () => {
    if (isPaused) {
      setPaused(false)
    } else {
      setPaused(true)
    }
  }

  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }

  const handleOpenRecordings = async () => {
    try {
      const home = await homeDir()
      const recordingsPath = `${home}/Videos/Captures`
      // Use open from @tauri-apps/plugin-shell to open the folder
      await open(recordingsPath)
    } catch (err) {
      console.error('Failed to open recordings folder:', err)
      // Try alternate path if the default doesn't exist
      try {
        const home = await homeDir()
        const videosPath = `${home}/Videos`
        await open(videosPath)
      } catch (fallbackErr) {
        console.error('Failed to open Videos folder:', fallbackErr)
      }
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
      {/* Recording Status Bar - Only shows when recording */}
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
          {/* Left Column - Capture Type + Capture Area + Input Devices */}
          <div className="space-y-6">
            {/* Capture Type Toggle */}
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

          {/* Right Column - Webcam Overlay */}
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
              <select
                value={delaySeconds}
                onChange={(e) => setDelaySeconds(Number(e.target.value))}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-slate-300 transition-all border-none outline-none cursor-pointer"
              >
                <option value={0}>Delay: Off</option>
                <option value={3}>Delay: 3s</option>
                <option value={5}>Delay: 5s</option>
                <option value={10}>Delay: 10s</option>
              </select>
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
