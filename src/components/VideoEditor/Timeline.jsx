import { useRef, useCallback, useEffect } from 'react'
import { useVideoEditorStore } from '../../store/videoEditorStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatRulerTime(seconds) {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

// Clip colour palette
const TRACK_COLORS = {
  video:  { bg: 'bg-indigo-600/70', border: 'border-indigo-500/80', selected: 'border-indigo-300', text: 'text-indigo-100' },
  titles: { bg: 'bg-violet-600/70', border: 'border-violet-500/80', selected: 'border-violet-300', text: 'text-violet-100' },
  audio:  { bg: 'bg-emerald-700/70', border: 'border-emerald-600/80', selected: 'border-emerald-300', text: 'text-emerald-100' },
}

const TRACK_ICONS = { video: 'movie', titles: 'title', audio: 'graphic_eq' }
const TRACK_LABELS = { video: 'Video', titles: 'Titles', audio: 'Audio' }
const TRACK_ORDER = ['video', 'titles', 'audio']

// ── Clip component ────────────────────────────────────────────────────────────
function TimelineClip({ clip, trackType, zoom, isSelected, onSelect, onUpdate, onDelete }) {
  const colors = TRACK_COLORS[trackType]
  const left  = clip.startTime * zoom
  const width = Math.max(clip.duration * zoom, 8)

  const dragRef   = useRef(null)      // { mode: 'move'|'trim-start'|'trim-end', startX, origClip }

  const handleMouseDown = useCallback((e, mode) => {
    e.stopPropagation()
    if (e.button !== 0) return
    onSelect()
    dragRef.current = { mode, startX: e.clientX, origClip: { ...clip } }

    const handleMouseMove = (me) => {
      const { mode: m, startX, origClip: oc } = dragRef.current
      const deltaTime = (me.clientX - startX) / zoom

      if (m === 'move') {
        const newStart = Math.max(0, oc.startTime + deltaTime)
        onUpdate({ startTime: newStart })
      } else if (m === 'trim-start') {
        const delta = Math.min(deltaTime, oc.duration - 0.1)
        const newTrimIn  = oc.trimIn !== undefined ? Math.max(0, oc.trimIn + delta) : 0
        const newStart   = Math.max(0, oc.startTime + delta)
        const newDuration = Math.max(0.1, oc.duration - delta)
        onUpdate({ startTime: newStart, duration: newDuration, trimIn: newTrimIn })
      } else if (m === 'trim-end') {
        const newDuration = Math.max(0.1, oc.duration + deltaTime)
        const newTrimOut  = oc.trimOut !== undefined ? oc.trimIn + newDuration : undefined
        onUpdate({ duration: newDuration, ...(newTrimOut !== undefined ? { trimOut: newTrimOut } : {}) })
      }
    }

    const handleMouseUp = () => {
      dragRef.current = null
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }, [clip, zoom, onSelect, onUpdate])

  return (
    <div
      className={`absolute top-0.5 bottom-0.5 rounded flex items-center overflow-hidden border select-none ${colors.bg} ${isSelected ? colors.selected : colors.border} cursor-grab active:cursor-grabbing`}
      style={{ left: `${left}px`, width: `${width}px` }}
      onMouseDown={(e) => handleMouseDown(e, 'move')}
    >
      {/* Trim handle — left edge */}
      <div
        className="absolute left-0 top-0 bottom-0 w-2 cursor-col-resize flex items-center justify-center hover:bg-white/20 z-10"
        onMouseDown={(e) => handleMouseDown(e, 'trim-start')}
      >
        <div className="w-px h-3/4 bg-white/50 rounded-full" />
      </div>

      {/* Clip label */}
      <span className={`flex-1 text-[9px] font-medium px-3 truncate pointer-events-none ${colors.text}`}>
        {trackType === 'titles' ? (clip.text || 'Title') :
         trackType === 'audio'  ? (clip.type === 'original' ? 'Original Audio' : 'BG Music') :
         clip.sourceFile ? clip.sourceFile.split('/').pop() : 'Clip'}
      </span>

      {/* Trim handle — right edge */}
      <div
        className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize flex items-center justify-center hover:bg-white/20 z-10"
        onMouseDown={(e) => handleMouseDown(e, 'trim-end')}
      >
        <div className="w-px h-3/4 bg-white/50 rounded-full" />
      </div>
    </div>
  )
}

// ── Ruler ────────────────────────────────────────────────────────────────────
function TimelineRuler({ zoom, totalDuration, scrollLeft, onClickTime }) {
  const tickInterval = (() => {
    // Choose a nice interval based on zoom (pixels/sec)
    if (zoom >= 200)  return 0.5
    if (zoom >= 80)   return 1
    if (zoom >= 40)   return 2
    if (zoom >= 20)   return 5
    if (zoom >= 8)    return 10
    return 30
  })()

  const numTicks = Math.ceil(totalDuration / tickInterval) + 2
  const ticks = Array.from({ length: numTicks }, (_, i) => i * tickInterval)

  return (
    <div
      className="relative h-6 select-none cursor-pointer flex-shrink-0"
      style={{ width: `${Math.max(totalDuration * zoom + 200, 800)}px` }}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        const t = (e.clientX - rect.left + scrollLeft) / zoom
        onClickTime(Math.max(0, Math.min(t, totalDuration)))
      }}
    >
      {ticks.map((t) => (
        <div
          key={t}
          className="absolute top-0 flex flex-col items-center"
          style={{ left: `${t * zoom}px` }}
        >
          <div className={`w-px bg-slate-600 ${Number.isInteger(t) ? 'h-3' : 'h-1.5'}`} />
          {Number.isInteger(t) && (
            <span className="text-[9px] text-slate-500 font-mono absolute top-3">{formatRulerTime(t)}</span>
          )}
        </div>
      ))}
    </div>
  )
}

