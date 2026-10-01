import { useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useAppStore } from '../../store/appStore'
import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { CaptureArea } from './CaptureArea'
import { InputDevices } from './InputDevices'
import { WebcamOverlay } from './WebcamOverlay'
import { useDiskSpace, formatBytes } from '../../hooks/useDiskSpace'
import { notifyError } from '../../utils/notify'
import { hideWindow } from '../../utils/windows'
import { useRecordingClock, formatDuration } from '../../hooks/useRecordingClock'
import {
  takeScreenshot, startRecordingFlow, stopRecording, togglePause, openRecordingsFolder, pickVideoToEdit,
} from '../../utils/captureActions'

const countdownOptions = [
  { value: 'Off', label: 'Delay: Off' },
  { value: '3s', label: 'Delay: 3s' },
  { value: '5s', label: 'Delay: 5s' },
  { value: '10s', label: 'Delay: 10s' },
]

export function MainCapture() {
  const savePath = useSettingsStore((state) => state.settings.storage.savePath)
  const diskWarningMB = useSettingsStore((state) => state.settings.storage.diskWarningMB)
  const countdownTimer = useSettingsStore((state) => state.settings.recording.countdownTimer)
  const persistQuickSetting = useSettingsStore((state) => state.persistQuickSetting)

  const activeTab = useAppStore((s) => s.activeTab)
  const setActiveTab = useAppStore((s) => s.setActiveTab)
  const isRecording = useAppStore((s) => s.isRecording)
  const isPaused = useAppStore((s) => s.isPaused)
  const { elapsed } = useRecordingClock(isRecording)

  // Which action is in flight, so buttons can show progress and ignore repeat clicks
  const [pending, setPending] = useState(null) // 'capture' | 'stop' | 'pause' | null
  const { info: disk, error: diskError } = useDiskSpace(savePath, isRecording)
  const lowDisk = disk && disk.availableBytes < diskWarningMB * 1024 * 1024

  const run = (name, action) => async () => {
    if (pending) return
    setPending(name)
    try {
      await action()
    } finally {
      setPending(null)
    }
  }

  const handleCapture = run('capture', () => (activeTab === 'screenshot' ? takeScreenshot() : startRecordingFlow()))
  const handleStopRecording = run('stop', stopRecording)
  const handlePauseResume = run('pause', togglePause)

  const handleHideToOverlay = async () => {
    try {
      await invoke('show_webcam_overlay')
      await hideWindow('main')
    } catch (err) {
      notifyError("Couldn't switch to the floating recording controls", err,
        'The recording is still running. Use Stop in this window instead.')
    }
  }

  const spinner = <MaterialSymbol icon="progress_activity" className="text-2xl animate-spin" />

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
            <span className="text-sm font-semibold text-red-400">Recording {formatDuration(elapsed)}</span>
            {isPaused && <span className="text-xs text-yellow-400 ml-2">(PAUSED)</span>}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePauseResume}
              disabled={!!pending}
              className="px-3 py-1.5 text-sm font-medium rounded bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-700 transition-colors disabled:opacity-50"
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
              <div className="flex bg-white dark:bg-slate-800/40 p-1 rounded-lg">
                <button
                  onClick={() => setActiveTab('screenshot')}
                  className={`flex-1 flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-all ${
                    activeTab === 'screenshot'
                      ? 'bg-background-dark text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <MaterialSymbol icon="photo_camera" className="text-lg" />
                  Screenshot
                </button>
                <button
                  onClick={() => setActiveTab('recording')}
                  className={`flex-1 flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-all ${
                    activeTab === 'recording'
                      ? 'bg-background-dark text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <MaterialSymbol icon="videocam" className="text-lg" />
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
      <footer className="p-8 border-t border-slate-200 dark:border-slate-800/50 bg-white/70 dark:bg-background-dark/60 backdrop-blur-md">
        {isRecording ? (
          <div className="flex items-center justify-between gap-6">
            <div className="flex gap-4">
              <button onClick={openRecordingsFolder} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-200 dark:bg-slate-800/60 hover:bg-slate-300 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-all">
                <MaterialSymbol icon="folder_open" className="text-lg" />
                <span className="text-sm font-medium">Recordings</span>
              </button>
            </div>

            <div className="flex gap-4">
              <button
                onClick={handlePauseResume}
                disabled={!!pending}
                className={`flex items-center gap-3 px-8 h-14 rounded-xl font-bold text-lg transition-all disabled:opacity-60 ${
                  isPaused
                    ? 'bg-yellow-500 hover:bg-yellow-500/90 text-white shadow-lg shadow-yellow-500/20'
                    : 'bg-slate-700 hover:bg-slate-600 text-slate-600 dark:text-slate-300'
                }`}
              >
                {pending === 'pause' ? spinner : <MaterialSymbol icon={isPaused ? 'play_arrow' : 'pause'} className="text-2xl" />}
                {isPaused ? 'Resume' : 'Pause'}
              </button>
              <button
                onClick={handleStopRecording}
                disabled={!!pending}
                className="flex items-center gap-3 px-8 h-14 bg-red-500 hover:bg-red-400 rounded-xl text-white font-bold text-lg shadow-2xl shadow-red-500/30 transition-all transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 disabled:hover:scale-100"
              >
                {pending === 'stop' ? spinner : <MaterialSymbol icon="stop" className="text-2xl" />}
                {pending === 'stop' ? 'Stopping…' : 'Stop Recording'}
              </button>
            </div>

            <div className="w-[120px] text-right">
              <div className="text-xs text-slate-500 font-mono">ELAPSED</div>
              <div className="text-sm font-bold text-red-400">{formatDuration(elapsed)}</div>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-6">
            <div className="flex gap-4">
              <button onClick={openRecordingsFolder} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-200 dark:bg-slate-800/60 hover:bg-slate-300 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-all">
                <MaterialSymbol icon="folder_open" className="text-lg" />
                <span className="text-sm font-medium">Recordings</span>
              </button>
              <button
                onClick={pickVideoToEdit}
                title="Trim, cut and export a recording"
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-200 dark:bg-slate-800/60 hover:bg-slate-300 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-all"
              >
                <MaterialSymbol icon="movie_edit" className="text-lg" />
                <span className="text-sm font-medium">Edit Video</span>
              </button>
              {activeTab === 'recording' && (
                <div className="relative">
                  <select
                    value={countdownTimer}
                    onChange={(e) => persistQuickSetting('recording', 'countdownTimer', e.target.value)
                      .catch((err) => notifyError("Couldn't save the delay — it applies now but will reset on restart", err))}
                    title="Countdown before recording starts (also in Settings → General)"
                    className="bg-white dark:bg-slate-800/40 border border-slate-300 dark:border-slate-700/50 rounded-lg h-10 px-3 pr-8 text-sm appearance-none focus:ring-2 focus:ring-primary/50 outline-none transition-all text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    {countdownOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                  <MaterialSymbol icon="expand_more" className="absolute right-2 top-2.5 pointer-events-none text-slate-500 text-sm" />
                </div>
              )}
            </div>

            <button
              onClick={handleCapture}
              disabled={!!pending}
              className="flex-1 max-w-md h-14 bg-primary hover:bg-primary/90 rounded-xl flex items-center justify-center gap-3 text-white font-bold text-lg shadow-2xl shadow-primary/30 transition-all transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 disabled:hover:scale-100 disabled:cursor-wait"
            >
              {pending === 'capture'
                ? spinner
                : <MaterialSymbol icon={activeTab === 'screenshot' ? 'photo_camera' : 'radio_button_checked'} className="animate-pulse" />}
              {pending === 'capture'
                ? (activeTab === 'screenshot' ? 'Capturing…' : 'Starting…')
                : (activeTab === 'screenshot' ? 'Take Screenshot' : 'Start Recording')}
            </button>

            <div className="w-[120px] text-right" title={diskError || (disk ? `${formatBytes(disk.availableBytes)} free of ${formatBytes(disk.totalBytes)}` : '')}>
              <div className="text-xs text-slate-500 font-mono">AVAILABLE SPACE</div>
              <div className={`flex items-center justify-end gap-1 text-sm font-bold ${lowDisk ? 'text-yellow-400' : diskError ? 'text-red-400' : 'text-slate-600 dark:text-slate-300'}`}>
                {lowDisk && <MaterialSymbol icon="warning" className="text-base" />}
                {disk ? formatBytes(disk.availableBytes) : diskError ? 'Unknown' : '…'}
              </div>
            </div>
          </div>
        )}
      </footer>
    </div>
  )
}
