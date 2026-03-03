import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { useState } from 'react'

export function VideoQuality() {
  const { settings, updateVideo, saveSettings, resetToDefaults } = useSettingsStore()
  const [saveStatus, setSaveStatus] = useState(null) // 'saved' | 'error' | null

  const resolutions = [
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
    { value: 'mov', label: 'MOV (ProRes)' },
    { value: 'avi', label: 'AVI (Xvid)' },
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
              className="w-full bg-slate-200 dark:bg-slate-800 border-none rounded-lg p-3 pr-10 text-sm focus:ring-2 focus:ring-primary appearance-none cursor-pointer"
            >
              {encoders.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1">
              Hardware encoders (VA-API, NVENC) offer better performance but require compatible GPU.
            </p>
          </div>
        </section>

        {/* Smart Optimization Notice */}
        {settings.video.smartOptimize && (
          <div className="flex items-start gap-4 p-4 rounded-xl bg-primary/5 border border-primary/20">
            <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
              <MaterialSymbol icon="auto_awesome" className="text-primary" />
            </div>
            <div>
              <h4 className="font-semibold text-sm">Smart Optimization Enabled</h4>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                Video settings will be automatically adjusted based on your screen content and system performance.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between pt-8 mt-8 border-t border-slate-200 dark:border-slate-800">
        {saveStatus === 'saved' && (
          <span className="text-sm text-green-500 flex items-center gap-1">
            <MaterialSymbol icon="check_circle" className="text-sm" />
            Settings saved successfully
          </span>
        )}
        {saveStatus === 'error' && (
          <span className="text-sm text-red-500 flex items-center gap-1">
            <MaterialSymbol icon="error" className="text-sm" />
            Failed to save settings
          </span>
        )}
        {saveStatus === null && <span />}
        <div className="flex items-center justify-end gap-4">
          <button
            onClick={() => {
              resetToDefaults()
              setSaveStatus(null)
            }}
            className="px-6 py-2.5 rounded-lg font-semibold text-sm hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
          >
            Reset to Defaults
          </button>
          <button
            onClick={async () => {
              const success = await saveSettings()
              setSaveStatus(success ? 'saved' : 'error')
              setTimeout(() => setSaveStatus(null), 3000)
            }}
            className="px-8 py-2.5 rounded-lg bg-primary text-white font-semibold text-sm hover:opacity-90 transition-opacity shadow-lg shadow-primary/25"
          >
            Save Changes
          </button>
        </div>
      </div>
    </div>
  )
}
