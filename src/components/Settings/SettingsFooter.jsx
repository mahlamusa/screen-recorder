import { useEffect, useRef, useState } from 'react'
import { useSettingsStore, useHasUnsavedChanges } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { explainErrorShort } from '../../utils/errors'

/** Save / Reset bar shared by every settings page, with visible status. */
export function SettingsFooter() {
  const saveSettings = useSettingsStore((s) => s.saveSettings)
  const resetToDefaults = useSettingsStore((s) => s.resetToDefaults)
  const hasUnsavedChanges = useHasUnsavedChanges()
  const [status, setStatus] = useState(null) // { type: 'saving'|'saved'|'error'|'reset', detail? }
  const timerRef = useRef(null)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const flash = (next, ms) => {
    clearTimeout(timerRef.current)
    setStatus(next)
    if (ms) timerRef.current = setTimeout(() => setStatus(null), ms)
  }

  const handleSave = async () => {
    flash({ type: 'saving' })
    try {
      const path = await saveSettings()
      flash({ type: 'saved', detail: path }, 4000)
    } catch (err) {
      flash({ type: 'error', detail: explainErrorShort(err) })
    }
  }

  const handleReset = () => {
    resetToDefaults()
    flash({ type: 'reset' }, 5000)
  }

  let message = <span />
  if (status?.type === 'saving') {
    message = (
      <span className="text-sm text-slate-400 flex items-center gap-1">
        <MaterialSymbol icon="progress_activity" className="text-sm animate-spin" />
        Saving…
      </span>
    )
  } else if (status?.type === 'saved') {
    message = (
      <span className="text-sm text-green-500 flex items-center gap-1" title={status.detail}>
        <MaterialSymbol icon="check_circle" className="text-sm" />
        Settings saved
      </span>
    )
  } else if (status?.type === 'error') {
    message = (
      <span className="text-sm text-red-500 flex items-start gap-1 max-w-md">
        <MaterialSymbol icon="error" className="text-sm" />
        <span>Settings weren't saved to disk (they still apply until you quit): {status.detail}</span>
      </span>
    )
  } else if (status?.type === 'reset') {
    message = (
      <span className="text-sm text-blue-400 flex items-center gap-1">
        <MaterialSymbol icon="restart_alt" className="text-sm" />
        Defaults restored — click Save Changes to keep them
      </span>
    )
  } else if (hasUnsavedChanges) {
    message = (
      <span className="text-sm text-yellow-500 flex items-center gap-1" title="Changes are already in use, but will be lost on restart unless saved">
        <MaterialSymbol icon="edit" className="text-sm" />
        Unsaved changes
      </span>
    )
  }

  return (
    <div className="flex items-center justify-between pt-8 mt-8 border-t border-slate-200 dark:border-slate-800">
      {message}
      <div className="flex items-center justify-end gap-4">
        <button
          onClick={handleReset}
          className="px-6 py-2.5 rounded-lg font-semibold text-sm hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
        >
          Reset to Defaults
        </button>
        <button
          onClick={handleSave}
          disabled={status?.type === 'saving'}
          className="px-8 py-2.5 rounded-lg bg-primary text-white font-semibold text-sm hover:opacity-90 transition-opacity shadow-lg shadow-primary/25 disabled:opacity-60"
        >
          Save Changes
        </button>
      </div>
    </div>
  )
}