// ── Track row ─────────────────────────────────────────────────────────────────
function TrackRow({ trackType, clips, zoom, selectedClip, onSelectClip, onUpdateClip, onDeleteClip, totalDuration, onClickTrack }) {
  const icon  = TRACK_ICONS[trackType]
  const label = TRACK_LABELS[trackType]

  return (
    <div className="flex flex-shrink-0" style={{ height: '44px' }}>
      {/* Track label */}
      <div className="w-20 flex-shrink-0 flex items-center gap-1.5 px-2 border-r border-b border-slate-800/60 bg-slate-900/80">
        <MaterialSymbol icon={icon} className="text-xs text-slate-500" />
        <span className="text-[10px] text-slate-500 font-medium">{label}</span>
      </div>

      {/* Track body */}
      <div
        className="relative flex-1 border-b border-slate-800/40 bg-slate-900/30 overflow-hidden cursor-default"
        style={{ width: `${Math.max(totalDuration * zoom + 200, 800)}px` }}
        onClick={(e) => {
          // click on empty space → deselect / place title
          const rect = e.currentTarget.getBoundingClientRect()
          const t = (e.clientX - rect.left) / zoom
          onClickTrack(trackType, t)
        }}
      >
        {clips.map((clip) => (
          <TimelineClip
            key={clip.id}
            clip={clip}
            trackType={trackType}
            zoom={zoom}
            isSelected={selectedClip?.trackType === trackType && selectedClip?.clipId === clip.id}
            onSelect={() => onSelectClip(trackType, clip.id)}
            onUpdate={(updates) => onUpdateClip(trackType, clip.id, updates)}
            onDelete={() => onDeleteClip(trackType, clip.id)}
          />
        ))}
      </div>
    </div>
  )
}

