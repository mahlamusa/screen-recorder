import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ask, save as saveDialog } from '@tauri-apps/plugin-dialog'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { MaterialSymbol } from './components/ui/MaterialSymbol'
import { Toggle } from './components/ui/Toggle'
import { Timeline } from './components/VideoEditor/Timeline'
import { TitlePreview, TitlesPanel } from './components/VideoEditor/TextOverlays'
import { useTauriEvent } from './hooks/useTauriEvent'
import { hideWindow } from './utils/windows'
import { explainError } from './utils/errors'
import { notifyError, notifySuccess } from './utils/notify'
import {
  clamp, cutRange, fitInside, newTitle, formatBytesShort, formatTimecode, fullVideo, isUnedited, keptDuration, nextPlayable, snapToFrame, trimTo,
} from './utils/videoEdit'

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
  const [segments, setSegments] = useState([])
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
  const edited = info && !isUnedited(segments, duration)
  // Empty captions are not exported, so they are not edits to lose
  const hasEdits = !!info && (edited || titles.some((t) => t.text.trim()))
  const unexported = hasEdits && exportedEdits !== JSON.stringify({ segments, titles })
  const kept = keptDuration(segments)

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
  const pictureFit = vertical ? { maxWidth: frameBox.width } : undefined
  const loadId = useRef(0) // ignore late results for a previously opened video

  const load = useCallback((videoInfo) => {
    setInfo(videoInfo)
    setSegments(fullVideo(videoInfo.duration))
    setHistory({ past: [], future: [] })
    setSelection(null)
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
    setTitles([])
    setThumbs([])
    const id = ++loadId.current
    invoke('video_thumbnails', { path: videoInfo.path, duration: videoInfo.duration, count: 16 })
      .then((t) => id === loadId.current && setThumbs(t))
      .catch((err) => id === loadId.current && say(`Timeline thumbnails unavailable: ${explainError(err).detail.split('\n')[0]}`, 'error'))
  }, [say])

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

  // The <video> element is recreated per video, so re-apply the speed
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
  }, [speed, info, playbackError])

  // Still-frame preview when the system can't play the video
  useEffect(() => {
    if (!playbackError || !info) return
    let current = true
    const handle = setTimeout(() => {
      invoke('video_frame', { path: info.path, time, height: 540 })
        .then((frame) => { if (current) { setStillFrame(frame); setStillFailed(false) } })
        // Keep showing the previous frame rather than an endless spinner
        .catch((err) => {
          if (!current) return
          setStillFailed(true)
          say(`No preview at ${formatTimecode(time)}: ${explainError(err).detail.split('\n')[0]}`, 'error')
        })
    }, 120)
    return () => { current = false; clearTimeout(handle) }
  }, [playbackError, info, time])

  // ── Edits (with undo) ───────────────────────────────────────────────────
  const applyEdit = (next, message) => {
    if (keptDuration(next) < 0.05) {
      say('Nothing would be left of the video — select a smaller part to cut.', 'error')
      return
    }
    setHistory((h) => ({ past: [...h.past, segments], future: [] }))
    setSegments(next)
    setSelection(null)
    say(message)
  }

  const needSelection = () => {
    if (selection && selection.end - selection.start >= 0.05) return true
    say('Select a part first: move the playhead and press I (In) and O (Out), or Shift+drag on the timeline.', 'error')
    return false
  }

  const cutSelection = () => {
    if (!needSelection()) return
    applyEdit(cutRange(segments, selection.start, selection.end), `Cut ${formatTimecode(selection.end - selection.start)}`)
  }
  const trimToSelection = () => {
    if (!needSelection()) return
    applyEdit(trimTo(segments, selection.start, selection.end), 'Trimmed to the selection')
  }
  const undo = () => {
    if (history.past.length === 0) return say('Nothing to undo')
    setHistory((h) => ({ past: h.past.slice(0, -1), future: [segments, ...h.future] }))
    setSegments(history.past[history.past.length - 1])
    say('Undone')
  }
  const redo = () => {
    if (history.future.length === 0) return say('Nothing to redo')
    setHistory((h) => ({ past: [...h.past, segments], future: h.future.slice(1) }))
    setSegments(history.future[0])
    say('Redone')
  }
  const resetEdits = () => {
    if (!edited) return say('No edits to reset')
    applyEdit(fullVideo(duration), 'All edits removed')
  }
  const setIn = () => {
    if (duration - time < 0.05) return say('The In point must be before the end of the video', 'error')
    const end = selection && selection.end > time ? selection.end : duration
    setSelection({ start: time, end })
    say(`In point set at ${formatTimecode(time)}`)
  }
  const setOut = () => {
    const start = selection && selection.start < time ? selection.start : 0
    if (time - start < 0.05) return say('The Out point must be after the In point', 'error')
    setSelection({ start, end: time })
    say(`Out point set at ${formatTimecode(time)}`)
  }

  // ── Playback ────────────────────────────────────────────────────────────
  const seek = useCallback((t) => {
    const clamped = clamp(t, 0, duration)
    setTime(clamped)
    const v = videoRef.current
    if (v && !playbackError) v.currentTime = clamped
  }, [duration, playbackError])

  const togglePlay = () => {
    const v = videoRef.current
    if (playbackError) return say('Playback is unavailable on this system — see the message above the preview.', 'error')
    if (!v) return
    if (!v.paused) return v.pause()
    // Start from a kept part (or the selection when looping)
    let t = v.currentTime
    if (loopSelection && selection && (t < selection.start || t >= selection.end - 0.02)) t = selection.start
    const n = nextPlayable(segments, t >= duration - 0.02 ? 0 : t)
    v.currentTime = n ?? (segments[0]?.start || 0)
    v.play().catch((err) => say(`Could not play: ${err.message || err}`, 'error'))
  }

  // Skip removed parts and honour the loop while playing
  useEffect(() => {
    if (!playing) return
    let raf
    const tick = () => {
      const v = videoRef.current
      if (!v) return
      const t = v.currentTime
      if (loopSelection && selection && t >= selection.end) {
        v.currentTime = selection.start
      } else {
        const n = nextPlayable(segments, t)
        if (n === null) {
          v.pause()
          v.currentTime = segments[segments.length - 1]?.end ?? duration
        } else if (n > t + 0.01) {
          v.currentTime = n
        }
      }
      setTime(v.currentTime)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, segments, selection, loopSelection, duration])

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
    const title = newTitle(selection, time, duration)
    setTitles((list) => [...list, title])
    setFocusTitle(title.id)
    if (!selection) setSelection({ start: title.start, end: title.end })
    say(`Caption added ${formatTimecode(title.start)} – ${formatTimecode(title.end)} — type its text on the right`)
  }
  const updateTitle = (id, patch) => setTitles((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)))
  const removeTitle = (id) => {
    setTitles((list) => list.filter((t) => t.id !== id))
    say('Caption removed')
  }

  const toggleMute = () => {
    if (!info?.hasAudio) return say('This video has no sound')
    setMuted((m) => !m)
  }

  // ── Export ──────────────────────────────────────────────────────────────
  const ext = exportOpts.format
  const exportVideo = async () => {
    if (!info || exporting) return
    if (kept < 0.05) return say('Nothing is left to export', 'error')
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

    videoRef.current?.pause()
    setResult(null)
    setExporting({ progress: 0, output })
    try {
      const path = await invoke('export_video', {
        job: {
          input: info.path,
          output,
          segments,
          titles: titles.map(({ text, start, end, position, size }) => ({ text, start, end, position, size })),
          size: exportOpts.size,
          format: exportOpts.format,
          quality: exportOpts.quality,
          removeAudio: exportOpts.removeAudio,
        },
      })
      setExportedEdits(JSON.stringify({ segments, titles }))
      setResult({ type: 'success', message: `Exported ${formatTimecode(kept)} to ${baseName(path)}`, path })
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
    videoRef.current?.pause()
    try {
      await hideWindow('video-editor')
    } catch (err) {
      return say(`Could not close: ${explainError(err).detail}`, 'error')
    }
    if (discarded) {
      // Forget the edits so they don't come back next time
      setTitles([])
      setExportedEdits(null)
      loadId.current++
      setInfo(null)
      setSegments([])
      setHistory({ past: [], future: [] })
      setSelection(null)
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
    if (k === 'End') { handled(); return seek(duration) }
    if (k === 'i') return setIn()
    if (k === 'o') return setOut()
    if (k === 'Delete' || k === 'Backspace' || k === 'x') { handled(); return cutSelection() }
    if (k === 't') return trimToSelection()
    if (k === 'a') { handled(); return addTitle() }
    if (k === 'm') return toggleMute()
    if (k === '=' || k === '+') return zoomBy(2)
    if (k === '-') return zoomBy(0.5)
    if (k === '0') return setZoom(1)
    if (k === '>' || k === '<') return changeSpeed(k === '>' ? 1 : -1)
    if (k === 'Escape') {
      if (selection) return setSelection(null)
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

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="dark [color-scheme:dark] h-screen flex flex-col bg-background-dark text-slate-100 font-display overflow-hidden select-none">
      {/* Title bar */}
      <div data-tauri-drag-region className="flex items-center justify-between h-10 px-4 bg-black/40 border-b border-white/10 flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0" data-tauri-drag-region>
          <MaterialSymbol icon="movie_edit" className="text-primary text-lg" />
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
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => setPlaying(false)}
                  onTimeUpdate={(e) => !playing && setTime(e.currentTarget.currentTime)}
                  onError={(e) => setPlaybackError(playbackProblem(e.currentTarget, info))}
                />
              )}
              {vertical && (
                <div className="absolute pointer-events-none ring-1 ring-white/30" style={{ width: frameBox.width, height: frameBox.height }} title="The 9:16 frame of a vertical export" />
              )}
              <TitlePreview titles={titles} time={time} {...frameBox} frameW={frame.width} frameH={frame.height} />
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

            {/* Transport */}
            <div className="flex items-center gap-1">
              <IconButton icon="skip_previous" title="Start (Home)" onClick={() => seek(0)} />
              <IconButton icon="replay_5" title="Back 5 s (J)" onClick={() => step(-5)} />
              <IconButton icon="chevron_left" title="Previous frame (←) · Shift: 1 s" onClick={() => step(-1 / fps)} />
              <button
                type="button"
                onClick={togglePlay}
                disabled={!!playbackError}
                title={playbackError ? 'Playback unavailable on this system' : playing ? 'Pause (Space)' : 'Play (Space)'}
                className="size-10 rounded-full bg-primary hover:bg-primary/90 flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <MaterialSymbol icon={playing ? 'pause' : 'play_arrow'} className="text-2xl" />
              </button>
              <IconButton icon="chevron_right" title="Next frame (→) · Shift: 1 s" onClick={() => step(1 / fps)} />
              <IconButton icon="forward_5" title="Forward 5 s (L)" onClick={() => step(5)} />
              <IconButton icon="skip_next" title="End (End)" onClick={() => seek(duration)} />
              <span className="ml-3 font-mono text-sm tabular-nums">
                {formatTimecode(time)} <span className="text-slate-500">/ {formatTimecode(duration)}</span>
              </span>
              <div className="flex-1" />
              <label className="relative flex items-center" title="Playback speed (< / >) — the export is not affected">
                <select
                  value={speed}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                  disabled={!!playbackError}
                  className="h-8 appearance-none rounded-lg bg-transparent hover:bg-white/10 pl-2.5 pr-6 text-xs text-slate-300 outline-none focus:ring-2 focus:ring-primary/50 disabled:opacity-40"
                >
                  {SPEEDS.map((v) => <option key={v} value={v}>{v}×</option>)}
                </select>
                <MaterialSymbol icon="expand_more" className="absolute right-1 pointer-events-none text-slate-500 text-sm" />
              </label>
              <button
                type="button"
                onClick={() => setLoopSelection((l) => !l)}
                title="Loop the selection while playing"
                className={`flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-xs ${loopSelection ? 'bg-primary/30 text-white' : 'text-slate-400 hover:bg-white/10'}`}
              >
                <MaterialSymbol icon="repeat" className="text-base" /> Loop selection
              </button>
              <IconButton icon={muted ? 'volume_off' : 'volume_up'} title={muted ? 'Unmute (M)' : 'Mute (M)'} onClick={toggleMute} disabled={!info.hasAudio} />
            </div>

            <Timeline
              duration={duration}
              fps={fps}
              time={time}
              segments={segments}
              selection={selection}
              thumbs={thumbs}
              titles={titles}
              zoom={zoom}
              maxZoom={maxZoom}
              playing={playing}
              onZoomChange={setZoom}
              onSeek={seek}
              onSelectionChange={setSelection}
            />

            {/* Edit toolbar */}
            <div className="flex items-center gap-2 flex-wrap">
              <ToolButton icon="first_page" label="Set In" kbd="I" onClick={setIn} />
              <ToolButton icon="last_page" label="Set Out" kbd="O" onClick={setOut} />
              <span className="w-px h-6 bg-white/10 mx-1" />
              <ToolButton icon="content_cut" label="Cut" kbd="Del" onClick={cutSelection} disabled={!selection} />
              <ToolButton icon="crop" label="Trim" kbd="T" onClick={trimToSelection} disabled={!selection} />
              <span className="w-px h-6 bg-white/10 mx-1" />
              <ToolButton icon="undo" label="Undo" onClick={undo} disabled={history.past.length === 0} />
              <ToolButton icon="redo" label="Redo" onClick={redo} disabled={history.future.length === 0} />
              <ToolButton icon="restart_alt" label="Reset" onClick={resetEdits} disabled={!edited} />
              <span className="w-px h-6 bg-white/10 mx-1" />
              <ToolButton icon="title" label="Add text" kbd="A" onClick={addTitle} />
              <div className="flex-1" />
              <span className="text-xs text-slate-400">
                {selection
                  ? <>Selection <b className="text-slate-200">{formatTimecode(selectionLength)}</b> ({formatTimecode(selection.start)} – {formatTimecode(selection.end)})</>
                  : 'Shift+drag on the timeline, or use I / O, to select'}
              </span>
            </div>
          </div>

          {/* ── Side panel: details + export ── */}
          <aside className="w-72 flex-shrink-0 border-l border-white/10 bg-slate-900/60 p-4 flex flex-col gap-4 overflow-y-auto">
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-slate-400">Result</h3>
              <p className="text-2xl font-bold font-mono tabular-nums">{formatTimecode(kept)}</p>
              <p className="text-xs text-slate-400">
                {edited
                  ? `${segments.length} part${segments.length === 1 ? '' : 's'} kept · ${formatTimecode(duration - kept)} removed`
                  : 'No edits yet — the whole video'}
              </p>
            </section>

            <section className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <span className="text-slate-500">Resolution</span><span>{info.width}×{info.height}</span>
              <span className="text-slate-500">Frame rate</span><span>{Math.round(fps * 100) / 100} fps</span>
              <span className="text-slate-500">Codec</span><span className="uppercase">{info.videoCodec}{info.audioCodec ? ` / ${info.audioCodec}` : ''}</span>
              <span className="text-slate-500">Audio</span><span>{info.hasAudio ? 'Yes' : 'None'}</span>
              <span className="text-slate-500">File size</span><span>{formatBytesShort(info.sizeBytes)}</span>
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
                focusId={focusTitle}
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
                    className="w-full h-9 appearance-none rounded-lg bg-slate-800 border border-slate-700 pl-3 pr-8 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-primary/50"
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
                    className="w-full h-9 appearance-none rounded-lg bg-slate-800 border border-slate-700 pl-3 pr-8 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-primary/50"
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

              <div className={`flex items-center justify-between text-xs ${!info.hasAudio || exportOpts.format === 'gif' ? 'opacity-50' : ''}`}>
                <span className="text-slate-300">
                  Remove audio
                  {!info.hasAudio && <span className="block text-slate-500">This video has no audio</span>}
                  {info.hasAudio && exportOpts.format === 'gif' && <span className="block text-slate-500">GIFs never have sound</span>}
                </span>
                <Toggle
                  size="sm"
                  checked={exportOpts.removeAudio || exportOpts.format === 'gif' || !info.hasAudio}
                  disabled={!info.hasAudio || exportOpts.format === 'gif'}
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
                <li><b>I / O</b> set In/Out · <b>Del</b> cut · <b>T</b> trim</li>
                <li><b>Ctrl+Z / Ctrl+Y</b> undo/redo · <b>Ctrl+E</b> export</li>
                <li><b>+ / −</b> zoom timeline · <b>0</b> fit · <b>Ctrl+wheel</b> zoom</li>
                <li><b>&lt; / &gt;</b> playback speed · <b>M</b> mute</li>
                <li><b>Esc</b> clear selection / close</li>
              </ul>
            </details>
          </aside>
        </div>
      )}
    </div>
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

function ToolButton({ icon, label, kbd, onClick, disabled = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={kbd ? `${label} (${kbd})` : label}
      className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium text-slate-200 bg-white/5 hover:bg-white/10 disabled:opacity-35 disabled:cursor-not-allowed"
    >
      <MaterialSymbol icon={icon} className="text-base" />
      {label}
      {kbd && <kbd className="ml-0.5 px-1 rounded bg-black/40 text-[10px] text-slate-400 font-mono">{kbd}</kbd>}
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
    info: 'border-primary/50 text-blue-300',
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
