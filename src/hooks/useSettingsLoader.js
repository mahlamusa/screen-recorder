import { useEffect } from 'react'
import { useSettingsStore } from '../store/settingsStore'
import { notifyError } from '../utils/notify'

/** Load saved settings from disk once at startup. */
export function useSettingsLoader() {
  const loadSettings = useSettingsStore((s) => s.loadSettings)

  useEffect(() => {
    loadSettings().catch((err) => {
      notifyError("Couldn't load your saved settings — using the last settings from this device instead", err)
    })
  }, [loadSettings])
}
