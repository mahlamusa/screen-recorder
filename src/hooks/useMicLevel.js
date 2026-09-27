import { useState, useEffect, useRef } from 'react'
import { explainErrorShort } from '../utils/errors'

export function useMicLevel(audioDeviceId) {
  const [level, setLevel] = useState(-60)
  const [hasPermission, setHasPermission] = useState(false)
  const [error, setError] = useState(null)
  const audioContextRef = useRef(null)
  const analyserRef = useRef(null)
  const streamRef = useRef(null)

  useEffect(() => {
    // Don't try to access microphone if no device is selected yet
    if (!audioDeviceId || audioDeviceId === '') {
      return
    }

    let mounted = true
    let animationId

    const setupAudio = async () => {
      try {
        // Try to get audio stream with the selected device
        // Use deviceId with exact: true only if we have a valid device ID
        const constraints = {
          audio: audioDeviceId && audioDeviceId !== 'default'
            ? { deviceId: { ideal: audioDeviceId } }
            : true,
        }

        const stream = await navigator.mediaDevices.getUserMedia(constraints)

        if (!mounted) return

        streamRef.current = stream
        const audioContext = new (window.AudioContext || window.webkitAudioContext)()
        audioContextRef.current = audioContext

        const source = audioContext.createMediaStreamSource(stream)
        const analyser = audioContext.createAnalyser()
        analyser.fftSize = 256
        analyserRef.current = analyser

        source.connect(analyser)

        const dataArray = new Uint8Array(analyser.frequencyBinCount)

        const updateLevel = () => {
          if (!mounted) return

          analyser.getByteFrequencyData(dataArray)
          const average = dataArray.reduce((a, b) => a + b) / dataArray.length
          const dB = 20 * Math.log10(average / 255) * 2 - 60
          setLevel(Math.max(-60, Math.min(0, dB)))

          animationId = requestAnimationFrame(updateLevel)
        }

        updateLevel()
        setHasPermission(true)
        setError(null)
      } catch (err) {
        console.error('Error setting up mic level:', err)
        // Set level to -60 (silence) on error
        setLevel(-60)
        setHasPermission(false)
        if (mounted) setError(explainErrorShort(err))
      }
    }

    setupAudio()

    return () => {
      mounted = false
      cancelAnimationFrame(animationId)

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop())
      }
      if (audioContextRef.current) {
        audioContextRef.current.close()
      }
    }
  }, [audioDeviceId])

  return { level, hasPermission, error }
}
