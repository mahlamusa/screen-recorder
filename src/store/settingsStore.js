import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { invoke } from '@tauri-apps/api/core'

// Keep in sync with the Settings struct in src-tauri/src/main.rs
export const defaultSettings = {
  video: {
    resolution: '1920x1080', // 'native' or 'WxH'
    fps: 60,
    bitrate: 25,             // Mbps
    format: 'mp4',           // mp4 | webm | mov | avi
    encoder: 'libx264',      // used for MP4 only
    smartOptimize: true,     // never upscale captures smaller than the resolution
  },
  audio: {
    systemSource: 'default', // PulseAudio monitor source
    micSource: 'default',    // PulseAudio source, or 'none'
    micGain: 50,
    outputFormat: 'aac',     // aac | mp3 | flac
    muteSystemAudio: false,
    bitrate: 256,            // kbps (ignored for FLAC)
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
    countdownTimer: 'Off', // Off | 3s | 5s | 10s
    showCursor: 'Always',  // Always | Hidden
  },
}

/** Fill in missing keys from defaults and migrate retired values. */
export function normalizeSettings(raw) {
  const merged = {}
  for (const section of Object.keys(defaultSettings)) {
    merged[section] = { ...defaultSettings[section], ...(raw?.[section] || {}) }
  }
  if (!['Always', 'Hidden'].includes(merged.recording.showCursor)) merged.recording.showCursor = 'Always'
  if (!['Off', '3s', '5s', '10s'].includes(merged.recording.countdownTimer)) merged.recording.countdownTimer = 'Off'
  return merged
}

/** 'Off' → 0, '5s' → 5 */
export function countdownSeconds(settings) {
  return parseInt(settings.recording.countdownTimer, 10) || 0
}

const snapshot = (settings) => JSON.stringify(settings)

export const useSettingsStore = create(
  persist(
    (set, get) => ({
      settings: defaultSettings,
      // JSON of the settings as last written to disk; differs → unsaved changes
      savedSnapshot: null,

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

      /** Write settings to disk. Throws with a readable message on failure. */
      saveSettings: async () => {
        const { settings } = get()
        const path = await invoke('save_settings', { settings })
        set({ savedSnapshot: snapshot(settings) })
        return path
      },

      /**
       * Change one setting from outside the Settings pages (the main window's
       * quick controls) and write it to disk straight away, so it survives a
       * restart — without also saving unrelated unsaved edits made on the
       * Settings pages. Throws if the write fails.
       */
      persistQuickSetting: async (section, key, value) => {
        set((state) => ({
          settings: { ...state.settings, [section]: { ...state.settings[section], [key]: value } },
        }))
        const { savedSnapshot, settings } = get()
        const saved = savedSnapshot ? JSON.parse(savedSnapshot) : settings
        const next = { ...saved, [section]: { ...saved[section], [key]: value } }
        await invoke('save_settings', { settings: next })
        set({ savedSnapshot: snapshot(next) })
      },

      /**
       * Load settings from disk. Returns false when nothing has been saved
       * yet (the locally persisted copy stays in use). Throws on failure.
       */
      loadSettings: async () => {
        const loaded = await invoke('load_settings')
        if (!loaded) {
          set({ savedSnapshot: snapshot(get().settings) })
          return false
        }
        const settings = normalizeSettings(loaded)
        set({ settings, savedSnapshot: snapshot(settings) })
        return true
      },
    }),
    {
      name: 'screen-recorder-settings',
      partialize: (state) => ({ settings: state.settings, savedSnapshot: state.savedSnapshot }),
      merge: (persisted, current) => ({
        ...current,
        ...(persisted || {}),
        settings: normalizeSettings(persisted?.settings),
      }),
    }
  )
)

/** True when the in-memory settings differ from what was last saved to disk. */
export const hasUnsavedChanges = (s) => s.savedSnapshot !== null && snapshot(s.settings) !== s.savedSnapshot
export const useHasUnsavedChanges = () => useSettingsStore(hasUnsavedChanges)
