import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const useAppStore = create(
  persist(
    (set) => ({
      // ── Ephemeral state (not persisted) ─────────────────────────────────
      activeView: 'main', // 'main' | 'settings' | 'countdown'
      isRecording: false,
      isPaused: false,
      recordingElapsed: 0,
      countdownValue: 3,
      selectedWindow: null,  // { id, name, x, y, width, height } | null
      selectedScreen: null,  // { id, name, x, y, width, height } | null
      postCaptureData: null, // { outputPath, elapsed } | null — shown after recording stops

      // ── Persisted preferences ────────────────────────────────────────────
      theme: 'dark',
      activeTab: 'screenshot', // 'screenshot' | 'recording'
      delaySeconds: 0,         // 0 | 3 | 5 | 10
      captureMode: 'window',   // 'window' | 'screen' | 'all'

      // Devices
      selectedVideoDevice: '',
      selectedAudioDevice: '',

      // Webcam overlay
      webcamEnabled: true,
      webcamShape: 'square',       // 'square' | 'circle' | 'rectangle'
      webcamPosition: 'br',        // 'tl' | 'tr' | 'bl' | 'br'
      webcamSize: 25,              // 10–50 percentage
      webcamBorderColor: '#110df2',
      webcamBorderOpacity: 40,     // 0–100

      // ── Actions ──────────────────────────────────────────────────────────
      setActiveView: (view) => set({ activeView: view }),
      setTheme: (theme) => set({ theme }),
      toggleTheme: () => set((state) => ({ theme: state.theme === 'dark' ? 'light' : 'dark' })),
      setRecording: (isRecording) => set({ isRecording }),
      setPaused: (isPaused) => set({ isPaused }),
      setPostCaptureData: (data) => set({ postCaptureData: data }),
      clearPostCaptureData: () => set({ postCaptureData: null }),
      incrementRecordingElapsed: () => set((state) => ({ recordingElapsed: state.recordingElapsed + 1 })),
      resetRecordingElapsed: () => set({ recordingElapsed: 0 }),
      setCountdownValue: (value) => set({ countdownValue: value }),
      setDelaySeconds: (seconds) => set({ delaySeconds: seconds }),
      setCaptureMode: (mode) => set({ captureMode: mode }),
      setActiveTab: (tab) => set({ activeTab: tab }),
      setSelectedVideoDevice: (device) => set({ selectedVideoDevice: device }),
      setSelectedAudioDevice: (device) => set({ selectedAudioDevice: device }),
      setSelectedWindow: (win) => set({ selectedWindow: win }),
      setSelectedScreen: (screen) => set({ selectedScreen: screen }),
      setWebcamEnabled: (enabled) => set({ webcamEnabled: enabled }),
      setWebcamShape: (shape) => set({ webcamShape: shape }),
      setWebcamPosition: (position) => set({ webcamPosition: position }),
      setWebcamSize: (size) => set({ webcamSize: size }),
      setWebcamBorderColor: (color) => set({ webcamBorderColor: color }),
      setWebcamBorderOpacity: (opacity) => set({ webcamBorderOpacity: opacity }),
    }),
    {
      name: 'linux-capture-app-state',
      // Only persist user preferences — never recording/ephemeral state
      partialize: (state) => ({
        theme: state.theme,
        activeTab: state.activeTab,
        delaySeconds: state.delaySeconds,
        captureMode: state.captureMode,
        selectedVideoDevice: state.selectedVideoDevice,
        selectedAudioDevice: state.selectedAudioDevice,
        webcamEnabled: state.webcamEnabled,
        webcamShape: state.webcamShape,
        webcamPosition: state.webcamPosition,
        webcamSize: state.webcamSize,
        webcamBorderColor: state.webcamBorderColor,
        webcamBorderOpacity: state.webcamBorderOpacity,
      }),
    }
  )
)
