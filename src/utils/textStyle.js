// Styled text for the video editor's captions. A caption is drawn on a
// canvas, the same way for the preview and the export (the export burns in
// a PNG of it), so what you see is what you get. Animations are mirrored in
// src-tauri/src/video.rs (caption_filters) with ffmpeg expressions.

export const FONTS = {
  sans: { label: 'Sans', family: '"DejaVu Sans", "Noto Sans", Arial, sans-serif' },
  serif: { label: 'Serif', family: '"DejaVu Serif", "Noto Serif", Georgia, serif' },
  mono: { label: 'Mono', family: '"DejaVu Sans Mono", "Noto Sans Mono", monospace' },
  condensed: { label: 'Condensed', family: '"DejaVu Sans Condensed", "Liberation Sans Narrow", "Arial Narrow", sans-serif' },
}

export const ANIMATIONS = {
  none: 'None',
  fade: 'Fade',
  'slide-up': 'Slide up',
  'slide-down': 'Slide down',
  'slide-left': 'Slide left',
  'slide-right': 'Slide right',
  pop: 'Pop',
  reveal: 'Reveal',
}

/** Default look: white bold text on a dark box near the bottom. */
export const DEFAULT_STYLE = {
  x: 0.5, // centre of the caption, fractions of the frame
  y: 0.88,
  size: 0.065, // font size × frame height
  font: 'sans',
  bold: true,
  italic: false,
  align: 'center',
  fill: 'solid', // solid | gradient
  color: '#ffffff',
  color2: '#8f8dff', // gradient end
  angle: 90, // gradient direction, degrees (90 = left to right)
  outline: 0, // outline width × font size
  outlineColor: '#000000',
  shadow: 'none', // none | drop | glow
  shadowColor: '#000000',
  box: true,
  boxColor: '#000000',
  boxOpacity: 0.55,
  animIn: 'fade',
  animOut: 'fade',
  animDuration: 0.4,
}

/** One-click looks for the style panel (patches over the caption's style; they never move it). */
export const PRESETS = [
  { id: 'classic', label: 'Classic', style: { fill: 'solid', color: '#ffffff', outline: 0, shadow: 'none', box: true, boxColor: '#000000', boxOpacity: 0.55, font: 'sans', bold: true, italic: false } },
  { id: 'outline', label: 'Outline', style: { fill: 'solid', color: '#ffe14d', outline: 0.12, outlineColor: '#000000', shadow: 'none', box: false, font: 'sans', bold: true } },
  { id: 'gradient', label: 'Gradient', style: { fill: 'gradient', color: '#ffd166', color2: '#ef476f', angle: 90, outline: 0, shadow: 'drop', shadowColor: '#000000', box: false, bold: true } },
  { id: 'neon', label: 'Neon', style: { fill: 'solid', color: '#7df9ff', outline: 0, shadow: 'glow', shadowColor: '#00c8ff', box: false, bold: true, font: 'sans' } },
  { id: 'title', label: 'Title', style: { fill: 'gradient', color: '#ffffff', color2: '#b8b6ff', angle: 180, outline: 0.04, outlineColor: '#1b1a4a', shadow: 'drop', shadowColor: '#000000', box: false, font: 'serif', bold: true, size: 0.11 } },
  { id: 'lower', label: 'Lower third', style: { fill: 'solid', color: '#ffffff', outline: 0, shadow: 'none', box: true, boxColor: '#110df2', boxOpacity: 0.85, font: 'sans', bold: true, size: 0.05, align: 'left', animIn: 'slide-right', animOut: 'slide-right' } },
]

/** The caption's style with defaults filled in. */
export const styleOf = (title) => ({ ...DEFAULT_STYLE, ...title })

const clamp01 = (v) => Math.min(1, Math.max(0, v))
const easeOut = (p) => 1 - (1 - p) ** 3

/**
 * How an animated caption looks at timeline time t: { alpha, dx, dy, scale,
 * reveal } (dx/dy as fractions of the frame, reveal as the shown fraction of
 * the width, left to right). Mirrors caption_filters in video.rs.
 */
