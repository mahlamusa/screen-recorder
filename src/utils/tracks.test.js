import { describe, expect, it } from 'vitest'
import { addTrack, defaultTracks, exportAudio, fadeGain, newAudioClip, placeAudio, removeTrack } from './tracks'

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
