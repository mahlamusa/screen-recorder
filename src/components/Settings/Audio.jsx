import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { useState } from 'react'

export function Audio() {
  const { settings, updateAudio, saveSettings, resetToDefaults } = useSettingsStore()
  const [activeFormatTab, setActiveFormatTab] = useState(settings.audio.outputFormat)
  const [saveStatus, setSaveStatus] = useState(null)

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

  return (
    <div className="p-8 max-w-4xl mx-auto">
      <div className="mb-10">
        <h2 className="text-4xl font-black text-slate-900 dark:text-slate-100 tracking-tight">Audio Settings</h2>
        <p className="text-slate-500 dark:text-slate-400 mt-2">Configure audio input sources and recording quality.</p>
      </div>

      <div className="space-y-10">
        {/* Audio Sources */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Audio Sources</h3>

          {/* System Audio */}
          <div className="flex items-center justify-between p-4 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-4">
              <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <MaterialSymbol icon="volume_up" className="text-primary" />
              </div>
              <div>
                <h4 className="font-semibold">System Audio</h4>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {settings.audio.systemSource || 'Default Output'}
                </p>
              </div>
            </div>
            <button
              onClick={() => updateAudio('muteSystemAudio', !settings.audio.muteSystemAudio)}
              className={`relative w-14 h-8 rounded-full transition-colors ${
                !settings.audio.muteSystemAudio ? 'bg-primary' : 'bg-slate-400'
              }`}
            >
              <span
                className={`absolute top-1 w-6 h-6 bg-white rounded-full shadow-md transition-transform ${
                  !settings.audio.muteSystemAudio ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Microphone */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium">Microphone Input</label>
              <select
                value={settings.audio.micSource}
                onChange={(e) => updateAudio('micSource', e.target.value)}
                className="bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-2 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                <option value="default">Default Microphone</option>
                <option value="mic1">Built-in Microphone</option>
                <option value="mic2">USB Microphone</option>
              </select>
            </div>

            {/* Mic Level Meter */}
            <div className="p-4 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-primary uppercase">Microphone Level</span>
                <span className="text-xs font-mono text-slate-400">-12dB</span>
              </div>
              <div className="h-1.5 w-full bg-slate-300 dark:bg-slate-700 rounded-full overflow-hidden">
                <div className="h-full bg-gradient-to-r from-primary to-blue-400 rounded-full" style={{ width: '65%' }} />
              </div>
            </div>
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Microphone Gain */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Microphone Boost</h3>
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <label className="text-sm font-medium">Gain</label>
              <span className="text-sm text-slate-500">+{settings.audio.micGain}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              value={settings.audio.micGain}
              onChange={(e) => updateAudio('micGain', Number(e.target.value))}
              className="w-full h-2 bg-slate-300 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-primary"
            />
            <div className="flex justify-between text-xs text-slate-500">
              <span>0%</span>
              <span>50%</span>
              <span>100%</span>
            </div>
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Output Format */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Output Format</h3>

          {/* Format Tabs */}
          <div className="flex gap-2 p-1 bg-slate-200 dark:bg-slate-800 rounded-lg">
            {formatTabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveFormatTab(tab.id)
                  updateAudio('outputFormat', tab.id)
                }}
                className={`flex-1 px-4 py-2 rounded-md text-sm font-medium transition-all ${
                  activeFormatTab === tab.id
                    ? 'bg-white dark:bg-slate-700 text-primary shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Format Info */}
          <div className="p-4 rounded-xl bg-primary/5 border border-primary/20">
            <div className="flex items-start gap-3">
              <MaterialSymbol icon="info" className="text-primary text-xl" />
              <div>
                <h4 className="font-semibold text-sm">{activeFormatTab.toUpperCase()} Format</h4>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  {formatInfo[activeFormatTab]}
                </p>
              </div>
            </div>
          </div>

          {/* Format-specific Settings */}
          {activeFormatTab === 'aac' && (
            <div className="space-y-3">
              <label className="text-sm font-medium">Bitrate</label>
              <select
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                <option>320 kbps (Highest)</option>
                <option selected>256 kbps (High)</option>
                <option>192 kbps (Medium)</option>
                <option>128 kbps (Standard)</option>
              </select>
            </div>
          )}

          {activeFormatTab === 'mp3' && (
            <div className="space-y-3">
              <label className="text-sm font-medium">Bitrate</label>
              <select
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                <option>320 kbps (Highest)</option>
                <option selected>256 kbps (High)</option>
                <option>192 kbps (Medium)</option>
                <option>128 kbps (Standard)</option>
              </select>
            </div>
          )}

          {activeFormatTab === 'flac' && (
            <div className="p-4 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <MaterialSymbol icon="check_circle" className="text-green-500" />
                <span className="text-sm">Lossless audio quality - no compression applied</span>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between pt-8 mt-8 border-t border-slate-200 dark:border-slate-800">
        {saveStatus === 'saved' && (
          <span className="text-sm text-green-500 flex items-center gap-1">
            <MaterialSymbol icon="check_circle" className="text-sm" />
            Settings saved successfully
          </span>
        )}
        {saveStatus === 'error' && (
          <span className="text-sm text-red-500 flex items-center gap-1">
            <MaterialSymbol icon="error" className="text-sm" />
            Failed to save settings
          </span>
        )}
        {saveStatus === null && <span />}
        <div className="flex items-center justify-end gap-4">
          <button
            onClick={() => {
              resetToDefaults()
              setSaveStatus(null)
            }}
            className="px-6 py-2.5 rounded-lg font-semibold text-sm hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
          >
            Reset to Defaults
          </button>
          <button
            onClick={async () => {
              const success = await saveSettings()
              setSaveStatus(success ? 'saved' : 'error')
              setTimeout(() => setSaveStatus(null), 3000)
            }}
            className="px-8 py-2.5 rounded-lg bg-primary text-white font-semibold text-sm hover:opacity-90 transition-opacity shadow-lg shadow-primary/25"
          >
            Save Changes
          </button>
        </div>
      </div>
    </div>
  )
}
