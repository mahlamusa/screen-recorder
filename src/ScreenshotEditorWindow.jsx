import { useEffect, useRef, useState, useCallback } from 'react'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { ask } from '@tauri-apps/plugin-dialog'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { MaterialSymbol } from './components/ui/MaterialSymbol'
import { buildOutputPath } from './utils/fs'
import { notifyError, NOTIFICATION_MIRROR_EVENT } from './utils/notify'
import { explainErrorShort } from './utils/errors'

// ── Tool definitions ──────────────────────────────────────────────────────────

const TOOLS = [
  { id: 'pencil',   icon: 'edit',             label: 'Pencil',      key: 'p' },
  { id: 'marker',   icon: 'brush',            label: 'Marker',      key: 'm' },
  { id: 'line',     icon: 'horizontal_rule',  label: 'Line',        key: 'l' },
  { id: 'arrow',    icon: 'arrow_forward',    label: 'Arrow',       key: 'a' },
  { id: 'rect',     icon: 'crop_square',      label: 'Rectangle',   key: 'r' },
  { id: 'ellipse',  icon: 'circle',           label: 'Ellipse',     key: 'e' },
  { id: 'text',     icon: 'title',            label: 'Text',        key: 't' },
]

const PRESET_COLORS = ['#ff0000', '#ff6b00', '#ffd600', '#00c853', '#2979ff', '#aa00ff', '#ffffff', '#000000']

// ── Arrow drawing helper ──────────────────────────────────────────────────────

function drawArrow(ctx, x1, y1, x2, y2) {
  const headLen = Math.min(20, Math.hypot(x2 - x1, y2 - y1) * 0.35)
  const angle = Math.atan2(y2 - y1, x2 - x1)

  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6))
  ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6))
  ctx.closePath()
  ctx.fill()
}

// Write PNG bytes via the backend (raw IPC body; works for any save folder).
// An empty path writes the clipboard temp file. Resolves to the path written.
function writeImage(path, arrayBuffer) {
  return invoke('write_image_file', new Uint8Array(arrayBuffer), {
    headers: { 'x-path': encodeURIComponent(path) },
  })
}

// ── Main component ────────────────────────────────────────────────────────────

const MAX_UNDO_STEPS = 20

