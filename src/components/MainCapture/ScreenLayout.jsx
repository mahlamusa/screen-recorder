import { MaterialSymbol } from '../ui/MaterialSymbol'

/**
 * Monitors drawn to scale in their real arrangement, so the user can tell
 * which physical screen is which. Click a monitor to select it.
 */
export function ScreenLayout({ screens, selectedId, onSelect, height = 112 }) {
  if (screens.length === 0) return null
  const minX = Math.min(...screens.map((s) => s.x))
  const minY = Math.min(...screens.map((s) => s.y))
  const maxX = Math.max(...screens.map((s) => s.x + s.width))
  const maxY = Math.max(...screens.map((s) => s.y + s.height))
  const w = maxX - minX
  const h = maxY - minY

  return (
    <div className="w-full flex justify-center">
      <div className="relative w-full" style={{ maxWidth: (height * w) / h, aspectRatio: `${w} / ${h}` }}>
        {screens.map((s, i) => {
          const selected = s.id === selectedId
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelect(s)}
              title={`${s.name} — ${s.width}×${s.height} at (${s.x}, ${s.y})`}
              className={`absolute flex flex-col items-center justify-center gap-0.5 rounded-md border-2 transition-colors overflow-hidden ${
                selected
                  ? 'border-primary bg-primary/15 text-slate-900 dark:text-white'
                  : 'border-slate-300 bg-slate-100 text-slate-600 hover:border-primary/60 dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-300'
              }`}
              style={{
                left: `${((s.x - minX) / w) * 100}%`,
                top: `${((s.y - minY) / h) * 100}%`,
                // A small gap so adjacent monitors read as separate screens
                width: `calc(${(s.width / w) * 100}% - 4px)`,
                height: `calc(${(s.height / h) * 100}% - 4px)`,
              }}
            >
              <span className="flex items-center gap-1 text-xs font-semibold">
                <span className={`size-4 rounded-full text-[10px] flex items-center justify-center ${selected ? 'bg-primary text-white' : 'bg-slate-300 dark:bg-slate-600'}`}>
                  {i + 1}
                </span>
                <span className="truncate max-w-[9rem]">{s.name}</span>
                {s.primary && <MaterialSymbol icon="star" className="text-xs text-yellow-500" />}
              </span>
              <span className="text-[10px] font-mono opacity-70">{s.width}×{s.height}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
