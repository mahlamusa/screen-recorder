import { create } from 'zustand'
import { invoke } from '@tauri-apps/api/core'

let _idCounter = 0
const genId = (prefix = 'clip') => `${prefix}-${++_idCounter}-${Date.now()}`

// ── Export presets ────────────────────────────────────────────────────────────
export const EXPORT_PRESETS = {
  youtube_1080p_hd: {
    label: 'YouTube 1080p HD',
    videoCodec: 'libx264',
    videoProfile: 'high',
    videoBitrate: '8000k',
    fps: 30,
    audioCodec: 'aac',
    audioBitrate: '192k',
    scaleFilter: 'scale=1920:1080',
    container: 'mp4',
  },
  youtube_1080p_60fps: {
    label: 'YouTube 1080p 60fps',
    videoCodec: 'libx264',
    videoProfile: 'high',
    videoBitrate: '12000k',
    fps: 60,
    audioCodec: 'aac',
    audioBitrate: '192k',
    scaleFilter: 'scale=1920:1080',
    container: 'mp4',
  },
  youtube_4k: {
    label: 'YouTube 4K',
    videoCodec: 'libx265',
    videoProfile: '',
    videoBitrate: '35000k',
    fps: 30,
    audioCodec: 'aac',
    audioBitrate: '320k',
    scaleFilter: 'scale=3840:2160',
    container: 'mp4',
  },
  youtube_shorts: {
    label: 'YouTube Shorts',
    videoCodec: 'libx264',
    videoProfile: '',
    videoBitrate: '8000k',
    fps: 30,
    audioCodec: 'aac',
    audioBitrate: '192k',
    scaleFilter: 'scale=1080:1920',
    container: 'mp4',
  },
  web_shareable: {
    label: 'Web / Shareable',
    videoCodec: 'libx264',
    videoProfile: 'main',
    videoBitrate: '4000k',
    fps: 30,
    audioCodec: 'aac',
    audioBitrate: '128k',
    scaleFilter: 'scale=1280:720',
    container: 'mp4',
  },
  lossless_archive: {
    label: 'Lossless Archive',
    videoCodec: 'ffv1',
    videoProfile: '',
    videoBitrate: '',
    fps: null,
    audioCodec: 'flac',
    audioBitrate: '',
    scaleFilter: '',
    container: 'mkv',
  },
}

