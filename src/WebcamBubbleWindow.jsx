import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useAppStore } from './store/appStore'
import { webcamShapeClass, webcamBorder } from './utils/webcamStyle'
import { notifyError } from './utils/notify'

// On-screen webcam shown during recordings. It sits inside the captured
// area, so ffmpeg records it along with the screen.
function WebcamBubbleWindow() {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const [style, setStyle] = useState(() => useAppStore.getState())
  const [error, setError] = useState(null)

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
  }

  const startStream = async () => {
    stopStream()
    setError(null)
    // Pick up the webcam settings chosen in the main window
    await useAppStore.persist.rehydrate()
    const app = useAppStore.getState()
    setStyle(app)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: app.selectedVideoDevice ? { deviceId: { ideal: app.selectedVideoDevice } } : true,
      })
      streamRef.current = stream
      if (videoRef.current) videoRef.current.srcObject = stream
    } catch (err) {
      setError('Camera unavailable')
      notifyError("The webcam couldn't be started — the recording continues without it", err)
    }
  }

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    const unlisteners = [
      listen('webcam_bubble_opened', startStream),
      listen('webcam_bubble_closed', stopStream),
    ]
    return () => {
      stopStream()
      unlisteners.forEach((p) => p.then((fn) => fn()).catch(() => {}))
    }
  }, [])

  return (
    <div
      data-tauri-drag-region
      className={`w-screen h-screen overflow-hidden bg-slate-900 ${webcamShapeClass(style.webcamShape)}`}
      style={{ border: webcamBorder(style.webcamBorderColor, style.webcamBorderOpacity), boxSizing: 'border-box' }}
    >
      <video ref={videoRef} autoPlay muted playsInline className="w-full h-full object-cover pointer-events-none" />
      {error && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-red-400">{error}</div>
      )}
    </div>
  )
}

export default WebcamBubbleWindow
