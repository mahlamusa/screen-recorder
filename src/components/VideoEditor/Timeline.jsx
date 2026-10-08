import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { clamp, formatTimecode } from '../../utils/videoEdit'
import { clipEnd, clipLength, gaps, moveClip, snap, snapPoints, timelineEnd, trimClip } from '../../utils/clips'
import { MaterialSymbol } from '../ui/MaterialSymbol'

const SNAP_PX = 8

/**
 * Clip timeline. Clips are blocks with their thumbnails; gaps are the empty
 * track between them. Tools:
 *  - select: click/drag to move the playhead, Shift+drag to select a range,
 *    click a clip to select it, drag a selected clip's edges to trim it.
 *  - move: drag a clip and drop it anywhere (snaps to edges and the
 *    playhead; dropping onto other clips inserts it between them).
 * Edits are previewed while dragging and committed on release through
 * onClipsChange(nextClips, message).
 * Zoomed in (`zoom` > 1) it scrolls sideways and follows the playhead;
 * Ctrl+wheel zooms around the pointer.
 */
export function Timeline({
  span, sourceDuration, fps, time, clips, selection, selectedClip, tool, thumbs, titles = [],
  zoom = 1, maxZoom = 1, playing = false, status,
  onZoomChange, onSeek, onSelectionChange, onSelectClip, onClipsChange,
  selectedTitle, onSelectTitle, onTitleChange,
}) {
  const scrollRef = useRef(null)
  const trackRef = useRef(null)
  const anchorRef = useRef(null) // { t, x }: keep time t under pointer x after a zoom
  const dragRef = useRef(null)
  const [preview, setPreview] = useState(null) // { clips, movingId?, mode?, at? } while dragging

  const shown = preview?.clips || clips
  const titlesEnd = titles.reduce((m, t) => Math.max(m, t.end), 0)
  const length = Math.max(span, timelineEnd(shown), titlesEnd, 0.1)
  const pct = (t) => `${(clamp(t, 0, length) / length) * 100}%`
  const width = (a, b) => `calc(${pct(b)} - ${pct(a)})`
  const timeAt = (clientX) => {
    const rect = trackRef.current.getBoundingClientRect()
    const t = clamp(((clientX - rect.left) / rect.width) * length, 0, length)
    return fps > 0 ? Math.round(t * fps) / fps : t
  }
  const pxToTime = (px) => (px / (trackRef.current?.getBoundingClientRect().width || 1)) * length

  // ── Pointer handling ────────────────────────────────────────────────────
  const begin = (kind, clip) => (e) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const t = timeAt(e.clientX)
    if (kind === 'clip' && tool === 'move') {
      onSelectClip(clip.id)
      dragRef.current = { kind: 'move', id: clip.id, offset: t - clip.at, startX: e.clientX }
      return
    }
    if (kind === 'trim-start' || kind === 'trim-end') {
      dragRef.current = { kind, id: clip.id }
      return
    }
    if (kind === 'sel-start' || kind === 'sel-end') {
      dragRef.current = { kind }
      return
    }
    if (kind === 'title' || kind === 'title-start' || kind === 'title-end') {
      onSelectTitle?.(clip.id)
      dragRef.current = { kind, id: clip.id, offset: t - clip.start, startX: e.clientX, original: clip }
      return
    }
    // Track or clip body with the select tool
    if (kind === 'clip') onSelectClip(clip.id)
    else onSelectClip(null)
    if (e.shiftKey) {
      dragRef.current = { kind: 'select', origin: t }
      onSelectionChange({ start: t, end: t })
    } else {
      dragRef.current = { kind: 'scrub' }
      onSeek(t)
    }
  }

  const move = (e) => {
    const drag = dragRef.current
    if (!drag) return
    const t = timeAt(e.clientX)
    if (drag.kind === 'scrub') onSeek(t)
    else if (drag.kind === 'select') onSelectionChange({ start: Math.min(drag.origin, t), end: Math.max(drag.origin, t) })
    else if (drag.kind === 'sel-start' && selection) onSelectionChange({ start: Math.min(t, selection.end), end: selection.end })
    else if (drag.kind === 'sel-end' && selection) onSelectionChange({ start: selection.start, end: Math.max(t, selection.start) })
    else if (drag.kind === 'trim-start' || drag.kind === 'trim-end') {
      const at = snap(t, snapPoints(clips, drag.id, time), pxToTime(SNAP_PX))
      setPreview({ clips: trimClip(clips, drag.id, drag.kind === 'trim-start' ? 'start' : 'end', at, sourceDuration) })
    } else if (drag.kind.startsWith('title')) {
      if (!drag.moved && Math.abs(e.clientX - drag.startX) < 3) return
      drag.moved = true
      const o = drag.original
      const len = o.end - o.start
      const points = [0, time, ...clips.flatMap((c) => [c.at, clipEnd(c)])]
      const threshold = pxToTime(SNAP_PX)
      let next
      if (drag.kind === 'title') {
        let start = Math.max(0, t - drag.offset)
        const s1 = snap(start, points, threshold)
        start = s1 !== start ? s1 : snap(start + len, points, threshold) - len
        next = { start: Math.max(0, start), end: Math.max(0, start) + len }
      } else if (drag.kind === 'title-start') {
        next = { start: clamp(snap(t, points, threshold), 0, o.end - 0.2), end: o.end }
      } else {
        next = { start: o.start, end: Math.max(snap(t, points, threshold), o.start + 0.2) }
      }
      setPreview({ titleId: drag.id, title: next })
    } else if (drag.kind === 'move') {
      if (!drag.moved && Math.abs(e.clientX - drag.startX) < 3) return
      drag.moved = true
      const clip = clips.find((c) => c.id === drag.id)
      let at = t - drag.offset
      // Snap either edge of the moving clip
      const points = snapPoints(clips, drag.id, time)
      const threshold = pxToTime(SNAP_PX)
      const startSnap = snap(at, points, threshold)
      const endSnap = snap(at + clipLength(clip), points, threshold) - clipLength(clip)
      at = startSnap !== at ? startSnap : endSnap
      const result = moveClip(clips, drag.id, at)
      setPreview({ clips: result.clips, movingId: drag.id, mode: result.mode, at: result.at })
    }
  }

  const end = () => {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag) return
    // A zero-length selection from a Shift+click is discarded
    if (drag.kind === 'select' && selection && selection.end - selection.start < 0.05) onSelectionChange(null)
    if ((drag.kind === 'trim-start' || drag.kind === 'trim-end') && preview) {
      onClipsChange(preview.clips, drag.kind === 'trim-start' ? 'Clip start trimmed' : 'Clip end trimmed')
    }
    if (drag.kind.startsWith('title') && drag.moved && preview?.title) {
      onTitleChange?.(drag.id, preview.title, drag.kind === 'title' ? 'Caption moved' : 'Caption length changed')
    }
    if (drag.kind === 'move' && drag.moved && preview) {
      onClipsChange(preview.clips, preview.mode === 'insert' ? 'Clip inserted — later clips moved right' : `Clip moved to ${formatTimecode(preview.at)}`)
    }
    setPreview(null)
  }

  // ── Zoom & scroll ───────────────────────────────────────────────────────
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
      anchorRef.current = { t: ((el.scrollLeft + x) / el.scrollWidth) * length, x }
      const next = Math.min(maxZoom, Math.max(1, zoom * (e.deltaY < 0 ? 1.25 : 0.8)))
      if (next !== zoom) onZoomChange(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoom, maxZoom, length, onZoomChange])

  // After a zoom: keep the pointer's time in place, or else the playhead
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const anchor = anchorRef.current
    anchorRef.current = null
    if (anchor) el.scrollLeft = (anchor.t / length) * el.scrollWidth - anchor.x
    else el.scrollLeft = (time / length) * el.scrollWidth - el.clientWidth / 2
    // Only re-run when the zoom changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom])

  // While playing, page along so the playhead stays visible
  useEffect(() => {
    const el = scrollRef.current
    if (!el || zoom <= 1 || dragRef.current) return
    const x = (time / length) * el.scrollWidth
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 8) {
      el.scrollLeft = playing ? x - 16 : x - el.clientWidth / 2
    }
  }, [time, zoom, length, playing])

  // Ruler: ~8 labelled ticks per visible width at a "nice" interval
  const visible = length / zoom
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => visible / s <= 8) || 1200
  const ticks = []
  for (let i = 0; i * step <= length + 1e-6; i++) ticks.push(i * step)

  // Thumbnails cover the source evenly; a clip shows those from its range
  const thumbsFor = (clip) => {
    if (!thumbs.length || !sourceDuration) return []
    const slot = sourceDuration / thumbs.length
    const picked = thumbs.filter((_, i) => (i + 0.5) * slot >= clip.start && (i + 0.5) * slot < clip.end)
    return picked.length ? picked : [thumbs[clamp(Math.floor(clip.start / slot), 0, thumbs.length - 1)]]
  }

  const shownTitles = titles.map((t) => (preview?.titleId === t.id ? { ...t, ...preview.title } : t))

  return (
    <div className="select-none">
      <div className="flex items-center justify-between gap-2 mb-0.5 min-h-5">
        <span className="text-[11px] text-slate-400 truncate">{status}</span>
        {onZoomChange && (
          <div className="flex items-center gap-1 flex-shrink-0">
            <ZoomButton icon="zoom_out" title="Zoom out (−)" onClick={() => onZoomChange(Math.max(1, zoom / 2))} disabled={zoom <= 1} />
            <button
              type="button"
              onClick={() => onZoomChange(1)}
              disabled={zoom <= 1}
              title="Fit the whole timeline (0)"
              className="h-5 min-w-10 px-1 rounded text-[10px] font-mono text-slate-400 hover:text-white hover:bg-white/10 disabled:hover:bg-transparent disabled:hover:text-slate-400"
            >
              {zoom <= 1 ? 'Fit' : `${zoom < 10 ? zoom.toFixed(1) : Math.round(zoom)}×`}
            </button>
            <ZoomButton icon="zoom_in" title="Zoom in (+) · Ctrl+wheel" onClick={() => onZoomChange(Math.min(maxZoom, zoom * 2))} disabled={zoom >= maxZoom} />
          </div>
        )}
      </div>
      <div ref={scrollRef} className={zoom > 1 ? 'overflow-x-auto pb-1' : 'overflow-hidden'}>
        <div style={{ width: `${zoom * 100}%` }}>
          {/* Ruler */}
          <div className="relative h-5 text-[10px] font-mono text-slate-500">
            {ticks.map((t) => (
              <span
                key={t}
                className={`absolute top-0 ${t === 0 ? '' : length - t < step / 2 ? '-translate-x-full' : '-translate-x-1/2'}`}
                style={{ left: pct(t) }}
              >
                {/* Tenths only when ticks are closer than a second */}
                {formatTimecode(t).replace(step < 1 ? /\d$/ : /\.\d\d$/, '')}
              </span>
            ))}
          </div>

          <div
            ref={trackRef}
            onPointerDown={begin('track')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            className={`relative flex flex-col gap-1 ${tool === 'move' ? 'cursor-default' : 'cursor-pointer'}`}
          >
          {/* Text track: captions sit above the video so they're never hidden */}
          <div className="relative h-7 rounded-md bg-slate-800/40 ring-1 ring-white/5" title="Text track — drag a caption to move it, drag its edges to change how long it shows">
            {shownTitles.length === 0 && (
              <span className="absolute left-2 inset-y-0 flex items-center text-[10px] text-slate-500 pointer-events-none">Text — press A (Add text) to add a caption here</span>
            )}
            {shownTitles.map((t) => (
              <div
                key={t.id}
                onPointerDown={begin('title', t)}
                className={`absolute inset-y-0.5 rounded bg-violet-500/80 hover:bg-violet-500 text-[10px] text-white px-2 flex items-center overflow-hidden whitespace-nowrap cursor-grab active:cursor-grabbing ring-2 ${t.id === selectedTitle ? 'ring-white z-10' : 'ring-transparent'}`}
                style={{ left: pct(t.start), width: width(t.start, t.end) }}
                title={`${t.text || '(empty caption)'} · ${formatTimecode(t.start)}–${formatTimecode(t.end)}`}
              >
                <MaterialSymbol icon="title" className="text-xs mr-1 flex-shrink-0" />
                <span className="truncate">{t.text.trim() || 'Empty caption'}</span>
                <div onPointerDown={begin('title-start', t)} className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize hover:bg-white/50" />
                <div onPointerDown={begin('title-end', t)} className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize hover:bg-white/50" />
              </div>
            ))}
          </div>

          {/* Video track */}
          <div
            className="relative h-16 rounded-lg bg-slate-800/60 ring-1 ring-white/10"
            title={tool === 'move' ? 'Drag a clip to move it' : 'Click or drag to move the playhead · Shift+drag to select · click a clip to select it'}
          >
            {/* Gaps */}
            {gaps(shown).map((g) => (
              <div
                key={`${g.start}-${g.end}`}
                className="absolute inset-y-1 rounded border border-dashed border-white/15 flex items-center justify-center overflow-hidden pointer-events-none"
                style={{ left: pct(g.start), width: width(g.start, g.end) }}
                title={`Gap ${formatTimecode(g.end - g.start)} — exported as black`}
              >
                <span className="text-[10px] text-slate-500 whitespace-nowrap">gap</span>
              </div>
            ))}

            {/* Clips */}
            {shown.map((clip) => {
              const selected = clip.id === selectedClip
              const moving = preview?.movingId === clip.id
              return (
                <div
                  key={clip.id}
                  onPointerDown={begin('clip', clip)}
                  className={`absolute inset-y-0 rounded-md overflow-hidden ring-2 transition-shadow ${
                    selected ? 'ring-accent z-10' : 'ring-black/40'
                  } ${moving ? 'opacity-80 shadow-2xl shadow-black z-20' : ''} ${tool === 'move' ? 'cursor-grab active:cursor-grabbing' : ''}`}
                  style={{ left: pct(clip.at), width: width(clip.at, clipEnd(clip)) }}
                  title={`${formatTimecode(clip.start)}–${formatTimecode(clip.end)} of the recording · ${formatTimecode(clipLength(clip))}`}
                >
                  <div className="absolute inset-0 flex bg-slate-700 pointer-events-none">
                    {thumbsFor(clip).map((src, i) => (src
                      ? <img key={i} src={src} alt="" draggable={false} className="h-full flex-1 min-w-0 object-cover" />
                      : <div key={i} className="h-full flex-1 bg-slate-700" />))}
                  </div>
                  {selected && tool === 'select' && !preview && (
                    <>
                      <ClipHandle side="left" onPointerDown={begin('trim-start', clip)} />
                      <ClipHandle side="right" onPointerDown={begin('trim-end', clip)} />
                    </>
                  )}
                </div>
              )
            })}

            {/* Where a dropped clip will be inserted */}
            {preview?.mode === 'insert' && (
              <div className="absolute -inset-y-1 w-1 -ml-0.5 rounded bg-yellow-400 z-30 pointer-events-none" style={{ left: pct(preview.at) }} />
            )}

          </div>

            {/* Selection (across all tracks) */}
            {selection && (
              <div
                className="absolute inset-y-0 bg-accent/20 border-y-2 border-accent z-20 pointer-events-none"
                style={{ left: pct(selection.start), width: width(selection.start, selection.end) }}
              >
                <SelectionHandle side="left" onPointerDown={begin('sel-start')} />
                <SelectionHandle side="right" onPointerDown={begin('sel-end')} />
              </div>
            )}

            {/* Playhead (across all tracks) */}
            <div className="absolute -inset-y-1 w-0.5 bg-white shadow-[0_0_4px_rgba(0,0,0,0.8)] pointer-events-none z-30" style={{ left: pct(time) }}>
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

/** Drag handle on a selected clip's edge, to trim it. */
function ClipHandle({ side, onPointerDown }) {
  return (
    <div
      onPointerDown={onPointerDown}
      title={side === 'left' ? 'Drag to trim the clip start' : 'Drag to trim the clip end'}
      className={`absolute inset-y-0 w-2.5 cursor-ew-resize bg-accent/90 hover:bg-accent flex items-center justify-center ${side === 'left' ? 'left-0' : 'right-0'}`}
    >
      <div className="w-0.5 h-5 bg-white/80 rounded" />
    </div>
  )
}

function SelectionHandle({ side, onPointerDown }) {
  return (
    <div
      onPointerDown={onPointerDown}
      title={side === 'left' ? 'Drag to move the In point' : 'Drag to move the Out point'}
      className={`absolute inset-y-0 w-3 cursor-ew-resize bg-accent pointer-events-auto flex items-center justify-center ${side === 'left' ? '-left-1.5 rounded-l' : '-right-1.5 rounded-r'}`}
    >
      <div className="w-0.5 h-5 bg-white/80 rounded" />
    </div>
  )
}
