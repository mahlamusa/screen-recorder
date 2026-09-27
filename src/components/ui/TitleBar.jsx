import { useState, useEffect } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { MaterialSymbol } from './MaterialSymbol'
import { ask } from '@tauri-apps/plugin-dialog'
import { useAppStore } from '../../store/appStore'
import { useHasUnsavedChanges } from '../../store/settingsStore'
import { notifyError } from '../../utils/notify'
import { stopRecording } from '../../utils/captureActions'

export function TitleBar() {
  const [isMaximized, setIsMaximized] = useState(false)
  const activeView = useAppStore((state) => state.activeView)
  const setActiveView = useAppStore((state) => state.setActiveView)
  const theme = useAppStore((state) => state.theme)
  const toggleTheme = useAppStore((state) => state.toggleTheme)
  const isRecording = useAppStore((state) => state.isRecording)
  const hasUnsavedChanges = useHasUnsavedChanges()

  useEffect(() => {
    const checkMaximized = async () => {
      try {
        setIsMaximized(await getCurrentWindow().isMaximized())
      } catch (err) {
        console.error('Could not read window state:', err)
      }
    }
    checkMaximized()

    const unlisten = getCurrentWindow().onResized(() => {
      checkMaximized()
    })

    return () => {
      unlisten.then(fn => fn()).catch(() => {})
    }
  }, [])

  const handleMinimize = async () => {
    try {
      await getCurrentWindow().minimize()
    } catch (err) {
      notifyError("Couldn't minimize the window", err, 'Your window manager may not allow it; try its own minimize control.')
    }
  }

  const handleMaximize = async () => {
    try {
      const window = getCurrentWindow()
      if (isMaximized) {
        await window.unmaximize()
      } else {
        await window.maximize()
      }
    } catch (err) {
      notifyError(isMaximized ? "Couldn't restore the window size" : "Couldn't maximize the window", err,
        'Resize the window by dragging its edges instead.')
    }
  }

  const handleClose = async () => {
    // Closing the main window quits the app — make sure nothing is lost
    const warnings = []
    if (isRecording) warnings.push('A recording is in progress. It will be stopped and saved before quitting.')
    if (hasUnsavedChanges) warnings.push('You have settings changes that are not saved to disk.')
    if (warnings.length > 0) {
      let confirmed
      try {
        confirmed = await ask(`${warnings.join('\n\n')}\n\nQuit anyway?`, {
          title: 'Quit Linux Capture?', kind: 'warning', okLabel: 'Quit', cancelLabel: 'Cancel',
        })
      } catch {
        confirmed = window.confirm(`${warnings.join('\n\n')}\n\nQuit anyway?`)
      }
      if (!confirmed) return
    }
    if (isRecording) await stopRecording()
    try {
      await getCurrentWindow().close()
    } catch (err) {
      notifyError("Couldn't close the window", err, 'Use your window manager to close it (for example Alt+F4).')
    }
  }

  return (
    <div
      data-tauri-drag-region
      className="h-10 bg-background-dark/95 backdrop-blur-md border-b border-slate-800/50 flex items-center justify-between px-2 select-none"
    >
      {/* Left side - Logo/Title (draggable) */}
      <div
        data-tauri-drag-region
        className="flex items-center gap-2 flex-1 min-w-0"
      >
        <div className="size-6 rounded bg-primary flex items-center justify-center flex-shrink-0">
          <MaterialSymbol icon="videocam" className="text-sm text-white" />
        </div>
        <span
          data-tauri-drag-region
          className="text-sm font-semibold text-slate-200 truncate"
        >
          Linux Capture
        </span>
      </div>

      {/* Center - View indicator (draggable) */}
      <div data-tauri-drag-region className="flex items-center gap-1">
        <button
          onClick={() => setActiveView('main')}
          className={`size-8 flex items-center justify-center rounded transition-colors ${
            activeView === 'main'
              ? 'bg-primary/20 text-primary'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
          }`}
          title="Capture"
        >
          <MaterialSymbol icon="fiber_manual_record" className="text-lg" />
        </button>
        <button
          onClick={() => setActiveView('settings')}
          className={`size-8 flex items-center justify-center rounded transition-colors ${
            activeView === 'settings'
              ? 'bg-primary/20 text-primary'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
          }`}
          title="Settings"
        >
          <MaterialSymbol icon="settings" className="text-lg" />
        </button>
      </div>

      {/* Right side - Window controls */}
      <div className="flex items-center gap-0">
        {/* Theme toggle */}
        <button
          onClick={toggleTheme}
          className="size-8 flex items-center justify-center rounded hover:bg-slate-800/80 transition-colors text-slate-400 hover:text-slate-200"
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
        >
          <MaterialSymbol icon={theme === 'dark' ? 'light_mode' : 'dark_mode'} className="text-lg" />
        </button>

        {/* Minimize */}
        <button
          onClick={handleMinimize}
          className="size-8 flex items-center justify-center hover:bg-slate-800/80 transition-colors text-slate-400 hover:text-slate-200"
          title="Minimize"
        >
          <MaterialSymbol icon="remove" className="text-lg" />
        </button>

        {/* Maximize/Restore */}
        <button
          onClick={handleMaximize}
          className="size-8 flex items-center justify-center hover:bg-slate-800/80 transition-colors text-slate-400 hover:text-slate-200"
          title={isMaximized ? "Restore" : "Maximize"}
        >
          <MaterialSymbol icon={isMaximized ? "filter_none" : "crop_square"} className="text-lg" />
        </button>

        {/* Close */}
        <button
          onClick={handleClose}
          className="size-8 flex items-center justify-center hover:bg-red-500/20 transition-colors text-slate-400 hover:text-red-400"
          title="Close"
        >
          <MaterialSymbol icon="close" className="text-lg" />
        </button>
      </div>
    </div>
  )
}
