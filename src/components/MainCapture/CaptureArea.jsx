import { useAppStore } from '../../store/appStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'

export function CaptureArea() {
  const captureMode = useAppStore((state) => state.captureMode)
  const setCaptureMode = useAppStore((state) => state.setCaptureMode)

  const modes = [
    { id: 'window', icon: 'tab', label: 'Window' },
    { id: 'screen', icon: 'monitor', label: 'Current Screen' },
    { id: 'all', icon: 'grid_view', label: 'All Screens' },
  ]

  return (
    <section>
      <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest mb-3">Capture Area</h3>
      <div className="grid grid-cols-3 gap-3">
        {modes.map((mode) => (
          <label
            key={mode.id}
            className={`relative flex flex-col items-center justify-center gap-2 p-3 glass-panel rounded-lg cursor-pointer group hover:bg-primary/10 transition-all border-slate-800 ${
              captureMode === mode.id ? 'border-primary' : ''
            }`}
          >
            <input
              type="radio"
              name="mode"
              checked={captureMode === mode.id}
              onChange={() => setCaptureMode(mode.id)}
              className="absolute opacity-0"
            />
            <MaterialSymbol
              icon={mode.icon}
              className={`text-2xl ${
                captureMode === mode.id ? 'text-primary' : 'text-slate-400 group-hover:text-primary'
              } transition-colors`}
            />
            <span className="text-xs font-medium">{mode.label}</span>
            {captureMode === mode.id && (
              <div className="absolute inset-0 border-2 border-primary rounded-lg pointer-events-none"></div>
            )}
          </label>
        ))}
      </div>
    </section>
  )
}
