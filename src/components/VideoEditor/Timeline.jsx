import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { clamp, formatTimecode } from '../../utils/videoEdit'
import { clipEnd, clipLength, gaps, moveClip, snap, snapPoints, timelineEnd, trimClip } from '../../utils/clips'
import { TRACK_KINDS, audioEnd, holds, placeAudio } from '../../utils/tracks'
import { MaterialSymbol } from '../ui/MaterialSymbol'

const SNAP_PX = 8
const ROW_HEIGHT = { text: 28, video: 64, audio: 44 }
const ROW_GAP = 4
const rowHeight = (track) => (track.kind === 'video' && !track.main ? 44 : ROW_HEIGHT[track.kind])

/**
 * Multi-track timeline. Rows, top to bottom: text tracks (captions), video
 * tracks (overlay tracks with videos and pictures, then the main track
 * with the recording's clips) and audio tracks (music, sounds). A header
 * column names each track, with add / mute / hide / remove buttons.
 *
 * Recording clips: click to select (and move the playhead there), drag to
 * move anywhere on the track (drop onto clips to insert); with the select
 * tool, drag a selected clip's edges to trim it. Shift+drag selects a
 * range; drag on the ruler to move the playhead.
 * Captions, overlays and audio clips: drag to move — anywhere on their
 * track, or onto another track of the same kind — and drag their edges to
 * change where they start and end.
 * Drags are previewed and committed on release.
 * Zoomed in (`zoom` > 1) it scrolls sideways and follows the playhead;
 * Ctrl+wheel zooms around the pointer.
 */
