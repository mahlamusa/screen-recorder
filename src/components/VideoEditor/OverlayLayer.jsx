import { useEffect, useRef } from 'react'
import { audioEnd, overlayRect, overlaysAt } from '../../utils/tracks'

/**
 * Videos and pictures of the overlay video tracks, drawn over the preview
 * where the export puts them (lower tracks first), on a frame shown at
 * `width`×`height` CSS pixels. Drag one to move it, drag its corner to
 * resize it. Overlay videos play in step with the timeline (muted).
 */
export function OverlayLayer({ tracks, overlays, time, playing, speed, width, height, selectedId, onSelect, onMove }) {
  const videos = useRef({})
  const dragRef = useRef(null)
  const shown = width && height ? overlaysAt(tracks, overlays, time) : []

  // Keep each shown overlay video at its place in the timeline
  useEffect(() => {
    for (const o of overlays) {
      const el = videos.current[o.id]
      if (!el) continue
      const local = time - o.at
      if (local < 0 || time >= audioEnd(o)) {
        if (!el.paused) el.pause()
        continue
      }
      const want = o.start + local
      el.playbackRate = speed
      if (playing) {
        if (Math.abs(el.currentTime - want) > 0.25) el.currentTime = want
        if (el.paused) el.play().catch(() => {})
      } else {
        if (!el.paused) el.pause()
        if (Math.abs(el.currentTime - want) > 0.04) el.currentTime = want
      }
    }
  }, [overlays, time, playing, speed])

  if (!shown.length) return null

  const begin = (e, o, kind) => {
    e.stopPropagation()
    e.preventDefault()
    onSelect(o.id)
    dragRef.current = { kind, id: o.id, startX: e.clientX, startY: e.clientY, x: o.x, y: o.y, w: o.w, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e) => {
    const d = dragRef.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.moved && Math.hypot(dx, dy) < 3) return
    d.moved = true
    if (d.kind === 'move') {
      onMove(d.id, { x: Math.min(1, Math.max(0, d.x + dx / width)), y: Math.min(1, Math.max(0, d.y + dy / height)) }, false)
    } else {
      // The corner moves away from the centre: the width grows twice as fast
      onMove(d.id, { w: Math.min(1, Math.max(0.05, d.w + (2 * dx) / width)) }, false)
    }
  }
  const end = () => {
    const d = dragRef.current
    dragRef.current = null
    if (d?.moved) onMove(d.id, null, true)
  }

  return (
    <div className="absolute pointer-events-none overflow-hidden" style={{ width, height }}>
      {shown.map((o) => {
        const r = overlayRect(o, width, height)
        const selected = o.id === selectedId
        const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end }
        return (
          <div
            key={o.id}
            className={`absolute pointer-events-auto cursor-move ${selected ? 'outline outline-2 outline-dashed outline-accent' : 'hover:outline hover:outline-1 hover:outline-white/60'}`}
            style={{ left: r.x - r.width / 2, top: r.y - r.height / 2, width: r.width, height: r.height }}
            title={`${o.name} · drag to move, drag the corner to resize`}
            onPointerDown={(e) => begin(e, o, 'move')}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            {...handlers}
          >
            {o.kind === 'image'
              ? <img src={o.url} alt="" draggable={false} className="w-full h-full object-fill" />
              : (
                <video
                  ref={(el) => { if (el) videos.current[o.id] = el; else delete videos.current[o.id] }}
                  src={o.url}
                  muted
                  preload="auto"
                  className="w-full h-full object-fill"
                />
              )}
            {selected && (
              <div
                className="absolute -right-1.5 -bottom-1.5 size-3 rounded-sm bg-accent ring-1 ring-white cursor-nwse-resize"
                title="Drag to resize"
                onPointerDown={(e) => begin(e, o, 'resize')}
                {...handlers}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