// ── Main Timeline ─────────────────────────────────────────────────────────────
export function Timeline() {
  const scrollRef = useRef(null)
  const scrollLeft = scrollRef.current?.scrollLeft || 0

  const {
    clips,
    totalDuration,
    zoom, setZoom,
    playheadTime, setPlayheadTime,
    isPlaying,
    selectedClip,
    selectClip, deselectClip,
    updateClip,
    deleteClip,
    addTitleClip,
    activeTool,
  } = useVideoEditorStore()

  // Ctrl+Scroll → zoom
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const handler = (e) => {
      if (e.ctrlKey) {
        e.preventDefault()
        setZoom(zoom + (e.deltaY < 0 ? 10 : -10))
      }
    }
    el.addEventListener('wheel', handler, { passive: false })
    return () => el.removeEventListener('wheel', handler)
  }, [zoom, setZoom])

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedClip) {
          deleteClip(selectedClip.trackType, selectedClip.clipId)
        }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [selectedClip, deleteClip])

  // Animate playhead during playback
  useEffect(() => {
    if (!isPlaying) return
    const el = scrollRef.current
    if (!el) return
    const rafId = requestAnimationFrame(function tick() {
      const x = useVideoEditorStore.getState().playheadTime * zoom - el.clientWidth / 2
      if (x > el.scrollLeft || x < el.scrollLeft - 50) {
        el.scrollLeft = Math.max(0, x)
      }
      requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(rafId)
  }, [isPlaying, zoom])

  const handleClickTrack = useCallback((trackType, time) => {
    if (activeTool === 'title' && trackType === 'titles') {
      addTitleClip(time)
    } else {
      deselectClip()
    }
  }, [activeTool, addTitleClip, deselectClip])

  const handleRulerClick = useCallback((t) => {
    setPlayheadTime(t)
  }, [setPlayheadTime])

  const timelineWidth = Math.max(totalDuration * zoom + 200, 800)

  return (
    <div className="flex flex-col flex-shrink-0 border-t border-slate-800/60 bg-slate-950/80">
      {/* Sticky ruler header */}
      <div className="flex flex-shrink-0" style={{ height: '28px' }}>
        <div className="w-20 flex-shrink-0 bg-slate-900/90 border-r border-b border-slate-800/60 flex items-end pb-1 px-2">
          <span className="text-[9px] text-slate-600 uppercase tracking-widest">Time</span>
        </div>
        <div className="flex-1 overflow-hidden relative">
          <div
            className="overflow-hidden h-full"
            style={{ marginLeft: `${-(scrollRef.current?.scrollLeft || 0)}px` }}
          >
            <div className="relative bg-slate-900/80 border-b border-slate-800/60 h-full">
              <TimelineRuler
                zoom={zoom}
                totalDuration={totalDuration || 60}
                scrollLeft={scrollRef.current?.scrollLeft || 0}
                onClickTime={handleRulerClick}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Scrollable tracks area */}
      <div
        ref={scrollRef}
        className="overflow-x-auto overflow-y-hidden custom-scrollbar relative"
        style={{ height: '148px' }}
        onScroll={() => {
          // trigger re-render for ruler offset
        }}
      >
        <div
          className="relative"
          style={{ width: `${timelineWidth + 80}px`, height: '132px' }}
        >
          {/* Playhead */}
          {totalDuration > 0 && (
            <div
              className="absolute top-0 bottom-0 z-20 pointer-events-none"
              style={{ left: `${80 + playheadTime * zoom}px` }}
            >
              <div className="w-px h-full bg-red-500 opacity-90" />
              <div
                className="absolute -top-0 left-1/2 -translate-x-1/2 w-2.5 h-2.5 bg-red-500 rounded-full"
                style={{ top: '-2px' }}
              />
            </div>
          )}

          {/* Tracks */}
          <div className="absolute left-0 top-0 right-0">
            {TRACK_ORDER.map((trackType) => (
              <div key={trackType} style={{ paddingLeft: '80px' }}>
                <div
                  className="relative"
                  style={{ height: '44px', width: `${timelineWidth}px` }}
                >
                  {/* Label */}
                  <div
                    className="absolute left-0 top-0 bottom-0 flex items-center gap-1.5 px-2 border-r border-b border-slate-800/60 bg-slate-900/80 z-10"
                    style={{ width: '80px', marginLeft: '-80px' }}
                  >
                    <MaterialSymbol icon={TRACK_ICONS[trackType]} className="text-xs text-slate-500" />
                    <span className="text-[10px] text-slate-500 font-medium">{TRACK_LABELS[trackType]}</span>
                  </div>

                  {/* Body */}
                  <div
                    className="absolute left-0 right-0 top-0 bottom-0 border-b border-slate-800/40 bg-slate-900/30"
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect()
                      const t = (e.clientX - rect.left) / zoom
                      handleClickTrack(trackType, t)
                    }}
                  >
                    {clips[trackType].map((clip) => (
                      <TimelineClip
                        key={clip.id}
                        clip={clip}
                        trackType={trackType}
                        zoom={zoom}
                        isSelected={selectedClip?.trackType === trackType && selectedClip?.clipId === clip.id}
                        onSelect={() => selectClip(trackType, clip.id)}
                        onUpdate={(updates) => updateClip(trackType, clip.id, updates)}
                        onDelete={() => deleteClip(trackType, clip.id)}
                      />
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom bar — Add media + Zoom */}
      <div className="h-8 flex items-center justify-between px-3 border-t border-slate-800/60 bg-slate-900/60 flex-shrink-0">
        <button
          onClick={() => addTitleClip()}
          className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-300 transition-colors"
        >
          <MaterialSymbol icon="add" className="text-xs" />
          Add Title
        </button>

        <div className="flex items-center gap-2">
          <span className="text-[10px] text-slate-600">Zoom</span>
          <button
            onClick={() => setZoom(zoom - 10)}
            className="size-5 flex items-center justify-center text-slate-500 hover:text-slate-300"
          >
            <MaterialSymbol icon="remove" className="text-xs" />
          </button>
          <input
            type="range"
            min={10} max={300} step={10}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="w-20 accent-primary"
          />
          <button
            onClick={() => setZoom(zoom + 10)}
            className="size-5 flex items-center justify-center text-slate-500 hover:text-slate-300"
          >
            <MaterialSymbol icon="add" className="text-xs" />
          </button>
        </div>
      </div>
    </div>
  )
}
