import { useState, useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { listen } from '@tauri-apps/api/event'
import { useVideoEditorStore, EXPORT_PRESETS } from '../../store/videoEditorStore'
import { useSettingsStore } from '../../store/settingsStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'

// Map preset key → container extension
const PRESET_EXT = {
  youtube_1080p_hd:   'mp4',
  youtube_1080p_60fps:'mp4',
  youtube_4k:         'mp4',
  youtube_shorts:     'mp4',
  web_shareable:      'mp4',
  lossless_archive:   'mkv',
}

export function ExportDialog() {
  const {
    videoPath,
    videoInfo,
    clips,
    showExportDialog,
    setShowExportDialog,
    exportPreset, setExportPreset,
    isExporting, setIsExporting,
    exportProgress, setExportProgress,
  } = useVideoEditorStore()

  // Read export defaults from Settings → Video Editor page
  const settingsDefaultPreset = useSettingsStore(
    (s) => s.settings?.storage?.defaultExportPreset || 'web_shareable'
  )
  const settingsOpenWhenDone = useSettingsStore(
    (s) => s.settings?.storage?.openExportedFile !== false
  )

  const activePreset = exportPreset || settingsDefaultPreset

  const [outputPath, setOutputPath] = useState(() => {
    if (!videoPath) return ''
    const base = videoPath.replace(/\.[^.]+$/, '')
    const ext = PRESET_EXT[settingsDefaultPreset] || 'mp4'
    return `${base}_export.${ext}`
  })
  const [openWhenDone, setOpenWhenDone] = useState(settingsOpenWhenDone)
  const [exportError, setExportError] = useState(null)
  const [exportDone, setExportDone] = useState(false)

  // Sync local openWhenDone if the settings value changes (e.g. loaded from disk)
  useEffect(() => { setOpenWhenDone(settingsOpenWhenDone) }, [settingsOpenWhenDone])

  const preset = EXPORT_PRESETS[activePreset] || EXPORT_PRESETS.web_shareable

  const handlePresetChange = (p) => {
    setExportPreset(p)
    if (videoPath) {
      const base = videoPath.replace(/\.[^.]+$/, '')
      setOutputPath(`${base}_export.${PRESET_EXT[p] || 'mp4'}`)
    }
  }

  const handleBrowse = async () => {
    try {
      const selected = await saveDialog({
        title: 'Save exported video',
        defaultPath: outputPath || undefined,
        filters: [
          { name: 'Video', extensions: ['mp4', 'mkv', 'webm'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      })
      if (selected) setOutputPath(selected)
    } catch (_) {}
  }

  // Build title_clips from the titles track for burn-in
  const buildTitleClips = () => {
    return clips.titles.map((tc) => {
      const alignX =
        tc.alignment === 'left'   ? '20' :
        tc.alignment === 'right'  ? 'w-text_w-20' :
        '(w-text_w)/2'
      const posY =
        tc.position === 'top'    ? '20' :
        tc.position === 'center' ? '(h-text_h)/2' :
        'h-text_h-30'
      return {
        text: tc.text,
        startTime: tc.startTime,
        endTime: tc.startTime + tc.duration,
        fontSize: tc.fontSize,
        fontColor: tc.fontColor,
        positionX: alignX,
        positionY: posY,
      }
    })
  }

  const handleExport = async () => {
    if (!videoPath || !outputPath) return
    setIsExporting(true)
    setExportProgress(0)
    setExportError(null)
    setExportDone(false)

    // Set up progress listener
    const unlistenProgress = await listen('export_progress', (e) => {
      setExportProgress(e.payload?.percent ?? 0)
    })
    const unlistenComplete = await listen('export_complete', () => {
      setExportDone(true)
      setIsExporting(false)
      setExportProgress(100)
      if (openWhenDone) {
        invoke('open_file', { path: outputPath }).catch(() => {})
      }
    })
    const unlistenFailed = await listen('export_failed', (e) => {
      setExportError(e.payload || 'Export failed')
      setIsExporting(false)
    })

    // Compute trim range from video clips
    const videoClip = clips.video[0]
    const startTime = videoClip ? videoClip.startTime : undefined
    const endTime   = videoClip ? videoClip.startTime + videoClip.duration : undefined

    try {
      await invoke('export_video', {
        config: {
          inputPath: videoPath,
          outputPath,
          videoCodec: preset.videoCodec,
          videoProfile: preset.videoProfile || '',
          videoBitrate: preset.videoBitrate || '',
          fps: preset.fps || null,
          audioCodec: preset.audioCodec,
          audioBitrate: preset.audioBitrate || '',
          scaleFilter: preset.scaleFilter || '',
          startTime: startTime ?? null,
          endTime: endTime ?? null,
          titleClips: buildTitleClips(),
        },
      })
    } catch (err) {
      setExportError(String(err))
      setIsExporting(false)
    } finally {
      unlistenProgress()
      unlistenComplete()
      unlistenFailed()
    }
  }

  if (!showExportDialog) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-[480px] bg-slate-900 border border-slate-700/60 rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800/60">
          <div className="flex items-center gap-2">
            <MaterialSymbol icon="save_alt" className="text-base text-primary" />
            <span className="text-sm font-semibold text-slate-200">Export Video</span>
          </div>
          <button
            onClick={() => !isExporting && setShowExportDialog(false)}
            disabled={isExporting}
            className="size-7 flex items-center justify-center rounded hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition-colors disabled:opacity-40"
          >
            <MaterialSymbol icon="close" className="text-sm" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Preset */}
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Export Preset</label>
            <select
              value={activePreset}
              onChange={(e) => handlePresetChange(e.target.value)}
              disabled={isExporting}
              className="w-full bg-slate-800 border border-slate-700/50 rounded-lg px-3 py-2 text-sm text-slate-300 focus:outline-none focus:ring-2 focus:ring-primary/50 disabled:opacity-60"
            >
              {Object.entries(EXPORT_PRESETS).map(([key, p]) => (
                <option key={key} value={key}>{p.label}</option>
              ))}
            </select>
          </div>

          {/* Preset summary */}
          <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-500">
            <div className="bg-slate-800/60 rounded px-2 py-1.5">
              <div className="text-slate-400 font-medium">Codec</div>
              <div className="font-mono truncate">{preset.videoCodec}</div>
            </div>
            <div className="bg-slate-800/60 rounded px-2 py-1.5">
              <div className="text-slate-400 font-medium">Resolution</div>
              <div className="font-mono">{preset.scaleFilter ? preset.scaleFilter.replace('scale=', '').replace(':', '×') : 'Source'}</div>
            </div>
            <div className="bg-slate-800/60 rounded px-2 py-1.5">
              <div className="text-slate-400 font-medium">Bitrate</div>
              <div className="font-mono">{preset.videoBitrate || 'Lossless'}</div>
            </div>
          </div>

          {/* Output path */}
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Output File</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={outputPath}
                onChange={(e) => setOutputPath(e.target.value)}
                disabled={isExporting}
                placeholder="Select output path…"
                className="flex-1 bg-slate-800 border border-slate-700/50 rounded-lg px-3 py-2 text-sm text-slate-300 focus:outline-none focus:ring-2 focus:ring-primary/50 disabled:opacity-60 truncate"
              />
              <button
                onClick={handleBrowse}
                disabled={isExporting}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700/50 text-slate-300 text-sm transition-colors disabled:opacity-60"
              >
                Browse
              </button>
            </div>
          </div>

          {/* Open when done */}
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={openWhenDone}
              onChange={(e) => setOpenWhenDone(e.target.checked)}
              disabled={isExporting}
              className="accent-primary"
            />
            <span className="text-xs text-slate-400">Open exported file when done</span>
          </label>

          {/* Progress */}
          {isExporting && (
            <div>
              <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                <span>Exporting…</span>
                <span>{Math.round(exportProgress)}%</span>
              </div>
              <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-300"
                  style={{ width: `${exportProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* Error */}
          {exportError && (
            <div className="bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2 text-xs text-red-400">
              {exportError}
            </div>
          )}

          {/* Done */}
          {exportDone && (
            <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2 text-xs text-emerald-400 flex items-center gap-2">
              <MaterialSymbol icon="check_circle" className="text-sm" />
              Export complete!
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex gap-2 px-5 pb-5">
          <button
            onClick={() => !isExporting && setShowExportDialog(false)}
            disabled={isExporting}
            className="flex-1 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium transition-colors disabled:opacity-60"
          >
            {exportDone ? 'Close' : 'Cancel'}
          </button>
          <button
            onClick={handleExport}
            disabled={isExporting || !videoPath || !outputPath || exportDone}
            className="flex-1 px-4 py-2.5 rounded-lg bg-primary hover:bg-primary/90 text-white text-sm font-semibold transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {isExporting ? (
              <>
                <span className="animate-spin size-4 border-2 border-white/30 border-t-white rounded-full" />
                Exporting…
              </>
            ) : (
              <>
                <MaterialSymbol icon="save_alt" className="text-sm" />
                Export
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
