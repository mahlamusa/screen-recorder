import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { useState } from 'react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'

export function Storage() {
  const { settings, updateStorage, saveSettings, resetToDefaults } = useSettingsStore()
  const [saveStatus, setSaveStatus] = useState(null)

  const handleBrowse = async () => {
    const selected = await openDialog({ directory: true, multiple: false })
    if (selected) {
      updateStorage('savePath', selected)
    }
  }

  const namingVariables = [
    { id: 'date', label: '{date}', desc: 'Current date (YYYY-MM-DD)' },
    { id: 'time', label: '{time}', desc: 'Current time (HH-MM-SS)' },
    { id: 'n', label: '{n}', desc: 'Incrementing number' },
  ]

  const formatBytes = (bytes) => {
    if (bytes === 0) return '0 Bytes'
    const k = 1024
    const sizes = ['Bytes', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i]
  }

  const currentDiskUsage = 15240000000 // ~15.2 GB (example)
  const diskSpaceWarning = settings.storage.diskWarningMB * 1024 * 1024

  return (
    <div className="p-8 max-w-4xl mx-auto">
      <div className="mb-10">
        <h2 className="text-4xl font-black text-slate-900 dark:text-slate-100 tracking-tight">Storage Settings</h2>
        <p className="text-slate-500 dark:text-slate-400 mt-2">Configure where recordings are saved and manage disk space.</p>
      </div>

      <div className="space-y-10">
        {/* Save Path */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Save Location</h3>
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium">Recording Save Path</label>
            <div className="flex gap-3">
              <input
                type="text"
                value={settings.storage.savePath}
                onChange={(e) => updateStorage('savePath', e.target.value)}
                className="flex-1 bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 text-sm focus:ring-2 focus:ring-primary outline-none"
                placeholder="~/Videos/Captures"
              />
              <button
                onClick={handleBrowse}
                className="px-5 py-3 bg-primary text-white rounded-lg font-medium text-sm hover:opacity-90 transition-opacity flex items-center gap-2"
              >
                <MaterialSymbol icon="folder_open" className="text-lg" />
                Browse
              </button>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              All recordings and screenshots will be saved to this location.
            </p>
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Auto-save Toggle */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Auto-save</h3>
          <div className="flex items-center justify-between p-4 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
            <div>
              <h4 className="font-semibold">Automatically Save Recordings</h4>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                Save recordings immediately when stopping. When disabled, you'll be prompted to save.
              </p>
            </div>
            <button
              onClick={() => updateStorage('autoSave', !settings.storage.autoSave)}
              className={`relative w-14 h-8 rounded-full transition-colors ${
                settings.storage.autoSave ? 'bg-primary' : 'bg-slate-400'
              }`}
            >
              <span
                className={`absolute top-1 w-6 h-6 bg-white rounded-full shadow-md transition-transform ${
                  settings.storage.autoSave ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* File Naming Pattern */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">File Naming</h3>
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium">Naming Pattern</label>
            <input
              type="text"
              value={settings.storage.namingPattern}
              onChange={(e) => updateStorage('namingPattern', e.target.value)}
              className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 text-sm focus:ring-2 focus:ring-primary outline-none"
              placeholder="Cap_{date}_{time}_{n}"
            />
            <p className="text-xs text-slate-500 mt-1">
              Example: <code className="px-1.5 py-0.5 bg-slate-300 dark:bg-slate-700 rounded text-xs">
                Cap_2026-03-02_14-30-45_001.mp4
              </code>
            </p>
          </div>

          {/* Variable Chips */}
          <div className="flex flex-wrap gap-2 mt-3">
            {namingVariables.map((variable) => (
              <button
                key={variable.id}
                onClick={() => {
                  const currentPattern = settings.storage.namingPattern
                  updateStorage('namingPattern', currentPattern + variable.label)
                }}
                className="px-3 py-1.5 rounded-md bg-primary/10 hover:bg-primary/20 text-primary text-sm font-medium transition-colors"
                title={variable.desc}
              >
                {variable.label}
              </button>
            ))}
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Disk Space Warning */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Disk Space Management</h3>

          {/* Disk Usage Display */}
          <div className="p-5 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-medium">Current Disk Usage</span>
              <span className="text-sm font-bold text-primary">{formatBytes(currentDiskUsage)}</span>
            </div>
            <div className="h-2 w-full bg-slate-300 dark:bg-slate-700 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-primary to-blue-400 rounded-full"
                style={{ width: '15%' }}
              />
            </div>
          </div>

          {/* Warning Threshold Slider */}
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <label className="text-sm font-medium">Low Disk Space Warning</label>
              <span className="text-sm text-slate-500">{settings.storage.diskWarningMB} MB</span>
            </div>
            <input
              type="range"
              min="100"
              max="5000"
              step="100"
              value={settings.storage.diskWarningMB}
              onChange={(e) => updateStorage('diskWarningMB', Number(e.target.value))}
              className="w-full h-2 bg-slate-300 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-primary"
            />
            <p className="text-xs text-slate-500">
              Show a warning when available disk space falls below this threshold.
            </p>
          </div>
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
