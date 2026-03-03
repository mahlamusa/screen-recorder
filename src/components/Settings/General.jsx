import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { useState } from 'react'

export function General() {
  const { settings, updateVideo, updateRecording, saveSettings, resetToDefaults } = useSettingsStore()
  const [saveStatus, setSaveStatus] = useState(null) // 'saved' | 'error' | null

  const resolutions = [
    { value: '3840x2160', label: '4K (3840 x 2160)' },
    { value: '1920x1080', label: '1080p (1920 x 1080)' },
    { value: '1280x720', label: '720p (1280 x 720)' },
  ]

  const frameRates = [
    { value: 60, label: '60 fps' },
    { value: 30, label: '30 fps' },
    { value: 24, label: '24 fps' },
  ]

  const countdownOptions = [
    { value: 'Off', label: 'Off' },
    { value: '3s', label: '3 seconds' },
    { value: '5s', label: '5 seconds' },
    { value: '10s', label: '10 seconds' },
  ]

  const cursorOptions = [
    { value: 'Always', label: 'Always Visible' },
    { value: 'OnClick', label: 'Only when clicking' },
    { value: 'Hidden', label: 'Hidden' },
  ]

  const shortcuts = [
    { icon: 'fiber_manual_record', label: 'Start/Stop Recording', keys: ['Ctrl', 'Alt', 'R'] },
    { icon: 'pause', label: 'Pause/Resume Recording', keys: ['Ctrl', 'Alt', 'P'] },
    { icon: 'screenshot_region', label: 'Take Screenshot', keys: ['Ctrl', 'P'] },
    { icon: 'person_pin_circle', label: 'Toggle Webcam', keys: ['Ctrl', 'Alt', 'W'] },
    { icon: 'mic_off', label: 'Mute Microphone', keys: ['Ctrl', 'Alt', 'M'] },
  ]

  return (
    <div className="p-8 max-w-4xl mx-auto">
      <div className="mb-10">
        <h2 className="text-4xl font-black text-slate-900 dark:text-slate-100 tracking-tight">General Settings</h2>
        <p className="text-slate-500 dark:text-slate-400 mt-2">Configure your recording preferences.</p>
      </div>

      <div className="space-y-10">
        {/* Video Quality Quick Form */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Video Quality</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium">Resolution</label>
              <select
                value={settings.video.resolution}
                onChange={(e) => updateVideo('resolution', e.target.value)}
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 pr-10 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                {resolutions.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium">Frame Rate</label>
              <select
                value={settings.video.fps}
                onChange={(e) => updateVideo('fps', Number(e.target.value))}
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 pr-10 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                {frameRates.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Recording Options */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Recording</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium">Countdown Timer</label>
              <select
                value={settings.recording.countdownTimer}
                onChange={(e) => updateRecording('countdownTimer', e.target.value)}
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 pr-10 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                {countdownOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium">Show Mouse Cursor</label>
              <select
                value={settings.recording.showCursor}
                onChange={(e) => updateRecording('showCursor', e.target.value)}
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 pr-10 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                {cursorOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Shortcuts Summary */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Keyboard Shortcuts</h3>
          <div className="space-y-3">
            {shortcuts.map((shortcut) => (
              <div
                key={shortcut.label}
                className="flex items-center justify-between p-4 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800"
              >
                <div className="flex items-center gap-4">
                  <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center">
                    <MaterialSymbol icon={shortcut.icon} className="text-primary" />
                  </div>
                  <span className="font-medium">{shortcut.label}</span>
                </div>
                <div className="flex gap-2">
                  {shortcut.keys.map((key, i) => (
                    <kbd
                      key={i}
                      className={`px-2 py-1 rounded text-xs font-mono shadow-sm ${
                        i === shortcut.keys.length - 1
                          ? 'bg-primary text-white'
                          : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      {key}
                    </kbd>
                  ))}
                </div>
              </div>
            ))}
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