export function animationAt(title, t) {
  const s = styleOf(title)
  const len = title.end - title.start
  const d = Math.min(s.animDuration, len / 2)
  const state = { alpha: 1, dx: 0, dy: 0, scale: 1, reveal: 1 }
  const apply = (kind, p) => {
    if (kind === 'none' || p >= 1 || d <= 0) return
    const e = easeOut(p)
    // Slides move in from the side named (in), and back out the same way
    const shift = 1 - e
    switch (kind) {
      case 'fade': state.alpha *= p; break
      case 'slide-up': state.alpha *= p; state.dy += 0.08 * shift; break
      case 'slide-down': state.alpha *= p; state.dy -= 0.08 * shift; break
      case 'slide-left': state.alpha *= p; state.dx += 0.1 * shift; break
      case 'slide-right': state.alpha *= p; state.dx -= 0.1 * shift; break
      case 'pop': state.alpha *= p; state.scale *= 0.5 + 0.5 * e; break
      case 'reveal': state.reveal = Math.min(state.reveal, p); break
      default: break
    }
  }
  apply(s.animIn, d > 0 ? clamp01((t - title.start) / d) : 1)
  apply(s.animOut, d > 0 ? clamp01((title.end - t) / d) : 1)
  return state
}

/** CSS font for a caption at `px` pixels. */
export const fontOf = (s, px) => `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${px}px ${(FONTS[s.font] || FONTS.sans).family}`

/** Word-wrap text to `maxWidth` pixels with the context's font; keeps line breaks. */
export function wrapLines(ctx, text, maxWidth) {
  const lines = []
  for (const paragraph of text.trim().split('\n')) {
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line)
        line = word
      } else {
        line = next
      }
    }
    lines.push(line)
  }
  return lines
}

function hexToRgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
}

const canvasCache = { canvas: null }
const scratch = () => (canvasCache.canvas ||= document.createElement('canvas'))

/**
 * Draw a caption (without animation) for a frame of frameW×frameH pixels.
 * Returns { canvas, width, height } — a tightly cropped image whose centre
 * goes at (style.x × frameW, style.y × frameH) — or null for empty text.
 */
export function renderTitle(title, frameW, frameH) {
  const s = styleOf(title)
  if (!title.text?.trim() || !frameW || !frameH) return null
  const px = Math.max(4, Math.round(s.size * frameH))
  const measure = scratch().getContext('2d')
  measure.font = fontOf(s, px)
  const lines = wrapLines(measure, title.text, frameW * 0.9)
  const lineHeight = Math.round(px * 1.2)
  const textW = Math.ceil(Math.max(...lines.map((l) => measure.measureText(l).width), 1))
  const textH = lineHeight * lines.length
  const outline = Math.round(s.outline * px)
  const pad = s.box ? Math.round(px * 0.3) : 0
  const effect = s.shadow === 'glow' ? Math.round(px * 0.35) : s.shadow === 'drop' ? Math.round(px * 0.18) : 0
  const margin = Math.ceil(outline + effect + 2)
  const width = textW + 2 * (pad + margin)
  const height = textH + 2 * (pad + margin)

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')

  if (s.box) {
    ctx.fillStyle = hexToRgba(s.boxColor, s.boxOpacity)
    const r = Math.round(px * 0.18)
    ctx.beginPath()
    if (ctx.roundRect) ctx.roundRect(margin, margin, textW + 2 * pad, textH + 2 * pad, r)
    else ctx.rect(margin, margin, textW + 2 * pad, textH + 2 * pad)
    ctx.fill()
  }

  ctx.font = fontOf(s, px)
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.textAlign = s.align
  const left = margin + pad
  const x = s.align === 'left' ? left : s.align === 'right' ? left + textW : left + textW / 2
  const top = margin + pad

  // Fill: a colour or a gradient across the text block
  let fill = s.color
  if (s.fill === 'gradient') {
    const a = ((s.angle - 90) * Math.PI) / 180
    const cx = left + textW / 2
    const cy = top + textH / 2
    const dx = (Math.cos(a) * textW) / 2
    const dy = (Math.sin(a) * textH) / 2
    fill = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy)
    fill.addColorStop(0, s.color)
    fill.addColorStop(1, s.color2)
  }

  lines.forEach((line, i) => {
    const y = top + lineHeight * (i + 0.5)
    ctx.save()
    if (s.shadow === 'drop') {
      ctx.shadowColor = hexToRgba(s.shadowColor, 0.75)
      ctx.shadowBlur = px * 0.12
      ctx.shadowOffsetX = px * 0.06
      ctx.shadowOffsetY = px * 0.06
    } else if (s.shadow === 'glow') {
      ctx.shadowColor = s.shadowColor
      ctx.shadowBlur = px * 0.3
    }
    if (outline > 0) {
      ctx.strokeStyle = s.outlineColor
      ctx.lineWidth = outline * 2 // half of the stroke is under the fill
      ctx.strokeText(line, x, y)
      if (s.shadow !== 'glow') ctx.shadowColor = 'transparent' // shadow once, from the outline
    }
    ctx.fillStyle = fill
    ctx.fillText(line, x, y)
    // A second pass makes the glow stronger
    if (s.shadow === 'glow') ctx.fillText(line, x, y)
    ctx.restore()
  })
  return { canvas, width, height }
}

