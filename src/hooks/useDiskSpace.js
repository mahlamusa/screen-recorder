import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { explainErrorShort as errorMessage } from '../utils/errors'

export function formatBytes(bytes) {
  if (!bytes) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1)
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`
}

/** Free/total space for the filesystem holding `path`; refreshes periodically. */
export function useDiskSpace(path, refreshKey) {
  const [info, setInfo] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    const load = () => invoke('get_disk_space', { path })
      .then((res) => { if (!cancelled) { setInfo(res); setError(null) } })
      .catch((err) => { if (!cancelled) setError(errorMessage(err)) })
    load()
    const interval = setInterval(load, 30000)
    return () => { cancelled = true; clearInterval(interval) }
  }, [path, refreshKey])

  return { info, error }
}
