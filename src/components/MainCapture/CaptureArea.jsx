import { useState, useEffect, useCallback } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useAppStore } from '../../store/appStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { explainErrorShort as errorMessage } from '../../utils/errors'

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

  const fetchWindows = useCallback(async () => {
    setLoadingTargets(true)
    try {
      const list = await invoke('get_open_windows')
      setWindows(list)
      setTargetError(list.length === 0 ? 'No windows found. Open the window you want to capture, then click Refresh.' : null)
      // Auto-select first if nothing selected or current selection is stale
      if (list.length > 0 && (!selectedWindow || !list.find(w => w.id === selectedWindow.id))) {
        setSelectedWindow(list[0])
      }
    } catch (err) {
      setWindows([])
      setTargetError(errorMessage(err))
    } finally {
      setLoadingTargets(false)
    }
  }, [selectedWindow, setSelectedWindow])

  const fetchScreens = useCallback(async () => {
    setLoadingTargets(true)
    try {
      const list = await invoke('get_screens')
      setScreens(list)
      setTargetError(list.length === 0 ? 'No screens detected. Click Refresh, or use All Screens instead.' : null)
      if (list.length > 0 && (!selectedScreen || !list.find(s => s.id === selectedScreen.id))) {
        setSelectedScreen(list[0])
      }
    } catch (err) {
      setScreens([])
      setTargetError(errorMessage(err))
    } finally {
      setLoadingTargets(false)
    }
  }, [selectedScreen, setSelectedScreen])

  useEffect(() => {
    setTargetError(null)
    if (captureMode === 'window') {
      fetchWindows()
    } else if (captureMode === 'screen' || captureMode === 'region') {
      fetchScreens()
    }
  }, [captureMode])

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

      {/* Window selector */}
      {captureMode === 'window' && (
        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-slate-400">Select Window</label>
            <button
              onClick={fetchWindows}
              disabled={loadingTargets}
              className="flex items-center gap-1 px-2 py-1 rounded text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
              title="Refresh window list"
            >
              <MaterialSymbol icon="refresh" className={`text-sm ${loadingTargets ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          <div className="relative">
            <select
              value={selectedWindow?.id || ''}
              onChange={(e) => {
                const win = windows.find(w => w.id === e.target.value)
                setSelectedWindow(win || null)
              }}
              className="w-full bg-slate-800/40 border border-slate-700/50 rounded-lg h-10 px-3 text-sm appearance-none focus:ring-2 focus:ring-primary/50 outline-none transition-all"
            >
              {windows.length === 0 && (
                <option value="">
                  {loadingTargets ? 'Loading...' : 'No windows available'}
                </option>
              )}
              {windows.map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
            <MaterialSymbol icon="expand_more" className="absolute right-3 top-2.5 pointer-events-none text-slate-500 text-sm" />
          </div>
          {targetError && !loadingTargets && (
            <p className="text-xs text-red-400 flex items-start gap-1">
              <MaterialSymbol icon="error" className="text-sm" />
              <span>{targetError}</span>
            </p>
          )}
          {selectedWindow && (
            <p className="text-xs text-slate-500">
              {selectedWindow.width}×{selectedWindow.height} at ({selectedWindow.x}, {selectedWindow.y})
            </p>
          )}
        </div>
      )}

      {/* Screen selector */}
      {captureMode === 'screen' && (
        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-slate-400">Select Screen</label>
            <button
              onClick={fetchScreens}
              disabled={loadingTargets}
              className="flex items-center gap-1 px-2 py-1 rounded text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
              title="Refresh screen list"
            >
              <MaterialSymbol icon="refresh" className={`text-sm ${loadingTargets ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          <div className="relative">
            <select
              value={selectedScreen?.id || ''}
              onChange={(e) => {
                const screen = screens.find(s => s.id === e.target.value)
                setSelectedScreen(screen || null)
              }}
              className="w-full bg-slate-800/40 border border-slate-700/50 rounded-lg h-10 px-3 text-sm appearance-none focus:ring-2 focus:ring-primary/50 outline-none transition-all"
            >
              {screens.length === 0 && (
                <option value="">
                  {loadingTargets ? 'Loading...' : 'No screens detected'}
                </option>
              )}
              {screens.map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <MaterialSymbol icon="expand_more" className="absolute right-3 top-2.5 pointer-events-none text-slate-500 text-sm" />
          </div>
          {targetError && !loadingTargets && (
            <p className="text-xs text-red-400 flex items-start gap-1">
              <MaterialSymbol icon="error" className="text-sm" />
              <span>{targetError}</span>
            </p>
          )}
        </div>
      )}

      {/* Region selector info + screen picker */}
      {captureMode === 'region' && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-slate-400">
            Click <strong className="text-slate-200">"Take Screenshot"</strong> or <strong className="text-slate-200">"Start Recording"</strong> to enter region selection mode.
            Draw a rectangle, then press <kbd className="px-1 py-0.5 bg-slate-700 rounded text-slate-300 font-mono text-[10px]">Enter</kbd> or double-click to capture.
          </p>
          {/* Screen picker: choose which monitor overlays the region selector */}
          {screens.length > 1 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-400">Show selector on</label>
                <button
                  onClick={fetchScreens}
                  disabled={loadingTargets}
                  className="flex items-center gap-1 px-2 py-1 rounded text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
                  title="Refresh screen list"
                >
                  <MaterialSymbol icon="refresh" className={`text-sm ${loadingTargets ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
              <div className="relative">
                <select
                  value={selectedScreen?.id || ''}
                  onChange={(e) => {
                    const screen = screens.find(s => s.id === e.target.value)
                    setSelectedScreen(screen || null)
                  }}
                  className="w-full bg-slate-800/40 border border-slate-700/50 rounded-lg h-10 px-3 text-sm appearance-none focus:ring-2 focus:ring-primary/50 outline-none transition-all"
                >
                  {screens.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <MaterialSymbol icon="expand_more" className="absolute right-3 top-2.5 pointer-events-none text-slate-500 text-sm" />
              </div>
            </div>
          )}
          {targetError && !loadingTargets && screens.length === 0 && (
            <p className="text-xs text-red-400 flex items-start gap-1">
              <MaterialSymbol icon="error" className="text-sm" />
              <span>{targetError}</span>
            </p>
          )}
          {lastRegion && (
            <p className="text-xs text-slate-500">
              Last region: {lastRegion.w}×{lastRegion.h} at ({lastRegion.x}, {lastRegion.y})
            </p>
          )}
        </div>
      )}
    </section>
  )
}