function ScreenshotEditorWindow() {
  const baseCanvasRef = useRef(null)    // screenshot + confirmed annotations
  const overlayCanvasRef = useRef(null) // live preview during drawing

  const [activeTool, setActiveTool] = useState('pencil')
  const [color, setColor] = useState('#ff0000')
  const [strokeWidth, setStrokeWidth] = useState(3)
  const [undoStack, setUndoStack] = useState([])
  const [redoStack, setRedoStack] = useState([])
  const [hasAnnotations, setHasAnnotations] = useState(false)
  const [status, setStatus] = useState(null)    // { message, isError } feedback toast
  const [imagePath, setImagePath] = useState(null)
  const [isMaximized, setIsMaximized] = useState(false)

  const isDrawingRef = useRef(false)
  const startPointRef = useRef(null)
  const pencilPathRef = useRef([])
  const activeToolRef = useRef(activeTool)
  const colorRef = useRef(color)
  const strokeWidthRef = useRef(strokeWidth)
  const textInputRef = useRef(null)
  const textCommittedRef = useRef(false)
  const statusTimerRef = useRef(null)
  const [isSaving, setIsSaving] = useState(false)
  const [loadError, setLoadError] = useState(null)
  const [textInputState, setTextInputState] = useState(null) // { x, y }

  // Keep refs in sync with state so event handlers always see latest values
  useEffect(() => { activeToolRef.current = activeTool }, [activeTool])
  useEffect(() => { colorRef.current = color }, [color])
  useEffect(() => { strokeWidthRef.current = strokeWidth }, [strokeWidth])

  // ── Window controls ──────────────────────────────────────────────────────

  // ── Status toast ──────────────────────────────────────────────────────────

  const showStatus = useCallback((message, isError = false) => {
    clearTimeout(statusTimerRef.current)
    setStatus({ message, isError })
    statusTimerRef.current = setTimeout(() => setStatus(null), isError ? 6000 : 2500)
  }, [])

  useEffect(() => {
    const win = getCurrentWindow()
    win.isMaximized().then(setIsMaximized).catch(() => {})
    const unlisten = win.onResized(async () => {
      setIsMaximized(await win.isMaximized().catch(() => false))
    })
    return () => { unlisten.then((fn) => fn()).catch(() => {}) }
  }, [])

  const handleMinimize = () => {
    getCurrentWindow().minimize().catch((err) => showStatus(`Could not minimize: ${explainErrorShort(err)}`, true))
  }
  const handleMaximizeToggle = async () => {
    const win = getCurrentWindow()
    try {
      if (isMaximized) { await win.unmaximize() } else { await win.maximize() }
    } catch (err) {
      showStatus(`Could not resize window: ${explainErrorShort(err)}`, true)
    }
  }

  // ── Undo / redo ───────────────────────────────────────────────────────────

  const pushUndo = useCallback(() => {
    const canvas = baseCanvasRef.current
    if (!canvas) return
    const snapshot = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
    setUndoStack((prev) => {
      const next = [...prev, snapshot]
      // Cap the stack to avoid unbounded memory growth on large screenshots
      return next.length > MAX_UNDO_STEPS ? next.slice(next.length - MAX_UNDO_STEPS) : next
    })
    setRedoStack([])
    setHasAnnotations(true)
  }, [])

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return
    const canvas = baseCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const newStack = [...undoStack]
    const restored = newStack.pop()
    setUndoStack(newStack)
    setRedoStack((prev) => [ctx.getImageData(0, 0, canvas.width, canvas.height), ...prev])
    ctx.putImageData(restored, 0, 0)
    setHasAnnotations(newStack.length > 0)
  }, [undoStack])

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return
    const canvas = baseCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const [next, ...rest] = redoStack
    setUndoStack((prev) => [...prev, ctx.getImageData(0, 0, canvas.width, canvas.height)])
    setRedoStack(rest)
    ctx.putImageData(next, 0, 0)
    setHasAnnotations(true)
  }, [redoStack])

  // ── Load the screenshot image ─────────────────────────────────────────────

  const loadImage = useCallback(async (path) => {
    if (!path) return
    setLoadError(null)
    try {
      const data = new Uint8Array(await invoke('read_image_file', { path }))
      const blob = new Blob([data], { type: 'image/png' })
      const url = URL.createObjectURL(blob)

      const img = new Image()
      img.onload = () => {
        const base = baseCanvasRef.current
        const overlay = overlayCanvasRef.current
        if (!base) return

        base.width = img.naturalWidth
        base.height = img.naturalHeight
        if (overlay) {
          overlay.width = img.naturalWidth
          overlay.height = img.naturalHeight
        }

        const ctx = base.getContext('2d')
        ctx.drawImage(img, 0, 0)

        // Clear undo/redo history
        setUndoStack([])
        setRedoStack([])
        setHasAnnotations(false)
        URL.revokeObjectURL(url)
      }
      img.onerror = () => {
        URL.revokeObjectURL(url)
        setLoadError(`The screenshot file is damaged or not a PNG image: ${path}. Close the editor and take the screenshot again.`)
      }
      img.src = url
    } catch (err) {
      console.error('Failed to load screenshot:', err)
      setLoadError(`Couldn't open the screenshot (${path}): ${explainErrorShort(err)}`)
      notifyError("Couldn't open the screenshot in the editor", err)
    }
  }, [])

  // ── Canvas coordinate helpers ─────────────────────────────────────────────

  const getCoords = useCallback((e) => {
    const overlay = overlayCanvasRef.current
    if (!overlay) return { x: 0, y: 0 }
    const rect = overlay.getBoundingClientRect()
    const scaleX = overlay.width / rect.width
    const scaleY = overlay.height / rect.height
    return {
      x: Math.round((e.clientX - rect.left) * scaleX),
      y: Math.round((e.clientY - rect.top) * scaleY),
    }
  }, [])

  // ── Drawing context setup ─────────────────────────────────────────────────

  const applyToolStyle = useCallback((ctx, tool, col, sw) => {
    ctx.strokeStyle = col
    ctx.fillStyle = col
    ctx.lineWidth = sw
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (tool === 'marker') {
      ctx.globalAlpha = 0.4
      ctx.lineWidth = sw * 4
    } else {
      ctx.globalAlpha = 1.0
    }
  }, [])

  // ── Pointer events (capture prevents missed up events outside canvas) ─────

  const handlePointerDown = useCallback((e) => {
    if (e.button !== 0) return
    // Capture the pointer so pointermove/pointerup fire even outside the canvas
    e.currentTarget.setPointerCapture(e.pointerId)
    const tool = activeToolRef.current
    const pos = getCoords(e)

    if (tool === 'text') {
      textCommittedRef.current = false
      setTextInputState(pos)
      return
    }

    isDrawingRef.current = true
    startPointRef.current = pos
    pencilPathRef.current = [pos]

    // For pencil / marker: begin drawing on baseCanvas immediately
    if (tool === 'pencil' || tool === 'marker') {
      pushUndo()
      const ctx = baseCanvasRef.current?.getContext('2d')
      if (!ctx) return
      applyToolStyle(ctx, tool, colorRef.current, strokeWidthRef.current)
      ctx.beginPath()
      ctx.moveTo(pos.x, pos.y)
    }
  }, [getCoords, pushUndo, applyToolStyle])

  const handlePointerMove = useCallback((e) => {
    if (!isDrawingRef.current) return
    const tool = activeToolRef.current
    const pos = getCoords(e)
    const start = startPointRef.current

    if (tool === 'pencil' || tool === 'marker') {
      const ctx = baseCanvasRef.current?.getContext('2d')
      if (!ctx) return
      applyToolStyle(ctx, tool, colorRef.current, strokeWidthRef.current)
      ctx.lineTo(pos.x, pos.y)
      ctx.stroke()
      return
    }

    // Shape tools: draw preview on overlay canvas
    const overlay = overlayCanvasRef.current
    if (!overlay) return
    const ctx = overlay.getContext('2d')
    ctx.clearRect(0, 0, overlay.width, overlay.height)

    applyToolStyle(ctx, tool, colorRef.current, strokeWidthRef.current)

    if (tool === 'line') {
      ctx.beginPath()
      ctx.moveTo(start.x, start.y)
      ctx.lineTo(pos.x, pos.y)
      ctx.stroke()
    } else if (tool === 'arrow') {
      drawArrow(ctx, start.x, start.y, pos.x, pos.y)
    } else if (tool === 'rect') {
      ctx.beginPath()
      ctx.strokeRect(start.x, start.y, pos.x - start.x, pos.y - start.y)
    } else if (tool === 'ellipse') {
      const rx = Math.abs(pos.x - start.x) / 2
      const ry = Math.abs(pos.y - start.y) / 2
      const cx = start.x + (pos.x - start.x) / 2
      const cy = start.y + (pos.y - start.y) / 2
      ctx.beginPath()
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
      ctx.stroke()
    }
  }, [getCoords, applyToolStyle])

  const handlePointerUp = useCallback((e) => {
    if (!isDrawingRef.current) return
    isDrawingRef.current = false

    const tool = activeToolRef.current
    const pos = getCoords(e)
    const start = startPointRef.current

    // Clear the overlay
    const overlay = overlayCanvasRef.current
    if (overlay) overlay.getContext('2d').clearRect(0, 0, overlay.width, overlay.height)

    if (tool === 'pencil' || tool === 'marker') {
      const ctx = baseCanvasRef.current?.getContext('2d')
      if (ctx) {
        ctx.globalAlpha = 1.0
        ctx.closePath()
      }
      return
    }

    // Commit shape to baseCanvas
    pushUndo()
    const ctx = baseCanvasRef.current?.getContext('2d')
    if (!ctx) return
    applyToolStyle(ctx, tool, colorRef.current, strokeWidthRef.current)

    if (tool === 'line') {
      ctx.beginPath()
      ctx.moveTo(start.x, start.y)
      ctx.lineTo(pos.x, pos.y)
      ctx.stroke()
    } else if (tool === 'arrow') {
      drawArrow(ctx, start.x, start.y, pos.x, pos.y)
    } else if (tool === 'rect') {
      ctx.beginPath()
      ctx.strokeRect(start.x, start.y, pos.x - start.x, pos.y - start.y)
    } else if (tool === 'ellipse') {
      const rx = Math.abs(pos.x - start.x) / 2
      const ry = Math.abs(pos.y - start.y) / 2
      const cx = start.x + (pos.x - start.x) / 2
      const cy = start.y + (pos.y - start.y) / 2
      ctx.beginPath()
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
      ctx.stroke()
    }

    ctx.globalAlpha = 1.0
  }, [getCoords, pushUndo, applyToolStyle])

  // ── Text tool ─────────────────────────────────────────────────────────────

  const commitText = useCallback((text, pos) => {
    // Enter and blur can both fire for the same input — commit once
    if (textCommittedRef.current) return
    textCommittedRef.current = true
    setTextInputState(null)
    if (!text?.trim()) return
    pushUndo()
    const ctx = baseCanvasRef.current?.getContext('2d')
    if (!ctx) return
    const fontSize = Math.max(strokeWidthRef.current * 5, 16)
    ctx.font = `bold ${fontSize}px system-ui, sans-serif`
    ctx.fillStyle = colorRef.current
    ctx.globalAlpha = 1.0
    ctx.fillText(text, pos.x, pos.y)
  }, [pushUndo])

  // ── Save ──────────────────────────────────────────────────────────────────

  const handleSave = useCallback(async () => {
    const canvas = baseCanvasRef.current
    if (!canvas || isSaving) return
    if (loadError || canvas.width === 0) {
      showStatus('Nothing to save — the screenshot did not load. Close the editor and capture again.', true)
      return
    }
    setIsSaving(true)
    try {
      // Save over the captured file, or pick a new name if there is none
      const savePath = imagePath || await buildOutputPath('png')

      // Export canvas to PNG bytes
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'))
      if (!blob) {
        showStatus('Save failed — the image could not be encoded (it may be too large). Try a smaller area.', true)
        return
      }
      const arrayBuffer = await blob.arrayBuffer()
      await writeImage(savePath, arrayBuffer)
      setImagePath(savePath)
      setHasAnnotations(false)
      showStatus(`Saved to ${savePath}`)
    } catch (err) {
      console.error('Save failed:', err)
      showStatus(`Save failed: ${explainErrorShort(err)}`, true)
    } finally {
      setIsSaving(false)
    }
  }, [imagePath, isSaving, loadError, showStatus])

  // ── Copy to clipboard ─────────────────────────────────────────────────────

  const handleCopy = useCallback(async () => {
    const canvas = baseCanvasRef.current
    if (!canvas) return
    try {
      // Try the Web Clipboard API first (works in many Tauri builds)
      if (navigator?.clipboard?.write) {
        const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'))
        if (!blob) throw new Error('toBlob returned null')
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        showStatus('Copied to clipboard ✓')
        return
      }
    } catch (err) {
      // Fall through to the xclip / wl-copy command
      console.warn('Web clipboard failed, falling back to xclip/wl-copy:', err)
    }

    try {
      // Save to a temp file and use xclip / wl-clipboard via Rust
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'))
      if (!blob) {
        showStatus('Copy failed — the image could not be encoded (it may be too large). Save it instead.', true)
        return
      }
      const arrayBuffer = await blob.arrayBuffer()
      const tmpPath = await writeImage('', arrayBuffer)
      await invoke('copy_image_to_clipboard', { path: tmpPath })
      showStatus('Copied to clipboard ✓')
    } catch (err) {
      console.error('Copy failed:', err)
      showStatus(`Copy failed: ${explainErrorShort(err)}`, true)
    }
  }, [showStatus])

  // ── Discard ───────────────────────────────────────────────────────────────

  const handleDiscard = useCallback(async () => {
    if (hasAnnotations) {
      let confirmed = false
      try {
        confirmed = await ask(
          'Your unsaved annotations will be lost. The original screenshot stays in the save folder.',
          { title: 'Close editor?', kind: 'warning', okLabel: 'Discard', cancelLabel: 'Keep editing' }
        )
      } catch (err) {
        confirmed = window.confirm('Discard unsaved annotations and close the editor?')
      }
      if (!confirmed) return
    }
    try {
      await invoke('hide_screenshot_editor')
    } catch (err) {
      showStatus(`Could not close the editor: ${explainErrorShort(err)}`, true)
      return
    }
    await invoke('show_main_window').catch((err) => notifyError("Couldn't bring back the main window", err, 'Click the app in your taskbar or use the Show/Hide shortcut.'))
  }, [hasAnnotations, showStatus])

  // ── Keyboard shortcuts ────────────────────────────────────────────────────

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.target === textInputRef.current) return // Don't steal text input focus
      const ctrlOrMeta = e.ctrlKey || e.metaKey

      if (ctrlOrMeta && e.key === 'z') { e.preventDefault(); handleUndo(); return }
      if (ctrlOrMeta && (e.key === 'y' || (e.shiftKey && e.key === 'Z'))) { e.preventDefault(); handleRedo(); return }
      if (ctrlOrMeta && e.key === 's') { e.preventDefault(); handleSave(); return }
      if (ctrlOrMeta && e.key === 'c' && !window.getSelection()?.toString()) { e.preventDefault(); handleCopy(); return }
      if ((ctrlOrMeta && e.key === 'w') || e.key === 'Escape') { handleDiscard(); return }

      // Tool shortcuts (single key, no modifier)
      if (!ctrlOrMeta && !e.altKey) {
        const match = TOOLS.find((t) => t.key === e.key.toLowerCase())
        if (match) setActiveTool(match.id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleUndo, handleRedo, handleSave, handleCopy, handleDiscard])

  // The main window is hidden while the editor is open — surface its problems here
  useEffect(() => {
    const unlistenPromise = listen(NOTIFICATION_MIRROR_EVENT, ({ payload }) => {
      if (payload.type === 'error' || payload.type === 'warning') {
        showStatus([payload.message, payload.hint].filter(Boolean).join(' — '), true)
      }
    })
    return () => { unlistenPromise.then((fn) => fn()).catch(() => {}) }
  }, [showStatus])

  // ── Listen for editor open event ──────────────────────────────────────────

  useEffect(() => {
    // Store the promise so cleanup always removes the listener even if the
    // component unmounts before the promise resolves (fixes a race under StrictMode)
    const unlistenPromise = listen('screenshot_editor_opened', () => {
      const path = localStorage.getItem('linuxCapture_editorImagePath')
      setImagePath(path)
      loadImage(path)
    })

    return () => {
      unlistenPromise.then((fn) => fn()).catch(() => {})
    }
  }, [loadImage])

  // Also load on initial mount in case we missed the event
  useEffect(() => {
    const path = localStorage.getItem('linuxCapture_editorImagePath')
    if (path) {
      setImagePath(path)
      loadImage(path)
    }
  }, [loadImage])

  // ── Cursor style ──────────────────────────────────────────────────────────

  const cursorStyle = activeTool === 'text' ? 'text' : 'crosshair'

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="h-screen flex flex-col bg-background-dark font-display text-slate-100 overflow-hidden select-none">

      {/* ── Title bar ──────────────────────────────────────────────────────── */}
      <div
        data-tauri-drag-region
        className="flex items-center justify-between px-4 h-10 bg-black/40 border-b border-white/10 flex-shrink-0"
      >
        <div className="flex items-center gap-2" data-tauri-drag-region>
          <MaterialSymbol icon="edit_square" className="text-primary text-lg" />
          <span className="text-sm font-semibold text-slate-200" data-tauri-drag-region>Screenshot Editor</span>
          {imagePath && (
            <span className="text-xs text-slate-500 truncate max-w-md" title={imagePath} data-tauri-drag-region>
              {imagePath.split('/').pop()}{hasAnnotations ? ' •' : ''}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={handleMinimize}
            className="size-7 flex items-center justify-center rounded hover:bg-white/10 text-slate-400 hover:text-slate-200 transition-colors"
            title="Minimize"
          >
            <MaterialSymbol icon="remove" className="text-base" />
          </button>
          <button
            onClick={handleMaximizeToggle}
            className="size-7 flex items-center justify-center rounded hover:bg-white/10 text-slate-400 hover:text-slate-200 transition-colors"
            title={isMaximized ? 'Restore' : 'Maximize'}
          >
            <MaterialSymbol icon={isMaximized ? 'filter_none' : 'crop_square'} className="text-base" />
          </button>
          <button
            onClick={handleDiscard}
            className="size-7 flex items-center justify-center rounded hover:bg-red-500/20 hover:text-red-400 text-slate-400 transition-colors"
            title="Close editor (Esc)"
          >
            <MaterialSymbol icon="close" className="text-base" />
          </button>
        </div>
      </div>

      {/* ── Main content: canvas + toolbars ───────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden">

        {/* ── Drawing tools sidebar ─────────────────────────────────────── */}
        <aside className="w-16 flex flex-col items-center gap-1 py-3 bg-slate-900/60 border-r border-white/10 flex-shrink-0 overflow-y-auto">
          {TOOLS.map((tool) => (
            <button
              key={tool.id}
              onClick={() => setActiveTool(tool.id)}
              title={`${tool.label} (${tool.key.toUpperCase()})`}
              className={`size-10 flex items-center justify-center rounded-lg transition-all ${
                activeTool === tool.id
                  ? 'bg-primary text-white shadow-lg shadow-primary/30'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-white/10'
              }`}
            >
              <MaterialSymbol icon={tool.icon} className="text-xl" />
            </button>
          ))}

          <div className="w-8 border-t border-white/10 my-1" />

          {/* Color swatch */}
          <div className="relative">
            <div
              className="size-8 rounded-full border-2 border-white/30 cursor-pointer shadow-md"
              style={{ background: color }}
            />
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="absolute inset-0 opacity-0 cursor-pointer size-8"
              title="Pick color"
            />
          </div>

          {/* Stroke width */}
          <div className="flex flex-col items-center gap-1 mt-1">
            {[2, 3, 6].map((w) => (
              <button
                key={w}
                onClick={() => setStrokeWidth(w)}
                className={`size-8 flex items-center justify-center rounded transition-colors ${
                  strokeWidth === w ? 'bg-primary/30' : 'hover:bg-white/10'
                }`}
                title={`Stroke width ${w}px`}
              >
                <div
                  className="rounded-full bg-current"
                  style={{ width: Math.min(w * 2, 20), height: Math.min(w * 2, 20) }}
                />
              </button>
            ))}
          </div>
        </aside>

        {/* ── Canvas area ──────────────────────────────────────────────────── */}
        <div className="flex-1 overflow-auto bg-slate-950 flex items-center justify-center p-4">
          {loadError && (
            <div className="flex flex-col items-center gap-2 text-center max-w-md">
              <MaterialSymbol icon="broken_image" className="text-5xl text-red-400" />
              <p className="text-sm text-red-300">{loadError}</p>
            </div>
          )}
          <div className="relative" style={{ display: 'inline-block' }}>
            {/* Base canvas: screenshot + finalised annotations */}
            <canvas
              ref={baseCanvasRef}
              className="block max-w-full max-h-full"
              style={{ imageRendering: 'pixelated' }}
            />
            {/* Overlay canvas: live drawing preview */}
            <canvas
              ref={overlayCanvasRef}
              className="absolute inset-0 block"
              style={{ cursor: cursorStyle, imageRendering: 'pixelated' }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
            />
            {/* Floating text input */}
            {textInputState && (
              <input
                ref={textInputRef}
                autoFocus
                type="text"
                placeholder="Type text…"
                className="absolute bg-black/80 text-white border border-primary/60 rounded px-2 py-1 text-sm outline-none min-w-[120px]"
                style={{
                  left: textInputState.x,
                  top: textInputState.y - 20,
                  color: color,
                  fontSize: Math.max(strokeWidth * 5, 16),
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitText(e.target.value, textInputState)
                  if (e.key === 'Escape') setTextInputState(null)
                }}
                onBlur={(e) => commitText(e.target.value, textInputState)}
              />
            )}
          </div>
        </div>

        {/* ── Action toolbar ────────────────────────────────────────────────── */}
        <aside className="w-16 flex flex-col items-center gap-1 py-3 bg-slate-900/60 border-l border-white/10 flex-shrink-0">
          <button
            onClick={handleSave}
            disabled={isSaving}
            title="Save (Ctrl+S)"
            className="size-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-50"
          >
            <MaterialSymbol icon={isSaving ? 'progress_activity' : 'save'} className={`text-xl ${isSaving ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={handleCopy}
            title="Copy to clipboard (Ctrl+C)"
            className="size-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <MaterialSymbol icon="content_copy" className="text-xl" />
          </button>

          <div className="w-8 border-t border-white/10 my-1" />

          <button
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title="Undo (Ctrl+Z)"
            className="size-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <MaterialSymbol icon="undo" className="text-xl" />
          </button>
          <button
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title="Redo (Ctrl+Y)"
            className="size-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <MaterialSymbol icon="redo" className="text-xl" />
          </button>

          <div className="w-8 border-t border-white/10 my-1" />

          <button
            onClick={handleDiscard}
            title="Discard & close (Esc)"
            className="size-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors"
          >
            <MaterialSymbol icon="delete" className="text-xl" />
          </button>
        </aside>
      </div>

      {/* ── Colour preset strip ───────────────────────────────────────────── */}
      <div className="flex items-center justify-center gap-2 h-10 bg-slate-900/80 border-t border-white/10 flex-shrink-0">
        {PRESET_COLORS.map((c) => (
          <button
            key={c}
            onClick={() => setColor(c)}
            title={c}
            className={`size-6 rounded-full transition-transform hover:scale-110 ${
              color === c ? 'ring-2 ring-white ring-offset-1 ring-offset-slate-900' : ''
            }`}
            style={{ background: c, border: c === '#ffffff' ? '1px solid rgba(255,255,255,0.3)' : 'none' }}
          />
        ))}
      </div>

      {/* ── Status toast ─────────────────────────────────────────────────── */}
      {status && (
        <div
          role="status"
          className={`absolute bottom-14 left-1/2 -translate-x-1/2 text-white text-sm px-4 py-2 rounded-full shadow-lg pointer-events-none max-w-[80%] truncate ${
            status.isError ? 'bg-red-600/90' : 'bg-black/80'
          }`}
        >
          {status.message}
        </div>
      )}
    </div>
  )
}

export default ScreenshotEditorWindow
