import { useEffect } from 'react'
import { useMediaDevices } from '../../hooks/useMediaDevices'
import { useMicLevel } from '../../hooks/useMicLevel'
import { useAudioSources } from '../../hooks/useAudioSources'
import { useAppStore } from '../../store/appStore'
import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { notifyError } from '../../utils/notify'

/**
 * The recorder captures audio from PulseAudio sources while the level meter
 * uses the browser's audio API; match them by name where possible.
 */
export function browserMicFor(micSource, microphones, audioDevices) {
  if (micSource === 'none') return null
  const pulse = microphones.find((m) => m.id === micSource)
  const match = pulse && audioDevices.find((d) => d.label && (d.label === pulse.name || d.label.includes(pulse.name) || pulse.name.includes(d.label)))
  return match?.deviceId || 'default'
}

export function MicLevelMeter({ deviceId }) {
  const { level, hasPermission, error } = useMicLevel(deviceId)
  if (!deviceId) return null
  return (
    <div className="p-3 rounded-lg bg-primary/5 border border-primary/10 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-primary uppercase">Mic Level</span>
        {hasPermission && (
          <span className="text-xs font-mono text-slate-400">{level.toFixed(0)}dB</span>
        )}
      </div>
      {hasPermission ? (
        <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-primary to-blue-400 transition-all duration-75"
            style={{ width: `${Math.max(0, Math.min(100, level + 60))}%` }}
          />
        </div>
      ) : (
        <p className="text-xs text-red-400">{error ? `Level meter unavailable: ${error}` : 'Waiting for microphone access…'}</p>
      )}
    </div>
  )
}

export function InputDevices() {
  const { videoDevices, audioDevices, isLoading: devicesLoading, error: deviceError, refresh: refreshDevices } = useMediaDevices()
  const { microphones, error: sourcesError, isLoading: sourcesLoading, refresh } = useAudioSources()
  const { selectedVideoDevice, setSelectedVideoDevice } = useAppStore()
  const micSource = useSettingsStore((s) => s.settings.audio.micSource)
  const persistQuickSetting = useSettingsStore((s) => s.persistQuickSetting)

  // Select the first camera when none (or a vanished one) is selected
  useEffect(() => {
    if (videoDevices.length > 0 && !videoDevices.find((d) => d.deviceId === selectedVideoDevice)) {
      setSelectedVideoDevice(videoDevices[0].deviceId)
    }
  }, [videoDevices, selectedVideoDevice, setSelectedVideoDevice])

  const selectClass = 'w-full bg-white dark:bg-slate-800/40 border border-slate-300 dark:border-slate-700/50 rounded-lg h-10 px-3 text-sm appearance-none focus:ring-2 focus:ring-primary/50 outline-none transition-all'

  return (
    <section className="space-y-4">
      <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest">Input Devices</h3>

      <div className="space-y-3">
        {/* Video Source */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <MaterialSymbol icon="videocam" className="text-sm" />
              Video Source
            </label>
            <button
              onClick={refreshDevices}
              disabled={devicesLoading}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-800 transition-colors"
              title="Look for cameras again"
            >
              <MaterialSymbol icon="refresh" className={`text-sm ${devicesLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="relative">
            <select
              value={selectedVideoDevice}
              onChange={(e) => setSelectedVideoDevice(e.target.value)}
              className={selectClass}
            >
              {videoDevices.length === 0 && (
                <option value="">{devicesLoading ? 'Looking for cameras…' : 'No camera found'}</option>
              )}
              {videoDevices.map((device, idx) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
            <MaterialSymbol icon="expand_more" className="absolute right-3 top-2.5 pointer-events-none text-slate-500 text-sm" />
          </div>
          {deviceError && <p className="text-xs text-red-400 select-text">{deviceError}</p>}
        </div>

        {/* Microphone (PulseAudio source used by the recorder) */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <MaterialSymbol icon="mic" className="text-sm" />
              Microphone
            </label>
            <button
              onClick={refresh}
              disabled={sourcesLoading}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-800 transition-colors"
              title="Refresh microphone list"
            >
              <MaterialSymbol icon="refresh" className={`text-sm ${sourcesLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="relative">
            <select
              value={micSource}
              onChange={(e) => persistQuickSetting('audio', 'micSource', e.target.value)
                .catch((err) => notifyError("Couldn't save the microphone choice — it applies now but will reset on restart", err))}
              className={selectClass}
            >
              <option value="default">System default microphone</option>
              <option value="none">No microphone</option>
              {microphones.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
              {micSource !== 'default' && micSource !== 'none' && !microphones.find((m) => m.id === micSource) && (
                <option value={micSource}>{micSource} (not connected)</option>
              )}
            </select>
            <MaterialSymbol icon="expand_more" className="absolute right-3 top-2.5 pointer-events-none text-slate-500 text-sm" />
          </div>
          {sourcesError && <p className="text-xs text-red-400">{sourcesError}</p>}
        </div>
      </div>

      {/* Wait for both device lists so the meter opens the mic only once */}
      {!sourcesLoading && !devicesLoading && (
        <MicLevelMeter deviceId={browserMicFor(micSource, microphones, audioDevices)} />
      )}
    </section>
  )
}
