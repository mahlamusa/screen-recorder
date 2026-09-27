import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MaterialSymbol } from '../ui/MaterialSymbol'

/** Decode the backend's RGBA icon into a data URL (cached per icon). */
const iconCache = new Map()
export function iconUrl(icon) {
  if (!icon) return null
  if (iconCache.has(icon.rgba)) return iconCache.get(icon.rgba)
  try {
    const bytes = Uint8ClampedArray.from(atob(icon.rgba), (c) => c.charCodeAt(0))
    const canvas = document.createElement('canvas')
    canvas.width = icon.width
    canvas.height = icon.height
    canvas.getContext('2d').putImageData(new ImageData(bytes, icon.width, icon.height), 0, 0)
    const url = canvas.toDataURL()
    iconCache.set(icon.rgba, url)
    return url
  } catch {
    return null
  }
}

// A stable colour per application, for the card backdrop and letter avatar
function appHue(app) {
  let h = 0
  for (const c of app || '?') h = (h * 31 + c.charCodeAt(0)) % 360
  return h
}

export function WindowIcon({ win, size = 'md' }) {
  const url = iconUrl(win.icon)
  const dim = size === 'lg' ? 'size-12 text-xl' : 'size-9 text-base'
  if (url) return <img src={url} alt="" className={`${dim} object-contain`} draggable={false} />
  return (
    <div
      className={`${dim} rounded-lg flex items-center justify-center font-bold text-white`}
      style={{ background: `hsl(${appHue(win.app)} 55% 45%)` }}
    >
      {(win.app || win.title || '?').charAt(0).toUpperCase()}
    </div>
  )
}

function WindowCard({ win, selected, highlighted, onPick }) {
  const hue = appHue(win.app)
  return (
    <button
      type="button"
      onClick={() => onPick(win)}
      data-highlighted={highlighted || undefined}
      className={`group relative flex flex-col text-left rounded-xl border overflow-hidden transition-all outline-none ${
        selected
          ? 'border-primary ring-2 ring-primary/40'
          : highlighted
            ? 'border-primary/60'
            : 'border-slate-200 dark:border-slate-700/60 hover:border-primary/50'
      } bg-white dark:bg-slate-800/40 hover:-translate-y-0.5 hover:shadow-lg`}
    >
      {/* Backdrop in the app's colour with its icon, shaped like the window */}
      <div
        className="relative h-24 flex items-center justify-center"
        style={{ background: `linear-gradient(135deg, hsl(${hue} 60% 50% / 0.18), hsl(${hue} 60% 40% / 0.05))` }}
      >
        <WindowIcon win={win} size="lg" />
        <span className="absolute bottom-1.5 right-2 text-[10px] font-mono text-slate-500 dark:text-slate-400">
          {win.width}×{win.height}
        </span>
        {selected && (
          <span className="absolute top-1.5 right-1.5 size-5 rounded-full bg-primary text-white flex items-center justify-center">
            <MaterialSymbol icon="check" className="text-sm" />
          </span>
        )}
      </div>
      <div className="p-2.5 flex flex-col gap-1 min-w-0">
        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 line-clamp-2 break-words" title={win.title}>
          {win.title}
        </span>
        <div className="flex items-center gap-1 flex-wrap">
          {win.app && <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-full">{win.app}</span>}
          {win.focused && <Badge tone="green">Active</Badge>}
          {win.minimized && <Badge tone="yellow">Minimized</Badge>}
          {!win.onCurrentDesktop && win.desktop != null && <Badge tone="blue">Workspace {win.desktop + 1}</Badge>}
        </div>
      </div>
    </button>
  )
}

function Badge({ tone, children }) {
  const tones = {
    green: 'bg-green-500/15 text-green-600 dark:text-green-400',
    yellow: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-400',
    blue: 'bg-primary/15 text-primary dark:text-blue-300',
  }
  return <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${tones[tone]}`}>{children}</span>
}

/**
 * Modal grid of open windows with search and keyboard navigation.
 * Picking a window only selects it; it is brought to the front when the
 * capture starts.
 */
export function WindowPicker({ windows, loading, error, selectedId, onPick, onRefresh, onClose }) {
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const gridRef = useRef(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? windows.filter((w) => `${w.title} ${w.app}`.toLowerCase().includes(q)) : windows
  }, [windows, query])

  useEffect(() => setHighlight(0), [query, windows])

  useEffect(() => {
    gridRef.current?.querySelector('[data-highlighted]')?.scrollIntoView({ block: 'nearest' })
  }, [highlight])

  const columns = 3
  const onKeyDown = (e) => {
    const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[e.key]
    if (move) {
      e.preventDefault()
      setHighlight((h) => Math.min(Math.max(h + move, 0), Math.max(filtered.length - 1, 0)))
    } else if (e.key === 'Enter' && filtered[highlight]) {
      e.preventDefault()
      onPick(filtered[highlight])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  // Portalled to <body>: ancestors with backdrop-filter would otherwise
  // confine this fixed overlay to their own box
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 backdrop-blur-sm p-6" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="Choose a window"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        className="w-full max-w-3xl max-h-full flex flex-col rounded-2xl bg-background-light dark:bg-background-dark border border-slate-200 dark:border-slate-700/60 shadow-2xl"
      >
        <header className="flex items-center gap-3 px-5 pt-4 pb-3">
          <div className="flex-1">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Choose a window</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">It is brought to the front and kept on top while capturing.</p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh the window list"
            className="size-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800"
          >
            <MaterialSymbol icon="refresh" className={`text-lg ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close (Esc)"
            className="size-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800"
          >
            <MaterialSymbol icon="close" className="text-lg" />
          </button>
        </header>

        <div className="px-5 pb-3">
          <div className="flex items-center gap-2 h-10 px-3 rounded-lg bg-white dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700/50 focus-within:ring-2 focus-within:ring-primary/50">
            <MaterialSymbol icon="search" className="text-lg text-slate-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${windows.length} window${windows.length === 1 ? '' : 's'}…`}
              className="flex-1 bg-transparent outline-none text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
            />
            <span className="text-[10px] text-slate-400 flex items-center gap-1 whitespace-nowrap">
              Arrow keys to move,
              <kbd className="px-1 rounded bg-slate-200 dark:bg-slate-700 font-mono">Enter</kbd>
              to choose
            </span>
          </div>
        </div>

        <div ref={gridRef} className="flex-1 overflow-y-auto custom-scrollbar px-5 pb-5 min-h-[180px]">
          {error ? (
            <EmptyState icon="error" tone="text-red-400" title="The window list is unavailable" text={error} />
          ) : loading && windows.length === 0 ? (
            <EmptyState icon="progress_activity" spin title="Looking for windows…" />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon="search_off"
              title={windows.length === 0 ? 'No windows to capture' : `No windows match "${query}"`}
              text={windows.length === 0 ? 'Open the window you want to capture, then click refresh.' : 'Try the application name or part of the window title.'}
            />
          ) : (
            <div className="grid grid-cols-3 gap-3">
              {filtered.map((w, i) => (
                <WindowCard key={w.id} win={w} selected={w.id === selectedId} highlighted={i === highlight} onPick={onPick} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}

function EmptyState({ icon, title, text, tone = 'text-slate-400', spin = false }) {
  return (
    <div className="h-full flex flex-col items-center justify-center gap-2 py-10 text-center">
      <MaterialSymbol icon={icon} className={`text-4xl ${tone} ${spin ? 'animate-spin' : ''}`} />
      <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{title}</p>
      {text && <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">{text}</p>}
    </div>
  )
}
