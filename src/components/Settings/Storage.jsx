import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { SettingsFooter } from './SettingsFooter'
import { useState } from 'react'
import { useDiskSpace, formatBytes } from '../../hooks/useDiskSpace'
import { previewFileName } from '../../utils/fs'
import { explainError } from '../../utils/errors'
import { open as openDialog } from '@tauri-apps/plugin-dialog'

export function Storage() {
  const { settings, updateStorage } = useSettingsStore()

  const [browseError, setBrowseError] = useState(null)
  const { info: disk, error: diskError } = useDiskSpace(settings.storage.savePath)

  const handleBrowse = async () => {
    setBrowseError(null)
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: 'Choose where to save captures',
        defaultPath: settings.storage.savePath.startsWith('~') ? undefined : settings.storage.savePath,
      })
      if (selected) {
        updateStorage('savePath', selected)
      }
    } catch (err) {
      const { detail, hint } = explainError(err)
      setBrowseError(`Couldn't open the folder picker: ${detail}. ${hint}`)
    }
  }

  const namingVariables = [
    { id: 'date', label: '{date}', desc: 'Current date (YYYY-MM-DD)' },
    { id: 'time', label: '{time}', desc: 'Current time (HH-MM-SS)' },
    { id: 'n', label: '{n}', desc: 'Incrementing number' },
  ]

  const usedPercent = disk ? Math.round((disk.usedBytes / disk.totalBytes) * 100) : 0
  const lowDisk = disk && disk.availableBytes < settings.storage.diskWarningMB * 1024 * 1024
  const savePathEmpty = !settings.storage.savePath.trim()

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
              All recordings and screenshots will be saved to this location. It is created automatically if it doesn't exist.
            </p>
            {savePathEmpty && (
              <p className="text-xs text-red-500">The save location is empty — captures can't be saved until you enter a folder or click Browse.</p>
            )}
            {browseError && <p className="text-xs text-red-500">{browseError}</p>}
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
                Save recordings to the save location when stopping. When disabled, you'll be asked where to save each recording.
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
              Next file: <code className="px-1.5 py-0.5 bg-slate-300 dark:bg-slate-700 rounded text-xs">
                {previewFileName(settings.storage.namingPattern, settings.video.format)}
              </code>
              {!settings.storage.namingPattern.includes('{n}') && !settings.storage.namingPattern.includes('{time}') && (
                <span className="block mt-1 text-yellow-600 dark:text-yellow-500">
                  Without {'{time}'} or {'{n}'}, a number is appended automatically so existing files are never overwritten.
                </span>
              )}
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
              <span className="text-sm font-medium">Disk Usage (save location)</span>
              <span className={`text-sm font-bold ${lowDisk ? 'text-yellow-500' : 'text-primary'}`}>
                {disk ? `${formatBytes(disk.availableBytes)} free of ${formatBytes(disk.totalBytes)}` : diskError ? 'Unavailable' : 'Checking…'}
              </span>
            </div>
            <div className="h-2 w-full bg-slate-300 dark:bg-slate-700 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full ${lowDisk ? 'bg-yellow-500' : 'bg-gradient-to-r from-primary to-blue-400'}`}
                style={{ width: `${usedPercent}%` }}
              />
            </div>
            {diskError && <p className="text-xs text-red-500 mt-2">Couldn't read disk usage: {diskError}</p>}
            {lowDisk && (
              <p className="text-xs text-yellow-600 dark:text-yellow-500 mt-2">
                Free space is below your warning threshold. Free up space or choose a save location on another drive.
              </p>
            )}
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
              You'll be warned before capturing when available disk space falls below this threshold.
            </p>
          </div>
        </section>
      </div>

      <SettingsFooter />
    </div>
  )
}
