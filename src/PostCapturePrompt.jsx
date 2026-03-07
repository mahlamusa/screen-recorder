import { useState, useRef, useCallback, useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { MaterialSymbol } from './components/ui/MaterialSymbol'
import { useSettingsStore } from './store/settingsStore'

export function PostCapturePrompt({ outputPath, elapsed, onDismiss }) {
  // Read the configurable timeout from settings; 0 means "Never" (no auto-dismiss)
  const postCaptureDismiss = useSettingsStore(
    (s) => s.settings?.recording?.postCaptureDismiss ?? 30
  )

  const [countdown, setCountdown] = useState(() => postCaptureDismiss || 30)
  const [copyDone, setCopyDone] = useState(false)

  // Ref-based dismissed guard so the interval callback always reads the latest
  // value without re-registering the interval on every dismiss state change.
  const hasCalledDismiss = useRef(false)

  const handleDismiss = useCallback(() => {
    if (hasCalledDismiss.current) return
    hasCalledDismiss.current = true
    onDismiss()
  }, [onDismiss])

  useEffect(() => {
    // postCaptureDismiss === 0 means "Never" — skip auto-dismiss
    if (!postCaptureDismiss) return

    setCountdown(postCaptureDismiss)

    const interval = setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) {
          clearInterval(interval)
          handleDismiss()
          return 0
        }
        return c - 1
      })
    }, 1000)
    return () => clearInterval(interval)
  }, [postCaptureDismiss, handleDismiss])

  const formatTime = (s) => {
    const m = Math.floor(s / 60)
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  }

  const handlePlay = async () => {
    try { await invoke('open_file', { path: outputPath }) } catch (err) {
      console.error('Failed to open file:', err)
    }
    handleDismiss()
  }

  const handleOpenInEditor = async () => {
    try {
      await invoke('show_video_editor', { videoPath: outputPath })
    } catch (err) {
      console.error('Failed to open editor:', err)
    }
    handleDismiss()
  }

  const handleCopyPath = async () => {
    try {
      await invoke('copy_text_to_clipboard', { text: outputPath })
      setCopyDone(true)
      setTimeout(() => setCopyDone(false), 2000)
    } catch (err) {
      console.error('Failed to copy path:', err)
    }
  }

  const handleSaveAs = async () => {
    try {
      const dest = await saveDialog({
        title: 'Save recording as…',
        defaultPath: outputPath,
        filters: [
          { name: 'Video', extensions: ['mkv', 'mp4', 'webm'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      })
      if (dest && dest !== outputPath) {
        await invoke('export_video', {
          config: {
            inputPath: outputPath,
            outputPath: dest,
            videoCodec: 'copy',
            videoProfile: '',
            videoBitrate: '',
            fps: null,
            audioCodec: 'copy',
            audioBitrate: '',
            scaleFilter: '',
            startTime: null,
            endTime: null,
            titleClips: [],
          },
        })
      }
    } catch (err) {
      console.error('Save As failed:', err)
    }
    handleDismiss()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center pb-6 pointer-events-none">
      <div className="pointer-events-auto bg-slate-900/98 backdrop-blur-md border border-slate-700/60 rounded-2xl shadow-2xl p-4 w-[400px] animate-in slide-in-from-bottom-4 duration-300">
        {/* Header */}
        <div className="flex items-center gap-3 mb-3">
          <div className="size-8 rounded-full bg-emerald-500/20 flex items-center justify-center flex-shrink-0">
            <MaterialSymbol icon="check_circle" className="text-sm text-emerald-400" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-slate-200">Recording saved</div>
            <div className="text-xs text-slate-500 font-mono">{formatTime(elapsed)}</div>
          </div>
          {postCaptureDismiss > 0 && (
            <div className="text-[10px] text-slate-600 tabular-nums">{countdown}s</div>
          )}
          <button
            onClick={handleDismiss}
            className="size-6 flex items-center justify-center rounded hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition-colors"
          >
            <MaterialSymbol icon="close" className="text-xs" />
          </button>
        </div>

        {/* File name */}
        <div className="text-[11px] text-slate-500 truncate mb-3 px-1" title={outputPath}>
          {outputPath.split('/').pop()}
        </div>

        {/* Primary actions */}
        <div className="flex gap-2 mb-2">
          <button
            onClick={handlePlay}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors"
          >
            <MaterialSymbol icon="play_arrow" className="text-sm" />
            Play
          </button>
          <button
            onClick={handleOpenInEditor}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-primary hover:bg-primary/90 text-white text-xs font-semibold transition-colors shadow-md shadow-primary/20"
          >
            <MaterialSymbol icon="movie_edit" className="text-sm" />
            Open in Editor
          </button>
        </div>

        {/* Secondary actions */}
        <div className="flex gap-2">
          <button
            onClick={handleCopyPath}
            className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-slate-400 text-[11px] transition-colors"
          >
            <MaterialSymbol icon={copyDone ? 'check' : 'content_copy'} className="text-xs" />
            {copyDone ? 'Copied!' : 'Copy path'}
          </button>
          <button
            onClick={handleSaveAs}
            className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-slate-400 text-[11px] transition-colors"
          >
            <MaterialSymbol icon="save" className="text-xs" />
            Save As…
          </button>
        </div>
      </div>
    </div>
  )
}