// ── Store ─────────────────────────────────────────────────────────────────────
export const useVideoEditorStore = create((set, get) => ({
  // ── Source ──────────────────────────────────────────────────────────────────
  videoPath: null,
  videoInfo: null,      // { path, duration, width, height, fps, hasAudio }
  thumbnailPath: null,

  // ── Timeline clips ──────────────────────────────────────────────────────────
  clips: {
    video: [],   // VideoClip[]
    titles: [],  // TitleClip[]
    audio: [],   // AudioClip[]
  },

  // ── Playback ─────────────────────────────────────────────────────────────────
  playheadTime: 0,
  isPlaying: false,
  totalDuration: 0,

  // ── Selection ────────────────────────────────────────────────────────────────
  selectedClip: null,  // { trackType: 'video'|'titles'|'audio', clipId: string } | null

  // ── Active tool ──────────────────────────────────────────────────────────────
  activeTool: 'select',  // 'select' | 'cut' | 'title'

  // ── Timeline zoom: pixels per second ─────────────────────────────────────────
  zoom: 80,

  // ── Snapping ─────────────────────────────────────────────────────────────────
  snappingEnabled: true,

  // ── Undo / redo ──────────────────────────────────────────────────────────────
  history: [],
  historyIndex: -1,

  // ── Export ───────────────────────────────────────────────────────────────────
  isExporting: false,
  exportProgress: 0,
  exportPreset: 'web_shareable',
  showExportDialog: false,

  // ── UI panels ────────────────────────────────────────────────────────────────
  showAudioPicker: false,
  showMediaPicker: false,

  // ── Actions ──────────────────────────────────────────────────────────────────

  /** Load a video file into the editor and initialise the timeline. */
  loadVideo: async (path) => {
    set({ videoPath: path, selectedClip: null, playheadTime: 0 })
    try {
      const info = await invoke('get_video_info', { path })
      const videoClipId = genId('video')
      const videoClip = {
        id: videoClipId,
        sourceFile: path,
        startTime: 0,
        duration: info.duration,
        trimIn: 0,
        trimOut: info.duration,
        transition: null,
      }
      const audioClip = {
        id: genId('audio'),
        sourceFile: path,
        startTime: 0,
        duration: info.duration,
        trimIn: 0,
        volume: 100,
        fadeIn: 0,
        fadeOut: 0,
        muted: false,
        type: 'original',
        linkedVideoClipId: videoClipId,
      }
      set({
        videoInfo: info,
        totalDuration: info.duration,
        clips: { video: [videoClip], titles: [], audio: [audioClip] },
      })

      // Generate a thumbnail; use a fixed path so old files don't accumulate.
      try {
        const thumbPath = `/tmp/linuxcapture/thumb.jpg`
        const result = await invoke('get_video_thumbnail', { inputPath: path, outputPath: thumbPath })
        set({ thumbnailPath: result })
      } catch (_) { /* thumbnail is optional */ }
    } catch (err) {
      console.error('Failed to load video info:', err)
    }
  },

  setVideoPath: (path) => set({ videoPath: path }),
  setVideoInfo: (info) => set({ videoInfo: info, totalDuration: info?.duration || 0 }),
  setThumbnailPath: (p) => set({ thumbnailPath: p }),

  setPlayheadTime: (time) =>
    set((s) => ({ playheadTime: Math.max(0, Math.min(time, s.totalDuration)) })),
  setIsPlaying: (playing) => set({ isPlaying: playing }),

  selectClip: (trackType, clipId) => set({ selectedClip: { trackType, clipId } }),
  deselectClip: () => set({ selectedClip: null }),

  setActiveTool: (tool) => set({ activeTool: tool }),
  setZoom: (zoom) => set({ zoom: Math.max(10, Math.min(500, zoom)) }),
  toggleSnapping: () => set((s) => ({ snappingEnabled: !s.snappingEnabled })),

  /** Generic update for any clip property. Recomputes totalDuration so the
   *  ruler, playhead clamp, and timeline width stay accurate after trim/move. */
  updateClip: (trackType, clipId, updates) => {
    set((s) => ({
      clips: {
        ...s.clips,
        [trackType]: s.clips[trackType].map((c) =>
          c.id === clipId ? { ...c, ...updates } : c
        ),
      },
    }))
    // Recompute after the state update so we see the new clip values
    const { clips } = useVideoEditorStore.getState()
    const all = [...clips.video, ...clips.titles, ...clips.audio]
    const end = all.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0)
    set({ totalDuration: end })
  },

  /** Delete a clip from its track. */
  deleteClip: (trackType, clipId) =>
    set((s) => ({
      clips: {
        ...s.clips,
        [trackType]: s.clips[trackType].filter((c) => c.id !== clipId),
      },
      selectedClip:
        s.selectedClip?.clipId === clipId ? null : s.selectedClip,
    })),

  /** Split the currently selected clip at the playhead. */
  splitClipAtPlayhead: () => {
    const { playheadTime, clips, selectedClip } = get()
    if (!selectedClip) return
    const { trackType, clipId } = selectedClip
    const track = clips[trackType]
    const clip = track.find((c) => c.id === clipId)
    if (!clip) return

    const splitPoint = playheadTime - clip.startTime
    if (splitPoint <= 0.01 || splitPoint >= clip.duration - 0.01) return

    const leftClip = {
      ...clip,
      duration: splitPoint,
      trimOut: clip.trimIn + splitPoint,
    }
    const rightClip = {
      ...clip,
      id: genId(trackType),
      startTime: clip.startTime + splitPoint,
      duration: clip.duration - splitPoint,
      trimIn: clip.trimIn + splitPoint,
      transition: null,
    }

    set((s) => {
      const newTrack = s.clips[trackType].map((c) =>
        c.id === clipId ? leftClip : c
      )
      const insertIdx = newTrack.findIndex((c) => c.id === clipId) + 1
      newTrack.splice(insertIdx, 0, rightClip)
      return {
        clips: { ...s.clips, [trackType]: newTrack },
        selectedClip: { trackType, clipId: leftClip.id },
      }
    })
  },

  /** Duplicate the given clip, placing the copy immediately after the original. */
  duplicateClip: (trackType, clipId) =>
    set((s) => {
      const clip = s.clips[trackType].find((c) => c.id === clipId)
      if (!clip) return {}
      const copy = {
        ...clip,
        id: genId(trackType),
        startTime: clip.startTime + clip.duration,
      }
      return {
        clips: { ...s.clips, [trackType]: [...s.clips[trackType], copy] },
        selectedClip: { trackType, clipId: copy.id },
      }
    }),

  /** Add a new title clip at the given time (or at the playhead). */
  addTitleClip: (startTime) => {
    const time = startTime !== undefined ? startTime : get().playheadTime
    const clip = {
      id: genId('title'),
      startTime: time,
      duration: 3,
      text: 'Title Text',
      fontFamily: 'Inter',
      fontSize: 48,
      fontColor: '#ffffff',
      background: 'none',
      backgroundColor: 'rgba(0,0,0,0.5)',
      alignment: 'center',
      position: 'bottom',
      fadeIn: 0.3,
      fadeOut: 0.3,
    }
    set((s) => ({
      clips: { ...s.clips, titles: [...s.clips.titles, clip] },
      selectedClip: { trackType: 'titles', clipId: clip.id },
    }))
  },

  /** Recompute totalDuration from all clip end times. */
  computeTotalDuration: () => {
    const { clips } = get()
    const all = [...clips.video, ...clips.titles, ...clips.audio]
    const end = all.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0)
    set({ totalDuration: end })
    return end
  },

  // ── Export ──────────────────────────────────────────────────────────────────
  setShowExportDialog: (show) => set({ showExportDialog: show }),
  setExportPreset: (preset) => set({ exportPreset: preset }),
  setIsExporting: (v) => set({ isExporting: v }),
  setExportProgress: (v) => set({ exportProgress: v }),

  // ── Panels ──────────────────────────────────────────────────────────────────
  setShowAudioPicker: (v) => set({ showAudioPicker: v }),
  setShowMediaPicker: (v) => set({ showMediaPicker: v }),
}))
