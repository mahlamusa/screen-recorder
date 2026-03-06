import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'

const CAPTURE_MODES = [
  { value: 'region',     label: 'Region' },
  { value: 'window',     label: 'Window' },
  { value: 'fullscreen', label: 'Fullscreen' },
]

const FRAME_RATES = [15, 24, 30, 60]

const AUTO_DISMISS_OPTIONS = [
  { value: 5,   label: '5 seconds' },
  { value: 10,  label: '10 seconds' },
  { value: 30,  label: '30 seconds' },
  { value: 60,  label: '60 seconds' },
  { value: 0,   label: 'Never' },
]

const EXPORT_PRESETS_LABELS = [
  { value: 'youtube_1080p_hd',   label: 'YouTube 1080p HD' },
  { value: 'youtube_1080p_60fps',label: 'YouTube 1080p 60fps' },
  { value: 'youtube_4k',         label: 'YouTube 4K' },
  { value: 'youtube_shorts',     label: 'YouTube Shorts' },
  { value: 'web_shareable',      label: 'Web / Shareable' },
  { value: 'lossless_archive',   label: 'Lossless Archive' },
]

function SectionTitle({ children }) {
  return (
    <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest mb-3">
      {children}
    </h3>
  )
}

function SettingRow({ label, description, children }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 border-b border-slate-800/40 last:border-0">
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-slate-300">{label}</div>
        {description && <div className="text-xs text-slate-500 mt-0.5">{description}</div>}
      </div>
      <div className="flex-shrink-0">{children}</div>
    </div>
  )
}

export function VideoEditorSettings() {
  const { settings, updateRecording, updateStorage } = useSettingsStore()
  const rec = settings.recording || {}
  const storage = settings.storage || {}

  const get = (key, fallback) => rec[key] !== undefined ? rec[key] : fallback

  return (
    <div className="p-8 space-y-8 max-w-2xl">
      <div>
        <h2 className="text-2xl font-bold text-slate-100 mb-1">Video Editor</h2>
        <p className="text-sm text-slate-400">Configure recording, editor, and export defaults.</p>
      </div>

      {/* Recording */}
      <section>
        <SectionTitle>Recording</SectionTitle>
        <div className="bg-slate-800/30 rounded-xl border border-slate-700/40 px-4">

          <SettingRow
            label="Default capture mode"
            description="The initial mode selected when switching to Screen Recording."
          >
            <select
              value={get('defaultCaptureMode', 'window')}
              onChange={(e) => updateRecording('defaultCaptureMode', e.target.value)}
              className="bg-slate-800 border border-slate-700/50 rounded px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-primary/50"
            >
              {CAPTURE_MODES.map((m) => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </select>
          </SettingRow>

          <SettingRow
            label="Default frame rate"
            description="Frames per second for new recordings."
          >
            <select
              value={get('defaultFps', 30)}
              onChange={(e) => updateRecording('defaultFps', Number(e.target.value))}
              className="bg-slate-800 border border-slate-700/50 rounded px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-primary/50"
            >
              {FRAME_RATES.map((r) => (
                <option key={r} value={r}>{r} fps</option>
              ))}
            </select>
          </SettingRow>

          <SettingRow
            label="Show floating control bar"
            description="Display the recording controls overlay during capture."
          >
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={get('showFloatingBar', true)}
                onChange={(e) => updateRecording('showFloatingBar', e.target.checked)}
                className="accent-primary"
              />
            </label>
          </SettingRow>

          <SettingRow
            label="Post-capture prompt timeout"
            description="How long to show the 'Recording saved' prompt before auto-dismissing."
          >
            <select
              value={get('postCaptureDismiss', 30)}
              onChange={(e) => updateRecording('postCaptureDismiss', Number(e.target.value))}
              className="bg-slate-800 border border-slate-700/50 rounded px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-primary/50"
            >
              {AUTO_DISMISS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </SettingRow>

          <SettingRow
            label="Auto-cleanup temp files"
            description="Delete temporary recordings older than this many days."
          >
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1} max={90}
                value={get('autoCleanupDays', 7)}
                onChange={(e) => updateRecording('autoCleanupDays', Number(e.target.value))}
                className="w-16 bg-slate-800 border border-slate-700/50 rounded px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-primary/50"
              />
              <span className="text-xs text-slate-500">days</span>
            </div>
          </SettingRow>
        </div>
      </section>

      {/* Export */}
      <section>
        <SectionTitle>Export</SectionTitle>
        <div className="bg-slate-800/30 rounded-xl border border-slate-700/40 px-4">

          <SettingRow
            label="Default export preset"
            description="The export preset pre-selected when opening the Export dialog."
          >
            <select
              value={storage.defaultExportPreset || 'web_shareable'}
              onChange={(e) => updateStorage('defaultExportPreset', e.target.value)}
              className="bg-slate-800 border border-slate-700/50 rounded px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-primary/50"
            >
              {EXPORT_PRESETS_LABELS.map((p) => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
            </select>
          </SettingRow>

          <SettingRow
            label="Open exported file when done"
            description="Automatically open the exported video in the default player."
          >
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={storage.openExportedFile !== false}
                onChange={(e) => updateStorage('openExportedFile', e.target.checked)}
                className="accent-primary"
              />
            </label>
          </SettingRow>

        </div>
      </section>

      {/* Note about preset names */}
      <div className="flex items-start gap-2 p-3 bg-slate-800/20 rounded-lg border border-slate-700/30">
        <MaterialSymbol icon="info" className="text-sm text-slate-500 flex-shrink-0 mt-0.5" />
        <p className="text-xs text-slate-500 leading-relaxed">
          Export presets (YouTube 1080p, Web/Shareable, etc.) are format presets only — they configure codec and
          resolution settings. They are not connected to any upload integration.
        </p>
      </div>
    </div>
  )
}
