import { useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { invoke } from '@tauri-apps/api/core'
import { MaterialSymbol } from './components/ui/MaterialSymbol'

function WebcamOverlayWindow() {
  const videoRef = useRef(null)
  const [isDragging, setIsDragging] = useState(false)
  const [position, setPosition] = useState({ x: 100, y: 100 })
  const dragOffset = useRef({ x: 0, y: 0 })

  // Initialize webcam
  useEffect(() => {
    const initWebcam = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true })
        if (videoRef.current) {
          videoRef.current.srcObject = stream
        }
      } catch (err) {
        console.error('Error accessing webcam:', err)
      }
    }

    initWebcam()

    // Make window draggable
    const setupDrag = async () => {
      const currentWindow = getCurrentWindow()
      // Window is already set to decorations: false, so it should be draggable
    }

    setupDrag()
  }, [])

  const handleMouseDown = (e) => {
    if (e.target === videoRef.current) return // Don't drag when clicking video
    setIsDragging(true)
    dragOffset.current = {
      x: e.clientX - position.x,
      y: e.clientY - position.y
    }
  }

  useEffect(() => {
    const handleMouseMove = (e) => {
      if (!isDragging) return
      setPosition({
        x: e.clientX - dragOffset.current.x,
        y: e.clientY - dragOffset.current.y
      })
    }

    const handleMouseUp = () => {
      setIsDragging(false)
    }

    if (isDragging) {
      window.addEventListener('mousemove', handleMouseMove)
      window.addEventListener('mouseup', handleMouseUp)
    }

    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isDragging])

  const handleStopRecording = async () => {
    // Stop recording and show main window
    await invoke('stop_recording')
    await invoke('show_and_hide_overlay')
  }

  const handleShowMainWindow = async () => {
    await invoke('show_and_hide_overlay')
  }

  return (
    <div
      className="w-full h-screen bg-transparent cursor-move"
      onMouseDown={handleMouseDown}
      style={{ userSelect: 'none' }}
    >
      <div className="relative w-full h-full">
        {/* Controls Bar */}
        <div className="absolute top-0 left-0 right-0 bg-black/60 backdrop-blur-sm flex items-center justify-between px-3 py-2">
          <div className="flex items-center gap-2">
            <div className="size-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-white text-xs font-medium">REC</span>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={handleShowMainWindow}
              className="size-7 flex items-center justify-center rounded hover:bg-white/20 text-white transition-colors"
              title="Show Main Window"
            >
              <MaterialSymbol icon="open_in_full" className="text-sm" />
            </button>
            <button
              onClick={handleStopRecording}
              className="size-7 flex items-center justify-center rounded hover:bg-red-500/80 text-white transition-colors"
              title="Stop Recording"
            >
              <MaterialSymbol icon="stop" className="text-sm" />
            </button>
          </div>
        </div>

        {/* Webcam Video */}
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className="w-full h-full object-cover"
          style={{ pointerEvents: 'none' }}
        />
      </div>
    </div>
  )
}

export default WebcamOverlayWindow
