import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { SettingsFooter } from './SettingsFooter'

export function VideoQuality() {
  const { settings, updateVideo } = useSettingsStore()

  const resolutions = [
    { value: 'native', label: 'Native (capture size)' },
    { value: '3840x2160', label: '4K (3840 x 2160)' },
    { value: '2560x1440', label: '1440p (2560 x 1440)' },
    { value: '1920x1080', label: '1080p (1920 x 1080)' },
    { value: '1280x720', label: '720p (1280 x 720)' },
  ]

  const frameRates = [
    { value: 120, label: '120 fps' },
    { value: 60, label: '60 fps' },
    { value: 30, label: '30 fps' },
    { value: 24, label: '24 fps' },
  ]

  const bitrates = [
    { value: 50, label: '50 Mbps (High Quality)' },
    { value: 25, label: '25 Mbps (Recommended)' },
    { value: 15, label: '15 Mbps (Standard)' },
    { value: 8, label: '8 Mbps (Low)' },
  ]

  const formats = [
    { value: 'mp4', label: 'MP4 (H.264)' },
    { value: 'webm', label: 'WebM (VP9)' },
    { value: 'mov', label: 'MOV (ProRes Proxy)' },
    { value: 'avi', label: 'AVI (MPEG-4 / Xvid)' },
  ]

  const encoders = [
    { value: 'libx264', label: 'x264 (CPU)' },
    { value: 'h264_vaapi', label: 'VA-API (Intel/AMD GPU)' },
    { value: 'h264_nvenc', label: 'NVENC (NVIDIA GPU)' },
  ]

  return (
    <div className="p-8 max-w-4xl mx-auto">
      <div className="mb-10">
        <h2 className="text-4xl font-black text-slate-900 dark:text-slate-100 tracking-tight">Video Quality</h2>
        <p className="text-slate-500 dark:text-slate-400 mt-2">Configure recording resolution, frame rate, and encoder settings.</p>
      </div>

      <div className="space-y-10">
        {/* Resolution & Frame Rate */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Basic Settings</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium">Resolution</label>
              <select
                value={settings.video.resolution}
                onChange={(e) => updateVideo('resolution', e.target.value)}
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 pr-10 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                {resolutions.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium">Frame Rate</label>
              <select
                value={settings.video.fps}
                onChange={(e) => updateVideo('fps', Number(e.target.value))}
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 pr-10 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                {frameRates.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Bitrate & Format */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Output Settings</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium">Bitrate</label>
              <select
                value={settings.video.bitrate}
                onChange={(e) => updateVideo('bitrate', Number(e.target.value))}
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 pr-10 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                {bitrates.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium">Output Format</label>
              <select
                value={settings.video.format}
                onChange={(e) => updateVideo('format', e.target.value)}
                className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 pr-10 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
              >
                {formats.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Encoder Selection */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Hardware Acceleration</h3>
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium">Video Encoder</label>
            <select
              value={settings.video.encoder}
              onChange={(e) => updateVideo('encoder', e.target.value)}
              disabled={settings.video.format !== 'mp4'}
              className="disabled:opacity-50 disabled:cursor-not-allowed w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 pr-10 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
            >
              {encoders.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1">
              {settings.video.format === 'mp4'
                ? 'Hardware encoders (VA-API, NVENC) offer better performance but require a compatible GPU and drivers. If recording fails to start, switch back to x264.'
                : `The encoder only applies to MP4. ${settings.video.format.toUpperCase()} uses its own codec${settings.video.format === 'mov' ? ' (bitrate is fixed by the ProRes profile)' : ''}.`}
            </p>
          </div>
        </section>

        {/* Smart Optimization */}
        <div className="flex items-start justify-between gap-4 p-4 rounded-xl bg-primary/5 border border-primary/20">
          <div className="flex items-start gap-4">
            <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
              <MaterialSymbol icon="auto_awesome" className="text-primary" />
            </div>
            <div>
              <h4 className="font-semibold text-sm">Smart Optimization</h4>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                Never upscale: when the captured window or region is smaller than the chosen resolution, it is recorded at its native size instead of being enlarged.
              </p>
            </div>
          </div>
          <button
            onClick={() => updateVideo('smartOptimize', !settings.video.smartOptimize)}
            role="switch"
            aria-checked={settings.video.smartOptimize}
            className={`relative w-14 h-8 flex-shrink-0 rounded-full transition-colors ${settings.video.smartOptimize ? 'bg-primary' : 'bg-slate-400'}`}
          >
            <span className={`absolute top-1 w-6 h-6 bg-white rounded-full shadow-md transition-transform ${settings.video.smartOptimize ? 'translate-x-7' : 'translate-x-1'}`} />
          </button>
        </div>
      </div>

      <SettingsFooter />
    </div>
  )
}
