import { useEffect, useRef, useState } from 'react'
import { useTauriEvent } from './hooks/useTauriEvent'
import { hideWindow } from './utils/windows'
import { useAppStore } from './store/appStore'
import { webcamShapeClass, webcamBorder } from './utils/webcamStyle'
import { notifyError, warnAboutError } from './utils/notify'
import { useBackgroundEffect } from './hooks/useBackgroundEffect'

// On-screen webcam shown during recordings. It sits inside the captured
// area, so ffmpeg records it along with the screen.
function WebcamBubbleWindow() {
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const streamRef = useRef(null)
  const [live, setLive] = useState(false)
  // Bumped on every open/close so a camera request that resolves after the
  // bubble was closed (or reopened) is discarded instead of left running
  const generationRef = useRef(0)
  const [style, setStyle] = useState(() => useAppStore.getState())

  const stopStream = () => {
    generationRef.current += 1
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setLive(false)
  }

  const startStream = async () => {
    stopStream()
    const generation = generationRef.current
    // Pick up the webcam settings chosen in the main window
    await useAppStore.persist.rehydrate()
    const app = useAppStore.getState()
    setStyle(app)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: app.selectedVideoDevice ? { deviceId: { ideal: app.selectedVideoDevice } } : true,
      })
      if (generation !== generationRef.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      streamRef.current = stream
      if (videoRef.current) videoRef.current.srcObject = stream
      setLive(true)
    } catch (err) {
      if (generation !== generationRef.current) return
      // Hide rather than record an error box into the video
      hideWindow('webcam-bubble').catch(() => {})
      notifyError("The webcam couldn't be started — the recording continues without it", err)
    }
  }

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    return stopStream
  }, [])

  const background = style.webcamBackground || { mode: 'off' }
  const effect = useBackgroundEffect(videoRef, canvasRef, background, live)
  const showEffect = effect.status === 'on'
  const cutout = showEffect && background.mode === 'cutout'
  // A failing effect must not spoil the recording: show the plain camera and say why
  useEffect(() => {
    if (effect.error) warnAboutError('The webcam background effect is off for this recording', effect.error)
  }, [effect.error])

  useTauriEvent('webcam_bubble_opened', startStream)
  useTauriEvent('window_hidden', (label) => { if (label === 'webcam-bubble') stopStream() })

  return (
    <div
      data-tauri-drag-region
      className={`relative w-screen h-screen overflow-hidden ${cutout ? '' : 'bg-slate-900'} ${webcamShapeClass(style.webcamShape)}`}
      // Cut-out: no frame or background, so only the person shows over the screen
      style={{ border: cutout ? 'none' : webcamBorder(style.webcamBorderColor, style.webcamBorderOpacity), boxSizing: 'border-box' }}
    >
      <video ref={videoRef} autoPlay muted playsInline className={`w-full h-full object-cover pointer-events-none ${showEffect ? 'invisible' : ''}`} />
      <canvas ref={canvasRef} className={`absolute inset-0 w-full h-full object-cover pointer-events-none ${showEffect ? '' : 'hidden'}`} />
    </div>
  )
}

export default WebcamBubbleWindow
