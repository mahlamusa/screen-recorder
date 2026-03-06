import { useEffect, useRef, useCallback } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { useVideoEditorStore } from '../../store/videoEditorStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'

function formatTime(seconds) {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  const ms = Math.floor((seconds % 1) * 10)
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${ms}`
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${ms}`
}

export function PreviewWindow() {
  const videoRef = useRef(null)
  const animFrameRef = useRef(null)

  const {
    videoPath,
    videoInfo,
    playheadTime,
    isPlaying,
    totalDuration,
    setPlayheadTime,
    setIsPlaying,
    clips,
  } = useVideoEditorStore()

  const videoSrc = videoPath ? convertFileSrc(videoPath) : null

  // Compute the effective in/out from video clips (trim applied)
  const videoClip = clips.video[0] || null
  const effectiveTrimIn  = videoClip ? videoClip.trimIn  : 0
  const effectiveTrimOut = videoClip ? videoClip.trimOut : totalDuration

  // Sync video currentTime → playhead (during playback)
  const syncPlayhead = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    const ct = video.currentTime - effectiveTrimIn
    setPlayheadTime(Math.max(0, ct))
    if (!video.paused && !video.ended) {
      animFrameRef.current = requestAnimationFrame(syncPlayhead)
    } else if (video.ended || video.currentTime >= effectiveTrimOut) {
      setIsPlaying(false)
    }
  }, [effectiveTrimIn, effectiveTrimOut, setPlayheadTime, setIsPlaying])

  // Sync playhead → video currentTime (when user scrubs the timeline)
  useEffect(() => {
    const video = videoRef.current
    if (!video || isPlaying) return
    const target = effectiveTrimIn + playheadTime
    if (Math.abs(video.currentTime - target) > 0.05) {
      video.currentTime = Math.min(target, effectiveTrimOut)
    }
  }, [playheadTime, isPlaying, effectiveTrimIn, effectiveTrimOut])

  // Play / pause
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (isPlaying) {
      video.currentTime = effectiveTrimIn + playheadTime
      video.play().catch(() => setIsPlaying(false))
      animFrameRef.current = requestAnimationFrame(syncPlayhead)
    } else {
      video.pause()
      cancelAnimationFrame(animFrameRef.current)
    }
    return () => cancelAnimationFrame(animFrameRef.current)
  }, [isPlaying]) // eslint-disable-line react-hooks/exhaustive-deps

  const handlePlayPause = () => setIsPlaying(!isPlaying)

  const handleStop = () => {
    setIsPlaying(false)
    setPlayheadTime(0)
    if (videoRef.current) videoRef.current.currentTime = effectiveTrimIn
  }

  const handleScrubChange = (e) => {
    const t = parseFloat(e.target.value)
    setPlayheadTime(t)
    if (videoRef.current) {
      videoRef.current.currentTime = effectiveTrimIn + t
    }
  }

  const handleFrameBack = () => {
    const fps = videoInfo?.fps || 30
    setPlayheadTime(Math.max(0, playheadTime - 1 / fps))
  }

  const handleFrameForward = () => {
    const fps = videoInfo?.fps || 30
    setPlayheadTime(Math.min(totalDuration, playheadTime + 1 / fps))
  }

  const handleJumpStart = () => {
    setIsPlaying(false)
    setPlayheadTime(0)
    if (videoRef.current) videoRef.current.currentTime = effectiveTrimIn
  }

  const handleJumpEnd = () => {
    setIsPlaying(false)
    setPlayheadTime(totalDuration)
    if (videoRef.current) videoRef.current.currentTime = effectiveTrimOut
  }

  const progress = totalDuration > 0 ? playheadTime / totalDuration : 0

  return (
    <div className="flex flex-col h-full bg-black/40 overflow-hidden">
      {/* Video area */}
      <div className="flex-1 relative flex items-center justify-center bg-black min-h-0">
        {videoSrc ? (
          <video
            ref={videoRef}
            src={videoSrc}
            className="max-w-full max-h-full object-contain"
            preload="auto"
            onEnded={() => { setIsPlaying(false); setPlayheadTime(totalDuration) }}
          />
        ) : (
          <div className="flex flex-col items-center gap-3 text-slate-600">
            <MaterialSymbol icon="movie" className="text-5xl" />
            <span className="text-sm">No video loaded</span>
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="flex-shrink-0 px-3 pb-3 pt-2 bg-slate-900/80 border-t border-slate-800/60">
        {/* Scrub bar */}
        <div className="relative mb-2 group">
          <div className="h-1.5 bg-slate-700 rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-none"
              style={{ width: `${progress * 100}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={totalDuration || 1}
            step={0.033}
            value={playheadTime}
            onChange={handleScrubChange}
            className="absolute inset-0 w-full opacity-0 cursor-pointer h-1.5"
          />
        </div>

        {/* Time display + transport buttons */}
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-slate-400 tabular-nums w-24">
            {formatTime(playheadTime)}
          </span>

          <div className="flex items-center gap-1 flex-1 justify-center">
            <button
              onClick={handleJumpStart}
              title="Jump to start (Home)"
              className="size-7 flex items-center justify-center rounded hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition-colors"
            >
              <MaterialSymbol icon="skip_previous" className="text-sm" />
            </button>
            <button
              onClick={handleFrameBack}
              title="Previous frame (←)"
              className="size-7 flex items-center justify-center rounded hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition-colors"
            >
              <MaterialSymbol icon="chevron_left" className="text-sm" />
            </button>
            <button
              onClick={handleStop}
              title="Stop (S)"
              className="size-8 flex items-center justify-center rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition-colors"
            >
              <MaterialSymbol icon="stop" className="text-base" />
            </button>
            <button
              onClick={handlePlayPause}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              className="size-9 flex items-center justify-center rounded-full bg-primary hover:bg-primary/90 text-white transition-colors shadow-md shadow-primary/30"
            >
              <MaterialSymbol icon={isPlaying ? 'pause' : 'play_arrow'} className="text-lg" />
            </button>
            <button
              onClick={handleFrameForward}
              title="Next frame (→)"
              className="size-7 flex items-center justify-center rounded hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition-colors"
            >
              <MaterialSymbol icon="chevron_right" className="text-sm" />
            </button>
            <button
              onClick={handleJumpEnd}
              title="Jump to end (End)"
              className="size-7 flex items-center justify-center rounded hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition-colors"
            >
              <MaterialSymbol icon="skip_next" className="text-sm" />
            </button>
          </div>

          <span className="text-[11px] font-mono text-slate-500 tabular-nums w-24 text-right">
            {formatTime(totalDuration)}
          </span>
        </div>
      </div>
    </div>
  )
}
