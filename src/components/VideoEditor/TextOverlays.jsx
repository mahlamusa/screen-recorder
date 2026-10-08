import { useEffect, useRef, useState } from 'react'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { formatTimecode, titlesAt } from '../../utils/videoEdit'
import { ANIMATIONS, FONTS, PRESETS, drawTitles, renderTitle, styleOf, titleBox } from '../../utils/textStyle'

const SNAP_PX = 6 // snap a dragged caption to the frame's centre lines

/**
 * Captions drawn over the preview exactly as the export burns them in
 * (same renderer, same animations), over a frame shown at `width`×`height`
 * CSS pixels whose real size is `frameW`×`frameH`. Shown captions can be
 * dragged to move them; clicking one selects it.
 */
export function TitlePreview({ titles, time, playing = false, width, height, frameW, frameH, selectedId, onSelect, onMove }) {
  const canvasRef = useRef(null)
  const cache = useRef(new Map())
  const dragRef = useRef(null)
  const [guides, setGuides] = useState(null) // { x, y } centre lines shown while snapped
  const scale = frameW ? width / frameW : 0
  const dpr = window.devicePixelRatio || 1
  // While paused, the selected caption is shown whole (without its
  // animation, even outside its time) so it can be seen while editing it
  const still = playing ? null : selectedId

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !width || !height) return
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    drawTitles(ctx, titles, time, frameW, frameH, scale * dpr, cache.current, still)
  }, [titles, time, width, height, frameW, frameH, scale, dpr, still])

  // Forget captions that were removed
  useEffect(() => {
    const ids = new Set(titles.map((t) => t.id))
    for (const id of cache.current.keys()) if (!ids.has(id)) cache.current.delete(id)
  }, [titles])

  if (!width || !height) return null
  const shown = titlesAt(titles, time)
  const edited = titles.find((t) => t.id === still && t.text.trim())
  if (edited && !shown.includes(edited)) shown.push(edited)

  const begin = (e, title) => {
    e.stopPropagation()
    e.preventDefault()
    onSelect(title.id)
    // From where it is drawn (kept inside the frame), so it never jumps
    const box = titleBox(title, frameW, frameH, scale, cache.current, dpr)
    const s = styleOf(title)
    const x = box ? (box.left + box.width / 2) / width : s.x
    const y = box ? (box.top + box.height / 2) / height : s.y
    dragRef.current = { id: title.id, startX: e.clientX, startY: e.clientY, x, y, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e) => {
    const drag = dragRef.current
    if (!drag) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) < 3) return
    drag.moved = true
    let x = drag.x + dx / width
    let y = drag.y + dy / height
    const snapX = Math.abs(x - 0.5) * width < SNAP_PX
    const snapY = Math.abs(y - 0.5) * height < SNAP_PX
    if (snapX) x = 0.5
    if (snapY) y = 0.5
    setGuides({ x: snapX, y: snapY })
    onMove(drag.id, { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }, false)
  }
  const end = () => {
    const drag = dragRef.current
    dragRef.current = null
    setGuides(null)
    if (drag?.moved) onMove(drag.id, null, true)
  }

  return (
    <div className="absolute pointer-events-none" style={{ width, height }}>
      <canvas ref={canvasRef} className="absolute inset-0" style={{ width, height }} />
      {guides?.x && <div className="absolute inset-y-0 left-1/2 w-px bg-accent/80" />}
      {guides?.y && <div className="absolute inset-x-0 top-1/2 h-px bg-accent/80" />}
      {shown.map((title) => {
        const box = titleBox(title, frameW, frameH, scale, cache.current, dpr)
        if (!box) return null
        const selected = title.id === selectedId
        return (
          <div
            key={title.id}
            role="button"
            tabIndex={-1}
            aria-label={`Caption: ${title.text}`}
            title="Drag to move the caption"
            onPointerDown={(e) => begin(e, title)}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className={`absolute pointer-events-auto cursor-move rounded-sm ${selected ? 'outline outline-2 outline-dashed outline-accent' : 'hover:outline hover:outline-1 hover:outline-white/60'}`}
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
          />
        )
      })}
    </div>
  )
}

