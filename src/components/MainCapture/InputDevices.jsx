import { useMediaDevices } from '../../hooks/useMediaDevices'
import { useMicLevel } from '../../hooks/useMicLevel'
import { useAppStore } from '../../store/appStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { useEffect, useState } from 'react'

export function InputDevices() {
  const { videoDevices, audioDevices, isLoading } = useMediaDevices()
  const {
    selectedVideoDevice,
    selectedAudioDevice,
    setSelectedVideoDevice,
    setSelectedAudioDevice
  } = useAppStore()
  const { level, hasPermission } = useMicLevel(selectedAudioDevice && audioDevices.length > 0 ? selectedAudioDevice : null)

  // Set default devices when available
  useEffect(() => {
    if (videoDevices.length > 0 && !selectedVideoDevice) {
      setSelectedVideoDevice(videoDevices[0].deviceId)
    }
    if (audioDevices.length > 0 && !selectedAudioDevice) {
      setSelectedAudioDevice(audioDevices[0].deviceId)
    }
  }, [videoDevices, audioDevices, selectedVideoDevice, selectedAudioDevice, setSelectedVideoDevice, setSelectedAudioDevice])

  return (
    <section className="space-y-4">
      <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest">Input Devices</h3>

      <div className="space-y-3">
        {/* Video Source */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
            <MaterialSymbol icon="videocam" className="text-sm" />
            Video Source
          </label>
          <div className="relative">
            <select
              value={selectedVideoDevice}
              onChange={(e) => setSelectedVideoDevice(e.target.value)}
              className="w-full bg-slate-800/40 border border-slate-700/50 rounded-lg h-10 px-3 text-sm appearance-none focus:ring-2 focus:ring-primary/50 outline-none transition-all"
            >
              {videoDevices.length === 0 && (
                <option value="">No video devices found</option>
              )}
              {videoDevices.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || `Camera ${device.deviceId.slice(0, 8)}`}
                </option>
              ))}
            </select>
            <MaterialSymbol icon="expand_more" className="absolute right-3 top-2.5 pointer-events-none text-slate-500 text-sm" />
          </div>
        </div>

        {/* Audio Source */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
            <MaterialSymbol icon="mic" className="text-sm" />
            Audio Source
          </label>
          <div className="relative">
            <select
              value={selectedAudioDevice}
              onChange={(e) => setSelectedAudioDevice(e.target.value)}
              className="w-full bg-slate-800/40 border border-slate-700/50 rounded-lg h-10 px-3 text-sm appearance-none focus:ring-2 focus:ring-primary/50 outline-none transition-all"
            >
              {audioDevices.length === 0 && (
                <option value="">No audio devices found</option>
              )}
              {audioDevices.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || `Microphone ${device.deviceId.slice(0, 8)}`}
                </option>
              ))}
            </select>
            <MaterialSymbol icon="expand_more" className="absolute right-3 top-2.5 pointer-events-none text-slate-500 text-sm" />
          </div>
        </div>
      </div>

      {/* Mic Level */}
      <div className="p-3 rounded-lg bg-primary/5 border border-primary/10 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-primary uppercase">Mic Level</span>
          <span className="text-xs font-mono text-slate-400">{level.toFixed(0)}dB</span>
        </div>
        <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-primary to-blue-400 transition-all"
            style={{ width: `${Math.max(0, Math.min(100, level + 60))}%` }}
          />
        </div>
        {!hasPermission && selectedAudioDevice && (
          <p className="text-xs text-slate-500">Click a device to enable mic level monitoring</p>
        )}
      </div>
    </section>
  )
}
