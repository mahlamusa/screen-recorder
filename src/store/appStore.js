import { DEFAULT_BACKGROUND } from '../utils/backgroundEffects'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const useAppStore = create(
  persist(
    (set) => ({
      // ── Ephemeral state (not persisted) ─────────────────────────────────
      activeView: 'main', // 'main' | 'settings' | 'countdown'
      isRecording: false,
      isPaused: false,
      selectedWindow: null,  // { id, name, x, y, width, height } | null
      selectedScreen: null,  // { id, name, x, y, width, height } | null
      countdownActive: false,       // a pre-recording countdown is running
      capturingShortcut: false,     // Settings → Shortcuts is recording a key combo

      // ── Persisted preferences ────────────────────────────────────────────
      theme: 'dark',
      activeTab: 'screenshot', // 'screenshot' | 'recording'
      captureMode: 'window',   // 'window' | 'screen' | 'all'

      // Devices
      selectedVideoDevice: '',

      // Webcam overlay
      webcamEnabled: true,
      webcamShape: 'square',       // 'square' | 'circle' | 'rectangle'
      webcamPosition: 'br',        // 'tl' | 'tr' | 'bl' | 'br'
      webcamSize: 25,              // 10–50 percentage
      webcamBorderColor: '#110df2',
      webcamBorderOpacity: 40,     // 0–100
      webcamBackground: DEFAULT_BACKGROUND, // blur / gradient / image / cut-out behind the person

      // ── Actions ──────────────────────────────────────────────────────────
      setActiveView: (view) => set({ activeView: view }),
      setTheme: (theme) => set({ theme }),
      toggleWebcamEnabled: () => set((state) => ({ webcamEnabled: !state.webcamEnabled })),
      toggleTheme: () => set((state) => ({ theme: state.theme === 'dark' ? 'light' : 'dark' })),
      setRecording: (isRecording) => set({ isRecording }),
      setPaused: (isPaused) => set({ isPaused }),
      setCaptureMode: (mode) => set({ captureMode: mode }),
      setActiveTab: (tab) => set({ activeTab: tab }),
      setSelectedVideoDevice: (device) => set({ selectedVideoDevice: device }),
      setSelectedWindow: (win) => set({ selectedWindow: win }),
      setSelectedScreen: (screen) => set({ selectedScreen: screen }),
      setCountdownActive: (countdownActive) => set({ countdownActive }),
      setCapturingShortcut: (capturingShortcut) => set({ capturingShortcut }),
      setWebcamEnabled: (enabled) => set({ webcamEnabled: enabled }),
      setWebcamShape: (shape) => set({ webcamShape: shape }),
      setWebcamPosition: (position) => set({ webcamPosition: position }),
      setWebcamSize: (size) => set({ webcamSize: size }),
      setWebcamBorderColor: (color) => set({ webcamBorderColor: color }),
      setWebcamBorderOpacity: (opacity) => set({ webcamBorderOpacity: opacity }),
      updateWebcamBackground: (patch) => set((state) => ({ webcamBackground: { ...state.webcamBackground, ...patch } })),
    }),
    {
      name: 'linux-capture-app-state',
      // Only persist user preferences — never recording/ephemeral state
      partialize: (state) => ({
        theme: state.theme,
        activeTab: state.activeTab,
        captureMode: state.captureMode,
        selectedVideoDevice: state.selectedVideoDevice,
        webcamEnabled: state.webcamEnabled,
        webcamShape: state.webcamShape,
        webcamPosition: state.webcamPosition,
        webcamSize: state.webcamSize,
        webcamBorderColor: state.webcamBorderColor,
        webcamBorderOpacity: state.webcamBorderOpacity,
        webcamBackground: state.webcamBackground,
      }),
      // Fill in background options added after the state was saved
      merge: (persisted, current) => ({
        ...current,
        ...(persisted || {}),
        webcamBackground: { ...DEFAULT_BACKGROUND, ...(persisted?.webcamBackground || {}) },
      }),
    }
  )
)
