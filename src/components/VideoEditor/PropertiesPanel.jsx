import { useVideoEditorStore } from '../../store/videoEditorStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'

// ── Title preset templates ─────────────────────────────────────────────────────
const TITLE_PRESETS = [
  {
    id: 'title_card',
    label: 'Title Card',
    props: { fontSize: 64, fontColor: '#ffffff', background: 'bar', backgroundColor: 'rgba(0,0,0,0.7)', alignment: 'center', position: 'center' },
  },
  {
    id: 'lower_third',
    label: 'Lower Third',
    props: { fontSize: 28, fontColor: '#ffffff', background: 'pill', backgroundColor: 'rgba(0,0,0,0.6)', alignment: 'left', position: 'bottom' },
  },
  {
    id: 'caption',
    label: 'Caption',
    props: { fontSize: 24, fontColor: '#ffffff', background: 'none', backgroundColor: '', alignment: 'center', position: 'bottom' },
  },
]

const TRANSITION_TYPES = [
  { id: 'cut',        label: 'Cut' },
  { id: 'fade_black', label: 'Fade to Black' },
  { id: 'dissolve',   label: 'Cross Dissolve' },
  { id: 'fade_white', label: 'Fade to White' },
  { id: 'zoom_in',    label: 'Zoom In' },
  { id: 'zoom_out',   label: 'Zoom Out' },
  { id: 'wipe_left',  label: 'Wipe Left' },
  { id: 'wipe_right', label: 'Wipe Right' },
]

function LabelledRow({ label, children }) {
  return (
    <div className="flex items-center gap-2 py-1">
      <span className="text-[11px] text-slate-500 w-20 flex-shrink-0">{label}</span>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  )
}

function SliderInput({ value, min, max, step = 1, onChange }) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="range"
        min={min} max={max} step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="flex-1 accent-primary"
      />
      <span className="text-xs text-slate-400 tabular-nums w-8 text-right">{value}</span>
    </div>
  )
}

function SelectInput({ value, options, onChange }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full bg-slate-800 border border-slate-700/50 rounded px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-primary/50"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  )
}

// ── Panel: no selection ────────────────────────────────────────────────────────
function GlobalPanel({ videoInfo }) {
  if (!videoInfo) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-600 p-6 text-center">
        <MaterialSymbol icon="info" className="text-3xl" />
        <p className="text-xs leading-relaxed">
          Load a video to start editing. After loading, select a clip on the timeline to edit its properties here.
        </p>
      </div>
    )
  }
  return (
    <div className="p-4 space-y-1">
      <h3 className="text-xs font-semibold text-slate-300 mb-3">Project Info</h3>
      <LabelledRow label="Duration">
        <span className="text-xs text-slate-300 font-mono">
          {Math.floor(videoInfo.duration / 60).toString().padStart(2, '0')}:{(videoInfo.duration % 60).toFixed(0).padStart(2, '0')}
        </span>
      </LabelledRow>
      <LabelledRow label="Resolution">
        <span className="text-xs text-slate-300 font-mono">{videoInfo.width}×{videoInfo.height}</span>
      </LabelledRow>
      <LabelledRow label="Frame rate">
        <span className="text-xs text-slate-300 font-mono">{videoInfo.fps.toFixed(2)} fps</span>
      </LabelledRow>
      <LabelledRow label="Has audio">
        <span className="text-xs text-slate-300">{videoInfo.hasAudio ? 'Yes' : 'No'}</span>
      </LabelledRow>
    </div>
  )
}