/** Side-panel list of captions; the selected one shows its text and style. */
export function TitlesPanel({ titles, selection, selectedId, focusId, onSelect, onChange, onRemove, onSeek }) {
  if (titles.length === 0) {
    return (
      <p className="text-[11px] text-slate-500">
        Select a part of the timeline and press <b>Add text</b> (A) to show a caption over it.
      </p>
    )
  }
  return (
    <div className="space-y-2">
      {[...titles].sort((a, b) => a.start - b.start).map((title) =>
        title.id === selectedId ? (
          <TitleEditor
            key={title.id}
            title={title}
            selection={selection}
            autoFocus={title.id === focusId}
            onChange={(patch) => onChange(title.id, patch)}
            onRemove={() => onRemove(title.id)}
            onSeek={() => onSeek(title.start)}
          />
        ) : (
          <button
            key={title.id}
            type="button"
            onClick={() => { onSelect(title.id); onSeek(title.start) }}
            className="w-full flex items-center gap-2 p-2 rounded-lg bg-slate-800/70 border border-white/5 hover:border-white/20 text-left"
            title="Edit this caption"
          >
            <TitleSwatch title={title} />
            <span className={`flex-1 min-w-0 truncate text-xs ${title.text.trim() ? 'text-slate-200' : 'text-yellow-400'}`}>
              {title.text.trim() || 'Empty caption'}
            </span>
            <span className="font-mono text-[10px] text-slate-500">{formatTimecode(title.start)}</span>
          </button>
        ),
      )}
    </div>
  )
}

/** A small sample of the caption's look. */
function TitleSwatch({ title, label = 'Aa' }) {
  const ref = useRef(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    // Drawn for a frame where the sample text fills the swatch
    const r = renderTitle({ ...title, text: label, size: 0.5, x: 0.5, y: 0.5 }, 64, 40)
    if (!r) return
    const scale = Math.min(canvas.width / r.width, canvas.height / r.height, 1)
    const w = r.width * scale
    const h = r.height * scale
    ctx.drawImage(r.canvas, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
  }, [title, label])
  return <canvas ref={ref} width={56} height={32} className="w-7 h-4 flex-shrink-0 rounded-sm bg-[repeating-conic-gradient(#334155_0_25%,#1e293b_0_50%)] bg-[length:8px_8px]" />
}

