// Tracks of the video editor's timeline, top to bottom: text tracks
// (captions), the video track (the recording's clips, see clips.js) and
// audio tracks (music and other sounds). Pure helpers, tested in
// tracks.test.js.

export const TRACK_KINDS = {
  text: { label: 'Text', icon: 'title' },
  video: { label: 'Video', icon: 'movie' },
  audio: { label: 'Audio', icon: 'music_note' },
}

const ORDER = { text: 0, video: 1, audio: 2 }

/** A new editor's tracks: one text track, the video, one audio track. */
export const defaultTracks = () => [
  { id: 'text-1', kind: 'text', name: 'Text 1' },
  { id: 'video', kind: 'video', name: 'Video', main: true, volume: 1, muted: false },
  { id: 'audio-1', kind: 'audio', name: 'Audio 1', volume: 1, muted: false },
]

/** Add a track of `kind`, next to the others of its kind. Returns { tracks, track }. */
export function addTrack(tracks, kind) {
  const same = tracks.filter((t) => t.kind === kind)
  const n = same.reduce((max, t) => Math.max(max, Number(t.id.split('-')[1]) || 0), 0) + 1
  const track = { id: `${kind}-${n}`, kind, name: `${TRACK_KINDS[kind].label} ${n}`, ...(kind === 'audio' && { volume: 1, muted: false }) }
  // New text tracks go on top (above the others); audio tracks at the bottom
  const next = kind === 'text' ? [track, ...tracks] : [...tracks, track]
  return { tracks: next.sort((a, b) => ORDER[a.kind] - ORDER[b.kind]), track }
}

/** Remove a track (never the video track). */
export const removeTrack = (tracks, id) => tracks.filter((t) => t.id !== id || t.main)

/** Gain (0–1) of a fade-in/fade-out envelope at `t` seconds into a clip of length `len`. */
export function fadeGain(t, len, fadeIn = 0, fadeOut = 0) {
  if (t < 0 || t > len) return 0
  let g = 1
  if (fadeIn > 0 && t < fadeIn) g = Math.min(g, t / fadeIn)
  if (fadeOut > 0 && t > len - fadeOut) g = Math.min(g, (len - t) / fadeOut)
  return Math.max(0, g)
}

export const audioLength = (c) => c.end - c.start
export const audioEnd = (c) => c.at + audioLength(c)

/** A sound file placed on an audio track at `at`, trimmed to fit `maxLength` (e.g. the video). */
let audioIds = 0
export function newAudioClip(media, trackId, at, maxLength) {
  const fit = maxLength > 1 ? Math.min(media.duration, maxLength) : media.duration
  const end = Math.max(0.1, fit)
  return {
    id: `a${++audioIds}`,
    trackId,
    path: media.path,
    url: media.url,
    name: media.path.split('/').pop(),
    sourceDuration: media.duration,
    start: 0,
    end,
    at: Math.max(0, at),
    volume: 1,
    // Background music usually fades in and out; short sounds don't
    fadeIn: media.duration > 10 ? 1 : 0,
    fadeOut: media.duration > 10 ? 2 : 0,
  }
}

/**
 * An audio clip dragged on the timeline: `range` is its new timeline
 * { start, end }. Moving keeps the sound; dragging an edge trims it
 * (within the file's length). Fades are kept within the new length.
 */
export function placeAudio(clip, edge, range) {
  const len = audioLength(clip)
  let next
  if (edge === 'move') {
    next = { ...clip, at: Math.max(0, range.start) }
  } else if (edge === 'start') {
    // Can't start before the beginning of the file, or of the timeline
    const shift = Math.max(range.start - clip.at, -clip.start, -clip.at)
    const start = Math.min(clip.start + shift, clip.end - 0.1)
    next = { ...clip, at: clip.at + (start - clip.start), start }
  } else {
    const end = Math.min(Math.max(clip.start + (range.end - clip.at), clip.start + 0.1), clip.sourceDuration)
    next = { ...clip, end }
  }
  const newLen = audioLength(next)
  if (newLen !== len) {
    next.fadeIn = Math.min(next.fadeIn, newLen / 2)
    next.fadeOut = Math.min(next.fadeOut, newLen / 2)
  }
  return next
}

/** What the export gets: clips with their track's volume applied; muted tracks left out. */
export function exportAudio(tracks, audioClips) {
  return audioClips.flatMap((c) => {
    const track = tracks.find((t) => t.id === c.trackId)
    if (!track || track.muted) return []
    return [{ path: c.path, start: c.start, end: c.end, at: c.at, volume: c.volume * (track.volume ?? 1), fadeIn: c.fadeIn, fadeOut: c.fadeOut }]
  })
}
