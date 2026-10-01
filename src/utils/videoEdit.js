// Pure helpers for the video editor. An edit is a sorted list of kept
// segments [{ start, end }] in source-video seconds.

const EPS = 0.001

export const fullVideo = (duration) => [{ start: 0, end: duration }]

export const keptDuration = (segments) => segments.reduce((sum, s) => sum + (s.end - s.start), 0)

export const isUnedited = (segments, duration) =>
  segments.length === 1 && segments[0].start <= EPS && Math.abs(segments[0].end - duration) <= EPS

const normalise = (segments) =>
  segments.filter((s) => s.end - s.start > EPS).sort((a, b) => a.start - b.start)

/** Remove [start, end) from the kept segments ("cut"). */
export function cutRange(segments, start, end) {
  const out = []
  for (const s of segments) {
    if (end <= s.start || start >= s.end) {
      out.push({ ...s })
      continue
    }
    if (start > s.start) out.push({ start: s.start, end: start })
    if (end < s.end) out.push({ start: end, end: s.end })
  }
  return normalise(out)
}

/** Keep only what lies inside [start, end) ("trim to selection"). */
export function trimTo(segments, start, end) {
  return normalise(segments.map((s) => ({ start: Math.max(s.start, start), end: Math.min(s.end, end) })))
}

/** The kept segment containing t, or null. */
export const segmentAt = (segments, t) => segments.find((s) => t >= s.start - EPS && t < s.end - EPS) || null

/**
 * Where playback at source time t should be: t itself if it is kept, the
 * start of the next kept segment if t is in a removed part, or null when
 * nothing kept remains after t.
 */
export function nextPlayable(segments, t) {
  if (segmentAt(segments, t)) return t
  const next = segments.find((s) => s.start >= t - EPS)
  return next ? next.start : null
}

/** The removed ranges (complement of the kept segments). */
export function removedRanges(segments, duration) {
  const gaps = []
  let cursor = 0
  for (const s of segments) {
    if (s.start - cursor > EPS) gaps.push({ start: cursor, end: s.start })
    cursor = Math.max(cursor, s.end)
  }
  if (duration - cursor > EPS) gaps.push({ start: cursor, end: duration })
  return gaps
}

/** Snap a time to the nearest frame boundary. */
export const snapToFrame = (t, fps) => (fps > 0 ? Math.round(t * fps) / fps : t)

export const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi)

/** 83.456 → "01:23.45"; with hours when needed. */
export function formatTimecode(t) {
  const safe = Math.max(0, t || 0)
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = Math.floor(safe % 60)
  const cs = Math.floor((safe * 100) % 100)
  const pad = (n) => String(n).padStart(2, '0')
  return `${h ? `${h}:` : ''}${pad(m)}:${pad(s)}.${pad(cs)}`
}

export function formatBytesShort(bytes) {
  if (!bytes) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / 1024 ** i).toFixed(i ? 1 : 0)} ${units[i]}`
}

// ── Text overlays ─────────────────────────────────────────────────────────

export const TITLE_POSITIONS = ['top', 'center', 'bottom']
export const TITLE_SIZES = { small: 0.045, medium: 0.065, large: 0.09 } // × video height, as in the export

let titleIds = 0

/** A new caption over the selection, or the next 3 s from the playhead. */
export function newTitle(selection, time, duration) {
  const span = selection && selection.end - selection.start >= 0.05
    ? selection
    : { start: Math.min(time, Math.max(0, duration - 3)), end: Math.min(duration, Math.min(time, Math.max(0, duration - 3)) + 3) }
  return { id: ++titleIds, text: 'Your text', start: span.start, end: span.end, position: 'bottom', size: 'medium' }
}

/** Captions shown at source time `t`. */
export const titlesAt = (titles, t) => titles.filter((title) => t >= title.start && t < title.end && title.text.trim())

/** Fit a w×h picture inside a box; returns the shown size. */
export function fitInside(boxW, boxH, w, h) {
  if (!boxW || !boxH || !w || !h) return { width: 0, height: 0 }
  const scale = Math.min(boxW / w, boxH / h)
  return { width: w * scale, height: h * scale }
}

/**
 * Characters per caption line (drawtext never wraps, so captions are
 * wrapped to 90% of the frame width). Kept in step with caption_max_chars
 * in src-tauri/src/video.rs.
 */
export function captionMaxChars(frameW, frameH, size) {
  const glyph = 0.55 * frameH * (TITLE_SIZES[size] || TITLE_SIZES.medium)
  return Math.max(8, Math.floor((0.9 * frameW) / glyph))
}

/** Word-wrap like wrap_text in src-tauri/src/video.rs. */
export function wrapCaption(text, max) {
  const lines = []
  for (const paragraph of text.trim().split('\n')) {
    let line = ''
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      while (word.length > max) {
        if (line) { lines.push(line); line = '' }
        lines.push(word.slice(0, max))
        word = word.slice(max)
      }
      if (!word) continue
      if (line && line.length + 1 + word.length > max) { lines.push(line); line = '' }
      line = line ? `${line} ${word}` : word
    }
    lines.push(line)
  }
  return lines.join('\n')
}
