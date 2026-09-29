import { useRef } from 'react'
import { removedRanges, clamp, formatTimecode } from '../../utils/videoEdit'

/**
 * Filmstrip timeline: thumbnails, removed parts (hatched), the In/Out
 * selection with draggable handles, and a draggable playhead.
 * Drag on the strip to scrub; Shift+drag to draw a selection.
 */
export function Timeline({ duration, fps, time, segments, selection, thumbs, onSeek, onSelectionChange }) {
  const trackRef = useRef(null)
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

  // Ruler: ~8 labelled ticks at a "nice" interval
  const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => duration / s <= 8) || 1200
  const ticks = []
  for (let t = 0; t <= duration + 1e-6; t += step) ticks.push(t)

  return (
    <div className="select-none">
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
