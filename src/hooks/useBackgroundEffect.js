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
 * effect, once per frame, while `active`. Returns { status, error, imageError }:
 * - status: 'off' | 'loading' | 'on' — 'on' only once a frame of this
 *   session has been drawn (so the canvas never shows an old picture), and
 *   'off' again if drawing fails;
 * - error: why the effect isn't working (loading or drawing failed);
 * - imageError: the background picture couldn't be loaded (the effect
 *   keeps working over a plain background).
 * The model starts loading as soon as an effect is chosen, not only when
 * the camera starts, so it is ready sooner.
 */
export function useBackgroundEffect(videoRef, canvasRef, background, active) {
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(null)
  const [drawError, setDrawError] = useState(null)
  const [imageError, setImageError] = useState(null)
  const [drawn, setDrawn] = useState(false)
  const compositorRef = useRef(null)
  const segmenterRef = useRef(null)
  const imageRef = useRef(null)
  const wanted = background.mode !== 'off'
  const effectOn = active && wanted

  // The model loads as soon as an effect is chosen (once per window). A
  // failed load is tried again when the camera next starts.
  useEffect(() => {
    if (!wanted || segmenterRef.current) return
    let current = true
    setLoadError(null)
    loadSegmenter()
      .then((segmenter) => { if (current) { segmenterRef.current = segmenter; setLoaded(true) } })
      .catch((err) => { if (current) setLoadError(`${err.message}. Restart the app; if it keeps failing, turn the background effect off.`) })
    return () => { current = false }
  }, [wanted, active])

  // The background picture
  useEffect(() => {
    imageRef.current = null
    setImageError(null)
    if (!wanted || background.mode !== 'image' || !background.imagePath) return
    let current = true
    loadImage(background.imagePath)
      .then((img) => { if (current) imageRef.current = img })
      .catch((err) => { if (current) setImageError(`Background image unavailable: ${explainErrorShort(err)}`) })
    return () => { current = false }
  }, [wanted, background.mode, background.imagePath])

  // A new session (camera started or stopped) starts undrawn
  useEffect(() => {
    setDrawn(false)
  }, [effectOn, loaded])

  // One composited frame per animation frame; a change of settings retries
  // after a drawing error
  useEffect(() => {
    setDrawError(null)
    if (!effectOn || !loaded) return
    let raf
    let first = true
    const tick = () => {
      const video = videoRef.current
      const out = canvasRef.current
      if (video && out && video.readyState >= 2) {
        if (!compositorRef.current || compositorRef.current.output !== out) compositorRef.current = new BackgroundCompositor(out)
        compositorRef.current.setBackground(background, imageRef.current)
        try {
          compositorRef.current.render(video, segmenterRef.current)
        } catch (err) {
          setDrawError(`The background effect stopped: ${err?.message || err}. Turn it off and on again.`)
          return // stop drawing; status goes back to 'off'
        }
        if (first) { first = false; setDrawn(true) }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [effectOn, loaded, background, videoRef, canvasRef])

  let status = 'off'
  if (effectOn && !loadError && !drawError) status = loaded && drawn ? 'on' : 'loading'
  return { status, error: wanted ? loadError || drawError : null, imageError: wanted ? imageError : null }
}