// ── Panel: video clip ─────────────────────────────────────────────────────────
function VideoClipPanel({ clip, updateClip }) {
  const fmtSec = (v) => v.toFixed(2) + 's'
  const duration = clip.trimOut - clip.trimIn

  const transitionOptions = TRANSITION_TYPES.map((t) => ({ value: t.id, label: t.label }))

  return (
    <div className="p-4 space-y-1">
      <h3 className="text-xs font-semibold text-slate-300 mb-3">Video Clip</h3>

      <LabelledRow label="Trim In">
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={0}
            max={clip.trimOut - 0.1}
            step={0.1}
            value={clip.trimIn.toFixed(2)}
            onChange={(e) => {
              const v = parseFloat(e.target.value)
              if (!isNaN(v)) {
                const newTrimIn = Math.max(0, Math.min(v, clip.trimOut - 0.1))
                updateClip({ trimIn: newTrimIn, duration: clip.trimOut - newTrimIn })
              }
            }}
            className="w-full bg-slate-800 border border-slate-700/50 rounded px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-primary/50"
          />
          <span className="text-[10px] text-slate-500">{fmtSec(clip.trimIn)}</span>
        </div>
      </LabelledRow>

      <LabelledRow label="Trim Out">
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={clip.trimIn + 0.1}
            step={0.1}
            value={clip.trimOut.toFixed(2)}
            onChange={(e) => {
              const v = parseFloat(e.target.value)
              if (!isNaN(v)) {
                const newTrimOut = Math.max(clip.trimIn + 0.1, v)
                updateClip({ trimOut: newTrimOut, duration: newTrimOut - clip.trimIn })
              }
            }}
            className="w-full bg-slate-800 border border-slate-700/50 rounded px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-primary/50"
          />
          <span className="text-[10px] text-slate-500">{fmtSec(clip.trimOut)}</span>
        </div>
      </LabelledRow>

      <LabelledRow label="Duration">
        <span className="text-xs text-slate-400 font-mono">{fmtSec(duration)}</span>
      </LabelledRow>

      <div className="border-t border-slate-800/60 pt-3 mt-3">
        <h4 className="text-[11px] font-semibold text-slate-400 mb-2">Transition Before</h4>
        <SelectInput
          value={clip.transition?.type || 'cut'}
          options={transitionOptions}
          onChange={(v) => updateClip({ transition: v === 'cut' ? null : { type: v, duration: 0.5 } })}
        />
        {clip.transition && (
          <LabelledRow label="Duration">
            <SliderInput
              value={clip.transition.duration}
              min={0.1} max={2.0} step={0.1}
              onChange={(v) => updateClip({ transition: { ...clip.transition, duration: v } })}
            />
          </LabelledRow>
        )}
      </div>
    </div>
  )
}

