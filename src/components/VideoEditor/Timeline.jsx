import { useEffect, useLayoutEffect, useRef } from 'react'
import { removedRanges, clamp, formatTimecode } from '../../utils/videoEdit'
import { MaterialSymbol } from '../ui/MaterialSymbol'

/**
 * Filmstrip timeline: thumbnails, removed parts (hatched), the In/Out
 * selection with draggable handles, and a draggable playhead.
 * Drag on the strip to scrub; Shift+drag to draw a selection.
 * Zoomed in (`zoom` > 1) it scrolls sideways and keeps the playhead in view
 * while playing; Ctrl+wheel zooms around the pointer.
 */
export function Timeline({
  duration, fps, time, segments, selection, thumbs, titles = [], zoom = 1, maxZoom = 1, playing = false,
  onZoomChange, onSeek, onSelectionChange,
}) {
  const scrollRef = useRef(null)
  const trackRef = useRef(null)
  const anchorRef = useRef(null) // { t, x }: keep time t under pointer x after a zoom
  const dragRef = useRef(null) // { kind: 'scrub' | 'start' | 'end' | 'select', origin }

  const pct = (t) => `${(clamp(t, 0, duration) / duration) * 100}%`
  const timeAt = (clientX) => {
    const rect = trackRef.current.getBoundingClientRect()
    const t = clamp(((clientX - rect.left) / rect.width) * duration, 0, duration)
    return fps > 0 ? Math.round(t * fps) / fps : t
  }

  const begin = (kind) => (e) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const t = timeAt(e.clientX)
    const actual = kind === 'scrub' && e.shiftKey ? 'select' : kind
    dragRef.current = { kind: actual, origin: t }
    if (actual === 'scrub') onSeek(t)
    if (actual === 'select') onSelectionChange({ start: t, end: t })
  }

  const move = (e) => {
    const drag = dragRef.current
    if (!drag) return
    const t = timeAt(e.clientX)
    if (drag.kind === 'scrub') onSeek(t)
    else if (drag.kind === 'select') onSelectionChange({ start: Math.min(drag.origin, t), end: Math.max(drag.origin, t) })
    else if (drag.kind === 'start' && selection) onSelectionChange({ start: Math.min(t, selection.end), end: selection.end })
    else if (drag.kind === 'end' && selection) onSelectionChange({ start: selection.start, end: Math.max(t, selection.start) })
  }

  const end = () => {
    const drag = dragRef.current
    dragRef.current = null
    // A zero-length selection from a Shift+click is discarded
    if (drag?.kind === 'select' && selection && selection.end - selection.start < 0.05) onSelectionChange(null)
  }

  // Zoom around the pointer (Ctrl+wheel). A native listener, because
  // React's wheel listener is passive and can't stop the page scrolling.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !onZoomChange) return
    const onWheel = (e) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const x = e.clientX - rect.left
      anchorRef.current = { t: ((el.scrollLeft + x) / el.scrollWidth) * duration, x }
      const next = Math.min(maxZoom, Math.max(1, zoom * (e.deltaY < 0 ? 1.25 : 0.8)))
      if (next !== zoom) onZoomChange(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoom, maxZoom, duration, onZoomChange])

  // After a zoom: keep the pointer's time in place, or else the playhead
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const anchor = anchorRef.current
    anchorRef.current = null
    if (anchor) el.scrollLeft = (anchor.t / duration) * el.scrollWidth - anchor.x
    else el.scrollLeft = (time / duration) * el.scrollWidth - el.clientWidth / 2
    // Only re-run when the zoom changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom])

  // While playing, page along so the playhead stays visible
  useEffect(() => {
    const el = scrollRef.current
    if (!el || zoom <= 1 || dragRef.current) return
    const x = (time / duration) * el.scrollWidth
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 8) {
      el.scrollLeft = playing ? x - 16 : x - el.clientWidth / 2
    }
  }, [time, zoom, duration, playing])

  // Ruler: ~8 labelled ticks per visible width at a "nice" interval
  const visible = duration / zoom
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => visible / s <= 8) || 1200
  const ticks = []
  for (let i = 0; i * step <= duration + 1e-6; i++) ticks.push(i * step)

  return (
    <div className="select-none">
      {onZoomChange && (
        <div className="flex items-center justify-end gap-1 mb-0.5">
          <ZoomButton icon="zoom_out" title="Zoom out (−)" onClick={() => onZoomChange(Math.max(1, zoom / 2))} disabled={zoom <= 1} />
          <button
            type="button"
            onClick={() => onZoomChange(1)}
            disabled={zoom <= 1}
            title="Fit the whole video (0)"
            className="h-5 min-w-10 px-1 rounded text-[10px] font-mono text-slate-400 hover:text-white hover:bg-white/10 disabled:hover:bg-transparent disabled:hover:text-slate-400"
          >
            {zoom <= 1 ? 'Fit' : `${zoom < 10 ? zoom.toFixed(1) : Math.round(zoom)}×`}
          </button>
          <ZoomButton icon="zoom_in" title="Zoom in (+) · Ctrl+wheel" onClick={() => onZoomChange(Math.min(maxZoom, zoom * 2))} disabled={zoom >= maxZoom} />
        </div>
      )}
      <div ref={scrollRef} className={zoom > 1 ? 'overflow-x-auto pb-1' : 'overflow-hidden'}>
      <div style={{ width: `${zoom * 100}%` }}>
      {/* Ruler */}
      <div className="relative h-5 text-[10px] font-mono text-slate-500">
        {ticks.map((t) => (
          <span
            key={t}
            className={`absolute top-0 ${t === 0 ? '' : duration - t < step / 2 ? '-translate-x-full' : '-translate-x-1/2'}`}
            style={{ left: pct(t) }}
          >
            {/* Tenths only when ticks are closer than a second */}
            {formatTimecode(t).replace(step < 1 ? /\d$/ : /\.\d\d$/, '')}
          </span>
        ))}
      </div>

      <div
        ref={trackRef}
        onPointerDown={begin('scrub')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        className="relative h-16 rounded-lg overflow-hidden bg-slate-800 cursor-pointer ring-1 ring-white/10"
        title="Click or drag to move the playhead · Shift+drag to select"
      >
        {/* Filmstrip */}
        <div className="absolute inset-0 flex">
          {thumbs.length > 0
            ? thumbs.map((src, i) => <img key={i} src={src} alt="" draggable={false} className="h-full flex-1 min-w-0 object-cover" />)
            : <div className="flex-1 bg-gradient-to-r from-slate-800 via-slate-700 to-slate-800 animate-pulse" />}
        </div>

        {/* Removed parts */}
        {removedRanges(segments, duration).map((g) => (
          <div
            key={`${g.start}-${g.end}`}
            className="absolute inset-y-0 bg-black/70"
            style={{
              left: pct(g.start),
              width: `calc(${pct(g.end)} - ${pct(g.start)})`,
              backgroundImage: 'repeating-linear-gradient(135deg, rgba(248,113,113,0.35) 0 2px, transparent 2px 8px)',
            }}
            title={`Removed ${formatTimecode(g.start)} – ${formatTimecode(g.end)}`}
          />
        ))}

        {/* Captions */}
        {titles.map((t, i) => (
          <div
            key={t.id}
            className="absolute h-1.5 rounded-full bg-violet-400/90 pointer-events-none"
            style={{ left: pct(t.start), width: `calc(${pct(t.end)} - ${pct(t.start)})`, bottom: 2 + (i % 3) * 7 }}
            title={t.text}
          />
        ))}

        {/* Selection */}
        {selection && (
          <div
            className="absolute inset-y-0 bg-primary/25 border-y-2 border-primary"
            style={{ left: pct(selection.start), width: `calc(${pct(selection.end)} - ${pct(selection.start)})` }}
          >
            <Handle side="left" onPointerDown={begin('start')} />
            <Handle side="right" onPointerDown={begin('end')} />
          </div>
        )}

        {/* Playhead */}
        <div className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_4px_rgba(0,0,0,0.8)] pointer-events-none" style={{ left: pct(time) }}>
          <div className="absolute -top-0.5 -left-[5px] size-3 rotate-45 bg-white" />
        </div>
      </div>
      </div>
      </div>
    </div>
  )
}

function ZoomButton({ icon, title, onClick, disabled }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="size-5 flex items-center justify-center rounded text-slate-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent"
    >
      <MaterialSymbol icon={icon} className="text-sm" />
    </button>
  )
}

function Handle({ side, onPointerDown }) {
  return (
    <div
      onPointerDown={onPointerDown}
      title={side === 'left' ? 'Drag to move the In point' : 'Drag to move the Out point'}
      className={`absolute inset-y-0 w-3 cursor-ew-resize bg-primary flex items-center justify-center ${side === 'left' ? '-left-1.5 rounded-l' : '-right-1.5 rounded-r'}`}
    >
      <div className="w-0.5 h-5 bg-white/80 rounded" />
    </div>
  )
}
