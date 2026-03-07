import { useEffect, useCallback } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { MaterialSymbol } from './components/ui/MaterialSymbol'
import { EditorToolbar } from './components/VideoEditor/EditorToolbar'
import { PreviewWindow } from './components/VideoEditor/PreviewWindow'
import { PropertiesPanel } from './components/VideoEditor/PropertiesPanel'
import { Timeline } from './components/VideoEditor/Timeline'
import { ExportDialog } from './components/VideoEditor/ExportDialog'
import { useVideoEditorStore } from './store/videoEditorStore'

// ── Title bar for the editor window ──────────────────────────────────────────
function EditorTitleBar({ videoInfo, onClose }) {
  const handleMinimize = () => getCurrentWindow().minimize().catch(console.error)
  const handleMaximize = () => getCurrentWindow().toggleMaximize().catch(console.error)
  const handleClose    = onClose

  const title = videoInfo
    ? videoInfo.path.split('/').pop()
    : 'Video Editor'

  return (
    <div
      data-tauri-drag-region
      className="h-10 flex items-center justify-between px-3 bg-background-dark/95 border-b border-slate-800/60 select-none flex-shrink-0"
    >
      <div className="flex items-center gap-2" data-tauri-drag-region>
        <div className="size-5 rounded bg-primary flex items-center justify-center flex-shrink-0">
          <MaterialSymbol icon="movie_edit" className="text-xs text-white" />
        </div>
        <span className="text-sm font-semibold text-slate-300 truncate max-w-xs" data-tauri-drag-region>
          {title}
        </span>
      </div>

      <div className="flex items-center gap-0">
        <button
          onClick={handleMinimize}
          className="size-8 flex items-center justify-center hover:bg-slate-800/80 transition-colors text-slate-400 hover:text-slate-200"
          title="Minimize"
        >
          <MaterialSymbol icon="remove" className="text-base" />
        </button>
        <button
          onClick={handleMaximize}
          className="size-8 flex items-center justify-center hover:bg-slate-800/80 transition-colors text-slate-400 hover:text-slate-200"
          title="Maximize"
        >
          <MaterialSymbol icon="crop_square" className="text-base" />
        </button>
        <button
          onClick={handleClose}
          className="size-8 flex items-center justify-center hover:bg-red-500/20 transition-colors text-slate-400 hover:text-red-400"
          title="Close"
        >
          <MaterialSymbol icon="close" className="text-base" />
        </button>
      </div>
    </div>
  )
}

// ── Main VideoEditorWindow component ─────────────────────────────────────────
function VideoEditorWindow() {
  const {
    videoInfo,
    isPlaying,
    setIsPlaying,
    setPlayheadTime,
    addTitleClip,
    splitClipAtPlayhead,
    selectedClip,
    deleteClip,
    duplicateClip,
    toggleSnapping,
    setShowExportDialog,
    loadVideo,
  } = useVideoEditorStore()

  // ── Load video on mount ─────────────────────────────────────────────────────
  useEffect(() => {
    let unlisten

    // Try to get the video path immediately (race-free: path was stored before window opened)
    invoke('get_video_editor_path')
      .then((path) => { if (path) loadVideo(path) })
      .catch(console.error)

    // Also listen for the open event (handles cases where the window was
    // already visible when show_video_editor is called again)
    listen('video_editor_opened', (e) => {
      if (e.payload) loadVideo(e.payload)
    }).then((fn) => { unlisten = fn })

    return () => unlisten?.()
  }, [loadVideo])

  // ── Global keyboard shortcuts ───────────────────────────────────────────────
  const handleKeyDown = useCallback(
    (e) => {
      const tag = e.target.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

      switch (e.key) {
        case ' ':
          e.preventDefault()
          setIsPlaying(!isPlaying)
          break
        // Ctrl+Shift+S: toggle snapping — must be checked BEFORE the plain 's' split handler
        case 's':
        case 'S':
          if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
            e.preventDefault()
            toggleSnapping()
          } else if (!e.ctrlKey && !e.metaKey) {
            e.preventDefault()
            splitClipAtPlayhead()
          }
          break
        case 't':
        case 'T':
          if (!e.ctrlKey && !e.metaKey) {
            e.preventDefault()
            addTitleClip()
          }
          break
        case 'Delete':
        case 'Backspace':
          if (selectedClip) {
            e.preventDefault()
            deleteClip(selectedClip.trackType, selectedClip.clipId)
          }
          break
        case 'd':
        case 'D':
          if ((e.ctrlKey || e.metaKey) && selectedClip) {
            e.preventDefault()
            duplicateClip(selectedClip.trackType, selectedClip.clipId)
          }
          break
        case 'Home':
          e.preventDefault()
          setIsPlaying(false)
          setPlayheadTime(0)
          break
        case 'e':
        case 'E':
          if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
            e.preventDefault()
            setShowExportDialog(true)
          }
          break
        default:
          break
      }
    },
    [
      isPlaying, setIsPlaying, splitClipAtPlayhead, addTitleClip,
      selectedClip, deleteClip, duplicateClip, setPlayheadTime,
      setShowExportDialog, toggleSnapping,
    ]
  )

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  const handleClose = async () => {
    // Hide rather than close — closing destroys the window permanently.
    // Subsequent show_video_editor calls would fail because the window
    // defined in tauri.conf.json no longer exists at runtime.
    try {
      await invoke('hide_video_editor')
    } catch (_) {
      try { await getCurrentWindow().hide() } catch (_) {}
    }
  }

  return (
    <div
      className="h-screen flex flex-col bg-background-dark text-slate-100 overflow-hidden font-display"
    >
      {/* Title bar */}
      <EditorTitleBar videoInfo={videoInfo} onClose={handleClose} />

      {/* Editor toolbar */}
      <EditorToolbar />

      {/* Main split: Preview | Properties */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Preview — 60% */}
        <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
          <PreviewWindow />
        </div>

        {/* Properties — fixed 260px */}
        <div className="w-64 flex-shrink-0 min-h-0 overflow-hidden">
          <PropertiesPanel />
        </div>
      </div>

      {/* Timeline */}
      <Timeline />

      {/* Export dialog (modal overlay) */}
      <ExportDialog />
    </div>
  )
}

export default VideoEditorWindow
