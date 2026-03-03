import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { invoke } from '@tauri-apps/api/core'

const defaultSettings = {
  video: {
    resolution: '1920x1080',
    fps: 60,
    bitrate: 25,
    format: 'mp4',
    encoder: 'libx264',
    smartOptimize: true,
  },
  audio: {
    systemSource: 'default',
    micSource: 'default',
    micGain: 50,
    outputFormat: 'aac',
    muteSystemAudio: false,
  },
  storage: {
    savePath: '~/Videos/Captures',
    autoSave: true,
    namingPattern: 'Cap_{date}_{time}_{n}',
    diskWarningMB: 500,
  },
  shortcuts: {
    startStop: 'Ctrl+Alt+R',
    pauseResume: 'Ctrl+Alt+P',
    screenshot: 'PrintScreen',
    toggleWebcam: 'Ctrl+Alt+W',
    muteMic: 'Ctrl+Alt+M',
    showHide: 'Ctrl+Alt+H',
  },
  recording: {
    countdownTimer: 'Off',
    showCursor: 'Always',
  },
}

export const useSettingsStore = create(
  persist(
    (set, get) => ({
      settings: defaultSettings,

      updateVideo: (key, value) => set((state) => ({
        settings: { ...state.settings, video: { ...state.settings.video, [key]: value } }
      })),

      updateAudio: (key, value) => set((state) => ({
        settings: { ...state.settings, audio: { ...state.settings.audio, [key]: value } }
      })),

      updateStorage: (key, value) => set((state) => ({
        settings: { ...state.settings, storage: { ...state.settings.storage, [key]: value } }
      })),

      updateShortcuts: (key, value) => set((state) => ({
        settings: { ...state.settings, shortcuts: { ...state.settings.shortcuts, [key]: value } }
      })),

      updateRecording: (key, value) => set((state) => ({
        settings: { ...state.settings, recording: { ...state.settings.recording, [key]: value } }
      })),

      resetToDefaults: () => set({ settings: defaultSettings }),

      saveSettings: async () => {
        const { settings } = get()
        try {
          await invoke('save_settings', { settings })
          return true
        } catch (err) {
          console.error('Failed to save settings:', err)
          return false
        }
      },

      loadSettings: async () => {
        try {
          const loadedSettings = await invoke('load_settings')
          if (loadedSettings) {
            set({ settings: loadedSettings })
          }
          return loadedSettings
        } catch (err) {
          console.error('Failed to load settings:', err)
          return null
        }
      },
    }),
    {
      name: 'screen-recorder-settings',
      partialize: (state) => ({ settings: state.settings }),
    }
  )
)
