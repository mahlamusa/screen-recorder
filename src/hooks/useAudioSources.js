import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { explainErrorShort as errorMessage } from '../utils/errors'

/** PulseAudio/PipeWire sources split into microphones and output monitors. */
export function useAudioSources() {
  const [sources, setSources] = useState([])
  const [error, setError] = useState(null)
  const [isLoading, setIsLoading] = useState(true)

  const refresh = useCallback(async () => {
    setIsLoading(true)
    try {
      setSources(await invoke('get_audio_sources'))
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  return {
    microphones: sources.filter((s) => !s.isMonitor),
    monitors: sources.filter((s) => s.isMonitor),
    error,
    isLoading,
    refresh,
  }
}