function TitleEditor({ title, selection, autoFocus, onChange, onRemove, onSeek }) {
  const inputRef = useRef(null)
  const rootRef = useRef(null)
  useEffect(() => {
    if (autoFocus) inputRef.current?.select()
  }, [autoFocus])
  // Bring the editor into view when a caption is selected
  useEffect(() => {
    rootRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [])
  const s = styleOf(title)
  const empty = !title.text.trim()

  return (
    <div ref={rootRef} className={`p-2 rounded-lg bg-slate-800/70 border space-y-2 ${empty ? 'border-yellow-500/50' : 'border-accent/40'}`}>
      <textarea
        ref={inputRef}
        value={title.text}
        rows={2}
        onChange={(e) => onChange({ text: e.target.value })}
        placeholder="Type the caption"
        aria-label="Caption text"
        className="w-full resize-none rounded-md bg-slate-900 border border-slate-700 px-2 py-1 text-xs text-slate-100 outline-none focus:ring-2 focus:ring-accent/50"
      />
      {empty && <p className="text-[10px] text-yellow-400">Empty captions are not exported</p>}
      <div className="flex items-center gap-1 text-[11px]">
        <button type="button" onClick={onSeek} className="font-mono whitespace-nowrap text-slate-400 hover:text-white" title="Go to the caption">
          {formatTimecode(title.start)}–{formatTimecode(title.end)}
        </button>
        <div className="flex-1" />
        <MiniButton
          icon="select_all"
          title="Show the caption over the current selection instead"
          disabled={!selection || selection.end - selection.start < 0.05}
          onClick={() => onChange({ start: selection.start, end: selection.end })}
        />
        <MiniButton icon="delete" title="Remove caption (Del)" danger onClick={onRemove} />
      </div>

      <Group label="Style">
        <div className="grid grid-cols-3 gap-1">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onChange(p.style)}
              className="h-11 rounded-md bg-slate-900 border border-slate-700 hover:border-accent flex flex-col items-center justify-center gap-0.5"
              title={`${p.label} look`}
            >
              <TitleSwatch title={{ ...s, ...p.style }} />
              <span className="text-[9px] text-slate-400">{p.label}</span>
            </button>
          ))}
        </div>
      </Group>

      <Group label="Font">
        <div className="flex gap-1">
          <select
            value={s.font}
            onChange={(e) => onChange({ font: e.target.value })}
            aria-label="Font"
            className="h-7 flex-1 min-w-0 rounded-md bg-slate-900 border border-slate-700 px-1 text-[11px] text-slate-200 outline-none"
          >
            {Object.entries(FONTS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}
          </select>
          <ToggleIcon icon="format_bold" title="Bold" on={s.bold} onClick={() => onChange({ bold: !s.bold })} />
          <ToggleIcon icon="format_italic" title="Italic" on={s.italic} onClick={() => onChange({ italic: !s.italic })} />
        </div>
        <div className="flex gap-1">
          <Segmented
            value={s.align}
            options={[['left', 'format_align_left'], ['center', 'format_align_center'], ['right', 'format_align_right']]}
            icons
            label="Line alignment"
            onChange={(align) => onChange({ align })}
          />
        </div>
        <Range label="Size" value={s.size} min={0.02} max={0.2} step={0.005} format={(v) => `${Math.round(v * 100)}%`} onChange={(size) => onChange({ size })} />
      </Group>

      <Group label="Position" hint="or drag it on the video">
        <div className="grid grid-cols-4 gap-1">
          {[['Top', { y: 0.12 }], ['Middle', { y: 0.5 }], ['Bottom', { y: 0.88 }], ['Centre', { x: 0.5 }]].map(([label, patch]) => (
            <button key={label} type="button" onClick={() => onChange(patch)} className="h-6 rounded bg-slate-900 text-[10px] text-slate-300 hover:text-white hover:bg-slate-700">
              {label}
            </button>
          ))}
        </div>
      </Group>

      <Group label="Colour">
        <Segmented value={s.fill} options={[['solid', 'Solid'], ['gradient', 'Gradient']]} label="Fill" onChange={(fill) => onChange({ fill })} />
        <div className="flex items-center gap-2">
          <ColorInput label={s.fill === 'gradient' ? 'From' : 'Text'} value={s.color} onChange={(color) => onChange({ color })} />
          {s.fill === 'gradient' && <ColorInput label="To" value={s.color2} onChange={(color2) => onChange({ color2 })} />}
        </div>
        {s.fill === 'gradient' && (
          <Range label="Direction" value={s.angle} min={0} max={360} step={15} format={(v) => `${v}°`} onChange={(angle) => onChange({ angle })} />
        )}
      </Group>

      <Group label="Effects">
        <div className="flex items-center gap-2">
          <div className="flex-1">
            <Range label="Outline" value={s.outline} min={0} max={0.25} step={0.01} format={(v) => (v ? `${Math.round(v * 100)}%` : 'off')} onChange={(outline) => onChange({ outline })} />
          </div>
          <ColorInput value={s.outlineColor} label="" title="Outline colour" onChange={(outlineColor) => onChange({ outlineColor })} />
        </div>
        <div className="flex items-center gap-2">
          <div className="flex-1">
            <Segmented value={s.shadow} options={[['none', 'No shadow'], ['drop', 'Shadow'], ['glow', 'Glow']]} label="Shadow" onChange={(shadow) => onChange({ shadow })} />
          </div>
          <ColorInput value={s.shadowColor} label="" title="Shadow / glow colour" onChange={(shadowColor) => onChange({ shadowColor })} />
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
            <input type="checkbox" checked={s.box} onChange={(e) => onChange({ box: e.target.checked })} className="accent-accent" />
            Background
          </label>
          {s.box && (
            <>
              <ColorInput value={s.boxColor} label="" title="Background colour" onChange={(boxColor) => onChange({ boxColor })} />
              <input
                type="range" min={0.1} max={1} step={0.05} value={s.boxOpacity}
                onChange={(e) => onChange({ boxOpacity: Number(e.target.value) })}
                className="flex-1 min-w-0 accent-accent" aria-label="Background opacity" title="Background opacity"
              />
            </>
          )}
        </div>
      </Group>

      <Group label="Animation">
        <div className="grid grid-cols-2 gap-1">
          <AnimationSelect label="In" value={s.animIn} onChange={(animIn) => onChange({ animIn })} />
          <AnimationSelect label="Out" value={s.animOut} onChange={(animOut) => onChange({ animOut })} />
        </div>
        <Range
          label="Duration" value={s.animDuration} min={0.1} max={2} step={0.1} format={(v) => `${v.toFixed(1)} s`}
          onChange={(animDuration) => onChange({ animDuration })}
        />
      </Group>
    </div>
  )
}

