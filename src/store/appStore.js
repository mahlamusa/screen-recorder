import { create } from 'zustand'

export const useAppStore = create((set) => ({
  // View state
  activeView: 'main', // 'main' | 'settings' | 'countdown'

  // Theme
  theme: 'dark', // 'light' | 'dark'

  // Recording state
  isRecording: false,
  isPaused: false,
  recordingElapsed: 0,

  // Countdown
  countdownValue: 3,
  delaySeconds: 0, // 0 | 3 | 5 | 10

  // Capture mode
  captureMode: 'window', // 'window' | 'screen' | 'all'
  activeTab: 'screenshot', // 'screenshot' | 'recording'

  // Devices
  selectedVideoDevice: '',
  selectedAudioDevice: '',

  // Webcam overlay
  webcamEnabled: true,
  webcamShape: 'square', // 'square' | 'circle' | 'rectangle'
  webcamPosition: 'br', // 'tl' | 'tr' | 'bl' | 'br'
  webcamSize: 25, // 10-50 percentage
  webcamBorderColor: '#110df2',
  webcamBorderOpacity: 40, // 0-100

  // Actions
  setActiveView: (view) => set({ activeView: view }),
  setTheme: (theme) => set({ theme }),
  toggleTheme: () => set((state) => ({ theme: state.theme === 'dark' ? 'light' : 'dark' })),
  setRecording: (isRecording) => set({ isRecording, recordingElapsed: isRecording ? 0 : 0 }),
  setPaused: (isPaused) => set({ isPaused }),
  incrementRecordingElapsed: () => set((state) => ({ recordingElapsed: state.recordingElapsed + 1 })),
  resetRecordingElapsed: () => set({ recordingElapsed: 0 }),
  setCountdownValue: (value) => set({ countdownValue: value }),
  setDelaySeconds: (seconds) => set({ delaySeconds: seconds }),
  setCaptureMode: (mode) => set({ captureMode: mode }),
  setActiveTab: (tab) => set({ activeTab: tab }),
  setSelectedVideoDevice: (device) => set({ selectedVideoDevice: device }),
  setSelectedAudioDevice: (device) => set({ selectedAudioDevice: device }),
  setWebcamEnabled: (enabled) => set({ webcamEnabled: enabled }),
  setWebcamShape: (shape) => set({ webcamShape: shape }),
  setWebcamPosition: (position) => set({ webcamPosition: position }),
  setWebcamSize: (size) => set({ webcamSize: size }),
  setWebcamBorderColor: (color) => set({ webcamBorderColor: color }),
  setWebcamBorderOpacity: (opacity) => set({ webcamBorderOpacity: opacity }),
}))
