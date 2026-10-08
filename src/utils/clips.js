// Clip timeline for the video editor. A clip is a range of the source video
// placed on the timeline: { id, start, end } in source seconds and `at`, its
// position on the timeline. Clips are kept sorted by `at` and never
// overlap; the space between them is a gap (exported as black and silence).
// Every function here is pure and returns new clips.

const EPS = 0.001
export const MIN_CLIP = 0.05 // shortest clip, seconds

let nextId = 1
const newId = () => nextId++

export const clipLength = (c) => c.end - c.start
export const clipEnd = (c) => c.at + clipLength(c)
const sorted = (clips) => [...clips].sort((a, b) => a.at - b.at)

/** The whole video as one clip. */
export const initialClips = (duration) => [{ id: newId(), start: 0, end: duration, at: 0 }]

/** Where the timeline content ends. */
export const timelineEnd = (clips) => clips.reduce((end, c) => Math.max(end, clipEnd(c)), 0)

/** Total length of the clips (without gaps). */
export const contentLength = (clips) => clips.reduce((sum, c) => sum + clipLength(c), 0)

/** The empty stretches before and between clips. */
export function gaps(clips) {
  const out = []
  let cursor = 0
  for (const c of sorted(clips)) {
    if (c.at - cursor > EPS) out.push({ start: cursor, end: c.at })
    cursor = Math.max(cursor, clipEnd(c))
  }
  return out
}

/** True when the timeline is the untouched source video. */
export const isUnedited = (clips, duration) =>
  clips.length === 1 && clips[0].at <= EPS && clips[0].start <= EPS && Math.abs(clips[0].end - duration) <= EPS

/**
 * What is at timeline time t: { clip, source } inside a clip, or
 * { gap: true, next } (the next clip, if any) in empty space.
 */
export function locate(clips, t) {
  const list = sorted(clips)
  const clip = list.find((c) => t >= c.at - EPS && t < clipEnd(c) - EPS)
  if (clip) return { clip, source: clip.start + Math.max(0, t - clip.at) }
  return { gap: true, next: list.find((c) => c.at > t - EPS) || null }
}

/**
 * Where the source range [start, end) appears on the timeline: one range
 * per clip showing part of it, merged where they touch. Mirrors
 * output_ranges in src-tauri/src/video.rs (used for captions).
 */
export function timelineRanges(clips, start, end) {
  const out = []
  for (const c of sorted(clips)) {
    const a = Math.max(start, c.start)
    const b = Math.min(end, c.end)
    if (b - a <= EPS) continue
    const range = { start: c.at + a - c.start, end: c.at + b - c.start }
    const last = out[out.length - 1]
    if (last && Math.abs(range.start - last.end) < EPS) last.end = range.end
    else out.push(range)
  }
  return out
}

/** Pack the clips to the left, keeping their order (no gaps). */
export function closeGaps(clips) {
  let cursor = 0
  return sorted(clips).map((c) => {
    const placed = { ...c, at: cursor }
    cursor += clipLength(c)
    return placed
  })
}

/** Split the clip under timeline time t in two. Unchanged if t is in a gap or at an edge. */
export function splitAt(clips, t) {
  const hit = locate(clips, t)
  if (!hit.clip || hit.source - hit.clip.start < MIN_CLIP || hit.clip.end - hit.source < MIN_CLIP) return clips
  const { clip, source } = hit
  return sorted(clips.flatMap((c) =>
    c.id === clip.id
      ? [{ ...c, end: source }, { id: newId(), start: source, end: c.end, at: c.at + source - c.start }]
      : [c]))
}

/** Remove what lies in timeline range [t0, t1) (leaves a gap). */
export function removeRange(clips, t0, t1) {
  const cut = splitAt(splitAt(clips, t0), t1)
  return cut.filter((c) => !(c.at >= t0 - EPS && clipEnd(c) <= t1 + EPS))
}

/** Keep only what lies in timeline range [t0, t1). */
export function keepRange(clips, t0, t1) {
  const cut = splitAt(splitAt(clips, t0), t1)
  return cut.filter((c) => c.at >= t0 - EPS && clipEnd(c) <= t1 + EPS)
}

export const deleteClip = (clips, id) => clips.filter((c) => c.id !== id)

/**
 * Trim a clip's start or end edge to timeline time t. The far edge stays
 * where it is (trimming the start leaves a gap before the clip). Limited by
 * the source video (0…duration), the neighbouring clips and MIN_CLIP.
 */
export function trimClip(clips, id, edge, t, duration) {
  const list = sorted(clips)
  const i = list.findIndex((c) => c.id === id)
  if (i < 0) return clips
  const c = list[i]
  const prevEnd = i > 0 ? clipEnd(list[i - 1]) : 0
  const nextAt = i < list.length - 1 ? list[i + 1].at : Infinity
  let updated
  if (edge === 'start') {
    const lo = Math.max(prevEnd, c.at - c.start) // can't reach before the source starts
    const hi = clipEnd(c) - MIN_CLIP
    const at = Math.min(Math.max(t, lo), hi)
    updated = { ...c, at, start: c.start + (at - c.at) }
  } else {
    const lo = c.at + MIN_CLIP
    const hi = Math.min(nextAt, c.at + (duration - c.start))
    const end = Math.min(Math.max(t, lo), hi)
    updated = { ...c, end: c.start + (end - c.at) }
  }
  return list.map((x) => (x.id === id ? updated : x))
}

/**
 * Where a clip dragged to timeline position `at` lands. If it fits there
 * (no overlap), it is simply placed. Otherwise it is inserted before the
 * first clip whose middle lies right of the drop point, and later clips
 * move right to make room.
 * Returns { clips, mode: 'place' | 'insert', at } (the clip's final position).
 */
export function moveClip(clips, id, at) {
  const moving = clips.find((c) => c.id === id)
  if (!moving) return { clips, mode: 'place', at }
  const len = clipLength(moving)
  const others = sorted(clips.filter((c) => c.id !== id))
  const want = Math.max(0, at)
  const overlaps = others.some((c) => want < clipEnd(c) - EPS && want + len > c.at + EPS)
  if (!overlaps) {
    return { clips: sorted([...others, { ...moving, at: want }]), mode: 'place', at: want }
  }
  // Insert before the first clip whose middle is right of where the dropped
  // clip starts (its leading edge, where the user aimed)
  let index = others.findIndex((c) => c.at + clipLength(c) / 2 > want)
  if (index < 0) index = others.length
  const prevEnd = index > 0 ? clipEnd(others[index - 1]) : 0
  const placedAt = Math.max(prevEnd, Math.min(want, index < others.length ? others[index].at : want))
  const push = index < others.length ? Math.max(0, placedAt + len - others[index].at) : 0
  const result = others.map((c, k) => (k >= index ? { ...c, at: c.at + push } : c))
  return { clips: sorted([...result, { ...moving, at: placedAt }]), mode: 'insert', at: placedAt }
}

/** Snap t to the nearest point within `threshold` (seconds), else return t. */
export function snap(t, points, threshold) {
  let best = t
  let dist = threshold
  for (const p of points) {
    const d = Math.abs(p - t)
    if (d < dist) { dist = d; best = p }
  }
  return best
}

/** Edges a dragged clip can snap to: 0, the playhead and other clips' edges. */
export const snapPoints = (clips, exceptId, playhead) =>
  [0, playhead, ...clips.filter((c) => c.id !== exceptId).flatMap((c) => [c.at, clipEnd(c)])]
