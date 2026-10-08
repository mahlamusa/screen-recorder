import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { BackgroundCompositor, loadSegmenter } from '../utils/backgroundEffects'
import { explainErrorShort } from '../utils/errors'

/** Load a picture from disk (through the backend) as an <img>. */
async function loadImage(path) {
  const bytes = new Uint8Array(await invoke('read_image_file', { path }))
  const url = URL.createObjectURL(new Blob([bytes]))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } catch {
    throw new Error(`${path.split('/').pop()} is not an image the app can show (use PNG, JPEG or WebP)`)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Draw the camera in `videoRef` onto `canvasRef` with the chosen background
 * effect, once per frame, while `active`. Returns { status, error }:
 * status is 'off' | 'loading' | 'on'; error says what failed and how to fix it.
 */
export function useBackgroundEffect(videoRef, canvasRef, background, active) {
  const [status, setStatus] = useState('off')
  const [error, setError] = useState(null)
  const compositorRef = useRef(null)
  const segmenterRef = useRef(null)
  const imageRef = useRef(null)
  const effectOn = active && background.mode !== 'off'

  // The model loads the first time an effect is used
  useEffect(() => {
    if (!effectOn) { setStatus('off'); return }
    let current = true
    setError(null)
    if (segmenterRef.current) { setStatus('on'); return }
    setStatus('loading')
    loadSegmenter()
      .then((segmenter) => { if (current) { segmenterRef.current = segmenter; setStatus('on') } })
      .catch((err) => { if (current) { setStatus('off'); setError(`${err.message}. Restart the app; if it keeps failing, turn the background effect off.`) } })
    return () => { current = false }
  }, [effectOn])

  // The background picture
  useEffect(() => {
    imageRef.current = null
    if (!effectOn || background.mode !== 'image' || !background.imagePath) return
    let current = true
    loadImage(background.imagePath)
      .then((img) => { if (current) imageRef.current = img })
      .catch((err) => { if (current) setError(`Background image unavailable: ${explainErrorShort(err)}`) })
    return () => { current = false }
  }, [effectOn, background.mode, background.imagePath])

  // One composited frame per animation frame
  useEffect(() => {
    if (!effectOn || status !== 'on') return
    let raf
    let failed = false
    const tick = () => {
      const video = videoRef.current
      const out = canvasRef.current
      if (video && out && video.readyState >= 2 && !failed) {
        if (!compositorRef.current || compositorRef.current.output !== out) compositorRef.current = new BackgroundCompositor(out)
        compositorRef.current.setBackground(background, imageRef.current)
        try {
          compositorRef.current.render(video, segmenterRef.current)
        } catch (err) {
          failed = true
          setError(`The background effect stopped: ${err?.message || err}. Turn it off and on again.`)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [effectOn, status, background, videoRef, canvasRef])

  return { status: effectOn ? status : 'off', error }
}
