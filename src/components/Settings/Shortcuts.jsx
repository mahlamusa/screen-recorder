import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { useAppStore } from '../../store/appStore'
import { SettingsFooter } from './SettingsFooter'
import { useEffect, useState } from 'react'

export function Shortcuts() {
  const { settings, updateShortcuts } = useSettingsStore()
  const [recordingShortcut, setRecordingShortcut] = useState(null) // id being changed
  const [captureError, setCaptureError] = useState(null)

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
    return (shortcutString || '').split('+').map(k => k.trim()).filter(Boolean)
  }

  // Global shortcuts are suspended while capturing, otherwise an existing
  // combination would trigger its action instead of reaching this page
  const setCapturingShortcut = useAppStore((s) => s.setCapturingShortcut)
  useEffect(() => {
    setCapturingShortcut(!!recordingShortcut)
    return () => setCapturingShortcut(false)
  }, [recordingShortcut, setCapturingShortcut])

  // While "Change" is active, the next key combination becomes the shortcut
  useEffect(() => {
    if (!recordingShortcut) return
    const onKeyDown = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecordingShortcut(null)
        setCaptureError(null)
        return
      }
      const combo = comboFromEvent(e)
      if (!combo) return // only a modifier so far — wait for the main key
      const clash = shortcuts.find((s) => s.id !== recordingShortcut && s.keys === combo)
      if (clash) {
        setCaptureError(`${combo} is already used for "${clash.label}". Press a different combination, or Esc to cancel.`)
        return
      }
      const needsModifier = /^[A-Z0-9]$/.test(combo) || combo === 'Space' || combo === 'Enter' || combo === 'Tab' || combo === 'Backspace'
      if (needsModifier) {
        setCaptureError(`${combo} on its own would block normal typing everywhere. Add Ctrl, Alt, Shift or Super, or press Esc to cancel.`)
        return
      }
      updateShortcuts(recordingShortcut, combo)
      setRecordingShortcut(null)
      setCaptureError(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [recordingShortcut])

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
                {recordingShortcut === shortcut.id && (
                  <span className="px-2.5 py-1.5 rounded-md bg-primary/20 text-primary text-sm font-semibold animate-pulse">
                    Press keys…
                  </span>
                )}
                {recordingShortcut !== shortcut.id && parseKeys(shortcut.keys).length === 0 && (
                  <span className="text-sm text-slate-500">Not set</span>
                )}
                {recordingShortcut !== shortcut.id && parseKeys(shortcut.keys).map((key, i) => (
                  <kbd
                    key={i}
                    className="px-2.5 py-1.5 rounded-md bg-slate-300 dark:bg-slate-700 text-sm font-mono font-semibold shadow-sm"
                  >
                    {key}
                  </kbd>
                ))}
              </div>
              {recordingShortcut === shortcut.id ? (
                <button
                  onClick={() => { setRecordingShortcut(null); setCaptureError(null) }}
                  className="ml-4 px-4 py-2 text-sm font-medium text-red-500 hover:text-red-400 transition-colors"
                >
                  Cancel
                </button>
              ) : (
                <>
                  <button
                    onClick={() => { setRecordingShortcut(shortcut.id); setCaptureError(null) }}
                    className="ml-4 px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-primary dark:hover:text-primary transition-colors"
                  >
                    Change
                  </button>
                  {shortcut.keys && (
                    <button
                      onClick={() => updateShortcuts(shortcut.id, '')}
                      title="Remove this shortcut"
                      className="px-2 py-2 text-slate-500 hover:text-red-500 transition-colors"
                    >
                      <MaterialSymbol icon="backspace" className="text-lg" />
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      {captureError && (
        <div className="mt-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-500 flex items-start gap-2">
          <MaterialSymbol icon="error" className="text-lg" />
          {captureError}
        </div>
      )}

      {/* Info Box */}
      <div className="mt-8 p-4 rounded-xl bg-blue-500/5 border border-blue-500/20">
        <div className="flex items-start gap-3">
          <MaterialSymbol icon="info" className="text-blue-500 text-xl" />
          <div className="text-sm text-slate-600 dark:text-slate-400">
            <strong className="text-slate-900 dark:text-slate-100">Note:</strong> Shortcuts work system-wide and take effect immediately. If a combination is already taken by another application it can't be registered — you'll see a message, and should pick a different one. Global shortcuts are not available in Wayland sessions.
          </div>
        </div>
      </div>

      <SettingsFooter />
    </div>
  )
}

// Build a shortcut string like "Ctrl+Alt+R" from a keydown event.
// Returns null while only modifier keys are held.
export function comboFromEvent(e) {
  if (['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'].includes(e.key)) return null
  let key = e.code
  if (/^Key[A-Z]$/.test(key)) key = key.slice(3)
  else if (/^Digit[0-9]$/.test(key)) key = key.slice(5)
  const parts = []
  if (e.ctrlKey) parts.push('Ctrl')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  if (e.metaKey) parts.push('Super')
  parts.push(key)
  return parts.join('+')
}