// ── Panel: title clip ─────────────────────────────────────────────────────────
function TitleClipPanel({ clip, updateClip }) {
  return (
    <div className="p-4 space-y-1 overflow-y-auto custom-scrollbar">
      <h3 className="text-xs font-semibold text-slate-300 mb-3">Title Clip</h3>

      {/* Presets */}
      <div className="mb-3">
        <span className="text-[11px] text-slate-500 block mb-1.5">Preset</span>
        <div className="flex gap-1.5">
          {TITLE_PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => updateClip(p.props)}
              className="flex-1 px-2 py-1.5 rounded text-[10px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Text */}
      <LabelledRow label="Text">
        <textarea
          value={clip.text}
          onChange={(e) => updateClip({ text: e.target.value })}
          rows={2}
          className="w-full bg-slate-800 border border-slate-700/50 rounded px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-primary/50 resize-none"
        />
      </LabelledRow>

      {/* Font size */}
      <LabelledRow label="Size">
        <SliderInput value={clip.fontSize} min={12} max={120} onChange={(v) => updateClip({ fontSize: v })} />
      </LabelledRow>

      {/* Colour */}
      <LabelledRow label="Colour">
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={clip.fontColor}
            onChange={(e) => updateClip({ fontColor: e.target.value })}
            className="size-6 rounded cursor-pointer bg-transparent border-0"
          />
          <span className="text-xs text-slate-400 font-mono">{clip.fontColor}</span>
        </div>
      </LabelledRow>

      {/* Background */}
      <LabelledRow label="Background">
        <SelectInput
          value={clip.background}
          options={[
            { value: 'none',  label: 'None' },
            { value: 'solid', label: 'Solid' },
            { value: 'pill',  label: 'Rounded Pill' },
            { value: 'bar',   label: 'Full Bar' },
          ]}
          onChange={(v) => updateClip({ background: v })}
        />
      </LabelledRow>

      {/* Alignment */}
      <LabelledRow label="Align">
        <div className="flex gap-1">
          {['left', 'center', 'right'].map((a) => (
            <button
              key={a}
              onClick={() => updateClip({ alignment: a })}
              className={`flex-1 py-1 rounded text-[10px] transition-colors ${
                clip.alignment === a
                  ? 'bg-primary/20 text-primary'
                  : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}
            >
              {a.charAt(0).toUpperCase() + a.slice(1)}
            </button>
          ))}
        </div>
      </LabelledRow>

      {/* Position */}
      <LabelledRow label="Position">
        <SelectInput
          value={clip.position}
          options={[
            { value: 'top',    label: 'Top' },
            { value: 'center', label: 'Centre' },
            { value: 'bottom', label: 'Bottom' },
          ]}
          onChange={(v) => updateClip({ position: v })}
        />
      </LabelledRow>

      {/* Duration */}
      <LabelledRow label="Duration">
        <SliderInput
          value={clip.duration}
          min={0.5} max={30} step={0.5}
          onChange={(v) => updateClip({ duration: v })}
        />
      </LabelledRow>

      {/* Fade in/out */}
      <LabelledRow label="Fade In">
        <SliderInput value={clip.fadeIn} min={0} max={2} step={0.1} onChange={(v) => updateClip({ fadeIn: v })} />
      </LabelledRow>
      <LabelledRow label="Fade Out">
        <SliderInput value={clip.fadeOut} min={0} max={2} step={0.1} onChange={(v) => updateClip({ fadeOut: v })} />
      </LabelledRow>
    </div>
  )
}

// ── Panel: audio clip ─────────────────────────────────────────────────────────
function AudioClipPanel({ clip, updateClip }) {
  return (
    <div className="p-4 space-y-1">
      <h3 className="text-xs font-semibold text-slate-300 mb-3">Audio Clip</h3>

      {/* Mute */}
      <div className="flex items-center justify-between py-1">
        <span className="text-[11px] text-slate-500">Mute</span>
        <button
          onClick={() => updateClip({ muted: !clip.muted })}
          className={`size-6 rounded flex items-center justify-center transition-colors ${
            clip.muted ? 'bg-red-500/20 text-red-400' : 'bg-slate-800 text-slate-400'
          }`}
        >
          <MaterialSymbol icon={clip.muted ? 'volume_off' : 'volume_up'} className="text-sm" />
        </button>
      </div>

      <LabelledRow label="Volume">
        <SliderInput
          value={clip.volume}
          min={0} max={200}
          onChange={(v) => updateClip({ volume: v })}
        />
      </LabelledRow>

      <LabelledRow label="Fade In">
        <SliderInput value={clip.fadeIn} min={0} max={5} step={0.1} onChange={(v) => updateClip({ fadeIn: v })} />
      </LabelledRow>

      <LabelledRow label="Fade Out">
        <SliderInput value={clip.fadeOut} min={0} max={5} step={0.1} onChange={(v) => updateClip({ fadeOut: v })} />
      </LabelledRow>
    </div>
  )
}

// ── Main panel ────────────────────────────────────────────────────────────────
export function PropertiesPanel() {
  const { selectedClip, clips, videoInfo, updateClip } = useVideoEditorStore()

  if (!selectedClip) {
    return (
      <div className="h-full flex flex-col border-l border-slate-800/60 bg-slate-900/40 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-800/60 flex-shrink-0">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Properties</span>
        </div>
        <div className="flex-1 overflow-y-auto custom-scrollbar">
          <GlobalPanel videoInfo={videoInfo} />
        </div>
      </div>
    )
  }

  const { trackType, clipId } = selectedClip
  const clip = clips[trackType]?.find((c) => c.id === clipId)

  const handleUpdate = (updates) => updateClip(trackType, clipId, updates)

  return (
    <div className="h-full flex flex-col border-l border-slate-800/60 bg-slate-900/40 overflow-hidden">
      <div className="px-3 py-2 border-b border-slate-800/60 flex-shrink-0">
        <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Properties</span>
      </div>
      <div className="flex-1 overflow-y-auto custom-scrollbar">
        {!clip ? (
          <GlobalPanel videoInfo={videoInfo} />
        ) : trackType === 'video' ? (
          <VideoClipPanel clip={clip} updateClip={handleUpdate} />
        ) : trackType === 'titles' ? (
          <TitleClipPanel clip={clip} updateClip={handleUpdate} />
        ) : (
          <AudioClipPanel clip={clip} updateClip={handleUpdate} />
        )}
      </div>
    </div>
  )
}