function Group({ label, hint, children }) {
  return (
    <div className="space-y-1.5 pt-1.5 border-t border-white/5">
      <div className="flex items-baseline justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</span>
        {hint && <span className="text-[10px] text-slate-500">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

function Range({ label, value, min, max, step, format, onChange }) {
  return (
    <label className="block">
      <span className="flex justify-between text-[11px] text-slate-400">
        <span>{label}</span>
        <span className="font-mono text-slate-300">{format(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-accent" />
    </label>
  )
}

function Segmented({ value, options, label, icons = false, onChange }) {
  return (
    <div className="flex gap-0.5 p-0.5 rounded-md bg-slate-900 flex-1" role="radiogroup" aria-label={label}>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          title={icons ? id[0].toUpperCase() + id.slice(1) : undefined}
          onClick={() => onChange(id)}
          className={`flex-1 h-6 rounded text-[10px] flex items-center justify-center ${value === id ? 'bg-primary text-white' : 'text-slate-400 hover:text-white'}`}
        >
          {icons ? <MaterialSymbol icon={text} className="text-sm" /> : text}
        </button>
      ))}
    </div>
  )
}

function ColorInput({ label, title, value, onChange }) {
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-slate-400" title={title || label}>
      {label}
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={title || label}
        className="size-6 rounded cursor-pointer bg-transparent border border-slate-600 p-0"
      />
    </label>
  )
}

function ToggleIcon({ icon, title, on, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={on}
      className={`size-7 rounded-md flex items-center justify-center ${on ? 'bg-primary text-white' : 'bg-slate-900 text-slate-400 hover:text-white'}`}
    >
      <MaterialSymbol icon={icon} className="text-base" />
    </button>
  )
}

function AnimationSelect({ label, value, onChange }) {
  return (
    <label className="flex items-center gap-1 text-[11px] text-slate-400">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={`Animation ${label.toLowerCase()}`}
        className="h-7 flex-1 min-w-0 rounded-md bg-slate-900 border border-slate-700 px-1 text-[11px] text-slate-200 outline-none"
      >
        {Object.entries(ANIMATIONS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
  )
}

function MiniButton({ icon, title, disabled, danger, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`size-6 flex items-center justify-center rounded text-slate-400 disabled:opacity-30 disabled:hover:bg-transparent ${danger ? 'hover:text-red-400 hover:bg-red-500/10' : 'hover:text-white hover:bg-white/10'}`}
    >
      <MaterialSymbol icon={icon} className="text-sm" />
    </button>
  )
}
