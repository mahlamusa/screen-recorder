import { useVideoEditorStore } from '../../store/videoEditorStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'

const TOOLS = [
  { id: 'cut',   icon: 'content_cut',   label: 'Cut',    title: 'Cut tool — click ✂ or press S to split clip at playhead' },
  { id: 'title', icon: 'title',         label: 'Title',  title: 'Title tool — press T to add a text overlay' },
]

export function EditorToolbar() {
  const {
    activeTool, setActiveTool,
    showExportDialog, setShowExportDialog,
    showAudioPicker, setShowAudioPicker,
    showMediaPicker, setShowMediaPicker,
    addTitleClip,
    splitClipAtPlayhead,
    snappingEnabled, toggleSnapping,
    history, historyIndex,
  } = useVideoEditorStore()

  const canUndo = historyIndex > 0
  const canRedo = historyIndex < history.length - 1

  const handleToolClick = (toolId) => {
    if (toolId === 'cut') {
      splitClipAtPlayhead()
    } else if (toolId === 'title') {
      setActiveTool('title')
      addTitleClip()
    } else {
      setActiveTool(toolId)
    }
  }

  return (
    <div className="h-11 flex items-center gap-1 px-3 border-b border-slate-800/60 bg-background-dark/80 flex-shrink-0">
      {/* Tool buttons */}
      <div className="flex items-center gap-0.5 mr-2">
        {TOOLS.map((tool) => (
          <button
            key={tool.id}
            onClick={() => handleToolClick(tool.id)}
            title={tool.title}
            className={`flex items-center gap-1.5 px-2.5 h-7 rounded text-xs font-medium transition-colors ${
              activeTool === tool.id
                ? 'bg-primary/20 text-primary border border-primary/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
            }`}
          >
            <MaterialSymbol icon={tool.icon} className="text-sm" />
            {tool.label}
          </button>
        ))}
      </div>

      <div className="w-px h-5 bg-slate-700/50 mx-1" />

      {/* Effects */}
      <button
        title="Transition Effects — right-click clip boundary on the timeline"
        className="flex items-center gap-1.5 px-2.5 h-7 rounded text-xs font-medium text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 transition-colors"
      >
        <MaterialSymbol icon="auto_awesome" className="text-sm" />
        Effects
      </button>

      {/* Audio picker */}
      <button
        onClick={() => setShowAudioPicker(!showAudioPicker)}
        title="Audio picker — add background music"
        className={`flex items-center gap-1.5 px-2.5 h-7 rounded text-xs font-medium transition-colors ${
          showAudioPicker
            ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
            : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
        }`}
      >
        <MaterialSymbol icon="music_note" className="text-sm" />
        Audio
      </button>

      {/* Media picker */}
      <button
        onClick={() => setShowMediaPicker(!showMediaPicker)}
        title="Media picker — add video clips"
        className={`flex items-center gap-1.5 px-2.5 h-7 rounded text-xs font-medium transition-colors ${
          showMediaPicker
            ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30'
            : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
        }`}
      >
        <MaterialSymbol icon="folder_open" className="text-sm" />
        Media
      </button>

      <div className="w-px h-5 bg-slate-700/50 mx-1" />

      {/* Snapping */}
      <button
        onClick={toggleSnapping}
        title={`Snapping ${snappingEnabled ? 'enabled' : 'disabled'} (Ctrl+Shift+S)`}
        className={`flex items-center gap-1.5 px-2.5 h-7 rounded text-xs font-medium transition-colors ${
          snappingEnabled
            ? 'bg-yellow-500/15 text-yellow-400'
            : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800/60'
        }`}
      >
        <MaterialSymbol icon="straighten" className="text-sm" />
        Snap
      </button>

      <div className="w-px h-5 bg-slate-700/50 mx-1" />

      {/* Undo / Redo (stubbed — history wired in future) */}
      <button
        disabled={!canUndo}
        title="Undo (Ctrl+Z)"
        className="size-7 flex items-center justify-center rounded text-slate-500 hover:text-slate-200 hover:bg-slate-800/60 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
      >
        <MaterialSymbol icon="undo" className="text-sm" />
      </button>
      <button
        disabled={!canRedo}
        title="Redo (Ctrl+Y)"
        className="size-7 flex items-center justify-center rounded text-slate-500 hover:text-slate-200 hover:bg-slate-800/60 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
      >
        <MaterialSymbol icon="redo" className="text-sm" />
      </button>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Export */}
      <button
        onClick={() => setShowExportDialog(true)}
        title="Export video (Ctrl+Shift+E)"
        className="flex items-center gap-1.5 px-3 h-7 rounded bg-primary hover:bg-primary/90 text-white text-xs font-semibold transition-colors shadow-lg shadow-primary/20"
      >
        <MaterialSymbol icon="save_alt" className="text-sm" />
        Export
      </button>
    </div>
  )
}
