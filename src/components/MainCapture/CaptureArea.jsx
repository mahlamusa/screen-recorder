import { useState, useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useAppStore } from '../../store/appStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { explainErrorShort } from '../../utils/errors'
import { WindowPicker, WindowIcon } from './WindowPicker'
import { ScreenLayout } from './ScreenLayout'

export function CaptureArea() {
  const captureMode = useAppStore((state) => state.captureMode)
  const setCaptureMode = useAppStore((state) => state.setCaptureMode)
  const selectedWindow = useAppStore((state) => state.selectedWindow)
  const setSelectedWindow = useAppStore((state) => state.setSelectedWindow)
  const selectedScreen = useAppStore((state) => state.selectedScreen)
  const setSelectedScreen = useAppStore((state) => state.setSelectedScreen)

  // lastRegion is written by RegionSelectorWindow (another window context) so we read from localStorage
  const [lastRegion, setLastRegion] = useState(() => {
    try {
      const raw = localStorage.getItem('linuxCapture_lastRegion')
      return raw ? JSON.parse(raw) : null
    } catch { return null }
  })

  // Refresh lastRegion from localStorage whenever the window gains focus
  useEffect(() => {
    const onFocus = () => {
      try {
        const raw = localStorage.getItem('linuxCapture_lastRegion')
        setLastRegion(raw ? JSON.parse(raw) : null)
      } catch { /* ignore */ }
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const [windows, setWindows] = useState([])
  const [screens, setScreens] = useState([])
  const [loadingTargets, setLoadingTargets] = useState(false)
  const [targetError, setTargetError] = useState(null)

  const modes = [
    { id: 'region', icon: 'crop_free', label: 'Region' },
    { id: 'window', icon: 'tab', label: 'Window' },
    { id: 'screen', icon: 'monitor', label: 'Screen' },
    { id: 'all', icon: 'grid_view', label: 'All Screens' },
  ]

  const [pickerOpen, setPickerOpen] = useState(false)

  // Windows: keep the selection only while that window still exists — never
  // silently pick another one. Screens: default to the primary monitor.
  const fetchWindows = async () => {
    setLoadingTargets(true)
    try {
      const list = await invoke('get_open_windows')
      setWindows(list)
      setTargetError(null)
      if (selectedWindow) {
        const current = list.find((w) => w.id === selectedWindow.id)
        setSelectedWindow(current || null)
      }
    } catch (err) {
      setWindows([])
      setTargetError(explainErrorShort(err))
    } finally {
      setLoadingTargets(false)
    }
  }

  const fetchScreens = async () => {
    setLoadingTargets(true)
    try {
      const list = await invoke('get_screens')
      setScreens(list)
      setTargetError(list.length === 0 ? 'No screens detected. Click Refresh, or use All Screens instead.' : null)
      if (list.length > 0 && !list.find((s) => s.id === selectedScreen?.id)) {
        setSelectedScreen(list.find((s) => s.primary) || list[0])
      }
    } catch (err) {
      setScreens([])
      setTargetError(explainErrorShort(err))
    } finally {
      setLoadingTargets(false)
    }
  }

  useEffect(() => {
    setTargetError(null)
    if (captureMode === 'window') {
      fetchWindows()
    } else if (captureMode === 'screen' || captureMode === 'region') {
      fetchScreens()
    }
  }, [captureMode])

  const openPicker = () => {
    setPickerOpen(true)
    fetchWindows()
  }

  const refreshButton = (onClick, title) => (
    <button
      type="button"
      onClick={onClick}
      disabled={loadingTargets}
      className="flex items-center gap-1 px-2 py-1 rounded text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-800 transition-colors"
      title={title}
    >
      <MaterialSymbol icon="refresh" className={`text-sm ${loadingTargets ? 'animate-spin' : ''}`} />
      Refresh
    </button>
  )

  const errorLine = targetError && !loadingTargets && (
    <p className="text-xs text-red-400 flex items-start gap-1">
      <MaterialSymbol icon="error" className="text-sm" />
      <span>{targetError}</span>
    </p>
  )

  return (
    <section>
      <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest mb-3">Capture Area</h3>
      <div className="grid grid-cols-4 gap-3">
        {modes.map((mode) => (
          <label
            key={mode.id}
            className={`relative flex flex-col items-center justify-center gap-2 p-3 glass-panel rounded-lg cursor-pointer group hover:bg-primary/10 transition-all border-slate-800 ${
              captureMode === mode.id ? 'border-primary' : ''
            }`}
          >
            <input
              type="radio"
              name="mode"
              checked={captureMode === mode.id}
              onChange={() => setCaptureMode(mode.id)}
              className="absolute opacity-0"
            />
            <MaterialSymbol
              icon={mode.icon}
              className={`text-2xl ${
                captureMode === mode.id ? 'text-primary' : 'text-slate-400 group-hover:text-primary'
              } transition-colors`}
            />
            <span className="text-xs font-medium">{mode.label}</span>
            {captureMode === mode.id && (
              <div className="absolute inset-0 border-2 border-primary rounded-lg pointer-events-none"></div>
            )}
          </label>
        ))}
      </div>

      {/* Window: the chosen window as a card, with a picker to change it */}
      {captureMode === 'window' && (
        <div className="mt-3 space-y-2">
          {selectedWindow ? (
            <div className="flex items-center gap-3 p-2.5 rounded-lg bg-white dark:bg-slate-800/40 border border-slate-300 dark:border-slate-700/50">
              <WindowIcon win={selectedWindow} />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-100 truncate" title={selectedWindow.title}>{selectedWindow.title}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {[selectedWindow.app, `${selectedWindow.width}×${selectedWindow.height}`].filter(Boolean).join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={openPicker}
                className="flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-semibold text-primary hover:bg-primary/10 dark:text-blue-300"
              >
                <MaterialSymbol icon="swap_horiz" className="text-base" />
                Change
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={openPicker}
              className="w-full flex items-center justify-center gap-2 h-14 rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-600 dark:text-slate-300 hover:border-primary hover:text-primary transition-colors"
            >
              <MaterialSymbol icon="select_window" className="text-xl" />
              Choose a window to capture
            </button>
          )}
          {errorLine}
        </div>
      )}

      {/* Screen: monitors drawn in their real arrangement */}
      {captureMode === 'screen' && (
        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {screens.length > 1 ? 'Click the screen to capture' : 'Screen'}
            </label>
            {refreshButton(fetchScreens, 'Refresh screen list')}
          </div>
          <ScreenLayout screens={screens} selectedId={selectedScreen?.id} onSelect={setSelectedScreen} />
          {errorLine}
        </div>
      )}

      {/* Region: which monitor shows the selector */}
      {captureMode === 'region' && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Click <strong className="text-slate-700 dark:text-slate-200">"Take Screenshot"</strong> or <strong className="text-slate-700 dark:text-slate-200">"Start Recording"</strong> to enter region selection mode.
            Draw a rectangle, then press <kbd className="px-1 py-0.5 bg-slate-200 dark:bg-slate-700 rounded text-slate-600 dark:text-slate-300 font-mono text-[10px]">Enter</kbd> or double-click to capture.
          </p>
          {screens.length > 1 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Show the selector on</label>
                {refreshButton(fetchScreens, 'Refresh screen list')}
              </div>
              <ScreenLayout screens={screens} selectedId={selectedScreen?.id} onSelect={setSelectedScreen} height={84} />
            </div>
          )}
          {screens.length === 0 && errorLine}
          {lastRegion && (
            <p className="text-xs text-slate-500">
              Last region: {lastRegion.w}×{lastRegion.h} at ({lastRegion.x}, {lastRegion.y})
            </p>
          )}
        </div>
      )}

      {pickerOpen && (
        <WindowPicker
          windows={windows}
          loading={loadingTargets}
          error={targetError}
          selectedId={selectedWindow?.id}
          onRefresh={fetchWindows}
          onClose={() => setPickerOpen(false)}
          onPick={(w) => {
            setSelectedWindow(w)
            setPickerOpen(false)
          }}
        />
      )}
    </section>
  )
}
