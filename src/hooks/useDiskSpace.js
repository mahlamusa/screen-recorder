import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { explainErrorShort } from '../utils/errors'

export function formatBytes(bytes) {
  if (!bytes) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1)
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`
}

/**
 * Free/total space for the filesystem holding `path`. Refreshed when the
 * window regains focus, and polled only while `poll` is true (recording).
 */
export function useDiskSpace(path, poll = false) {
  const [info, setInfo] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    const load = () => invoke('get_disk_space', { path })
      .then((res) => { if (!cancelled) { setInfo(res); setError(null) } })
      .catch((err) => { if (!cancelled) setError(explainErrorShort(err)) })
    load()
    window.addEventListener('focus', load)
    const interval = poll ? setInterval(load, 30000) : null
    return () => {
      cancelled = true
      window.removeEventListener('focus', load)
      clearInterval(interval)
    }
  }, [path, poll])

  return { info, error }
}
