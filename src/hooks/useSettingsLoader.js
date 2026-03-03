import { useEffect } from 'react'
import { useSettingsStore } from '../store/settingsStore'

export function useSettingsLoader() {
  const { loadSettings } = useSettingsStore()

  useEffect(() => {
    const initializeSettings = async () => {
      try {
        await loadSettings()
        console.log('Settings loaded successfully')
      } catch (err) {
        console.error('Failed to load settings:', err)
      }
    }

    initializeSettings()
  }, [loadSettings])
}