/**
 * Where a rendered caption's centre goes on the frame, in pixels: at its
 * position, moved in just enough to keep it inside the frame (so a caption
 * that grows, or sits near an edge, stays fully visible).
 */
export function titleCentre(title, frameW, frameH, rendered) {
  const s = styleOf(title)
  const keep = (c, size, frame) => (size >= frame ? frame / 2 : Math.min(Math.max(c, size / 2), frame - size / 2))
  return {
    x: keep(s.x * frameW, rendered?.width || 0, frameW),
    y: keep(s.y * frameH, rendered?.height || 0, frameH),
  }
}

/** renderTitle, kept in `cache` (a Map by caption id) until the caption or the size changes. */
function cachedRender(title, frameW, frameH, cache) {
  const key = JSON.stringify([title, Math.round(frameW), Math.round(frameH)])
  let entry = cache.get(title.id)
  if (!entry || entry.key !== key) {
    entry = { key, rendered: renderTitle(title, frameW, frameH) }
    cache.set(title.id, entry)
  }
  return entry.rendered
}

/**
 * Draw the captions shown at time t onto ctx (a frameW×frameH frame scaled
 * by `scale`). `cache` (a Map) keeps rendered captions between frames.
 * `still` (a caption id) is drawn fully, without its animation, even
 * outside its time — the caption being edited stays in view.
 */
export function drawTitles(ctx, titles, t, frameW, frameH, scale, cache, still = null) {
  for (const title of titles) {
    const isStill = title.id === still
    if ((!isStill && !(t >= title.start && t < title.end)) || !title.text?.trim()) continue
    const r = cachedRender(title, frameW * scale, frameH * scale, cache)
    if (!r) continue
    const a = isStill ? { alpha: 1, dx: 0, dy: 0, scale: 1, reveal: 1 } : animationAt(title, t)
    if (a.alpha <= 0 || a.reveal <= 0) continue
    const c = titleCentre(title, frameW * scale, frameH * scale, r)
    const w = r.width * a.scale
    const h = r.height * a.scale
    const x = c.x + a.dx * frameW * scale - w / 2
    const y = c.y + a.dy * frameH * scale - h / 2
    ctx.save()
    ctx.globalAlpha = a.alpha
    if (a.reveal < 1) {
      ctx.beginPath()
      ctx.rect(x, y, w * a.reveal, h)
      ctx.clip()
    }
    ctx.drawImage(r.canvas, x, y, w, h)
    ctx.restore()
  }
}

/**
 * Box of a caption, in CSS pixels, on a frame shown at `scale` and drawn
 * at `scale` × `dpr` (for dragging it in the preview).
 */
export function titleBox(title, frameW, frameH, scale, cache, dpr = 1) {
  const s = scale * dpr
  const r = cachedRender(title, frameW * s, frameH * s, cache)
  if (!r) return null
  const c = titleCentre(title, frameW * s, frameH * s, r)
  return { left: (c.x - r.width / 2) / dpr, top: (c.y - r.height / 2) / dpr, width: r.width / dpr, height: r.height / dpr }
}

/**
 * What the export gets for each caption: a PNG of it at the frame's size,
 * its centre in pixels, and its timing and animation.
 */
export function exportTitles(titles, frameW, frameH) {
  return titles.flatMap((title) => {
    const r = renderTitle(title, frameW, frameH)
    if (!r || title.end - title.start < 0.01) return []
    const s = styleOf(title)
    const c = titleCentre(title, frameW, frameH, r)
    return [{
      image: r.canvas.toDataURL('image/png'),
      start: title.start,
      end: title.end,
      x: Math.round(c.x),
      y: Math.round(c.y),
      animIn: s.animIn,
      animOut: s.animOut,
      animDuration: s.animDuration,
    }]
  })
}
