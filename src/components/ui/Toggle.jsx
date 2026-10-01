/** Accessible on/off switch used across the settings and capture screens. */
export function Toggle({ checked, onChange, title, disabled = false, size = 'md' }) {
  const dims = size === 'sm'
    ? { track: 'w-10 h-6', knob: 'top-1 w-4 h-4', on: 'translate-x-5' }
    : { track: 'w-14 h-8', knob: 'top-1 w-6 h-6', on: 'translate-x-7' }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      title={title}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative flex-shrink-0 rounded-full transition-colors disabled:opacity-50 ${dims.track} ${checked ? 'bg-primary' : 'bg-slate-400 dark:bg-slate-600'}`}
    >
      <span className={`absolute left-0 bg-white rounded-full shadow-md transition-transform ${dims.knob} ${checked ? dims.on : 'translate-x-1'}`} />
    </button>
  )
}
