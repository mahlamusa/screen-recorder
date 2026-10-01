import { useEffect, useRef } from 'react'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { TITLE_POSITIONS, TITLE_SIZES, captionMaxChars, formatTimecode, titlesAt, wrapCaption } from '../../utils/videoEdit'

/**
 * Captions drawn over the preview the way the export burns them in (same
 * relative size, position, wrapping and backing box), over a frame shown
 * at `width`×`height` CSS pixels whose real size is `frameW`×`frameH`.
 */
export function TitlePreview({ titles, time, width, height, frameW, frameH }) {
  const shown = titlesAt(titles, time)
  if (shown.length === 0 || !width || !height) return null
  return (
    <div className="absolute pointer-events-none" style={{ width, height }}>
      {shown.map((title) => {
        const y = title.position === 'top'
          ? { top: height * 0.06 }
          : title.position === 'center'
            ? { top: '50%', transform: 'translateY(-50%)' }
            : { bottom: height * 0.06 }
        return (
          <div key={title.id} className="absolute inset-x-0 flex justify-center" style={y}>
            <span
              className="text-white whitespace-pre text-center leading-tight"
              style={{
                fontSize: height * (TITLE_SIZES[title.size] || TITLE_SIZES.medium),
                padding: height * 0.012,
                background: 'rgba(0,0,0,0.55)',
                fontFamily: 'DejaVu Sans, sans-serif',
              }}
            >
              {wrapCaption(title.text, captionMaxChars(frameW, frameH, title.size))}
            </span>
          </div>
        )
      })}
    </div>
  )
}

/** Side-panel list of captions: text, timing, position, size, remove. */
export function TitlesPanel({ titles, selection, focusId, onChange, onRemove, onSeek }) {
  if (titles.length === 0) {
    return (
      <p className="text-[11px] text-slate-500">
        Select a part of the timeline and press <b>Add text</b> (A) to show a caption over it.
      </p>
    )
  }
  return (
    <div className="space-y-2">
      {titles.map((title) => (
        <TitleCard
          key={title.id}
          title={title}
          selection={selection}
          autoFocus={title.id === focusId}
          onChange={(patch) => onChange(title.id, patch)}
          onRemove={() => onRemove(title.id)}
          onSeek={() => onSeek(title.start)}
        />
      ))}
    </div>
  )
}

function TitleCard({ title, selection, autoFocus, onChange, onRemove, onSeek }) {
  const inputRef = useRef(null)
  useEffect(() => {
    if (autoFocus) inputRef.current?.select()
  }, [autoFocus])
  const empty = !title.text.trim()

  return (
    <div className={`p-2 rounded-lg bg-slate-800/70 border space-y-1.5 ${empty ? 'border-yellow-500/50' : 'border-white/5'}`}>
      <textarea
        ref={inputRef}
        value={title.text}
        rows={2}
        onChange={(e) => onChange({ text: e.target.value })}
        placeholder="Type the caption"
        aria-label="Caption text"
        className="w-full resize-none rounded-md bg-slate-900 border border-slate-700 px-2 py-1 text-xs text-slate-100 outline-none focus:ring-2 focus:ring-primary/50"
      />
      {empty && <p className="text-[10px] text-yellow-400">Empty captions are not exported</p>}
      <div className="flex items-center gap-1 text-[11px]">
        <button type="button" onClick={onSeek} className="font-mono whitespace-nowrap text-slate-400 hover:text-white" title="Go to the caption">
          {formatTimecode(title.start)}–{formatTimecode(title.end)}
        </button>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => onChange({ start: selection.start, end: selection.end })}
          disabled={!selection || selection.end - selection.start < 0.05}
          title="Show the caption over the current selection instead"
          className="size-6 flex items-center justify-center rounded text-slate-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent"
        >
          <MaterialSymbol icon="select_all" className="text-sm" />
        </button>
        <button type="button" onClick={onRemove} title="Remove caption" className="size-6 flex items-center justify-center rounded text-slate-400 hover:text-red-400 hover:bg-red-500/10">
          <MaterialSymbol icon="delete" className="text-sm" />
        </button>
      </div>
      <div className="flex gap-1">
        <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-md bg-slate-900 flex-1">
          {TITLE_POSITIONS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onChange({ position: p })}
              className={`h-6 rounded text-[10px] capitalize ${title.position === p ? 'bg-primary text-white' : 'text-slate-400 hover:text-white'}`}
            >
              {p === 'center' ? 'Middle' : p}
            </button>
          ))}
        </div>
        <select
          value={title.size}
          onChange={(e) => onChange({ size: e.target.value })}
          aria-label="Caption size"
          className="h-7 rounded-md bg-slate-900 border border-slate-700 px-1 text-[11px] text-slate-200 outline-none"
        >
          <option value="small">Small</option>
          <option value="medium">Medium</option>
          <option value="large">Large</option>
        </select>
      </div>
    </div>
  )
}
