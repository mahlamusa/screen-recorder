// Module-level recording state - holds non-serializable instances outside React
const state = {
  stream: null,
  recorder: null,
  chunks: [],
}

export const recordingManager = {
  setStream(stream) {
    state.stream = stream
  },
  getStream() {
    return state.stream
  },
  setRecorder(recorder) {
    state.recorder = recorder
  },
  getRecorder() {
    return state.recorder
  },
  addChunk(chunk) {
    state.chunks.push(chunk)
  },
  getChunks() {
    return [...state.chunks]
  },
  clearChunks() {
    state.chunks = []
  },
  cleanup() {
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop())
      state.stream = null
    }
    state.recorder = null
    state.chunks = []
  },
}
