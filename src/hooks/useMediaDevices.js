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

export function useMediaDevices() {
  const [videoDevices, setVideoDevices] = useState([])
  const [audioDevices, setAudioDevices] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    let mounted = true

    const getDevices = async () => {
      try {
        // Request permissions separately so a missing mic doesn't block camera labels
        const gotBoth = await tryGetPermission({ video: true, audio: true })
        if (!gotBoth) {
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
  }, [])

  return { videoDevices, audioDevices, isLoading, error }
}
