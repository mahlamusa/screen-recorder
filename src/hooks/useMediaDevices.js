import { useState, useEffect } from 'react'
import { explainErrorShort } from '../utils/errors'

async function tryGetPermission(constraints) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints)
    stream.getTracks().forEach(t => t.stop())
    return true
  } catch {
    return false
  }
}

/** Pass { video: false } to list microphones without switching the camera on. */
export function useMediaDevices({ video = true } = {}) {
  const [videoDevices, setVideoDevices] = useState([])
  const [audioDevices, setAudioDevices] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    let mounted = true

    const getDevices = async () => {
      try {
        // Request permissions separately so a missing mic doesn't block camera labels
        const gotAll = await tryGetPermission({ video, audio: true })
        if (!gotAll && video) {
          await tryGetPermission({ video: true })
          await tryGetPermission({ audio: true })
        }

        const all = await navigator.mediaDevices.enumerateDevices()

        if (mounted) {
          setVideoDevices(all.filter(d => d.kind === 'videoinput'))
          setAudioDevices(all.filter(d => d.kind === 'audioinput'))
        }
      } catch (err) {
        console.error('Error enumerating media devices:', err)
        if (mounted) setError(`Cameras couldn't be listed: ${explainErrorShort(err)}`)
      } finally {
        if (mounted) setIsLoading(false)
      }
    }

    getDevices()
    return () => { mounted = false }
  }, [video])

  return { videoDevices, audioDevices, isLoading, error }
}
