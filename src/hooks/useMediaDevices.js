import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { explainErrorShort } from '../utils/errors'
import { cameraProblem } from '../utils/cameras'

/** Ask for access (needed for device names); returns the error name on failure. */
async function requestAccess(constraints) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints)
    stream.getTracks().forEach((t) => t.stop())
    return null
  } catch (err) {
    return err?.name || 'Error'
  }
}

/**
 * Cameras and microphones as the web view sees them. When no camera is
 * found, `error` says why (by comparing with what Linux itself sees) and
 * how to fix it. The list refreshes when a device is plugged in or out.
 * Pass { video: false } to list microphones without switching the camera on.
 */
export function useMediaDevices({ video = true } = {}) {
  const [videoDevices, setVideoDevices] = useState([])
  const [audioDevices, setAudioDevices] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState(null)
  const [scan, setScan] = useState(0)
  const refresh = useCallback(() => setScan((n) => n + 1), [])
  // Once access was granted, a plugged-in device only needs a new list:
  // probing again would switch the camera on (even while it's recording)
  const granted = useRef(false)
  const listOnly = useRef(false)

  useEffect(() => {
    let current = true
    const run = async () => {
      setIsLoading(true)
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Camera access is not available in this window')
        }
        // Separately, so a missing microphone doesn't hide the cameras' names
        let videoError = null
        const probe = !(listOnly.current && granted.current)
        listOnly.current = false
        if (probe && await requestAccess({ video, audio: true }) && video) {
          videoError = await requestAccess({ video: true })
          await requestAccess({ audio: true })
        }
        const all = await navigator.mediaDevices.enumerateDevices()
        const cameras = all.filter((d) => d.kind === 'videoinput')
        let problem = null
        if (video && (cameras.length === 0 || videoError)) {
          const systemCameras = await invoke('list_cameras').catch(() => null)
          problem = cameraProblem({ found: cameras.length, systemCameras, permissionError: videoError })
        }
        if (!current) return
        setVideoDevices(cameras)
        setAudioDevices(all.filter((d) => d.kind === 'audioinput'))
        setError(problem ? `${problem.message}. ${problem.hint}` : null)
        if (probe && !videoError && cameras.length > 0) granted.current = true
      } catch (err) {
        console.error('Error enumerating media devices:', err)
        if (current) setError(`Cameras couldn't be listed: ${explainErrorShort(err)}`)
      } finally {
        if (current) setIsLoading(false)
      }
    }
    run()
    return () => { current = false }
  }, [video, scan])

  // A webcam plugged in (or removed) while the app is open
  useEffect(() => {
    const devices = navigator.mediaDevices
    if (!devices?.addEventListener) return
    const onChange = () => { listOnly.current = true; refresh() }
    devices.addEventListener('devicechange', onChange)
    return () => devices.removeEventListener('devicechange', onChange)
  }, [refresh])

  return { videoDevices, audioDevices, isLoading, error, refresh }
}
