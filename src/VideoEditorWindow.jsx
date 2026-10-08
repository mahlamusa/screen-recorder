import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ask, open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { MaterialSymbol } from './components/ui/MaterialSymbol'
import { Toggle } from './components/ui/Toggle'
import { Timeline } from './components/VideoEditor/Timeline'
import { TitlePreview, TitlesPanel } from './components/VideoEditor/TextOverlays'
import { addTrack, audioEnd, defaultTracks, exportAudio, exportOverlays, fadeGain, newAudioClip, newOverlay, removeTrack } from './utils/tracks'
import { OverlayLayer } from './components/VideoEditor/OverlayLayer'
import { exportTitles } from './utils/textStyle'
import { useTauriEvent } from './hooks/useTauriEvent'
import { hideWindow } from './utils/windows'
import { explainError } from './utils/errors'
import { notifyError, notifySuccess } from './utils/notify'
import { clamp, fitInside, newTitle, formatBytesShort, formatTimecode, snapToFrame } from './utils/videoEdit'
import {
  clipEnd, closeGaps, contentLength, deleteClip, gaps, initialClips, isUnedited, keepRange, locate, removeRange, splitAt, timelineEnd,
} from './utils/clips'

const FORMATS = [
  { id: 'mp4', label: 'MP4', note: 'H.264 — plays everywhere' },
  { id: 'webm', label: 'WebM', note: 'VP9 — smaller, for the web' },
  { id: 'gif', label: 'GIF', note: 'Animated image, no sound' },
]
const QUALITIES = [
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'small', label: 'Small file' },
]

const SIZES = [
  { id: 'original', label: 'Original size' },
  { id: '1080', label: '1080p (max)' },
  { id: '720', label: '720p (max)' },
  { id: '480', label: '480p (max)' },
  { id: 'vertical', label: 'Vertical 9:16 — Shorts, Reels' },
]
const SPEEDS = [0.5, 1, 1.5, 2]
const EXPORT_OPTS_KEY = 'videoEditor.exportOptions'
const AUTO_CLOSE_KEY = 'videoEditor.autoCloseGaps'
const readFlag = (key) => { try { return localStorage.getItem(key) === '1' } catch { return false } }

// The last export format/quality is remembered per browser profile (a
// convenience, so failures to read or write it are ignored)
function loadExportOpts() {
  const defaults = { format: 'mp4', quality: 'medium', size: 'original', removeAudio: false }
  try {
    const saved = JSON.parse(localStorage.getItem(EXPORT_OPTS_KEY) || '{}')
    return {
      ...defaults,
      ...(FORMATS.some((f) => f.id === saved.format) && { format: saved.format }),
      ...(QUALITIES.some((q) => q.id === saved.quality) && { quality: saved.quality }),
      ...(SIZES.some((z) => z.id === saved.size) && { size: saved.size }),
    }
  } catch {
    return defaults
  }
}

const baseName = (p) => p.split('/').pop()
const dirName = (p) => p.substring(0, p.lastIndexOf('/'))
const stem = (p) => baseName(p).replace(/\.[^.]+$/, '')

// MediaError codes → what went wrong and what to do
const STILL_FRAMES = 'You can still trim, cut and export — the preview shows still frames instead.'

function playbackProblem(video, info) {
  const code = video?.error?.code
  const detail = video?.error?.message || undefined
  if (code === 3 || code === 4) {
    return {
      message: `This system can't play ${info?.videoCodec?.toUpperCase() || 'this'} video in the preview`,
      detail,
      hint: `Install the GStreamer codecs and make sure an audio output (PulseAudio or PipeWire) is running, then reopen the video: sudo apt install gstreamer1.0-libav gstreamer1.0-plugins-good gstreamer1.0-plugins-bad. ${STILL_FRAMES}`,
    }
  }
  if (code === 2) {
    return { message: 'The video file could not be read for preview', detail, hint: `Check that the file still exists and is not being written to, then reopen it. ${STILL_FRAMES}` }
  }
  return { message: 'The video could not be previewed', detail, hint: STILL_FRAMES }
}

