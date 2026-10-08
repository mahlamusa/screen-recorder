// Webcam background effects: blur, gradient, image or cut-out behind the
// person. A MediaPipe selfie-segmentation model (run locally in
// WebAssembly; see public/models/README.md) gives a per-pixel "person"
// confidence for each camera frame. The mask is softened at the edges and
// smoothed over time (so it doesn't flicker), then the person is drawn
// over the chosen background on a canvas.

export const BACKGROUND_MODES = [
  { id: 'off', label: 'Off', icon: 'videocam' },
  { id: 'blur', label: 'Blur', icon: 'blur_on' },
  { id: 'gradient', label: 'Gradient', icon: 'gradient' },
  { id: 'image', label: 'Image', icon: 'image' },
  { id: 'cutout', label: 'Cut-out', icon: 'person' },
]

export const GRADIENTS = [
  { id: 'ocean', name: 'Ocean', colors: ['#0f2027', '#2c5364'], angle: 135 },
  { id: 'sunset', name: 'Sunset', colors: ['#ff7e5f', '#feb47b'], angle: 135 },
  { id: 'violet', name: 'Violet', colors: ['#41295a', '#2f0743'], angle: 160 },
  { id: 'aurora', name: 'Aurora', colors: ['#00c9ff', '#92fe9d'], angle: 120 },
  { id: 'peach', name: 'Peach', colors: ['#ee9ca7', '#ffdde1'], angle: 180 },
  { id: 'slate', name: 'Slate', colors: ['#232526', '#414345'], angle: 180 },
]

export const DEFAULT_BACKGROUND = {
  mode: 'off',
  blur: 'light', // light | strong
  gradient: 'ocean', // a GRADIENTS id, or 'custom'
  customColors: ['#4f46e5', '#ec4899'],
  imagePath: null,
}

/** The two colours and angle of the chosen gradient. */
export function gradientFor(background) {
  if (background.gradient === 'custom') return { colors: background.customColors, angle: 135 }
  return GRADIENTS.find((g) => g.id === background.gradient) || GRADIENTS[0]
}

/** Start/end points of a CSS-style angled gradient across a w×h box. */
export function gradientLine(angle, w, h) {
  const rad = ((angle - 90) * Math.PI) / 180
  const half = (Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad))) / 2
  const dx = Math.cos(rad) * half
  const dy = Math.sin(rad) * half
  return [w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy]
}

/** Source rectangle that fills a dstW×dstH box (like object-fit: cover). */
export function coverRect(srcW, srcH, dstW, dstH) {
  const scale = Math.max(dstW / srcW, dstH / srcH)
  const w = dstW / scale
  const h = dstH / scale
  return { x: (srcW - w) / 2, y: (srcH - h) / 2, w, h }
}

/**
 * Person confidences (0–1) → mask alpha (0–255), in place in `alpha`.
 * A smooth ramp between `low` and `high` sharpens the edge without
 * stair-steps, and blending with the previous frame (`keep`) removes
 * flicker. `alpha` holds the previous frame's values on entry.
 */
export function updateMaskAlpha(confidences, alpha, { low = 0.25, high = 0.75, keep = 0.4 } = {}) {
  const span = high - low
  for (let i = 0; i < confidences.length; i++) {
    let t = (confidences[i] - low) / span
    t = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)
    alpha[i] = alpha[i] * keep + t * 255 * (1 - keep)
  }
  return alpha
}

// ── Model loading (once per window) ────────────────────────────────────────

let segmenterPromise = null

/** Load the segmentation model; rejects with a readable message. */
export function loadSegmenter() {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      if (typeof WebAssembly !== 'object') {
        throw new Error('This system’s web view has no WebAssembly support, which background effects need')
      }
      const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision')
      const fileset = await FilesetResolver.forVisionTasks('/mediapipe')
      return ImageSegmenter.createFromOptions(fileset, {
        // MediaPipe reads frames through WebGL. By default it makes its own
        // context on an OffscreenCanvas, which WebKitGTK doesn't provide, so
        // hand it a regular canvas.
        canvas: document.createElement('canvas'),
        baseOptions: { modelAssetPath: '/models/selfie_segmenter.tflite', delegate: 'CPU' },
        runningMode: 'VIDEO',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      })
    })().catch((err) => {
      segmenterPromise = null // allow a retry
      throw new Error(`Background effects could not start: ${err?.message || err}`)
    })
  }
  return segmenterPromise
}

// ── Compositing ────────────────────────────────────────────────────────────

const canvas = (w = 1, h = 1) => Object.assign(document.createElement('canvas'), { width: w, height: h })

/**
 * Draws camera frames with the chosen background onto `output`.
 * Call render(video) once per frame; set options with setBackground().
 */
