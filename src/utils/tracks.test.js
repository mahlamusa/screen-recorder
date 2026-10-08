import { describe, expect, it } from 'vitest'
import { addTrack, defaultTracks, exportAudio, exportOverlays, fadeGain, holds, newAudioClip, newOverlay, overlayRect, overlaysAt, placeAudio, removeTrack } from './tracks'

describe('tracks', () => {
  it('keeps text on top, then the video, then audio', () => {
    let { tracks } = addTrack(defaultTracks(), 'audio')
    ;({ tracks } = addTrack(tracks, 'text'))
    expect(tracks.map((t) => t.id)).toEqual(['text-2', 'text-1', 'video', 'audio-1', 'audio-2'])
    expect(tracks.find((t) => t.id === 'audio-2')).toMatchObject({ name: 'Audio 2', volume: 1, muted: false })
  })

  it('never removes the video track', () => {
    const tracks = defaultTracks()
    expect(removeTrack(tracks, 'video')).toHaveLength(3)
    expect(removeTrack(tracks, 'audio-1').map((t) => t.id)).toEqual(['text-1', 'video'])
  })
})

describe('audio clips', () => {
  const music = { path: '/m/song.mp3', url: 'http://x', duration: 120 }

  it('fit background music to the video and fade it by default', () => {
    const c = newAudioClip(music, 'audio-1', 0, 30)
    expect(c).toMatchObject({ start: 0, end: 30, at: 0, volume: 1, fadeIn: 1, fadeOut: 2, name: 'song.mp3' })
    expect(newAudioClip({ ...music, duration: 3 }, 'audio-1', 5, 30)).toMatchObject({ end: 3, at: 5, fadeIn: 0, fadeOut: 0 })
  })

  it('moves, and trims within the file', () => {
    const c = { ...newAudioClip(music, 'audio-1', 2, 30), start: 10, end: 20 } // 10 s of sound at 2 s
    expect(placeAudio(c, 'move', { start: 5, end: 15 })).toMatchObject({ at: 5, start: 10, end: 20 })
    expect(placeAudio(c, 'start', { start: 4, end: 12 })).toMatchObject({ at: 4, start: 12, end: 20 })
    // trimming the start back stops at the timeline's start (or the file's)
    expect(placeAudio(c, 'start', { start: -20, end: 12 })).toMatchObject({ start: 8, at: 0 })
    expect(placeAudio({ ...c, at: 30 }, 'start', { start: 0, end: 12 })).toMatchObject({ start: 0, at: 20 })
    expect(placeAudio(c, 'end', { start: 2, end: 500 })).toMatchObject({ end: 120 })
    // fades shrink with the clip
    expect(placeAudio({ ...c, fadeIn: 4, fadeOut: 4 }, 'end', { start: 2, end: 6 })).toMatchObject({ end: 14, fadeIn: 2, fadeOut: 2 })
  })

  it('fades in and out like the export', () => {
    expect(fadeGain(0, 10, 2, 4)).toBe(0)
    expect(fadeGain(1, 10, 2, 4)).toBe(0.5)
    expect(fadeGain(5, 10, 2, 4)).toBe(1)
    expect(fadeGain(8, 10, 2, 4)).toBe(0.5)
    expect(fadeGain(11, 10, 2, 4)).toBe(0)
  })

  it('applies track volume and leaves muted tracks out of the export', () => {
    let { tracks } = addTrack(defaultTracks(), 'audio')
    tracks = tracks.map((t) => (t.id === 'audio-1' ? { ...t, volume: 0.5 } : t.id === 'audio-2' ? { ...t, muted: true } : t))
    const a = { ...newAudioClip(music, 'audio-1', 0, 30), volume: 0.8 }
    const b = newAudioClip(music, 'audio-2', 0, 30)
    expect(exportAudio(tracks, [a, b])).toEqual([{ path: '/m/song.mp3', start: 0, end: 30, at: 0, volume: 0.4, fadeIn: 1, fadeOut: 2 }])
  })
})

describe('overlay video tracks', () => {
  const picture = { path: '/p/logo.png', url: 'u', kind: 'image', duration: 0, width: 400, height: 200 }
  const clip = { path: '/v/cam.mp4', url: 'u', kind: 'video', duration: 20, width: 640, height: 480 }

  it('adds video tracks above the recording, newest on top', () => {
    let { tracks, track } = addTrack(defaultTracks(), 'video')
    expect(track).toMatchObject({ id: 'video-2', name: 'Video 2', hidden: false })
    ;({ tracks } = addTrack(tracks, 'video'))
    expect(tracks.map((t) => t.id)).toEqual(['text-1', 'video-3', 'video-2', 'video', 'audio-1'])
  })

  it('accepts each kind of item only on its own kind of track', () => {
    const [text, main, audio] = defaultTracks()
    const overlay = addTrack(defaultTracks(), 'video').track
    expect(holds(text, 'title')).toBe(true)
    expect(holds(audio, 'title')).toBe(false)
    expect(holds(overlay, 'overlay')).toBe(true)
    expect(holds(main, 'overlay')).toBe(false)
    expect(holds(audio, 'audio')).toBe(true)
  })

  it('shows a picture for 5 s and a video for its length, in the corner', () => {
    expect(newOverlay(picture, 'video-2', 2, 30)).toMatchObject({ kind: 'image', start: 0, end: 5, at: 2, w: 0.33 })
    expect(newOverlay(clip, 'video-2', 0, 8)).toMatchObject({ kind: 'video', end: 8, sourceDuration: 20 })
    // a picture can be stretched as long as wanted
    const p = newOverlay(picture, 'video-2', 0, 30)
    expect(placeAudio(p, 'end', { start: 0, end: 600 }).end).toBe(600)
  })

  it('sizes overlays in even pixels, keeping their shape', () => {
    const o = { ...newOverlay(picture, 'video-2', 0, 30), w: 0.25, x: 0.5, y: 0.5 }
    expect(overlayRect(o, 1280, 720)).toEqual({ width: 320, height: 160, x: 640, y: 360 })
    expect(overlayRect({ ...o, w: 0.001 }, 1280, 720).width).toBe(2)
  })

  it('draws lower tracks first and leaves hidden tracks out', () => {
    let { tracks } = addTrack(defaultTracks(), 'video') // video-2
    ;({ tracks } = addTrack(tracks, 'video')) // video-3, on top
    const low = newOverlay(picture, 'video-2', 0, 30)
    const high = newOverlay(clip, 'video-3', 0, 30)
    expect(overlaysAt(tracks, [high, low], 1).map((o) => o.id)).toEqual([low.id, high.id])
    expect(overlaysAt(tracks, [high, low], 6).map((o) => o.id)).toEqual([high.id]) // the picture has ended
    const hidden = tracks.map((t) => (t.id === 'video-3' ? { ...t, hidden: true } : t))
    expect(exportOverlays(hidden, [high, low], 1280, 720)).toEqual([
      { path: '/p/logo.png', kind: 'image', start: 0, end: 5, at: 0, width: 422, height: 212, x: 998, y: 158 },
    ])
  })
})