function VideoEditorWindow() {
  const videoRef = useRef(null)
  const [info, setInfo] = useState(null)
  const [clips, setClips] = useState([])
  const [selected, setSelected] = useState(null) // { kind: 'clip' | 'title' | 'audio', id }
  const [tracks, setTracks] = useState(defaultTracks)
  const [audioClips, setAudioClips] = useState([])
  const [overlays, setOverlays] = useState([]) // videos and pictures on the overlay video tracks
  const [peaks, setPeaks] = useState({}) // waveform per sound file
  const audioRefs = useRef({}) // <audio> per audio clip, for the preview
  const [tool, setTool] = useState('select') // select | move
  const [autoClose, setAutoClose] = useState(() => readFlag(AUTO_CLOSE_KEY))
  const [history, setHistory] = useState({ past: [], future: [] })
  const [selection, setSelection] = useState(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [loopSelection, setLoopSelection] = useState(false)
  const [thumbs, setThumbs] = useState([])
  const [playbackError, setPlaybackError] = useState(null)
  const [stillFrame, setStillFrame] = useState(null)
  const [stillFailed, setStillFailed] = useState(false)
  const [exportOpts, setExportOpts] = useState(loadExportOpts)
  const [speed, setSpeed] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [exporting, setExporting] = useState(null) // { progress, output }
  const [result, setResult] = useState(null) // { type: 'success'|'error'|'info', message, detail?, hint?, path? }
  const [titles, setTitles] = useState([])
  const [focusTitle, setFocusTitle] = useState(null) // caption whose text box gets focus
  const [exportedEdits, setExportedEdits] = useState(null) // the edits last exported
  const [flash, setFlash] = useState(null) // short inline feedback for edit actions
  const flashTimer = useRef(null)

  const duration = info?.duration || 0
  const fps = info?.fps || 30
  const selectedClip = selected?.kind === 'clip' ? selected.id : null
  const selectedTitle = selected?.kind === 'title' ? selected.id : null
  const selectedAudio = selected?.kind === 'audio' ? audioClips.find((c) => c.id === selected.id) : null
  const selectedOverlay = selected?.kind === 'overlay' ? overlays.find((o) => o.id === selected.id) : null
  const mainTrack = tracks.find((t) => t.main) || { volume: 1, muted: false }
  // Anything the export could play: the recording's sound or music on an audible track
  const audible = !!info?.hasAudio || exportAudio(tracks, audioClips).length > 0
  const edited = info && clips.length > 0 && !isUnedited(clips, duration)
  // Empty captions are not exported, so they are not edits to lose
  const hasEdits = !!info && (edited || titles.some((t) => t.text.trim()) || audioClips.length > 0 || overlays.length > 0 || mainTrack.muted || mainTrack.volume !== 1)
  const editsKey = JSON.stringify({ clips: clips.map(({ start, end, at }) => ({ start, end, at })), titles, audio: exportAudio(tracks, audioClips), overlays: exportOverlays(tracks, overlays, 1000, 1000), main: [mainTrack.muted, mainTrack.volume] })
  const unexported = hasEdits && exportedEdits !== editsKey
  // The exported video ends where the last clip ends (captions past it are cut off)
  const resultLength = timelineEnd(clips)
  const gapList = gaps(clips)
  const here = locate(clips, time) // what's under the playhead
  const sourceTime = here.clip ? here.source : null

  const say = useCallback((message, tone = 'info') => {
    clearTimeout(flashTimer.current)
    setFlash({ message, tone })
    flashTimer.current = setTimeout(() => setFlash(null), tone === 'error' ? 5000 : 2500)
  }, [])

  // ── Loading ─────────────────────────────────────────────────────────────
  const infoRef = useRef(null)
  infoRef.current = info
  // Size of the preview area, to draw captions over the shown picture
  const previewRef = useRef(null)
  const [previewBox, setPreviewBox] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = previewRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setPreviewBox({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [info])
  // The frame being exported: the video itself, or the 9:16 vertical frame
  // (the preview then shows the video inside that frame, like the export)
  const vertical = exportOpts.size === 'vertical'
  const frame = vertical ? { width: 1080, height: 1920 } : { width: info?.width || 16, height: info?.height || 9 }
  const frameBox = fitInside(previewBox.width, previewBox.height, frame.width, frame.height)
  // The picture is sized to the frame box (scaled up too), so captions and
  // overlays drawn over the frame line up with it; vertical: centred in it
  const pictureBox = vertical ? fitInside(frameBox.width, frameBox.height, info?.width || 16, info?.height || 9) : frameBox
  const pictureFit = pictureBox.width ? { width: pictureBox.width, height: pictureBox.height, objectFit: 'contain' } : undefined
  const loadId = useRef(0) // ignore late results for a previously opened video

  /** Forget every edit (a new video, or edits discarded on close). */
  const clearEdits = useCallback((duration = 0) => {
    setClips(duration ? initialClips(duration) : [])
    setSelected(null)
    setTracks(defaultTracks())
    setAudioClips([])
    setOverlays([])
    setTitles([])
    setPeaks({})
    setHistory({ past: [], future: [] })
    setSelection(null)
  }, [])

  const load = useCallback((videoInfo) => {
    setInfo(videoInfo)
    clearEdits(videoInfo.duration)
    setZoom(1)
    setTime(0)
    setPlaying(false)
    setPlaybackError(videoInfo.previewUrl ? null : {
      message: 'The video preview is unavailable',
      detail: videoInfo.previewError,
      hint: `Restart the app to try again. ${STILL_FRAMES}`,
    })
    setStillFrame(null)
    setStillFailed(false)
    setResult(null)
    setExportedEdits(null)
    setThumbs([])
    const id = ++loadId.current
    invoke('video_thumbnails', { path: videoInfo.path, duration: videoInfo.duration, count: 16 })
      .then((t) => id === loadId.current && setThumbs(t))
      .catch((err) => id === loadId.current && say(`Timeline thumbnails unavailable: ${explainError(err).detail.split('\n')[0]}`, 'error'))
  }, [say, clearEdits])

  // Another video was opened (main window, toast, "Open result"): don't
  // silently drop unexported edits or orphan a running export
  const opened = async (next) => {
    const current = infoRef.current
    if (current && exporting) {
      return say(`Finish or cancel the export before opening ${baseName(next.path)}`, 'error')
    }
    if (current && unexported) {
      const open = await ask(`Your edits to ${baseName(current.path)} have not been exported and will be lost.`, {
        title: `Open ${baseName(next.path)}?`, kind: 'warning', okLabel: 'Open', cancelLabel: 'Keep editing',
      }).catch(() => false)
      if (!open) return say(`Still editing ${baseName(current.path)}`)
    }
    load(next)
  }
  useTauriEvent('video_editor_opened', opened)

  // Pick up the current video if this window (re)loaded after it was opened
  useEffect(() => {
    invoke('video_editor_current')
      .then((current) => { if (current && !infoRef.current) load(current) })
      .catch(() => {})
  }, [load])

  // Tell the backend, so quitting the app can warn about losing this work
  useEffect(() => {
    invoke('set_video_editor_status', { status: { unexported: !!unexported, exporting: !!exporting } }).catch(() => {})
  }, [unexported, exporting])

  useEffect(() => {
    try { localStorage.setItem(EXPORT_OPTS_KEY, JSON.stringify({ format: exportOpts.format, quality: exportOpts.quality, size: exportOpts.size })) } catch { /* not essential */ }
  }, [exportOpts.format, exportOpts.quality, exportOpts.size])

  // The recording's sound in the preview follows its track (preview can't go above 100%)
  useEffect(() => {
    if (videoRef.current) videoRef.current.volume = mainTrack.muted ? 0 : clamp(mainTrack.volume, 0, 1)
  }, [mainTrack.muted, mainTrack.volume, info, playbackError])

  // The <video> element is recreated per video, so re-apply the speed
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
  }, [speed, info, playbackError])

  // Still-frame preview when the system can't play the video
  useEffect(() => {
    if (!playbackError || !info || sourceTime === null) return
    let current = true
    const handle = setTimeout(() => {
      invoke('video_frame', { path: info.path, time: sourceTime, height: 540 })
        .then((frame) => { if (current) { setStillFrame(frame); setStillFailed(false) } })
        // Keep showing the previous frame rather than an endless spinner
        .catch((err) => {
          if (!current) return
          setStillFailed(true)
          say(`No preview at ${formatTimecode(time)}: ${explainError(err).detail.split('\n')[0]}`, 'error')
        })
    }, 120)
    return () => { current = false; clearTimeout(handle) }
  }, [playbackError, info, sourceTime])

  useEffect(() => {
    try { localStorage.setItem(AUTO_CLOSE_KEY, autoClose ? '1' : '0') } catch { /* not essential */ }
  }, [autoClose])

  // ── Edits (with undo) ───────────────────────────────────────────────────
  // Undo keeps whole snapshots of the edit: clips, captions, sounds,
  // overlays and tracks (so undoing never brings back an item whose track
  // was removed)
  const snapshot = () => ({ clips, audioClips, overlays, titles, tracks })
  const lastTouch = useRef(null) // { key, time } of the last continuous edit
  /** Remember the edit before a change, for undo. */
  const checkpoint = () => {
    lastTouch.current = null
    setHistory((h) => ({ past: [...h.past, snapshot()], future: [] }))
  }
  /**
   * The same for continuous changes (typing, sliders, dragging in the
   * preview): one undo step per burst of changes to the same thing.
   */
  const touch = (key) => {
    const now = Date.now()
    const last = lastTouch.current
    if (!last || last.key !== key || now - last.time > 1500) setHistory((h) => ({ past: [...h.past, snapshot()], future: [] }))
    lastTouch.current = { key, time: now }
  }

  /** Apply an edit to the clips: closes gaps when Auto close is on, keeps undo. */
  const applyEdit = (next, message, { keepSelection = false } = {}) => {
    if (contentLength(next) < 0.05) {
      say('Nothing would be left of the video — keep at least part of a clip.', 'error')
      return false
    }
    const final = autoClose ? closeGaps(next) : next
    checkpoint()
    setClips(final)
    if (!keepSelection) setSelection(null)
    if (selectedClip && !final.some((c) => c.id === selectedClip)) setSelected(null)
    say(autoClose && gaps(next).length ? `${message} — gaps closed` : message)
    return true
  }

  const hasSelection = selection && selection.end - selection.start >= 0.05

  /** Apply an edit to the audio clips, with undo. */
  const applyAudio = (next, message) => {
    checkpoint()
    setAudioClips(next)
    if (selectedAudio && !next.some((c) => c.id === selectedAudio.id)) setSelected(null)
    say(message)
  }

  /** Apply an edit to the overlays (videos and pictures), with undo. */
  const applyOverlays = (next, message) => {
    checkpoint()
    setOverlays(next)
    if (selectedOverlay && !next.some((o) => o.id === selectedOverlay.id)) setSelected(null)
    say(message)
  }

  /** X / Cut: with a selection, cut it out; otherwise split the clip at the playhead. */
  const cut = () => {
    if (hasSelection) {
      return applyEdit(removeRange(clips, selection.start, selection.end), `Cut ${formatTimecode(selection.end - selection.start)}`)
    }
    const next = splitAt(clips, time)
    if (next === clips) {
      return say(here.gap ? 'The playhead is in a gap — move it onto a clip to split it' : 'There is already a cut here', 'error')
    }
    applyEdit(next, `Split at ${formatTimecode(time)}`, { keepSelection: true })
  }

  /** Delete: the selected part, else the selected clip. */
  const remove = () => {
    if (hasSelection) return cut()
    if (selectedTitle) return removeTitle(selectedTitle)
    if (selectedAudio) return applyAudio(audioClips.filter((c) => c.id !== selectedAudio.id), `${selectedAudio.name} removed`)
    if (selectedOverlay) return applyOverlays(overlays.filter((o) => o.id !== selectedOverlay.id), `${selectedOverlay.name} removed`)
    if (!selectedClip) return say('Click a clip to select it (or select a part), then delete', 'error')
    if (applyEdit(deleteClip(clips, selectedClip), autoClose ? 'Clip deleted' : 'Clip deleted — the gap can be closed with Close gaps')) setSelected(null)
  }

  const trimToSelection = () => {
    if (!hasSelection) return say('Select a part first: press I (In) and O (Out), or Shift+drag on the timeline.', 'error')
    applyEdit(keepRange(clips, selection.start, selection.end), 'Trimmed to the selection')
  }

  const closeAllGaps = () => {
    if (gapList.length === 0) return say('There are no gaps to close')
    applyEdit(closeGaps(clips), `Closed ${gapList.length} gap${gapList.length === 1 ? '' : 's'}`)
  }

  const toggleAutoClose = () => {
    const on = !autoClose
    setAutoClose(on)
    if (on && gapList.length) {
      checkpoint()
      setClips(closeGaps(clips))
      say('Auto close gaps on — gaps closed, and future cuts close up automatically')
    } else {
      say(on ? 'Auto close gaps on — cuts and moves close up automatically' : 'Auto close gaps off — removing parts leaves gaps')
    }
  }

  /** Clips changed by dragging on the timeline (trim, move, drop). */
  const onTimelineEdit = (next, message) => applyEdit(next, message, { keepSelection: true })

  const restore = (state) => {
    lastTouch.current = null
    setClips(state.clips)
    setAudioClips(state.audioClips)
    setOverlays(state.overlays)
    setTitles(state.titles)
    setTracks(state.tracks)
    // The selected item may not exist in the restored edit
    const items = { clip: state.clips, title: state.titles, audio: state.audioClips, overlay: state.overlays }
    setSelected((sel) => (sel && items[sel.kind]?.some((x) => x.id === sel.id) ? sel : null))
  }
  const undo = () => {
    if (history.past.length === 0) return say('Nothing to undo')
    setHistory((h) => ({ past: h.past.slice(0, -1), future: [snapshot(), ...h.future] }))
    restore(history.past[history.past.length - 1])
    say('Undone')
  }
  const redo = () => {
    if (history.future.length === 0) return say('Nothing to redo')
    setHistory((h) => ({ past: [...h.past, snapshot()], future: h.future.slice(1) }))
    restore(history.future[0])
    say('Redone')
  }
  const resetEdits = () => {
    if (!edited) return say('No edits to reset')
    applyEdit(initialClips(duration), 'All cuts and moves undone — the whole video is back')
  }
  const setIn = () => {
    if (resultLength - time < 0.05) return say('The In point must be before the end', 'error')
    const end = selection && selection.end > time ? selection.end : resultLength
    setSelection({ start: time, end })
    say(`In point set at ${formatTimecode(time)}`)
  }
  const setOut = () => {
    const start = selection && selection.start < time ? selection.start : 0
    if (time - start < 0.05) return say('The Out point must be after the In point', 'error')
    setSelection({ start, end: time })
    say(`Out point set at ${formatTimecode(time)}`)
  }
  // ── Tracks & audio ──────────────────────────────────────────────────────
  const onAddTrack = (kind) => {
    const { tracks: next, track } = addTrack(tracks, kind)
    checkpoint()
    setTracks(next)
    const hint = { audio: ' — add music with its ♪ button', video: ' — add a video or picture with its + button' }[kind] || ''
    say(`${track.name} added${hint}`)
  }
  const onRemoveTrack = (id) => {
    const track = tracks.find((t) => t.id === id)
    const used = [...titles, ...audioClips, ...overlays].some((x) => x.trackId === id)
    if (used) return say(`Move or delete what's on ${track.name} first`, 'error')
    checkpoint()
    setTracks(removeTrack(tracks, id))
    say(`${track.name} removed`)
  }
  const onTrackChange = (id, patch, message) => {
    touch(`track:${id}`)
    setTracks((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)))
    if (message) say(message)
  }
  const onAudioChange = (id, clip, message) => applyAudio(audioClips.map((c) => (c.id === id ? clip : c)), message)
  const updateAudioClip = (id, patch) => {
    touch(`audio:${id}`)
    setAudioClips((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  }

  const onOverlayChange = (id, clip, message) => applyOverlays(overlays.map((o) => (o.id === id ? clip : o)), message)
  const updateOverlay = (id, patch) => {
    touch(`overlay:${id}`)
    setOverlays((list) => list.map((o) => (o.id === id ? { ...o, ...patch } : o)))
  }

  /** Pick a video or picture and put it on an overlay video track at the playhead. */
  const addOverlay = async (trackId) => {
    let track = tracks.find((t) => t.id === trackId) || tracks.find((t) => t.kind === 'video' && !t.main)
    let path
    try {
      path = await openDialog({
        title: 'Add a video or picture',
        multiple: false,
        directory: false,
        filters: [{ name: 'Videos and pictures', extensions: ['mp4', 'webm', 'mkv', 'mov', 'avi', 'gif', 'png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
      })
    } catch (err) {
      return notifyError("Couldn't open the file chooser", err)
    }
    if (!path) return
    path = typeof path === 'string' ? path : path.path
    try {
      const media = await invoke('import_media', { path })
      if (media.kind === 'audio') return say(`${baseName(path)} has no picture — add it to an audio track instead`, 'error')
      let list = tracks
      if (!track) {
        const added = addTrack(tracks, 'video')
        list = added.tracks
        setTracks(list)
        track = added.track
      }
      const at = time < resultLength - 0.5 ? time : 0
      const item = newOverlay(media, track.id, at, resultLength - at)
      applyOverlays([...overlays, item], `${item.name} added to ${track.name} at ${formatTimecode(at)} — drag it on the video to place it`)
      setSelected({ kind: 'overlay', id: item.id })
    } catch (err) {
      notifyError(`Couldn't add ${baseName(path)}`, err)
    }
  }

  /** Pick a sound file and put it on an audio track at the playhead. */
  const addMusic = async (trackId) => {
    let track = tracks.find((t) => t.id === trackId) || tracks.find((t) => t.kind === 'audio')
    let path
    try {
      path = await openDialog({
        title: 'Add music or a sound',
        multiple: false,
        directory: false,
        filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac', 'mp4', 'webm', 'mkv'] }],
      })
    } catch (err) {
      return notifyError("Couldn't open the file chooser", err)
    }
    if (!path) return
    path = typeof path === 'string' ? path : path.path
    try {
      const media = await invoke('import_media', { path })
      if (!media.hasAudio) return say(`${baseName(path)} has no sound`, 'error')
      if (!track) {
        const added = addTrack(tracks, 'audio')
        setTracks(added.tracks)
        track = added.track
      }
      const at = time < resultLength - 0.5 ? time : 0
      const clip = newAudioClip(media, track.id, at, resultLength - at)
      applyAudio([...audioClips, clip], `${clip.name} added to ${track.name} at ${formatTimecode(at)}`)
      setSelected({ kind: 'audio', id: clip.id })
      invoke('audio_peaks', { path, buckets: 1500 })
        .then((p) => setPeaks((all) => ({ ...all, [path]: p })))
        .catch(() => {}) // the clip works without a waveform
    } catch (err) {
      notifyError(`Couldn't add ${baseName(path)}`, err)
    }
  }

  const chooseTool = (next) => {
    setTool(next)
    say(next === 'move' ? 'Move tool — drag clips to move them; drop onto other clips to insert' : 'Select tool — click a clip to select it, drag it to move it, drag its edges to trim')
  }

  // ── Playback ────────────────────────────────────────────────────────────
  // The timeline is played by mapping its time to the source video: inside a
  // clip the <video> plays the clip's part of the recording; in a gap the
  // video is paused, the preview is black and the clock runs on its own.
  const timeRef = useRef(0)
  timeRef.current = time
  const clipsRef = useRef(clips)
  clipsRef.current = clips

  /** Show the picture for timeline time t (paused). */
  const showAt = useCallback((t) => {
    const v = videoRef.current
    const hit = locate(clipsRef.current, t)
    if (v && !playbackError && hit.clip && Math.abs(v.currentTime - hit.source) > 0.001) v.currentTime = hit.source
  }, [playbackError])

  const seek = useCallback((t) => {
    const clamped = clamp(t, 0, Math.max(resultLength, duration))
    setTime(clamped)
    showAt(clamped)
  }, [resultLength, duration, showAt])

  const stop = () => {
    setPlaying(false)
    videoRef.current?.pause()
    syncAudio(timeRef.current, false)
  }

  /** Play each audio clip's <audio> in step with the timeline (volume, fades, track mute). */
  const audioState = useRef({})
  audioState.current = { audioClips, tracks, muted }
  const syncAudio = (t, active) => {
    const { audioClips: list, tracks: trackList, muted: previewMuted } = audioState.current
    for (const c of list) {
      const el = audioRefs.current[c.id]
      if (!el) continue
      const track = trackList.find((x) => x.id === c.trackId)
      const local = t - c.at
      const len = c.end - c.start
      if (active && local >= 0 && local < len) {
        const want = c.start + local
        if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want
        el.volume = clamp(c.volume * (track?.volume ?? 1) * fadeGain(local, len, c.fadeIn, c.fadeOut), 0, 1)
        el.muted = previewMuted || !!track?.muted
        el.playbackRate = speed
        if (el.paused) el.play().catch(() => {})
      } else if (!el.paused) {
        el.pause()
      }
    }
  }

  const togglePlay = () => {
    if (playbackError) return say('Playback is unavailable on this system — see the message above the preview.', 'error')
    if (!videoRef.current) return
    if (playing) return stop()
    let t = time
    if (loopSelection && hasSelection && (t < selection.start || t >= selection.end - 0.02)) t = selection.start
    if (t >= resultLength - 0.02) t = 0
    setTime(t)
    showAt(t)
    setPlaying(true)
  }

  // One step per animation frame while playing
  useEffect(() => {
    if (!playing) return
    let raf
    let last = performance.now()
    const tick = (now) => {
      const v = videoRef.current
      if (!v) return
      const dt = Math.min(0.25, (now - last) / 1000)
      last = now
      let t = timeRef.current
      const end = resultLength
      if (loopSelection && hasSelection && t >= selection.end) t = selection.start
      const hit = locate(clipsRef.current, t)
      if (hit.clip) {
        // Jumped (new clip, reordered clips, loop): put the video there
        if (Math.abs(v.currentTime - hit.source) > 0.3) v.currentTime = hit.source
        if (v.paused) v.play().catch((err) => { say(`Could not play: ${err.message || err}`, 'error'); setPlaying(false) })
        t = hit.clip.at + (v.currentTime - hit.clip.start)
        // End of this clip: continue at the timeline position after it
        if (v.currentTime >= hit.clip.end - 0.5 / fps) t = clipEnd(hit.clip) + 0.0005
      } else {
        if (!v.paused) v.pause()
        t += dt * speed
      }
      syncAudio(t, true)
      if (t >= end && !(loopSelection && hasSelection)) {
        v.pause()
        syncAudio(t, false)
        timeRef.current = end
        setTime(end)
        setPlaying(false)
        return
      }
      timeRef.current = t
      setTime(t)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, selection, loopSelection, resultLength, speed, fps])

  // After an edit, show the picture now under the (unchanged) playhead
  useEffect(() => {
    if (!playing) showAt(timeRef.current)
  }, [clips, playing, showAt])

  const step = (seconds) => seek(snapToFrame(time + seconds, fps))

  const maxZoom = Math.max(1, Math.min(64, duration / 2)) // at least ~2 s stays visible
  const zoomBy = (factor) => setZoom((z) => clamp(z * factor, 1, maxZoom))
  const changeSpeed = (dir) => {
    const next = SPEEDS[clamp(SPEEDS.indexOf(speed) + dir, 0, SPEEDS.length - 1)]
    setSpeed(next)
    say(`Playback speed ${next}×`)
  }

  // ── Text overlays ───────────────────────────────────────────────────────
  const addTitle = () => {
    const textTrack = tracks.find((t) => t.id === titles.find((x) => x.id === selectedTitle)?.trackId) || tracks.find((t) => t.kind === 'text')
    if (!textTrack) return say('Add a text track first (Add track → Text track)', 'error')
    const title = { ...newTitle(hasSelection ? selection : null, time, Math.max(resultLength, 3)), trackId: textTrack.id }
    checkpoint()
    setTitles((list) => [...list, title])
    setFocusTitle(title.id)
    setSelected({ kind: 'title', id: title.id })
    if (hasSelection) setSelection(null) // used up: the caption now covers it
    say(`Caption added ${formatTimecode(title.start)} – ${formatTimecode(title.end)} — type its text on the right`)
  }
  const setTitle = (id, patch) => setTitles((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)))
  /** A caption edited in the panel or dragged in the preview (undo per burst of changes). */
  const updateTitle = (id, patch) => {
    touch(`title:${id}`)
    setTitle(id, patch)
  }
  const removeTitle = (id) => {
    checkpoint()
    setTitles((list) => list.filter((t) => t.id !== id))
    if (selectedTitle === id) setSelected(null)
    say('Caption removed')
  }
  const moveTitle = (id, range, message) => {
    checkpoint()
    setTitle(id, range)
    say(`${message}: ${formatTimecode(range.start)} – ${formatTimecode(range.end)}`)
  }

  const toggleMute = () => {
    if (!info?.hasAudio) return say('This video has no sound')
    setMuted((m) => !m)
  }

  // ── Export ──────────────────────────────────────────────────────────────
  const ext = exportOpts.format
  const exportVideo = async () => {
    if (!info || exporting) return
    if (contentLength(clips) < 0.05) return say('Nothing is left to export', 'error')
    let output
    try {
      output = await saveDialog({
        title: 'Export video',
        defaultPath: `${dirName(info.path)}/${stem(info.path)}-edited.${ext}`,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      })
    } catch (err) {
      const e = explainError(err)
      return setResult({ type: 'error', message: "The save dialog couldn't be opened", detail: e.detail, hint: e.hint })
    }
    if (!output) return say('Export cancelled')
    if (!output.toLowerCase().endsWith(`.${ext}`)) {
      // The save dialog only checked the name without the extension
      output = `${output}.${ext}`
      if (output !== info.path && await invoke('file_exists', { path: output }).catch(() => false)) {
        const replace = await ask(`${baseName(output)} already exists. Replace it?`, {
          title: 'Replace file?', kind: 'warning', okLabel: 'Replace', cancelLabel: 'Cancel',
        }).catch(() => false)
        if (!replace) return say('Export cancelled')
      }
    }
    if (output === info.path) {
      const replace = await ask('This replaces the original video with the edited version. This cannot be undone.', {
        title: 'Replace the original?', kind: 'warning', okLabel: 'Replace', cancelLabel: 'Cancel',
      }).catch(() => false)
      if (!replace) return say('Export cancelled')
    }

    stop()
    setResult(null)
    setExporting({ progress: 0, output })
    try {
      const path = await invoke('export_video', {
        job: {
          input: info.path,
          output,
          // Timeline order and positions; gaps export as black and silence
          segments: clips.map(({ start, end, at }) => ({ start, end, at })),
          titlesOnTimeline: true,
          audioClips: exportAudio(tracks, audioClips),
          // Videos and pictures over the recording, bottom layer first
          overlays: exportOverlays(tracks, overlays, frame.width, frame.height),
          videoVolume: mainTrack.muted ? 0 : mainTrack.volume,
          // Each caption as a picture for the output frame, like the preview
          titles: exportTitles(titles, frame.width, frame.height),
          size: exportOpts.size,
          format: exportOpts.format,
          quality: exportOpts.quality,
          removeAudio: exportOpts.removeAudio,
        },
      })
      setExportedEdits(editsKey)
      setResult({ type: 'success', message: `Exported ${formatTimecode(resultLength)} to ${baseName(path)}`, path })
      notifySuccess('Video exported', path)
      if (path === info.path) {
        // The original was replaced: reload it
        invoke('open_video_editor', { path }).catch(() => {})
      }
    } catch (err) {
      const raw = String(err?.message || err)
      if (raw.includes('Export cancelled')) {
        setResult({ type: 'info', message: 'Export cancelled — nothing was written' })
      } else {
        const e = explainError(err)
        setResult({ type: 'error', message: "The video couldn't be exported", detail: e.detail, hint: e.hint })
        notifyError("The video couldn't be exported", err)
      }
    } finally {
      setExporting(null)
    }
  }

  useTauriEvent('video_export_progress', (p) => setExporting((e) => (e ? { ...e, progress: p } : e)))

  const cancelExport = () => invoke('cancel_video_export').catch(() => {})

  // ── Window ──────────────────────────────────────────────────────────────
  const close = async () => {
    let discarded = false
    if (exporting) {
      const stop = await ask('An export is still running. Cancel it and close the editor?', {
        title: 'Export in progress', kind: 'warning', okLabel: 'Cancel export', cancelLabel: 'Keep exporting',
      }).catch(() => false)
      if (!stop) return
      await cancelExport()
    } else if (unexported) {
      const discard = await ask('Your edits have not been exported and will be lost.', {
        title: 'Close the editor?', kind: 'warning', okLabel: 'Discard edits', cancelLabel: 'Keep editing',
      }).catch(() => window.confirm('Discard your edits?'))
      if (!discard) return
      discarded = true
    }
    stop() // also the music and overlay videos
    try {
      await hideWindow('video-editor')
    } catch (err) {
      return say(`Could not close: ${explainError(err).detail}`, 'error')
    }
    if (discarded) {
      // Forget the edits so they don't come back next time
      setExportedEdits(null)
      loadId.current++
      setInfo(null)
      clearEdits()
    }
  }

  // ── Keyboard ────────────────────────────────────────────────────────────
  const keyRef = useRef(null)
  keyRef.current = (e) => {
    // Export works from anywhere; other keys belong to the focused field
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') { e.preventDefault(); return exportVideo() }
    if (['SELECT', 'INPUT', 'TEXTAREA'].includes(e.target.tagName)) return
    const ctrl = e.ctrlKey || e.metaKey
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
    const handled = () => e.preventDefault()
    if (ctrl && k.toLowerCase() === 'z') { handled(); return e.shiftKey ? redo() : undo() }
    if (ctrl && k.toLowerCase() === 'y') { handled(); return redo() }
    if (ctrl && k.toLowerCase() === 'e') { handled(); return exportVideo() }
    if (ctrl) return
    if (k === ' ' || k === 'k') { handled(); return togglePlay() }
    if (k === 'ArrowLeft') { handled(); return step(e.shiftKey ? -1 : -1 / fps) }
    if (k === 'ArrowRight') { handled(); return step(e.shiftKey ? 1 : 1 / fps) }
    if (k === 'j') return step(-5)
    if (k === 'l') return step(5)
    if (k === 'Home') { handled(); return seek(0) }
    if (k === 'End') { handled(); return seek(resultLength) }
    if (k === 'i') return setIn()
    if (k === 'o') return setOut()
    if (k === 'x' || k === 's') { handled(); return cut() }
    if (k === 'Delete' || k === 'Backspace') { handled(); return remove() }
    if (k === 't') return trimToSelection()
    if (k === 'v') return chooseTool('select')
    if (k === 'g') return chooseTool('move')
    if (k === 'c') return closeAllGaps()
    if (k === 'r') return toggleAutoClose()
    if (k === 'a') { handled(); return addTitle() }
    if (k === 'm') return toggleMute()
    if (k === '=' || k === '+') return zoomBy(2)
    if (k === '-') return zoomBy(0.5)
    if (k === '0') return setZoom(1)
    if (k === '>' || k === '<') return changeSpeed(k === '>' ? 1 : -1)
    if (k === 'Escape') {
      if (selection) return setSelection(null)
      if (selected) { setSelected(null); return }
      return close()
    }
  }
  useEffect(() => {
    const onKey = (e) => keyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const win = getCurrentWindow()
  const selectionLength = selection ? selection.end - selection.start : 0
  const clipInfo = clips.find((c) => c.id === selectedClip)
  const timelineStatus = selection
    ? `Selection ${formatTimecode(selectionLength)} (${formatTimecode(selection.start)} – ${formatTimecode(selection.end)}) · X cuts it out, T keeps only it`
    : clipInfo
      ? `Clip ${formatTimecode(clipInfo.start)}–${formatTimecode(clipInfo.end)} of the recording · ${tool === 'select' ? 'drag its edges to trim, Del deletes it' : 'drag it to move'}`
      : tool === 'move'
        ? 'Move tool: drag a clip to move it — drop onto other clips to insert'
        : `${clips.length} clip${clips.length === 1 ? '' : 's'}${gapList.length ? ` · ${gapList.length} gap${gapList.length === 1 ? '' : 's'}` : ''} · X splits at the playhead · Shift+drag selects`

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="dark [color-scheme:dark] h-screen flex flex-col bg-background-dark text-slate-100 font-display overflow-hidden select-none">
      {/* Title bar */}
      <div data-tauri-drag-region className="flex items-center justify-between h-10 px-4 bg-black/40 border-b border-white/10 flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0" data-tauri-drag-region>
          <MaterialSymbol icon="movie_edit" className="text-accent text-lg" />
          <span className="text-sm font-semibold" data-tauri-drag-region>Video Editor</span>
          {info && (
            <span className="text-xs text-slate-500 truncate" title={info.path} data-tauri-drag-region>
              {baseName(info.path)}{unexported ? ' •' : ''}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <IconButton icon="remove" title="Minimize" onClick={() => win.minimize().catch(() => {})} />
          <IconButton icon="crop_square" title="Maximize / restore" onClick={() => win.toggleMaximize().catch(() => {})} />
          <IconButton icon="close" title="Close (Esc)" onClick={close} danger />
        </div>
      </div>

      {!info ? (
        <div className="flex-1 flex items-center justify-center text-slate-500 text-sm">Open a recording to edit it.</div>
      ) : (
        <div className="flex-1 flex min-h-0">
          {/* ── Preview + timeline ── */}
          <div className="flex-1 flex flex-col min-w-0 p-4 gap-3">
            {playbackError && (
              <Banner tone="warning" icon="warning" message={playbackError.message} detail={playbackError.detail} hint={playbackError.hint} />
            )}

            <div ref={previewRef} className="relative flex-1 min-h-0 rounded-xl bg-black flex items-center justify-center overflow-hidden" onDoubleClick={togglePlay}>
              {playbackError ? (
                stillFrame
                  ? <img src={stillFrame} alt="" className="max-w-full max-h-full object-contain" style={pictureFit} />
                  : stillFailed
                    ? (
                      <div className="flex flex-col items-center gap-2 text-slate-500 text-sm">
                        <MaterialSymbol icon="image_not_supported" className="text-4xl" />
                        No preview here — move the playhead to try another spot
                      </div>
                    )
                    : <MaterialSymbol icon="progress_activity" className="text-4xl text-slate-500 animate-spin" />
              ) : (
                <video
                  key={info.previewUrl}
                  ref={videoRef}
                  src={info.previewUrl}
                  muted={muted}
                  preload="auto"
                  className="max-w-full max-h-full"
                  style={pictureFit}
                  onClick={togglePlay}
                  onError={(e) => setPlaybackError(playbackProblem(e.currentTarget, info))}
                />
              )}
              {vertical && (
                <div className="absolute pointer-events-none ring-1 ring-white/30" style={{ width: frameBox.width, height: frameBox.height }} title="The 9:16 frame of a vertical export" />
              )}
              {/* Audio track clips, played in step with the timeline */}
              {audioClips.map((c) => (
                <audio key={c.id} ref={(el) => { if (el) audioRefs.current[c.id] = el; else delete audioRefs.current[c.id] }} src={c.url} preload="auto" />
              ))}
              {/* Gaps play as black, like the export */}
              {here.gap && <div className="absolute inset-0 bg-black pointer-events-none" />}
              <OverlayLayer
                tracks={tracks}
                overlays={overlays}
                time={time}
                playing={playing}
                speed={speed}
                {...frameBox}
                selectedId={selectedOverlay?.id}
                onSelect={(id) => setSelected({ kind: 'overlay', id })}
                onMove={(id, patch, done) => (done ? say('Moved') : updateOverlay(id, patch))}
              />
              <TitlePreview
                titles={titles}
                time={time}
                playing={playing}
                {...frameBox}
                frameW={frame.width}
                frameH={frame.height}
                selectedId={selectedTitle}
                onSelect={(id) => { setSelected({ kind: 'title', id }); setFocusTitle(null) }}
                onMove={(id, pos, done) => (done ? say('Caption moved') : updateTitle(id, pos))}
              />
              {!playing && !playbackError && (
                <button
                  type="button"
                  onClick={togglePlay}
                  className="absolute size-16 rounded-full bg-black/60 hover:bg-primary flex items-center justify-center transition-colors"
                  title="Play (Space)"
                >
                  <MaterialSymbol icon="play_arrow" className="text-4xl" />
                </button>
              )}
              {flash && (
                <div className={`absolute top-3 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full text-sm shadow-lg ${flash.tone === 'error' ? 'bg-red-600/90' : 'bg-black/80'}`} role="status">
                  {flash.message}
                </div>
              )}
            </div>

            {/* One row: playback (left) · edit tools (middle) · playback options
                (right). On narrow windows the edit tools get a row of their own. */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {/* Playback (left) */}
              <div className="order-1 flex items-center gap-0.5">
                <IconButton icon="skip_previous" title="Start (Home)" onClick={() => seek(0)} />
                <IconButton icon="replay_5" title="Back 5 s (J)" onClick={() => step(-5)} />
                <IconButton icon="chevron_left" title="Previous frame (←) · Shift: 1 s" onClick={() => step(-1 / fps)} />
                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={!!playbackError}
                  title={playbackError ? 'Playback unavailable on this system' : playing ? 'Pause (Space)' : 'Play (Space)'}
                  className="size-9 mx-0.5 rounded-full bg-primary hover:bg-primary/90 flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <MaterialSymbol icon={playing ? 'pause' : 'play_arrow'} className="text-2xl" />
                </button>
                <IconButton icon="chevron_right" title="Next frame (→) · Shift: 1 s" onClick={() => step(1 / fps)} />
                <IconButton icon="forward_5" title="Forward 5 s (L)" onClick={() => step(5)} />
                <IconButton icon="skip_next" title="End (End)" onClick={() => seek(resultLength)} />
                <span className="ml-2 font-mono text-xs tabular-nums whitespace-nowrap" title="Playhead / length of the result">
                  {formatTimecode(time)} <span className="text-slate-500">/ {formatTimecode(resultLength)}</span>
                </span>
              </div>

              {/* Edit tools (middle) */}
              <div className="order-3 basis-full min-[1400px]:order-2 min-[1400px]:basis-auto flex-1 flex justify-center">
                <div className="flex items-center gap-0.5 rounded-xl bg-white/5 ring-1 ring-white/10 px-1.5 py-1" role="toolbar" aria-label="Edit tools">
                  <ToolGroup>
                    <EditButton icon="arrow_selector_tool" title="Select tool — click a clip to select it, drag it to move it, drag a selected clip's edges to trim" kbd="V" active={tool === 'select'} onClick={() => chooseTool('select')} />
                    <EditButton icon="open_with" title="Move tool — drag clips to move them (no trim handles, the playhead stays put)" kbd="G" active={tool === 'move'} onClick={() => chooseTool('move')} />
                  </ToolGroup>
                  <ToolGroup>
                    <EditButton icon="first_page" title="Set In point at the playhead" kbd="I" onClick={setIn} />
                    <EditButton icon="last_page" title="Set Out point at the playhead" kbd="O" onClick={setOut} />
                  </ToolGroup>
                  <ToolGroup>
                    <EditButton icon="content_cut" title={hasSelection ? 'Cut out the selection' : 'Split the clip at the playhead'} kbd="X" onClick={cut} />
                    <EditButton icon="crop" title="Trim — keep only the selection" kbd="T" onClick={trimToSelection} disabled={!hasSelection} />
                    <EditButton icon="delete" title="Delete the selected clip, caption or part" kbd="Del" onClick={remove} disabled={!hasSelection && !selected} />
                  </ToolGroup>
                  <ToolGroup>
                    <EditButton icon="format_align_left" title="Close gaps — move clips left to fill empty space" kbd="C" onClick={closeAllGaps} disabled={gapList.length === 0} />
                    <EditButton icon="keyboard_double_arrow_left" title={`Auto close gaps: ${autoClose ? 'on' : 'off'} — cuts and moves close up automatically`} kbd="R" active={autoClose} onClick={toggleAutoClose} />
                  </ToolGroup>
                  <ToolGroup>
                    <EditButton icon="undo" title="Undo" kbd="Ctrl+Z" onClick={undo} disabled={history.past.length === 0} />
                    <EditButton icon="redo" title="Redo" kbd="Ctrl+Y" onClick={redo} disabled={history.future.length === 0} />
                    <EditButton icon="restart_alt" title="Reset — undo all cuts and moves" onClick={resetEdits} disabled={!edited} />
                  </ToolGroup>
                  <ToolGroup last>
                    <EditButton icon="title" title="Add text on the text track" kbd="A" onClick={addTitle} />
                  </ToolGroup>
                </div>
              </div>

              {/* Playback options (right) */}
              <div className="order-2 min-[1400px]:order-3 ml-auto flex items-center gap-1">
                <label className="relative flex items-center" title="Playback speed (< / >) — the export is not affected">
                  <select
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    disabled={!!playbackError}
                    className="h-8 appearance-none rounded-lg bg-transparent hover:bg-white/10 pl-2.5 pr-6 text-xs text-slate-300 outline-none focus:ring-2 focus:ring-accent/50 disabled:opacity-40"
                  >
                    {SPEEDS.map((v) => <option key={v} value={v}>{v}×</option>)}
                  </select>
                  <MaterialSymbol icon="expand_more" className="absolute right-1 pointer-events-none text-slate-500 text-sm" />
                </label>
                <EditButton icon="repeat" title="Loop the selection while playing" active={loopSelection} onClick={() => setLoopSelection((l) => !l)} />
                <EditButton icon={muted ? 'volume_off' : 'volume_up'} title={muted ? 'Unmute' : 'Mute'} kbd="M" onClick={toggleMute} disabled={!info.hasAudio} />
              </div>
            </div>

            <Timeline
              span={Math.max(duration, timelineEnd(clips))}
              sourceDuration={duration}
              fps={fps}
              time={time}
              tracks={tracks}
              clips={clips}
              audioClips={audioClips}
              overlays={overlays}
              peaks={peaks}
              selection={selection}
              selected={selected}
              tool={tool}
              thumbs={thumbs}
              titles={titles}
              zoom={zoom}
              maxZoom={maxZoom}
              playing={playing}
              status={timelineStatus}
              onZoomChange={setZoom}
              onSeek={seek}
              onSelectionChange={setSelection}
              onSelect={(item) => { setSelected(item); setFocusTitle(null) }}
              onClipsChange={onTimelineEdit}
              onTitleChange={moveTitle}
              onAudioChange={onAudioChange}
              onOverlayChange={onOverlayChange}
              onTrackChange={onTrackChange}
              onAddTrack={onAddTrack}
              onRemoveTrack={onRemoveTrack}
              onAddMusic={addMusic}
              onAddOverlay={addOverlay}
            />
          </div>

          {/* ── Side panel: details + export ── */}
          <aside className="w-80 flex-shrink-0 border-l border-white/10 bg-slate-900/60 p-4 flex flex-col gap-4 overflow-y-auto">
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-slate-400">Result</h3>
              <p className="text-2xl font-bold font-mono tabular-nums">{formatTimecode(resultLength)}</p>
              <p className="text-xs text-slate-400">
                {edited
                  ? `${clips.length} clip${clips.length === 1 ? '' : 's'} · ${formatTimecode(duration - contentLength(clips))} of the recording removed`
                  : 'No edits yet — the whole video'}
              </p>
              {gapList.length > 0 && (
                <p className="text-xs text-yellow-400 flex items-start gap-1">
                  <MaterialSymbol icon="warning" className="text-sm" />
                  <span>
                    {gapList.length} gap{gapList.length === 1 ? '' : 's'} ({formatTimecode(gapList.reduce((sum, g) => sum + g.end - g.start, 0))}) will export as black.{' '}
                    <button type="button" onClick={closeAllGaps} className="underline hover:text-yellow-300">Close gaps</button>
                  </span>
                </p>
              )}
            </section>

            <section className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <span className="text-slate-500">Resolution</span><span>{info.width}×{info.height}</span>
              <span className="text-slate-500">Frame rate</span><span>{Math.round(fps * 100) / 100} fps</span>
              <span className="text-slate-500">Codec</span><span className="uppercase">{info.videoCodec}{info.audioCodec ? ` / ${info.audioCodec}` : ''}</span>
              <span className="text-slate-500">Audio</span><span>{info.hasAudio ? 'Yes' : 'None'}</span>
              <span className="text-slate-500">File size</span><span>{formatBytesShort(info.sizeBytes)}</span>
            </section>

            <hr className="border-white/10" />

            {selectedOverlay && (
              <>
                <section className="p-2 rounded-lg bg-sky-900/30 ring-1 ring-sky-500/30 space-y-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <MaterialSymbol icon={selectedOverlay.kind === 'image' ? 'image' : 'movie'} className="text-base text-sky-400" />
                    <span className="flex-1 truncate font-medium" title={selectedOverlay.path}>{selectedOverlay.name}</span>
                    <button
                      type="button"
                      onClick={() => applyOverlays(overlays.filter((o) => o.id !== selectedOverlay.id), `${selectedOverlay.name} removed`)}
                      className="size-6 flex items-center justify-center rounded text-slate-400 hover:text-red-400 hover:bg-red-500/10"
                      title="Remove (Del)"
                    >
                      <MaterialSymbol icon="delete" className="text-sm" />
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {formatTimecode(selectedOverlay.at)} – {formatTimecode(audioEnd(selectedOverlay))} on {tracks.find((t) => t.id === selectedOverlay.trackId)?.name}
                  </p>
                  <Slider label="Size" value={selectedOverlay.w} min={0.05} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}% of the width`}
                    onChange={(v) => updateOverlay(selectedOverlay.id, { w: v })} />
                  <div className="grid grid-cols-3 gap-1">
                    {[
                      ['Top left', { x: 0.22, y: 0.22 }], ['Top right', { x: 0.78, y: 0.22 }], ['Centre', { x: 0.5, y: 0.5 }],
                      ['Bottom left', { x: 0.22, y: 0.78 }], ['Bottom right', { x: 0.78, y: 0.78 }], ['Fill', { x: 0.5, y: 0.5, w: 1 }],
                    ].map(([label, patch]) => (
                      <button key={label} type="button" onClick={() => updateOverlay(selectedOverlay.id, patch)} className="h-6 rounded bg-slate-900 text-[10px] text-slate-300 hover:text-white hover:bg-slate-700">
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-slate-500">Drag it on the video to place it; drag its corner to resize.</p>
                </section>
                <hr className="border-white/10" />
              </>
            )}

            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-widest text-slate-400">Sound</h3>
                <SmallButton icon="library_music" label="Add music" onClick={() => addMusic(selectedAudio?.trackId)} />
              </div>
              <VolumeRow
                label="Recording"
                icon="movie"
                volume={mainTrack.volume}
                muted={mainTrack.muted}
                disabled={!info.hasAudio}
                hint={info.hasAudio ? undefined : 'The recording has no sound'}
                onVolume={(v) => onTrackChange(mainTrack.id, { volume: v })}
                onMute={() => onTrackChange(mainTrack.id, { muted: !mainTrack.muted }, mainTrack.muted ? 'Recording sound on' : 'Recording sound muted')}
              />
              {tracks.filter((t) => t.kind === 'audio').map((t) => (
                <VolumeRow
                  key={t.id}
                  label={t.name}
                  icon="music_note"
                  volume={t.volume}
                  muted={t.muted}
                  onVolume={(v) => onTrackChange(t.id, { volume: v })}
                  onMute={() => onTrackChange(t.id, { muted: !t.muted }, t.muted ? `${t.name} on` : `${t.name} muted`)}
                />
              ))}
              {selectedAudio && (
                <div className="p-2 rounded-lg bg-emerald-900/30 ring-1 ring-emerald-500/30 space-y-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <MaterialSymbol icon="music_note" className="text-base text-emerald-400" />
                    <span className="flex-1 truncate font-medium" title={selectedAudio.path}>{selectedAudio.name}</span>
                    <button
                      type="button"
                      onClick={() => applyAudio(audioClips.filter((c) => c.id !== selectedAudio.id), `${selectedAudio.name} removed`)}
                      className="size-6 flex items-center justify-center rounded text-slate-400 hover:text-red-400 hover:bg-red-500/10"
                      title="Remove this sound (Del)"
                    >
                      <MaterialSymbol icon="delete" className="text-sm" />
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {formatTimecode(selectedAudio.at)} – {formatTimecode(audioEnd(selectedAudio))} on the timeline
                  </p>
                  <Slider label="Volume" value={selectedAudio.volume} min={0} max={2} step={0.05} format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => updateAudioClip(selectedAudio.id, { volume: v })} />
                  <Slider label="Fade in" value={selectedAudio.fadeIn} min={0} max={Math.min(10, (selectedAudio.end - selectedAudio.start) / 2)} step={0.1} format={(v) => `${v.toFixed(1)} s`}
                    onChange={(v) => updateAudioClip(selectedAudio.id, { fadeIn: v })} />
                  <Slider label="Fade out" value={selectedAudio.fadeOut} min={0} max={Math.min(10, (selectedAudio.end - selectedAudio.start) / 2)} step={0.1} format={(v) => `${v.toFixed(1)} s`}
                    onChange={(v) => updateAudioClip(selectedAudio.id, { fadeOut: v })} />
                </div>
              )}
            </section>

            <hr className="border-white/10" />

            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-widest text-slate-400">Text</h3>
                <SmallButton icon="add" label="Add text" onClick={addTitle} />
              </div>
              <TitlesPanel
                titles={titles}
                selection={selection}
                selectedId={selectedTitle}
                focusId={focusTitle}
                onSelect={(id) => { setSelected({ kind: 'title', id }); setFocusTitle(null) }}
                onChange={updateTitle}
                onRemove={removeTitle}
                onSeek={seek}
              />
            </section>

            <hr className="border-white/10" />

            <section className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-slate-400">Export</h3>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-800">
                {FORMATS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setExportOpts((o) => ({ ...o, format: f.id }))}
                    className={`h-8 rounded-md text-xs font-semibold ${exportOpts.format === f.id ? 'bg-primary text-white' : 'text-slate-400 hover:text-white'}`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 -mt-1">{FORMATS.find((f) => f.id === exportOpts.format).note}</p>

              <label className="flex flex-col gap-1 text-xs text-slate-400">
                Quality
                <div className="relative">
                  <select
                    value={exportOpts.quality}
                    onChange={(e) => setExportOpts((o) => ({ ...o, quality: e.target.value }))}
                    className="w-full h-9 appearance-none rounded-lg bg-slate-800 border border-slate-700 pl-3 pr-8 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-accent/50"
                  >
                    {QUALITIES.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
                  </select>
                  <MaterialSymbol icon="expand_more" className="absolute right-2 top-2 pointer-events-none text-slate-400 text-base" />
                </div>
              </label>

              <label className="flex flex-col gap-1 text-xs text-slate-400">
                Size
                <div className="relative">
                  <select
                    value={exportOpts.size}
                    onChange={(e) => setExportOpts((o) => ({ ...o, size: e.target.value }))}
                    className="w-full h-9 appearance-none rounded-lg bg-slate-800 border border-slate-700 pl-3 pr-8 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-accent/50"
                  >
                    {SIZES.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
                  </select>
                  <MaterialSymbol icon="expand_more" className="absolute right-2 top-2 pointer-events-none text-slate-400 text-base" />
                </div>
                <span className="text-[11px] text-slate-500">
                  {exportOpts.size === 'vertical'
                    ? '1080×1920, the video centred with black bars'
                    : exportOpts.size === 'original'
                      ? `${info.width}×${info.height}`
                      : info.height > Number(exportOpts.size) ? `Scaled down to ${exportOpts.size}p, same shape` : 'Already this size or smaller — kept as is'}
                </span>
              </label>

              <div className={`flex items-center justify-between text-xs ${!audible || exportOpts.format === 'gif' ? 'opacity-50' : ''}`}>
                <span className="text-slate-300">
                  Remove audio
                  {!audible && <span className="block text-slate-500">No sound in the video or the audio tracks</span>}
                  {audible && exportOpts.format === 'gif' && <span className="block text-slate-500">GIFs never have sound</span>}
                  {audible && exportOpts.format !== 'gif' && exportOpts.removeAudio && <span className="block text-slate-500">The export is silent, music included</span>}
                </span>
                <Toggle
                  size="sm"
                  checked={exportOpts.removeAudio || exportOpts.format === 'gif' || !audible}
                  disabled={!audible || exportOpts.format === 'gif'}
                  onChange={(on) => setExportOpts((o) => ({ ...o, removeAudio: on }))}
                />
              </div>

              {exporting ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Exporting… {Math.round(exporting.progress * 100)}%</span>
                    <button type="button" onClick={cancelExport} className="text-red-400 hover:text-red-300 font-semibold">Cancel</button>
                  </div>
                  <div className="h-2 rounded-full bg-slate-800 overflow-hidden" role="progressbar" aria-valuenow={Math.round(exporting.progress * 100)}>
                    <div className="h-full bg-primary transition-all" style={{ width: `${exporting.progress * 100}%` }} />
                  </div>
                  <p className="text-[11px] text-slate-500 truncate" title={exporting.output}>{baseName(exporting.output)}</p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={exportVideo}
                  className="w-full h-11 rounded-xl bg-primary hover:bg-primary/90 font-bold flex items-center justify-center gap-2"
                  title="Export (Ctrl+E)"
                >
                  <MaterialSymbol icon="ios_share" className="text-xl" />
                  Export {exportOpts.format.toUpperCase()}
                </button>
              )}

              {result && (
                <Banner
                  tone={result.type === 'success' ? 'success' : result.type === 'error' ? 'error' : 'info'}
                  icon={result.type === 'success' ? 'check_circle' : result.type === 'error' ? 'error' : 'info'}
                  message={result.message}
                  detail={result.detail}
                  hint={result.hint}
                  onDismiss={() => setResult(null)}
                >
                  {result.path && (
                    <div className="flex gap-2 mt-2">
                      <SmallButton icon="folder_open" label="Show in folder" onClick={() => invoke('open_folder', { path: dirName(result.path) }).catch((err) => say(explainError(err).detail, 'error'))} />
                      <SmallButton icon="movie_edit" label="Open result" onClick={() => invoke('open_video_editor', { path: result.path }).catch((err) => say(explainError(err).detail, 'error'))} />
                    </div>
                  )}
                </Banner>
              )}
            </section>

            <div className="flex-1" />
            <details className="text-[11px] text-slate-500">
              <summary className="cursor-pointer text-slate-400">Keyboard shortcuts</summary>
              <ul className="mt-2 space-y-0.5">
                <li><b>Space</b> play/pause · <b>← →</b> frame · <b>Shift+← →</b> 1 s</li>
                <li><b>J / L</b> −/+ 5 s · <b>Home / End</b> start/end</li>
                <li><b>V</b> select tool · <b>G</b> move tool</li>
                <li><b>X</b> split at playhead (or cut the selection)</li>
                <li><b>I / O</b> set In/Out · <b>T</b> trim · <b>Del</b> delete clip</li>
                <li><b>C</b> close gaps · <b>R</b> auto close gaps</li>
                <li><b>Ctrl+Z / Ctrl+Y</b> undo/redo · <b>Ctrl+E</b> export</li>
                <li><b>+ / −</b> zoom timeline · <b>0</b> fit · <b>Ctrl+wheel</b> zoom</li>
                <li><b>A</b> add text · <b>&lt; / &gt;</b> speed · <b>M</b> mute</li>
                <li><b>Esc</b> clear selection / close</li>
              </ul>
            </details>
          </aside>
        </div>
      )}
    </div>
  )
}

/** Labelled range slider with its value shown. */
function Slider({ label, value, min, max, step, format, onChange }) {
  return (
    <label className="block">
      <span className="flex justify-between text-[11px] text-slate-400">
        <span>{label}</span>
        <span className="font-mono text-slate-300">{format(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-accent" />
    </label>
  )
}

/** A source of sound with its volume (0–200%) and mute. */
function VolumeRow({ label, icon, volume, muted, disabled = false, hint, onVolume, onMute }) {
  return (
    <div className={`flex items-center gap-2 text-xs ${disabled ? 'opacity-50' : ''}`} title={hint}>
      <MaterialSymbol icon={icon} className="text-base text-slate-400" />
      <span className="w-16 truncate text-slate-300">{label}</span>
      <input
        type="range" min={0} max={2} step={0.05} value={volume} disabled={disabled || muted}
        onChange={(e) => onVolume(Number(e.target.value))}
        className="flex-1 min-w-0 accent-accent" aria-label={`${label} volume`}
      />
      <span className="w-9 text-right font-mono text-[11px] text-slate-400">{muted ? 'off' : `${Math.round(volume * 100)}%`}</span>
      <button
        type="button" onClick={onMute} disabled={disabled}
        className={`size-6 flex items-center justify-center rounded hover:bg-white/10 ${muted ? 'text-red-400' : 'text-slate-400'}`}
        title={muted ? `Unmute ${label}` : `Mute ${label}`} aria-pressed={muted}
      >
        <MaterialSymbol icon={muted ? 'volume_off' : 'volume_up'} className="text-sm" />
      </button>
    </div>
  )
}

/** A group of related edit buttons, separated from the next group. */
function ToolGroup({ children, last = false }) {
  return (
    <div className={`flex items-center gap-0.5 ${last ? '' : 'pr-1.5 mr-1 border-r border-white/10'}`} role="group">
      {children}
    </div>
  )
}

/** Square icon button for the edit toolbar; `active` shows a pressed state. */
function EditButton({ icon, title, kbd, onClick, active = false, disabled = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={kbd ? `${title} (${kbd})` : title}
      aria-label={title}
      aria-pressed={active || undefined}
      className={`size-8 flex items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-30 disabled:cursor-not-allowed ${
        active ? 'bg-primary text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white disabled:hover:bg-transparent'
      }`}
    >
      <MaterialSymbol icon={icon} className="text-xl" />
    </button>
  )
}

function IconButton({ icon, title, onClick, disabled = false, danger = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`size-8 flex items-center justify-center rounded-lg text-slate-400 transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${danger ? 'hover:bg-red-500/20 hover:text-red-400' : 'hover:bg-white/10 hover:text-white'}`}
    >
      <MaterialSymbol icon={icon} className="text-xl" />
    </button>
  )
}

function SmallButton({ icon, label, onClick }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-semibold whitespace-nowrap bg-white/10 hover:bg-white/20">
      <MaterialSymbol icon={icon} className="text-sm" />
      {label}
    </button>
  )
}

function Banner({ tone, icon, message, detail, hint, onDismiss, children }) {
  const tones = {
    success: 'border-green-500/40 text-green-400',
    error: 'border-red-500/50 text-red-400',
    warning: 'border-yellow-500/50 text-yellow-400',
    info: 'border-accent/50 text-blue-300',
  }
  return (
    <div className={`flex items-start gap-2 p-3 rounded-lg bg-slate-900/90 border ${tones[tone]}`} role={tone === 'error' ? 'alert' : 'status'}>
      <MaterialSymbol icon={icon} className="text-lg flex-shrink-0" />
      <div className="flex-1 min-w-0 text-xs">
        <p className="font-semibold text-slate-100">{message}</p>
        {detail && <p className="mt-1 text-slate-400 whitespace-pre-wrap break-words select-text">{detail}</p>}
        {hint && (
          <p className="mt-1.5 text-slate-200 flex items-start gap-1">
            <MaterialSymbol icon="lightbulb" className="text-sm text-yellow-400" />
            <span className="select-text">{hint}</span>
          </p>
        )}
        {children}
      </div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="text-slate-500 hover:text-slate-200" title="Dismiss">
          <MaterialSymbol icon="close" className="text-base" />
        </button>
      )}
    </div>
  )
}

export default VideoEditorWindow
