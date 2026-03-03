import { useState, useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { isTauri } from '@tauri-apps/api/core'

export function useMediaDevices() {
  const [videoDevices, setVideoDevices] = useState([])
  const [audioDevices, setAudioDevices] = useState([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let mounted = true

    const getDevices = async () => {
      setIsLoading(true)
      try {
        // Try to use Tauri commands first
        const video = await invoke('get_video_devices')
        const audio = await invoke('get_audio_devices')

        if (mounted) {
          // Transform Tauri device format to match expected format
          setVideoDevices(video.map(d => ({
            deviceId: d.id,
            label: d.name,
            kind: d.kind
          })))
          setAudioDevices(audio.map(d => ({
            deviceId: d.id,
            label: d.name,
            kind: d.kind
          })))
        }
      } catch (err) {
        console.error('Error getting devices from Tauri, falling back to browser API:', err)

        // Fallback to browser API if Tauri commands fail (e.g., in web preview)
        try {
          // Try to request permission
          await navigator.mediaDevices.getUserMedia({ video: true, audio: true })

          const devices = await navigator.mediaDevices.enumerateDevices()
          if (mounted) {
            setVideoDevices(devices.filter((d) => d.kind === 'videoinput'))
            setAudioDevices(devices.filter((d) => d.kind === 'audioinput'))
          }
        } catch (browserErr) {
          console.error('Error accessing media devices via browser API:', browserErr)
          // Set mock devices as ultimate fallback
          if (mounted) {
            setVideoDevices([
              { deviceId: 'default-video', label: 'Default Camera', kind: 'videoinput' },
              { deviceId: 'screen', label: 'Screen Capture', kind: 'videoinput' }
            ])
            setAudioDevices([
              { deviceId: 'default-audio', label: 'Default Microphone', kind: 'audioinput' },
              { deviceId: 'system-audio', label: 'System Audio', kind: 'audioinput' }
            ])
          }
        }
      } finally {
        if (mounted) {
          setIsLoading(false)
        }
      }
    }

    getDevices()

    return () => {
      mounted = false
    }
  }, [])

  return { videoDevices, audioDevices, isLoading }
}