export class BackgroundCompositor {
  constructor(output) {
    this.output = output
    this.background = DEFAULT_BACKGROUND
    this.image = null // HTMLImageElement for the image mode
    this.mask = canvas() // person mask (alpha), at the model's resolution
    this.alpha = null
    this.person = canvas() // the camera frame cut out by the mask
    this.small = canvas() // downscaled frame, for the blur
    this.lastTime = -1
    // On slow machines, segment only every Nth frame and reuse the mask in
    // between, so the camera stays smooth (the mask lags slightly instead)
    this.segmentMs = 0
    this.frame = 0
  }

  setBackground(background, image) {
    this.background = background
    this.image = image || null
  }

  /** Returns false when the frame couldn't be drawn yet (video not ready). */
  render(video, segmenter) {
    // A <video> (camera) or, for still pictures, an <img>
    const w = video.videoWidth || video.naturalWidth
    const h = video.videoHeight || video.naturalHeight
    if (!w || !h) return false
    const out = this.output
    if (out.width !== w || out.height !== h) Object.assign(out, { width: w, height: h })
    const ctx = out.getContext('2d')
    const mode = this.background.mode
    if (mode === 'off' || !segmenter) {
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(video, 0, 0, w, h)
      return true
    }

    this.frame++
    const every = this.segmentMs > 60 ? 3 : this.segmentMs > 30 ? 2 : 1
    if (this.alpha && this.frame % every !== 0) {
      this.composite(ctx, video, w, h, mode)
      return true
    }

    // Segment (timestamps must increase for VIDEO mode)
    const started = performance.now()
    const now = Math.max(started, this.lastTime + 1)
    this.lastTime = now
    const result = segmenter.segmentForVideo(video, now)
    const confidence = result.confidenceMasks?.[0]
    if (confidence) {
      const mw = confidence.width
      const mh = confidence.height
      if (this.mask.width !== mw || this.mask.height !== mh || !this.alpha) {
        Object.assign(this.mask, { width: mw, height: mh })
        this.alpha = new Float32Array(mw * mh)
        this.maskData = this.mask.getContext('2d').createImageData(mw, mh)
      }
      updateMaskAlpha(confidence.getAsFloat32Array(), this.alpha)
      const px = this.maskData.data
      for (let i = 0; i < this.alpha.length; i++) px[i * 4 + 3] = this.alpha[i]
      this.mask.getContext('2d').putImageData(this.maskData, 0, 0)
    }
    result.close?.()
    this.segmentMs = this.segmentMs * 0.8 + (performance.now() - started) * 0.2
    this.composite(ctx, video, w, h, mode)
    return true
  }

  /** Draw the background, then the person cut out by the current mask. */
  composite(ctx, video, w, h, mode) {
    // Person layer: the frame, kept only where the (smoothly upscaled) mask is
    if (this.person.width !== w || this.person.height !== h) Object.assign(this.person, { width: w, height: h })
    const pctx = this.person.getContext('2d')
    pctx.globalCompositeOperation = 'source-over'
    pctx.clearRect(0, 0, w, h)
    pctx.drawImage(video, 0, 0, w, h)
    pctx.globalCompositeOperation = 'destination-in'
    pctx.imageSmoothingEnabled = true
    pctx.imageSmoothingQuality = 'high'
    pctx.drawImage(this.mask, 0, 0, w, h)

    // Background
    ctx.clearRect(0, 0, w, h)
    if (mode === 'blur') {
      // Downscale then upscale with smoothing: a cheap, portable blur
      const factor = this.background.blur === 'strong' ? 24 : 12
      const sw = Math.max(2, Math.round(w / factor))
      const sh = Math.max(2, Math.round(h / factor))
      if (this.small.width !== sw || this.small.height !== sh) Object.assign(this.small, { width: sw, height: sh })
      const sctx = this.small.getContext('2d')
      sctx.imageSmoothingEnabled = true
      sctx.drawImage(video, 0, 0, sw, sh)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(this.small, 0, 0, w, h)
    } else if (mode === 'gradient') {
      const { colors, angle } = gradientFor(this.background)
      const g = ctx.createLinearGradient(...gradientLine(angle, w, h))
      g.addColorStop(0, colors[0])
      g.addColorStop(1, colors[1])
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    } else if (mode === 'image' && this.image?.naturalWidth) {
      const r = coverRect(this.image.naturalWidth, this.image.naturalHeight, w, h)
      ctx.drawImage(this.image, r.x, r.y, r.w, r.h, 0, 0, w, h)
    } else if (mode === 'image') {
      ctx.fillStyle = '#1e293b' // no image chosen yet
      ctx.fillRect(0, 0, w, h)
    }
    // cutout: leave the background transparent
    ctx.drawImage(this.person, 0, 0)
  }
}