export function Timeline({
  span, sourceDuration, fps, time, tracks, clips, titles, audioClips, overlays = [], peaks = {}, selection, selected, tool, thumbs,
  zoom = 1, maxZoom = 1, playing = false, status,
  onZoomChange, onSeek, onSelectionChange, onSelect, onClipsChange, onTitleChange, onAudioChange, onOverlayChange,
  onTrackChange, onAddTrack, onRemoveTrack, onAddMusic, onAddOverlay,
}) {
  const scrollRef = useRef(null)
  const trackRef = useRef(null)
  const anchorRef = useRef(null) // { t, x }: keep time t under pointer x after a zoom
  const dragRef = useRef(null)
  const [preview, setPreview] = useState(null) // while dragging: { clips } | { item }
  const [addMenu, setAddMenu] = useState(false)

  const shownClips = preview?.clips || clips
  const itemPreview = preview?.item // { kind, id, start, end, trackId, clip? }
  const ends = [
    timelineEnd(shownClips),
    ...titles.map((t) => t.end),
    ...audioClips.map(audioEnd),
    ...overlays.map(audioEnd),
    itemPreview?.end || 0,
  ]
  const length = Math.max(span, ...ends, 0.1)
  const pct = (t) => `${(clamp(t, 0, length) / length) * 100}%`
  const width = (a, b) => `calc(${pct(b)} - ${pct(a)})`
  const timeAt = (clientX) => {
    const rect = trackRef.current.getBoundingClientRect()
    const t = clamp(((clientX - rect.left) / rect.width) * length, 0, length)
    return fps > 0 ? Math.round(t * fps) / fps : t
  }
  const pxToTime = (px) => (px / (trackRef.current?.getBoundingClientRect().width || 1)) * length
  const isSelected = (kind, id) => selected?.kind === kind && selected?.id === id

  // Edges everything snaps to: 0, the playhead, clip edges, other items
  const edges = (exceptId) => [
    0, time,
    ...clips.flatMap((c) => [c.at, clipEnd(c)]),
    ...titles.filter((t) => t.id !== exceptId).flatMap((t) => [t.start, t.end]),
    ...audioClips.filter((c) => c.id !== exceptId).flatMap((c) => [c.at, audioEnd(c)]),
    ...overlays.filter((o) => o.id !== exceptId).flatMap((o) => [o.at, audioEnd(o)]),
  ]

  /** The track row under the pointer, if it can hold items of `itemKind` ('title' | 'audio' | 'overlay'). */
  const trackUnder = (x, y, itemKind) => {
    for (const el of document.elementsFromPoint(x, y)) {
      const id = el.dataset?.trackId
      if (id) {
        const track = tracks.find((t) => t.id === id)
        return holds(track, itemKind) ? track.id : null
      }
    }
    return null
  }

  // ── Pointer handling ────────────────────────────────────────────────────
  // A drag follows the pointer on the whole window until it is released
  // (pointer capture alone is lost when the dragged element is re-created,
  // e.g. an item moving to another track, or a handle hidden mid-drag)
  const handlers = useRef(null)
  const listening = useRef(false)
  const follow = () => {
    if (listening.current) return
    listening.current = true
    const onMove = (e) => handlers.current.move(e)
    const onUp = (e) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      listening.current = false
      handlers.current.end(e)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const begin = (kind, target) => (e) => {
    if (e.button !== 0) return
    e.stopPropagation()
    follow()
    const t = timeAt(e.clientX)
    setAddMenu(false)
    // A recording clip: select it; dragging it moves it (a click with the
    // select tool also moves the playhead there)
    if (kind === 'clip' && !e.shiftKey) {
      onSelect({ kind: 'clip', id: target.id })
      if (tool === 'select') onSeek(t)
      dragRef.current = { kind: 'move', id: target.id, offset: t - target.at, startX: e.clientX, startY: e.clientY }
      return
    }
    if (kind === 'trim-start' || kind === 'trim-end') {
      dragRef.current = { kind, id: target.id }
      return
    }
    if (kind === 'sel-start' || kind === 'sel-end') {
      dragRef.current = { kind }
      return
    }
    if (kind.startsWith('item')) {
      // Captions, audio clips and overlays: target = { kind: 'title'|'audio'|'overlay', item }
      const { item } = target
      const start = target.kind === 'title' ? item.start : item.at
      const end = target.kind === 'title' ? item.end : audioEnd(item)
      onSelect({ kind: target.kind, id: item.id })
      dragRef.current = { kind, itemKind: target.kind, item, start, end, offset: t - start, startX: e.clientX, startY: e.clientY }
      return
    }
    // Empty track space (deselects), the ruler, or Shift on a clip
    if (kind === 'track') onSelect(null)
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
    const threshold = pxToTime(SNAP_PX)
    if (drag.kind === 'scrub') onSeek(t)
    else if (drag.kind === 'select') onSelectionChange({ start: Math.min(drag.origin, t), end: Math.max(drag.origin, t) })
    else if (drag.kind === 'sel-start' && selection) onSelectionChange({ start: Math.min(t, selection.end), end: selection.end })
    else if (drag.kind === 'sel-end' && selection) onSelectionChange({ start: selection.start, end: Math.max(t, selection.start) })
    else if (drag.kind === 'trim-start' || drag.kind === 'trim-end') {
      const at = snap(t, snapPoints(clips, drag.id, time), threshold)
      setPreview({ clips: trimClip(clips, drag.id, drag.kind === 'trim-start' ? 'start' : 'end', at, sourceDuration) })
    } else if (drag.kind === 'move') {
      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return
      drag.moved = true
      const clip = clips.find((c) => c.id === drag.id)
      let at = t - drag.offset
      // Snap either edge of the moving clip
      const points = snapPoints(clips, drag.id, time)
      const startSnap = snap(at, points, threshold)
      at = startSnap !== at ? startSnap : snap(at + clipLength(clip), points, threshold) - clipLength(clip)
      const result = moveClip(clips, drag.id, at)
      setPreview({ clips: result.clips, movingId: drag.id, mode: result.mode, at: result.at })
    } else if (drag.kind.startsWith('item')) {
      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return
      drag.moved = true
      const len = drag.end - drag.start
      const points = edges(drag.item.id)
      let range
      if (drag.kind === 'item') {
        let start = Math.max(0, t - drag.offset)
        const s1 = snap(start, points, threshold)
        start = s1 !== start ? s1 : snap(start + len, points, threshold) - len
        range = { start: Math.max(0, start), end: Math.max(0, start) + len }
      } else if (drag.kind === 'item-start') {
        range = { start: clamp(snap(t, points, threshold), 0, drag.end - 0.2), end: drag.end }
      } else {
        range = { start: drag.start, end: Math.max(snap(t, points, threshold), drag.start + 0.2) }
      }
      // Dragged onto another track of the same kind
      const trackId = (drag.kind === 'item' && trackUnder(e.clientX, e.clientY, drag.itemKind)) || drag.item.trackId
      if (drag.itemKind === 'audio' || drag.itemKind === 'overlay') {
        const edge = drag.kind === 'item' ? 'move' : drag.kind === 'item-start' ? 'start' : 'end'
        const clip = { ...placeAudio(drag.item, edge, range), trackId }
        setPreview({ item: { kind: drag.itemKind, id: clip.id, start: clip.at, end: audioEnd(clip), trackId, clip } })
      } else {
        setPreview({ item: { kind: 'title', id: drag.item.id, ...range, trackId } })
      }
    }
  }

  const end = () => {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag) return
    // A zero-length selection from a Shift+click is discarded
    if (drag.kind === 'select' && selection && selection.end - selection.start < 0.05) onSelectionChange(null)
    if ((drag.kind === 'trim-start' || drag.kind === 'trim-end') && preview?.clips) {
      onClipsChange(preview.clips, drag.kind === 'trim-start' ? 'Clip start trimmed' : 'Clip end trimmed')
    }
    if (drag.kind === 'move' && drag.moved && preview?.clips) {
      onClipsChange(preview.clips, preview.mode === 'insert' ? 'Clip inserted — later clips moved right' : `Clip moved to ${formatTimecode(preview.at)}`)
    }
    if (drag.kind.startsWith('item') && drag.moved && itemPreview) {
      const verb = drag.kind === 'item' ? 'moved' : 'trimmed'
      const moved = itemPreview.trackId !== drag.item.trackId ? ` to ${tracks.find((t) => t.id === itemPreview.trackId)?.name}` : ''
      if (itemPreview.kind === 'audio') onAudioChange(itemPreview.id, itemPreview.clip, `Audio ${verb}${moved}`)
      else if (itemPreview.kind === 'overlay') onOverlayChange(itemPreview.id, itemPreview.clip, `${itemPreview.clip.name} ${verb}${moved}`)
      else onTitleChange(itemPreview.id, { start: itemPreview.start, end: itemPreview.end, trackId: itemPreview.trackId }, `Caption ${verb}${moved}`)
    }
    setPreview(null)
  }

  handlers.current = { move, end }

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

  // Items per track, with the dragged one where it's being dragged to
  const shownTitles = titles.map((t) => (itemPreview?.kind === 'title' && itemPreview.id === t.id ? { ...t, start: itemPreview.start, end: itemPreview.end, trackId: itemPreview.trackId } : t))
  const shownAudio = audioClips.map((c) => (itemPreview?.kind === 'audio' && itemPreview.id === c.id ? itemPreview.clip : c))
  const shownOverlays = overlays.map((o) => (itemPreview?.kind === 'overlay' && itemPreview.id === o.id ? itemPreview.clip : o))

  const renderRow = (track) => {
    if (track.kind === 'text') {
      const items = shownTitles.filter((t) => t.trackId === track.id)
      return (
        <>
          {items.length === 0 && (
            <span className="absolute left-2 inset-y-0 flex items-center text-[10px] text-slate-500 pointer-events-none whitespace-nowrap">Press A (Add text) to add a caption</span>
          )}
          {items.map((t) => (
            <div
              key={t.id}
              onPointerDown={begin('item', { kind: 'title', item: t })}
              className={`absolute inset-y-0.5 rounded bg-violet-500/80 hover:bg-violet-500 text-[10px] text-white px-2 flex items-center overflow-hidden whitespace-nowrap cursor-grab active:cursor-grabbing ring-2 ${isSelected('title', t.id) ? 'ring-white z-10' : 'ring-transparent'}`}
              style={{ left: pct(t.start), width: width(t.start, t.end) }}
              title={`${t.text || '(empty caption)'} · ${formatTimecode(t.start)}–${formatTimecode(t.end)} · drag to move, drag edges to resize`}
            >
              <MaterialSymbol icon="title" className="text-xs mr-1 flex-shrink-0" />
              <span className="truncate">{t.text.trim() || 'Empty caption'}</span>
              <EdgeHandle side="left" onPointerDown={begin('item-start', { kind: 'title', item: t })} />
              <EdgeHandle side="right" onPointerDown={begin('item-end', { kind: 'title', item: t })} />
            </div>
          ))}
        </>
      )
    }
    if (track.kind === 'audio') {
      const items = shownAudio.filter((c) => c.trackId === track.id)
      return (
        <>
          {items.length === 0 && (
            <span className="absolute left-2 inset-y-0 flex items-center text-[10px] text-slate-500 pointer-events-none whitespace-nowrap">Add music with the ♪ button on the left</span>
          )}
          {items.map((c) => (
            <div
              key={c.id}
              onPointerDown={begin('item', { kind: 'audio', item: c })}
              className={`absolute inset-y-0.5 rounded bg-emerald-700/80 hover:bg-emerald-700 overflow-hidden cursor-grab active:cursor-grabbing ring-2 ${isSelected('audio', c.id) ? 'ring-white z-10' : 'ring-transparent'} ${track.muted ? 'opacity-40' : ''}`}
              style={{ left: pct(c.at), width: width(c.at, audioEnd(c)) }}
              title={`${c.name} · ${formatTimecode(c.at)}–${formatTimecode(audioEnd(c))} · volume ${Math.round(c.volume * 100)}% · drag to move, drag edges to trim`}
            >
              <Waveform peaks={peaks[c.path]} clip={c} />
              <span className="absolute left-1.5 top-0.5 text-[10px] text-white/90 truncate max-w-[90%] pointer-events-none drop-shadow">♪ {c.name}</span>
              <EdgeHandle side="left" onPointerDown={begin('item-start', { kind: 'audio', item: c })} />
              <EdgeHandle side="right" onPointerDown={begin('item-end', { kind: 'audio', item: c })} />
            </div>
          ))}
        </>
      )
    }
    if (!track.main) {
      // An overlay video track: videos and pictures shown over the recording
      const items = shownOverlays.filter((o) => o.trackId === track.id)
      return (
        <>
          {items.length === 0 && (
            <span className="absolute left-2 inset-y-0 flex items-center text-[10px] text-slate-500 pointer-events-none whitespace-nowrap">Add a video or picture with the + button on the left</span>
          )}
          {items.map((o) => (
            <div
              key={o.id}
              onPointerDown={begin('item', { kind: 'overlay', item: o })}
              className={`absolute inset-y-0.5 rounded bg-sky-700/80 hover:bg-sky-700 overflow-hidden flex items-center gap-1.5 pr-2 cursor-grab active:cursor-grabbing ring-2 ${isSelected('overlay', o.id) ? 'ring-white z-10' : 'ring-transparent'} ${track.hidden ? 'opacity-40' : ''}`}
              style={{ left: pct(o.at), width: width(o.at, audioEnd(o)) }}
              title={`${o.name} · ${formatTimecode(o.at)}–${formatTimecode(audioEnd(o))} · drag to move, drag edges to ${o.kind === 'image' ? 'resize' : 'trim'}`}
            >
              {o.kind === 'image'
                ? <img src={o.url} alt="" draggable={false} className="h-full w-10 flex-shrink-0 object-cover pointer-events-none" />
                : <MaterialSymbol icon="movie" className="text-base text-white/80 ml-1.5 flex-shrink-0" />}
              <span className="truncate text-[10px] text-white/90 pointer-events-none">{o.name}</span>
              <EdgeHandle side="left" onPointerDown={begin('item-start', { kind: 'overlay', item: o })} />
              <EdgeHandle side="right" onPointerDown={begin('item-end', { kind: 'overlay', item: o })} />
            </div>
          ))}
        </>
      )
    }
    // The main video track: the recording's clips
    return (
      <>
        {gaps(shownClips).map((g) => (
          <div
            key={`${g.start}-${g.end}`}
            className="absolute inset-y-1 rounded border border-dashed border-white/15 flex items-center justify-center overflow-hidden pointer-events-none"
            style={{ left: pct(g.start), width: width(g.start, g.end) }}
            title={`Gap ${formatTimecode(g.end - g.start)} — exported as black`}
          >
            <span className="text-[10px] text-slate-500 whitespace-nowrap">gap</span>
          </div>
        ))}
        {shownClips.map((clip) => {
          const sel = isSelected('clip', clip.id)
          const moving = preview?.movingId === clip.id
          return (
            <div
              key={clip.id}
              onPointerDown={begin('clip', clip)}
              className={`absolute inset-y-0 rounded-md overflow-hidden ring-2 transition-shadow cursor-grab active:cursor-grabbing ${sel ? 'ring-accent z-10' : 'ring-black/40'} ${moving ? 'opacity-80 shadow-2xl shadow-black z-20' : ''}`}
              style={{ left: pct(clip.at), width: width(clip.at, clipEnd(clip)) }}
              title={`${formatTimecode(clip.start)}–${formatTimecode(clip.end)} of the recording · ${formatTimecode(clipLength(clip))} · drag to move`}
            >
              <div className={`absolute inset-0 flex bg-slate-700 pointer-events-none ${track.muted ? '' : ''}`}>
                {thumbsFor(clip).map((src, i) => (src
                  ? <img key={i} src={src} alt="" draggable={false} className="h-full flex-1 min-w-0 object-cover" />
                  : <div key={i} className="h-full flex-1 bg-slate-700" />))}
              </div>
              {sel && tool === 'select' && !preview && (
                <>
                  <ClipHandle side="left" onPointerDown={begin('trim-start', clip)} />
                  <ClipHandle side="right" onPointerDown={begin('trim-end', clip)} />
                </>
              )}
            </div>
          )
        })}
        {preview?.mode === 'insert' && (
          <div className="absolute -inset-y-1 w-1 -ml-0.5 rounded bg-yellow-400 z-30 pointer-events-none" style={{ left: pct(preview.at) }} />
        )}
      </>
    )
  }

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

      <div className="flex gap-2">
        {/* Track headers */}
        <div className="w-40 flex-shrink-0">
          <div className="h-5" />
          <div className="flex flex-col" style={{ gap: ROW_GAP }}>
            {tracks.map((track) => (
              <TrackHeader
                key={track.id}
                track={track}
                height={rowHeight(track)}
                onToggleMute={() => onTrackChange(track.id, { muted: !track.muted }, track.muted ? `${track.name} unmuted` : `${track.name} muted`)}
                onToggleHidden={() => onTrackChange(track.id, { hidden: !track.hidden }, track.hidden ? `${track.name} shown` : `${track.name} hidden (also in the export)`)}
                onRemove={() => onRemoveTrack(track.id)}
                onAddMusic={() => onAddMusic(track.id)}
                onAddOverlay={() => onAddOverlay(track.id)}
              />
            ))}
          </div>
          <div className="relative mt-1.5">
            <button
              type="button"
              onClick={() => setAddMenu((v) => !v)}
              className="w-full h-7 flex items-center justify-center gap-1 rounded-md text-[11px] text-slate-400 hover:text-white hover:bg-white/10 ring-1 ring-white/10"
              title="Add a text, video or audio track"
              aria-expanded={addMenu}
            >
              <MaterialSymbol icon="add" className="text-sm" /> Add track
            </button>
            {addMenu && (
              <div className="absolute left-0 bottom-8 z-40 w-40 rounded-lg bg-slate-800 ring-1 ring-white/10 shadow-xl py-1" role="menu">
                {['text', 'video', 'audio'].map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    role="menuitem"
                    onClick={() => { setAddMenu(false); onAddTrack(kind) }}
                    className="w-full flex items-center gap-2 px-3 h-8 text-xs text-slate-200 hover:bg-white/10"
                  >
                    <MaterialSymbol icon={TRACK_KINDS[kind].icon} className="text-base" /> {TRACK_KINDS[kind].label} track
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Tracks */}
        <div ref={scrollRef} className={`flex-1 min-w-0 ${zoom > 1 ? 'overflow-x-auto pb-1' : 'overflow-hidden'}`}>
          <div style={{ width: `${zoom * 100}%` }}>
            {/* Ruler: drag on it to move the playhead */}
            <div className="relative h-5 text-[10px] font-mono text-slate-500 cursor-ew-resize" onPointerDown={begin('ruler')} title="Drag to move the playhead">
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
              {selection && (
                <div
                  className="absolute bottom-0 h-1.5 rounded-sm bg-accent z-10"
                  style={{ left: pct(selection.start), width: width(selection.start, selection.end) }}
                  title={`Selected ${formatTimecode(selection.start)}–${formatTimecode(selection.end)} · drag the ends to change it`}
                >
                  <SelectionHandle side="left" onPointerDown={begin('sel-start')} />
                  <SelectionHandle side="right" onPointerDown={begin('sel-end')} />
                </div>
              )}
            </div>

            <div
              ref={trackRef}
              onPointerDown={begin('track')}
              className={`relative flex flex-col ${tool === 'move' ? 'cursor-default' : 'cursor-pointer'}`}
              style={{ gap: ROW_GAP }}
            >
              {tracks.map((track) => (
                <div
                  key={track.id}
                  data-track-id={track.id}
                  className={`relative rounded-md ring-1 ${track.kind === 'video' ? 'bg-slate-800/60 ring-white/10' : 'bg-slate-800/40 ring-white/5'}`}
                  style={{ height: rowHeight(track) }}
                >
                  {renderRow(track)}
                </div>
              ))}

              {/* The selected time range: a faint band across the tracks
                  (its handles are on the ruler, so it never looks like an item) */}
              {selection && (
                <div
                  className="absolute inset-y-0 bg-white/[0.07] border-x border-dashed border-accent/80 z-20 pointer-events-none"
                  style={{ left: pct(selection.start), width: width(selection.start, selection.end) }}
                />
              )}

              {/* Playhead (across all tracks) */}
              <div className="absolute -inset-y-1 w-0.5 bg-white shadow-[0_0_4px_rgba(0,0,0,0.8)] pointer-events-none z-30" style={{ left: pct(time) }}>
                <div className="absolute -top-0.5 -left-[5px] size-3 rotate-45 bg-white" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function TrackHeader({ track, height, onToggleMute, onToggleHidden, onRemove, onAddMusic, onAddOverlay }) {
  const { icon } = TRACK_KINDS[track.kind]
  const small = 'size-5 flex-shrink-0 flex items-center justify-center rounded text-slate-400 hover:text-white hover:bg-white/10'
  return (
    <div className="flex items-center gap-0.5 px-1.5 rounded-md bg-white/5 ring-1 ring-white/5 text-xs" style={{ height }} title={track.name}>
      <MaterialSymbol icon={icon} className={`text-base flex-shrink-0 ${track.kind === 'text' ? 'text-violet-400' : track.kind === 'audio' ? 'text-emerald-400' : 'text-accent'}`} />
      <span className="flex-1 min-w-0 truncate text-slate-300">{track.name}</span>
      {track.kind === 'audio' && (
        <button type="button" onClick={onAddMusic} className={small} title={`Add music or a sound to ${track.name}`}>
          <MaterialSymbol icon="library_music" className="text-sm" />
        </button>
      )}
      {track.kind === 'video' && !track.main && (
        <>
          <button type="button" onClick={onAddOverlay} className={small} title={`Add a video or picture to ${track.name}`}>
            <MaterialSymbol icon="add_photo_alternate" className="text-sm" />
          </button>
          <button
            type="button"
            onClick={onToggleHidden}
            className={`${small} ${track.hidden ? 'text-red-400' : ''}`}
            title={track.hidden ? `Show ${track.name}` : `Hide ${track.name} (also in the export)`}
            aria-pressed={!!track.hidden}
          >
            <MaterialSymbol icon={track.hidden ? 'visibility_off' : 'visibility'} className="text-sm" />
          </button>
        </>
      )}
      {(track.kind === 'audio' || track.main) && (
        <button
          type="button"
          onClick={onToggleMute}
          className={`${small} ${track.muted ? 'text-red-400' : ''}`}
          title={track.muted ? `Unmute ${track.main ? 'the recording’s sound' : track.name}` : `Mute ${track.main ? 'the recording’s sound' : track.name} (also in the export)`}
          aria-pressed={track.muted}
        >
          <MaterialSymbol icon={track.muted ? 'volume_off' : 'volume_up'} className="text-sm" />
        </button>
      )}
      {!track.main && (
        <button type="button" onClick={onRemove} className={`${small} hover:text-red-400`} title={`Remove ${track.name}`}>
          <MaterialSymbol icon="close" className="text-sm" />
        </button>
      )}
    </div>
  )
}

/** The part of a sound file's waveform that a clip uses, with its fades. */
function Waveform({ peaks, clip }) {
  const len = clip.end - clip.start
  if (!len) return null
  let path = null
  if (peaks?.length && clip.sourceDuration) {
    const a = Math.floor((clip.start / clip.sourceDuration) * peaks.length)
    const b = Math.max(a + 1, Math.ceil((clip.end / clip.sourceDuration) * peaks.length))
    const slice = peaks.slice(a, b)
    const n = slice.length
    const top = slice.map((p, i) => `${(i / Math.max(1, n - 1)) * 100},${50 - p * 45}`)
    const bottom = slice.map((p, i) => `${((n - 1 - i) / Math.max(1, n - 1)) * 100},${50 + slice[n - 1 - i] * 45}`)
    path = `M${[...top, ...bottom].join(' L')} Z`
  }
  const fi = (clip.fadeIn / len) * 100
  const fo = (clip.fadeOut / len) * 100
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none">
      {path && <path d={path} fill="rgba(167, 243, 208, 0.55)" />}
      {/* Fade ramps: the volume rising from / falling to silence */}
      {fi > 0 && <polygon points={`0,100 ${fi},0 0,0`} fill="rgba(0,0,0,0.35)" />}
      {fo > 0 && <polygon points={`100,100 ${100 - fo},0 100,0`} fill="rgba(0,0,0,0.35)" />}
      {fi > 0 && <line x1="0" y1="100" x2={fi} y2="0" stroke="white" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      {fo > 0 && <line x1="100" y1="100" x2={100 - fo} y2="0" stroke="white" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
    </svg>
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

/** Resize handle on a caption's or audio clip's edge. */
function EdgeHandle({ side, onPointerDown }) {
  return (
    <div
      onPointerDown={onPointerDown}
      className={`absolute inset-y-0 w-1.5 cursor-ew-resize hover:bg-white/50 ${side === 'left' ? 'left-0' : 'right-0'}`}
    />
  )
}

/** Drag handle on a selected video clip's edge, to trim it. */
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
      className={`absolute bottom-0 h-4 w-2.5 cursor-ew-resize bg-accent rounded-sm pointer-events-auto flex items-center justify-center ${side === 'left' ? '-left-1' : '-right-1'}`}
    >
      <div className="w-px h-2.5 bg-white/80" />
    </div>
  )
}
