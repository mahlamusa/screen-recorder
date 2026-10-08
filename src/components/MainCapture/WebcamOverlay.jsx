import { useState, useRef, useEffect } from 'react'
import { useAppStore } from '../../store/appStore'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { Toggle } from '../ui/Toggle'
import { webcamShapeClass, webcamBorder } from '../../utils/webcamStyle'
import { explainError } from '../../utils/errors'
import { useBackgroundEffect } from '../../hooks/useBackgroundEffect'
import { BackgroundPicker } from './BackgroundPicker'

export function WebcamOverlay() {
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const streamRef = useRef(null)
  const [cameraError, setCameraError] = useState(null)

  const {
    webcamEnabled,
    webcamShape,
    webcamPosition,
    webcamSize,
    webcamBorderColor,
    webcamBorderOpacity,
    setWebcamShape,
    setWebcamPosition,
    setWebcamSize,
    setWebcamBorderColor,
    setWebcamBorderOpacity,
    selectedVideoDevice,
    isRecording,
    toggleWebcamEnabled,
    webcamBackground,
  } = useAppStore()
  const effect = useBackgroundEffect(videoRef, canvasRef, webcamBackground, webcamEnabled && !isRecording && !cameraError)
  const showEffect = effect.status === 'on' 

  // Start/restart the preview whenever the enabled state or device changes.
  // The preview is released while recording so the on-screen webcam window
  // can open the camera.
  useEffect(() => {
    setCameraError(null)
    if (!webcamEnabled || isRecording) {
      if (videoRef.current) videoRef.current.srcObject = null
      return
    }

    let cancelled = false
    const constraints = {
      video: selectedVideoDevice && selectedVideoDevice !== 'default'
        ? { deviceId: { ideal: selectedVideoDevice } }
        : true,
    }

    navigator.mediaDevices.getUserMedia(constraints)
      .then((stream) => {
        if (cancelled || !videoRef.current) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current = stream
        videoRef.current.srcObject = stream
      })
      .catch((err) => {
        console.error('Error accessing webcam:', err)
        if (!cancelled) {
          setCameraError(explainError(err).detail.split('\n')[0])
        }
      })

    return () => {
      cancelled = true
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop())
        streamRef.current = null
      }
    }
  }, [webcamEnabled, selectedVideoDevice, isRecording])

  const shapes = [
    { id: 'square', icon: 'check_box_outline_blank' },
    { id: 'circle', icon: 'circle' },
    { id: 'rectangle', icon: 'rectangle' },
  ]

  const positions = [
    { id: 'tl', icon: 'north_west' },
    { id: 'tr', icon: 'north_east' },
    { id: 'bl', icon: 'south_west' },
    { id: 'br', icon: 'south_east' },
  ]

  const borderColors = [
    { color: '#110df2', name: 'Blue' },
    { color: '#10b981', name: 'Green' },
    { color: '#f43f5e', name: 'Red' },
    { color: '#ffffff', name: 'White' },
  ]

  const getPositionStyle = () => {
    const padding = 16
    const positions = {
      tl: { top: padding, left: padding },
      tr: { top: padding, right: padding },
      bl: { bottom: padding, left: padding },
      br: { bottom: padding, right: padding },
    }
    return positions[webcamPosition] || positions.br
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest">Webcam Overlay</h3>
        <Toggle
          size="sm"
          checked={webcamEnabled}
          onChange={toggleWebcamEnabled}
          title={webcamEnabled ? 'Webcam is shown in recordings — click to turn off' : 'Webcam is off — click to show it in recordings'}
        />
      </div>

      {/* Preview Container */}
      <div className="aspect-video glass-panel rounded-xl relative overflow-hidden bg-slate-900 group shadow-inner">
        <div className="absolute inset-0 flex items-center justify-center opacity-30">
          <span className="text-xs text-slate-500 uppercase tracking-widest">
            {webcamEnabled ? 'Preview Area' : 'Webcam off'}
          </span>
        </div>

        {/* Webcam Frame */}
        {webcamEnabled && (
          <div
            className={`absolute overflow-hidden shadow-lg ${webcamShapeClass(webcamShape)} ${webcamBackground.mode === 'cutout' && showEffect ? 'bg-[repeating-conic-gradient(#33415580_0_25%,transparent_0_50%)] bg-[length:12px_12px]' : 'bg-slate-800'}`}
            style={{
              ...getPositionStyle(),
              width: `${webcamSize}%`,
              aspectRatio: '4/3',
              border: webcamBorder(webcamBorderColor, webcamBorderOpacity),
            }}
          >
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className={`w-full h-full object-cover ${showEffect ? 'invisible' : ''}`}
            />
            <canvas ref={canvasRef} className={`absolute inset-0 w-full h-full object-cover ${showEffect ? '' : 'hidden'}`} />
            {(cameraError || isRecording) && (
              <div className="absolute inset-0 flex items-center justify-center p-2 text-center">
                <span className={`text-[10px] leading-tight ${cameraError ? 'text-red-400' : 'text-slate-400'}`}>
                  {cameraError || 'Camera in use by the recording'}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="grid grid-cols-2 gap-24">
        {/* Left Column */}
        <div className="space-y-4">
          {/* Shape Selection */}
          <div>
            <label className="text-xs font-medium text-slate-400 mb-2 block">Overlay Shape</label>
            <div className="flex gap-2">
              {shapes.map((shape) => (
                <button
                  key={shape.id}
                  onClick={() => setWebcamShape(shape.id)}
                  className={`flex-1 size-9 rounded-md border flex items-center justify-center transition-colors ${
                    webcamShape === shape.id
                      ? 'bg-primary border-accent/50 shadow-lg shadow-primary/20'
                      : 'bg-slate-200 border-slate-300 dark:bg-slate-800 dark:border-slate-700 hover:bg-primary/20'
                  }`}
                >
                  <MaterialSymbol
                    icon={shape.icon}
                    className={`text-sm ${webcamShape === shape.id ? 'text-white' : 'text-slate-400'}`}
                  />
                </button>
              ))}
            </div>
          </div>

          {/* Overlay Size */}
          <div>
            <div className="flex justify-between items-center mb-2">
              <label className="text-xs font-medium text-slate-400">Overlay Size</label>
              <span className="text-xs text-slate-500">{webcamSize}%</span>
            </div>
            <input
              type="range"
              min="5"
              max="50"
              value={webcamSize}
              onChange={(e) => setWebcamSize(Number(e.target.value))}
              className="w-full h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-accent"
            />
          </div>

          {/* Border Transparency */}
          <div>
            <div className="flex justify-between items-center mb-2">
              <label className="text-xs font-medium text-slate-400">Border Transparency</label>
              <span className="text-xs text-slate-500">{webcamBorderOpacity}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              value={webcamBorderOpacity}
              onChange={(e) => setWebcamBorderOpacity(Number(e.target.value))}
              className="w-full h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-accent"
            />
          </div>
        </div>

        {/* Right Column */}
        <div className="space-y-4">
          {/* Position Presets */}
          <div>
            <label className="text-xs font-medium text-slate-400 mb-2 block">Position Preset</label>
            <div className="grid grid-cols-2 gap-2">
              {positions.map((pos) => (
                <button
                  key={pos.id}
                  onClick={() => setWebcamPosition(pos.id)}
                  className={`size-9 rounded-md border flex items-center justify-center transition-colors ${
                    webcamPosition === pos.id
                      ? 'bg-primary border-accent/50 shadow-lg shadow-primary/20'
                      : 'bg-slate-200 border-slate-300 dark:bg-slate-800 dark:border-slate-700 hover:bg-primary/20'
                  }`}
                >
                  <MaterialSymbol
                    icon={pos.icon}
                    className={`text-sm ${webcamPosition === pos.id ? 'text-white' : 'text-slate-400'}`}
                  />
                </button>
              ))}
            </div>
          </div>

          {/* Border Color */}
          <div>
            <label className="text-xs font-medium text-slate-400 mb-2 block">Border Color</label>
            <div className="flex flex-wrap gap-2">
              {borderColors.map((bc) => (
                <button
                  key={bc.color}
                  onClick={() => setWebcamBorderColor(bc.color)}
                  className={`size-7 rounded-full border-2 ${
                    webcamBorderColor === bc.color ? 'border-white ring-2 ring-accent/20' : 'border-slate-700 hover:border-slate-500'
                  } shadow-sm transition-colors`}
                  style={{ backgroundColor: bc.color }}
                  title={bc.name}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      <BackgroundPicker status={effect.status} error={effect.error || effect.imageError} />
    </section>
  )
}
