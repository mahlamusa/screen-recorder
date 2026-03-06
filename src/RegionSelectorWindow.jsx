import { useEffect, useRef, useState, useCallback } from 'react'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { homeDir } from '@tauri-apps/api/path'
import { mkdir } from '@tauri-apps/plugin-fs'

const HANDLE_RADIUS = 6

// Read the user-configured save path from the persisted settings (same
// localStorage key used by settingsStore). Falls back to ~/Videos/Captures.
function readSavePath() {
  try {
    const raw = localStorage.getItem('screen-recorder-settings')
    if (raw) {
      const parsed = JSON.parse(raw)
      return parsed?.state?.settings?.storage?.savePath || '~/Videos/Captures'
    }
  } catch { /* ignore */ }
  return '~/Videos/Captures'
}

function RegionSelectorWindow() {
  const canvasRef = useRef(null)
  const isDraggingRef = useRef(false)
  const startRef = useRef(null)
  // Device pixel ratio – updated on resize so coords passed to ffmpeg are physical pixels
  const dprRef = useRef(window.devicePixelRatio || 1)

  const [selection, setSelection] = useState(null) // { x, y, w, h } in CSS pixels
  const [coords, setCoords] = useState({ x: 0, y: 0 })
  const [resizeHandle, setResizeHandle] = useState(null) // null | 'tl'|'tr'|'bl'|'br'

  // ── Drawing helpers ────────────────────────────────────────────────────────

  const drawOverlay = useCallback((canvas, sel) => {
    const ctx = canvas.getContext('2d')
    const W = canvas.width
    const H = canvas.height

    ctx.clearRect(0, 0, W, H)

    // Dark overlay
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
    ctx.fillRect(0, 0, W, H)

    if (!sel || sel.w < 2 || sel.h < 2) return

    // Cut out the selection area so the content beneath shows through
    ctx.clearRect(sel.x, sel.y, sel.w, sel.h)

    // Selection border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'
    ctx.lineWidth = 2
    ctx.strokeRect(sel.x, sel.y, sel.w, sel.h)

    // Corner handles
    const corners = [
      [sel.x, sel.y],
      [sel.x + sel.w, sel.y],
      [sel.x, sel.y + sel.h],
      [sel.x + sel.w, sel.y + sel.h],
    ]
    ctx.fillStyle = '#ffffff'
    corners.forEach(([cx, cy]) => {
      ctx.beginPath()
      ctx.arc(cx, cy, HANDLE_RADIUS, 0, Math.PI * 2)
      ctx.fill()
    })

    // Dimension label inside / near selection
    const label = `${sel.w} × ${sel.h}`
    ctx.font = 'bold 13px system-ui, sans-serif'
    const textMetrics = ctx.measureText(label)
    const labelW = textMetrics.width + 16
    const labelH = 22
    const labelX = sel.x + sel.w - labelW - 4
    const labelY = sel.y + sel.h + 6

    // Keep label inside canvas bounds
    const lx = Math.max(4, Math.min(labelX, W - labelW - 4))
    const ly = labelY + labelH > H ? sel.y - labelH - 4 : labelY

    ctx.fillStyle = 'rgba(0, 0, 0, 0.75)'
    ctx.beginPath()
    if (ctx.roundRect) {
      ctx.roundRect(lx, ly, labelW, labelH, 4)
    } else {
      ctx.rect(lx, ly, labelW, labelH)
    }
    ctx.fill()

    ctx.fillStyle = '#ffffff'
    ctx.fillText(label, lx + 8, ly + 15)
  }, [])

  // ── Coordinate helpers ─────────────────────────────────────────────────────

  const getCanvasCoords = useCallback((e) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    return {
      x: Math.round(e.clientX - rect.left),
      y: Math.round(e.clientY - rect.top),
    }
  }, [])

  const hitTestHandle = useCallback((sel, pos) => {
    if (!sel) return null
    const corners = {
      tl: [sel.x, sel.y],
      tr: [sel.x + sel.w, sel.y],
      bl: [sel.x, sel.y + sel.h],
      br: [sel.x + sel.w, sel.y + sel.h],
    }
    for (const [key, [cx, cy]] of Object.entries(corners)) {
      const dx = pos.x - cx
      const dy = pos.y - cy
      if (Math.sqrt(dx * dx + dy * dy) <= HANDLE_RADIUS + 4) return key
    }
    return null
  }, [])

  // ── Pointer events (use pointer capture to reliably end gesture outside canvas) ──

  const handlePointerDown = useCallback((e) => {
    if (e.button !== 0) return
    // Capture pointer so move/up events are received even outside the element
    e.currentTarget.setPointerCapture(e.pointerId)
    const pos = getCanvasCoords(e)

    // Check if clicking on a resize handle of an existing selection
    const handle = hitTestHandle(selection, pos)
    if (handle) {
      setResizeHandle(handle)
      startRef.current = pos
      isDraggingRef.current = true
      return
    }

    // Start a new selection
    setResizeHandle(null)
    isDraggingRef.current = true
    startRef.current = pos
    setSelection({ x: pos.x, y: pos.y, w: 0, h: 0 })
  }, [selection, getCanvasCoords, hitTestHandle])

  const handlePointerMove = useCallback((e) => {
    const pos = getCanvasCoords(e)
    setCoords(pos)

    if (!isDraggingRef.current || !startRef.current) {
      // Update cursor based on handle hover
      const canvas = canvasRef.current
      if (!canvas) return
      const handle = hitTestHandle(selection, pos)
      if (handle) {
        canvas.style.cursor = handle === 'tl' || handle === 'br' ? 'nwse-resize' : 'nesw-resize'
      } else {
        canvas.style.cursor = 'crosshair'
      }
      return
    }

    let newSel
    if (resizeHandle) {
      // Resize the existing selection by moving the dragged corner
      const cur = { ...selection }
      if (resizeHandle === 'tl') {
        newSel = { x: pos.x, y: pos.y, w: cur.x + cur.w - pos.x, h: cur.y + cur.h - pos.y }
      } else if (resizeHandle === 'tr') {
        newSel = { x: cur.x, y: pos.y, w: pos.x - cur.x, h: cur.y + cur.h - pos.y }
      } else if (resizeHandle === 'bl') {
        newSel = { x: pos.x, y: cur.y, w: cur.x + cur.w - pos.x, h: pos.y - cur.y }
      } else {
        newSel = { x: cur.x, y: cur.y, w: pos.x - cur.x, h: pos.y - cur.y }
      }
      // Normalise (ensure positive w/h)
      if (newSel.w < 0) { newSel.x += newSel.w; newSel.w = -newSel.w }
      if (newSel.h < 0) { newSel.y += newSel.h; newSel.h = -newSel.h }
    } else {
      const x = Math.min(pos.x, startRef.current.x)
      const y = Math.min(pos.y, startRef.current.y)
      const w = Math.abs(pos.x - startRef.current.x)
      const h = Math.abs(pos.y - startRef.current.y)
      newSel = { x, y, w, h }
    }

    setSelection(newSel)
    const canvas = canvasRef.current
    if (canvas) drawOverlay(canvas, newSel)
  }, [selection, resizeHandle, getCanvasCoords, hitTestHandle, drawOverlay])

  const handlePointerUp = useCallback(() => {
    isDraggingRef.current = false
    setResizeHandle(null)
  }, [])

  // ── Actions ────────────────────────────────────────────────────────────────

  const handleConfirm = useCallback(async () => {
    if (!selection || selection.w < 5 || selection.h < 5) return

    try {
      // Resolve the user-configured save path (same setting used by MainCapture)
      const home = await homeDir()
      const rawPath = readSavePath()
      const saveDir = rawPath.startsWith('~') ? rawPath.replace(/^~/, home) : rawPath
      await mkdir(saveDir, { recursive: true })

      const now = new Date()
      const pad = (n) => String(n).padStart(2, '0')
      const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
      const filePath = `${saveDir}/screenshot_${ts}.png`

      // Persist region so the main window can display "last region" info
      localStorage.setItem('linuxCapture_lastRegion', JSON.stringify(selection))

      // Hide the selector first so it doesn't appear in the screenshot
      await invoke('hide_region_selector')
      await new Promise((r) => setTimeout(r, 200))

      // CSS clientX/clientY are always in logical (CSS) pixels.
      // x11grab uses physical screen pixels, so we must multiply by devicePixelRatio.
      // On standard X11 where dpr===1 this is a no-op; on HiDPI/Wayland (dpr>1) it
      // maps the logical selection to the correct physical pixel region.
      const dpr = dprRef.current
      await invoke('take_screenshot_region', {
        x: Math.round(selection.x * dpr),
        y: Math.round(selection.y * dpr),
        width: Math.round(selection.w * dpr),
        height: Math.round(selection.h * dpr),
        outputPath: filePath,
      })

      // Pass the path to the editor window
      localStorage.setItem('linuxCapture_editorImagePath', filePath)
      await invoke('show_screenshot_editor')
    } catch (err) {
      console.error('Failed to capture region:', err)
      // Show the main window so the user is not stuck
      await invoke('show_main_window').catch(() => {})
    }
  }, [selection])

  const handleCancel = useCallback(async () => {
    await invoke('hide_region_selector').catch(() => {})
    await invoke('show_main_window').catch(() => {})
  }, [])

  // ── Canvas init / resize ───────────────────────────────────────────────────

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const resize = () => {
      dprRef.current = window.devicePixelRatio || 1
      canvas.width = window.innerWidth
      canvas.height = window.innerHeight
      drawOverlay(canvas, null)
    }

    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [drawOverlay])

  // Redraw whenever selection changes (for non-drag state redraws)
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas && !isDraggingRef.current) {
      drawOverlay(canvas, selection)
    }
  }, [selection, drawOverlay])

  // ── Keyboard shortcuts ────────────────────────────────────────────────────

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') handleCancel()
      if (e.key === 'Enter') handleConfirm()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleCancel, handleConfirm])

  // ── Reset when the selector window is opened ──────────────────────────────

  useEffect(() => {
    // Store the promise so cleanup always removes the listener even if the
    // component unmounts before the promise resolves (fixes a race under StrictMode)
    const unlistenPromise = listen('region_selector_opened', () => {
      setSelection(null)
      setCoords({ x: 0, y: 0 })
      const canvas = canvasRef.current
      if (canvas) {
        dprRef.current = window.devicePixelRatio || 1
        canvas.width = window.innerWidth
        canvas.height = window.innerHeight
        drawOverlay(canvas, null)
      }
    })

    return () => {
      unlistenPromise.then((fn) => fn()).catch(() => {})
    }
  }, [drawOverlay])

  return (
    <div className="fixed inset-0 overflow-hidden">
      <canvas
        ref={canvasRef}
        className="absolute inset-0"
        style={{ cursor: 'crosshair' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleConfirm}
      />

      {/* Instruction banner */}
      <div className="absolute top-4 left-1/2 -translate-x-1/2 bg-black/75 text-white text-sm px-5 py-2 rounded-full pointer-events-none select-none whitespace-nowrap">
        Click and drag to select a region
        <span className="mx-2 text-white/40">•</span>
        <kbd className="px-1.5 py-0.5 bg-white/10 rounded text-xs font-mono">Enter</kbd> or double-click to capture
        <span className="mx-2 text-white/40">•</span>
        <kbd className="px-1.5 py-0.5 bg-white/10 rounded text-xs font-mono">Esc</kbd> to cancel
      </div>

      {/* Live cursor coordinates */}
      <div className="absolute bottom-4 right-4 bg-black/70 text-white text-xs font-mono px-2.5 py-1.5 rounded pointer-events-none select-none">
        {coords.x}, {coords.y}
      </div>

      {/* Confirm / Cancel buttons (shown when a valid selection exists) */}
      {selection && selection.w >= 5 && selection.h >= 5 && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-3 pointer-events-auto">
          <button
            onClick={handleCancel}
            className="px-4 py-2 bg-black/70 hover:bg-black/90 text-white text-sm rounded-lg border border-white/20 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            className="px-4 py-2 bg-primary hover:bg-primary/90 text-white text-sm font-semibold rounded-lg shadow-lg transition-colors"
          >
            Capture Region
          </button>
        </div>
      )}
    </div>
  )
}

export default RegionSelectorWindow
