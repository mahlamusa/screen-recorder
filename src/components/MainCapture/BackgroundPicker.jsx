import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { useAppStore } from '../../store/appStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { BACKGROUND_MODES, GRADIENTS } from '../../utils/backgroundEffects'
import { notifyError } from '../../utils/notify'

const cssGradient = (colors, angle = 135) => `linear-gradient(${angle}deg, ${colors[0]}, ${colors[1]})`

/** Webcam background: off, blur, gradient, image or cut-out. */
export function BackgroundPicker({ status, error }) {
  const background = useAppStore((s) => s.webcamBackground)
  const update = useAppStore((s) => s.updateWebcamBackground)

  const chooseImage = async () => {
    try {
      const path = await openDialog({
        title: 'Choose a background image',
        multiple: false,
        directory: false,
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      })
      if (path) update({ mode: 'image', imagePath: typeof path === 'string' ? path : path.path })
    } catch (err) {
      notifyError("Couldn't open the file chooser", err)
    }
  }

  const chip = (selected) =>
    `flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
      selected
        ? 'bg-primary border-accent/50 text-white shadow-lg shadow-primary/20'
        : 'bg-slate-200 border-slate-300 text-slate-700 hover:bg-primary/20 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
    }`

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <label className="text-xs font-medium text-slate-400">Background</label>
        {status === 'loading' && (
          <span className="flex items-center gap-1 text-[11px] text-slate-500">
            <MaterialSymbol icon="progress_activity" className="text-sm animate-spin" /> Loading effect…
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Background effect">
        {BACKGROUND_MODES.map((m) => (
          <button
            key={m.id}
            role="radio"
            aria-checked={background.mode === m.id}
            onClick={() => (m.id === 'image' && !background.imagePath ? chooseImage() : update({ mode: m.id }))}
            className={chip(background.mode === m.id)}
            title={m.id === 'cutout' ? 'Only you are shown — the screen shows through behind you' : undefined}
          >
            <MaterialSymbol icon={m.icon} className="text-base" />
            {m.label}
          </button>
        ))}
      </div>

      {background.mode === 'blur' && (
        <div className="flex gap-1.5">
          {['light', 'strong'].map((b) => (
            <button key={b} onClick={() => update({ blur: b })} className={chip(background.blur === b)}>
              {b === 'light' ? 'Light blur' : 'Strong blur'}
            </button>
          ))}
        </div>
      )}

      {background.mode === 'gradient' && (
        <div className="flex flex-wrap items-center gap-2">
          {GRADIENTS.map((g) => (
            <button
              key={g.id}
              onClick={() => update({ gradient: g.id })}
              title={g.name}
              aria-label={`${g.name} gradient`}
              className={`size-8 rounded-full border-2 transition-transform hover:scale-110 ${background.gradient === g.id ? 'border-white ring-2 ring-accent' : 'border-transparent'}`}
              style={{ background: cssGradient(g.colors, g.angle) }}
            />
          ))}
          <div
            className={`flex items-center gap-1 h-8 pl-1 pr-2 rounded-full border-2 ${background.gradient === 'custom' ? 'border-white ring-2 ring-accent' : 'border-slate-300 dark:border-slate-700'}`}
            title="Your own two colours"
          >
            {background.customColors.map((c, i) => (
              <input
                key={i}
                type="color"
                value={c}
                aria-label={`Custom gradient colour ${i + 1}`}
                onChange={(e) => {
                  const colors = [...background.customColors]
                  colors[i] = e.target.value
                  update({ gradient: 'custom', customColors: colors })
                }}
                className="size-6 rounded-full border-0 bg-transparent p-0 cursor-pointer"
              />
            ))}
            <button onClick={() => update({ gradient: 'custom' })} className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-accent">
              Custom
            </button>
          </div>
        </div>
      )}

      {background.mode === 'image' && (
        <div className="flex items-center gap-2 text-xs">
          <span className="truncate text-slate-500 dark:text-slate-400" title={background.imagePath || ''}>
            {background.imagePath ? background.imagePath.split('/').pop() : 'No image chosen'}
          </span>
          <button onClick={chooseImage} className={chip(false)}>
            <MaterialSymbol icon="folder_open" className="text-base" />
            {background.imagePath ? 'Change' : 'Choose image…'}
          </button>
        </div>
      )}

      {background.mode === 'cutout' && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Only you appear in the recording; the screen shows through behind you.
        </p>
      )}

      {error && <p className="text-xs text-red-400 select-text">{error}</p>}
    </div>
  )
}
