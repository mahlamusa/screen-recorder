import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { SettingsFooter } from './SettingsFooter'
import { useAudioSources } from '../../hooks/useAudioSources'
import { useMediaDevices } from '../../hooks/useMediaDevices'
import { MicLevelMeter, browserMicFor } from '../MainCapture/InputDevices'

const formatTabs = [
  { id: 'aac', label: 'AAC' },
  { id: 'mp3', label: 'MP3' },
  { id: 'flac', label: 'FLAC' },
]

const formatInfo = {
  aac: 'Best compression, widely supported',
  mp3: 'Universal compatibility',
  flac: 'Lossless quality, larger files',
}

const bitrates = [
  { value: 320, label: '320 kbps (Highest)' },
  { value: 256, label: '256 kbps (High)' },
  { value: 192, label: '192 kbps (Medium)' },
  { value: 128, label: '128 kbps (Standard)' },
]

// Which audio codec the recorder really uses for a container (mirrors main.rs)
function effectiveCodecNote(videoFormat, audioFormat) {
  if (videoFormat === 'webm') return 'WebM recordings always use Opus audio.'
  if (videoFormat === 'avi') return 'AVI recordings always use MP3 audio.'
  if (videoFormat === 'mov' && audioFormat === 'flac') return 'MOV does not support FLAC; AAC is used instead.'
  return null
}

export function Audio() {
  const { settings, updateAudio } = useSettingsStore()
  const { microphones, monitors, error: sourcesError, isLoading, refresh } = useAudioSources()
  const { audioDevices } = useMediaDevices()
  const audio = settings.audio
  const codecNote = effectiveCodecNote(settings.video.format, audio.outputFormat)
  const noAudio = audio.muteSystemAudio && audio.micSource === 'none'

  const selectClass = 'bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-2 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer max-w-xs'
  const unknown = (value, list) => value !== 'default' && value !== 'none' && !list.find((s) => s.id === value)

  return (
    <div className="p-8 max-w-4xl mx-auto">
      <div className="mb-10">
        <h2 className="text-4xl font-black text-slate-900 dark:text-slate-100 tracking-tight">Audio Settings</h2>
        <p className="text-slate-500 dark:text-slate-400 mt-2">Configure audio input sources and recording quality.</p>
      </div>

      <div className="space-y-10">
        {/* Audio Sources */}
        <section className="space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-xl font-bold tracking-tight">Audio Sources</h3>
            <button
              onClick={refresh}
              disabled={isLoading}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm text-slate-500 hover:text-primary hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
            >
              <MaterialSymbol icon="refresh" className={`text-lg ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          {sourcesError && (
            <p className="text-sm text-red-500 flex items-start gap-2">
              <MaterialSymbol icon="error" className="text-lg" />
              <span>Audio devices couldn't be listed: {sourcesError}</span>
            </p>
          )}

          {/* System Audio */}
          <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-4">
              <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <MaterialSymbol icon="volume_up" className="text-primary" />
              </div>
              <div>
                <h4 className="font-semibold">Record System Audio</h4>
                <p className="text-sm text-slate-500 dark:text-slate-400">Sound playing on this computer</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <select
                value={audio.systemSource}
                onChange={(e) => updateAudio('systemSource', e.target.value)}
                disabled={audio.muteSystemAudio}
                className={`${selectClass} disabled:opacity-50`}
              >
                <option value="default">Default output</option>
                {monitors.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
                {unknown(audio.systemSource, monitors) && (
                  <option value={audio.systemSource}>{audio.systemSource} (not connected)</option>
                )}
              </select>
              <button
                onClick={() => updateAudio('muteSystemAudio', !audio.muteSystemAudio)}
                role="switch"
                aria-checked={!audio.muteSystemAudio}
                title={audio.muteSystemAudio ? 'System audio is not recorded' : 'System audio is recorded'}
                className={`relative w-14 h-8 flex-shrink-0 rounded-full transition-colors ${
                  !audio.muteSystemAudio ? 'bg-primary' : 'bg-slate-400'
                }`}
              >
                <span
                  className={`absolute top-1 w-6 h-6 bg-white rounded-full shadow-md transition-transform ${
                    !audio.muteSystemAudio ? 'translate-x-7' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Microphone */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium">Microphone Input</label>
              <select
                value={audio.micSource}
                onChange={(e) => updateAudio('micSource', e.target.value)}
                className={selectClass}
              >
                <option value="default">Default microphone</option>
                <option value="none">No microphone</option>
                {microphones.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
                {unknown(audio.micSource, microphones) && (
                  <option value={audio.micSource}>{audio.micSource} (not connected)</option>
                )}
              </select>
            </div>
            {unknown(audio.micSource, microphones) && !isLoading && !sourcesError && (
              <p className="text-xs text-yellow-600 dark:text-yellow-500">
                The selected microphone is not connected — recording will fail to start. Plug it in or choose another microphone.
              </p>
            )}
            <MicLevelMeter deviceId={browserMicFor(audio.micSource, microphones, audioDevices)} />
          </div>

          {noAudio && (
            <p className="text-sm text-slate-500 flex items-center gap-2">
              <MaterialSymbol icon="volume_off" className="text-lg" />
              Both sources are off — recordings will have no sound.
            </p>
          )}
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Microphone Gain */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Microphone Boost</h3>
          <div className={`space-y-3 ${audio.micSource === 'none' ? 'opacity-50' : ''}`}>
            <div className="flex justify-between items-center">
              <label className="text-sm font-medium">Gain</label>
              <span className="text-sm text-slate-500">+{audio.micGain}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              value={audio.micGain}
              disabled={audio.micSource === 'none'}
              onChange={(e) => updateAudio('micGain', Number(e.target.value))}
              className="w-full h-2 bg-slate-300 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-primary"
            />
            <div className="flex justify-between text-xs text-slate-500">
              <span>0%</span>
              <span>50%</span>
              <span>100%</span>
            </div>
            <p className="text-xs text-slate-500">Applied to the microphone in the recording (not to the live meter above).</p>
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Output Format */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Output Format</h3>

          <div className="flex gap-2 p-1 bg-slate-200 dark:bg-slate-800 rounded-lg">
            {formatTabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => updateAudio('outputFormat', tab.id)}
                className={`flex-1 px-4 py-2 rounded-md text-sm font-medium transition-all ${
                  audio.outputFormat === tab.id
                    ? 'bg-white dark:bg-slate-700 text-primary shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="p-4 rounded-xl bg-primary/5 border border-primary/20">
            <div className="flex items-start gap-3">
              <MaterialSymbol icon="info" className="text-primary text-xl" />
              <div>
                <h4 className="font-semibold text-sm">{audio.outputFormat.toUpperCase()} Format</h4>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  {formatInfo[audio.outputFormat]}
                </p>
                {codecNote && (
                  <p className="text-sm text-yellow-600 dark:text-yellow-500 mt-1">{codecNote} Change the video format in Settings → Video Quality.</p>
                )}
              </div>
            </div>
          </div>

          {audio.outputFormat !== 'flac' ? (
            <div className="space-y-3">
              <label className="text-sm font-medium">Bitrate</label>
              <select
                value={audio.bitrate}
                onChange={(e) => updateAudio('bitrate', Number(e.target.value))}
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                {bitrates.map((b) => (
                  <option key={b.value} value={b.value}>{b.label}</option>
                ))}
              </select>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <MaterialSymbol icon="check_circle" className="text-green-500" />
                <span className="text-sm">Lossless audio quality - no compression applied</span>
              </div>
            </div>
          )}
        </section>
      </div>

      <SettingsFooter />
    </div>
  )
}
