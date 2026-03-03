import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { useState } from 'react'

export function Shortcuts() {
  const { settings, updateShortcuts, saveSettings, resetToDefaults } = useSettingsStore()
  const [recordingShortcut, setRecordingShortcut] = useState(false)
  const [saveStatus, setSaveStatus] = useState(null)

  const shortcuts = [
    {
      id: 'startStop',
      icon: 'fiber_manual_record',
      label: 'Start/Stop Recording',
      description: 'Begin or end a screen recording',
      keys: settings.shortcuts.startStop,
    },
    {
      id: 'pauseResume',
      icon: 'pause',
      label: 'Pause/Resume Recording',
      description: 'Pause or resume an active recording',
      keys: settings.shortcuts.pauseResume,
    },
    {
      id: 'screenshot',
      icon: 'screenshot_region',
      label: 'Take Screenshot',
      description: 'Capture the current screen',
      keys: settings.shortcuts.screenshot,
    },
    {
      id: 'toggleWebcam',
      icon: 'person_pin_circle',
      label: 'Toggle Webcam',
      description: 'Show or hide webcam overlay',
      keys: settings.shortcuts.toggleWebcam,
    },
    {
      id: 'muteMic',
      icon: 'mic_off',
      label: 'Mute Microphone',
      description: 'Mute or unmute the microphone',
      keys: settings.shortcuts.muteMic,
    },
    {
      id: 'showHide',
      icon: 'visibility',
      label: 'Show/Hide App',
      description: 'Show or hide the application window',
      keys: settings.shortcuts.showHide,
    },
  ]

  const parseKeys = (shortcutString) => {
    return shortcutString.split('+').map(k => k.trim())
  }

  return (
    <div className="p-8 max-w-4xl mx-auto">
      <div className="mb-10">
        <h2 className="text-4xl font-black text-slate-900 dark:text-slate-100 tracking-tight">Keyboard Shortcuts</h2>
        <p className="text-slate-500 dark:text-slate-400 mt-2">Customize global keyboard shortcuts for quick actions.</p>
      </div>

      <div className="space-y-4">
        {shortcuts.map((shortcut) => (
          <div
            key={shortcut.id}
            className="flex items-center justify-between p-5 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 hover:border-primary/30 transition-colors"
          >
            <div className="flex items-center gap-4 flex-1">
              <div className="size-12 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                <MaterialSymbol icon={shortcut.icon} className="text-primary text-xl" />
              </div>
              <div>
                <h4 className="font-semibold">{shortcut.label}</h4>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{shortcut.description}</p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex gap-1.5">
                {parseKeys(shortcut.keys).map((key, i) => (
                  <kbd
                    key={i}
                    className="px-2.5 py-1.5 rounded-md bg-slate-300 dark:bg-slate-700 text-sm font-mono font-semibold shadow-sm"
                  >
                    {key}
                  </kbd>
                ))}
              </div>
              <button
                onClick={() => setRecordingShortcut(shortcut.id)}
                className="ml-4 px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-primary dark:hover:text-primary transition-colors"
              >
                Change
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Info Box */}
      <div className="mt-8 p-4 rounded-xl bg-blue-500/5 border border-blue-500/20">
        <div className="flex items-start gap-3">
          <MaterialSymbol icon="info" className="text-blue-500 text-xl" />
          <div className="text-sm text-slate-600 dark:text-slate-400">
            <strong className="text-slate-900 dark:text-slate-100">Note:</strong> Some shortcuts may conflict with system shortcuts. Make sure to choose combinations that don't interfere with other applications.
          </div>
        </div>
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
