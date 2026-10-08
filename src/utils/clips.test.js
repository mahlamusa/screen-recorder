import { describe, expect, it } from 'vitest'
import {
  closeGaps, contentLength, deleteClip, gaps, initialClips, isUnedited, keepRange, locate, moveClip, removeRange,
  snap, snapPoints, splitAt, timelineEnd, trimClip,
} from './clips'

// Clips without ids, for comparing layouts
const layout = (clips) => clips.map(({ start, end, at }) => ({ start, end, at }))
const c = (start, end, at, id) => ({ id: id ?? `${start}-${at}`, start, end, at })

describe('clip timeline', () => {
  it('starts as the whole video', () => {
    const clips = initialClips(10)
    expect(layout(clips)).toEqual([{ start: 0, end: 10, at: 0 }])
    expect(isUnedited(clips, 10)).toBe(true)
    expect(timelineEnd(clips)).toBe(10)
  })

  it('splits a clip at the playhead, and ignores gaps and edges', () => {
    const clips = splitAt(initialClips(10), 4)
    expect(layout(clips)).toEqual([{ start: 0, end: 4, at: 0 }, { start: 4, end: 10, at: 4 }])
    expect(new Set(clips.map((x) => x.id)).size).toBe(2)
    expect(splitAt(clips, 4)).toBe(clips) // already an edge
    const gapped = [c(0, 2, 0), c(5, 8, 5)]
    expect(splitAt(gapped, 3)).toBe(gapped)
  })

  it('cuts a range out (leaving a gap) and closes gaps on request', () => {
    const cut = removeRange(initialClips(10), 2, 4)
    expect(layout(cut)).toEqual([{ start: 0, end: 2, at: 0 }, { start: 4, end: 10, at: 4 }])
    expect(gaps(cut)).toEqual([{ start: 2, end: 4 }])
    expect(layout(closeGaps(cut))).toEqual([{ start: 0, end: 2, at: 0 }, { start: 4, end: 10, at: 2 }])
    expect(contentLength(cut)).toBe(8)
  })

  it('keeps only a range', () => {
    expect(layout(keepRange(initialClips(10), 3, 6))).toEqual([{ start: 3, end: 6, at: 3 }])
  })

  it('cuts and keeps ranges that end a frame from a clip edge', () => {
    const f = 1 / 30
    const two = closeGaps(splitAt(initialClips(20), 10)) // [0-10][10-20]
    // the first clip is (almost) all selected: it is kept, not dropped
    expect(layout(keepRange(two, f, 15))).toEqual([{ start: 0, end: 10, at: 0 }, { start: 10, end: 15, at: 10 }])
    expect(layout(removeRange(two, f, 15))).toEqual([{ start: 15, end: 20, at: 15 }])
    expect(layout(removeRange(initialClips(10), 5, 10 - f))).toEqual([{ start: 0, end: 5, at: 0 }])
    expect(layout(keepRange(initialClips(10), f, 5))).toEqual([{ start: 0, end: 5, at: 0 }])
  })

  it('deletes a clip, leaving a gap', () => {
    const clips = splitAt(initialClips(10), 4)
    expect(layout(deleteClip(clips, clips[0].id))).toEqual([{ start: 4, end: 10, at: 4 }])
  })

  it('trims a clip start (gap before it) within the source and neighbours', () => {
    const [clip] = initialClips(10)
    expect(layout(trimClip([clip], clip.id, 'start', 3, 10))).toEqual([{ start: 3, end: 10, at: 3 }])
    // can't go before the source start, or past the end
    expect(layout(trimClip([clip], clip.id, 'start', -2, 10))).toEqual([{ start: 0, end: 10, at: 0 }])
    expect(trimClip([clip], clip.id, 'start', 11, 10)[0].start).toBeCloseTo(9.95)
    // a trimmed clip can be extended back, but not over the previous clip
    const two = [c(0, 2, 0, 'a'), c(5, 8, 4, 'b')]
    expect(layout(trimClip(two, 'b', 'start', 1, 10))[1]).toEqual({ start: 3, end: 8, at: 2 })
  })

  it('trims a clip end within the source and the next clip', () => {
    const two = [c(0, 4, 0, 'a'), c(6, 8, 6, 'b')]
    expect(layout(trimClip(two, 'a', 'end', 3, 10))[0]).toEqual({ start: 0, end: 3, at: 0 })
    expect(layout(trimClip(two, 'a', 'end', 9, 10))[0]).toEqual({ start: 0, end: 6, at: 0 }) // stops at 'b'
    expect(layout(trimClip([c(0, 4, 0, 'a')], 'a', 'end', 20, 10))[0].end).toBe(10) // source end
  })

  it('moves a clip into free space (e.g. to fill the gap left by a trim)', () => {
    const [clip] = initialClips(10)
    const trimmed = trimClip([clip], clip.id, 'start', 3, 10) // clip now at 3
    const moved = moveClip(trimmed, clip.id, 0)
    expect(moved.mode).toBe('place')
    expect(layout(moved.clips)).toEqual([{ start: 3, end: 10, at: 0 }])
  })

  it('inserts a clip dropped onto others, pushing later clips right', () => {
    const clips = [c(0, 2, 0, 'a'), c(2, 4, 2, 'b'), c(4, 6, 4, 'c')]
    // drag 'c' to the very start: it goes before 'a'; 'a' and 'b' move right
    const moved = moveClip(clips, 'c', 0.2)
    expect(moved.mode).toBe('insert')
    expect(moved.clips.map((x) => x.id)).toEqual(['c', 'a', 'b'])
    expect(layout(moved.clips)).toEqual([{ start: 4, end: 6, at: 0 }, { start: 0, end: 2, at: 2 }, { start: 2, end: 4, at: 4 }])
    // drag 'a' past the end: it goes after 'c'
    expect(moveClip(clips, 'a', 5).clips.map((x) => x.id)).toEqual(['b', 'c', 'a'])
    // never before 0
    expect(moveClip([c(0, 2, 5, 'a')], 'a', -3).at).toBe(0)
  })

  it('locates timeline time in a clip or a gap', () => {
    const clips = [c(0, 2, 0, 'a'), c(5, 8, 4, 'b')]
    expect(locate(clips, 1)).toMatchObject({ clip: { id: 'a' }, source: 1 })
    expect(locate(clips, 5)).toMatchObject({ clip: { id: 'b' }, source: 6 })
    expect(locate(clips, 3)).toMatchObject({ gap: true, next: { id: 'b' } })
    expect(locate(clips, 9)).toMatchObject({ gap: true, next: null })
  })

  it('snaps to nearby edges and the playhead', () => {
    const clips = [c(0, 2, 0, 'a'), c(2, 4, 3, 'b')]
    expect(snapPoints(clips, 'b', 7)).toEqual([0, 7, 0, 2])
    expect(snap(2.1, [0, 2, 7], 0.2)).toBe(2)
    expect(snap(2.5, [0, 2, 7], 0.2)).toBe(2.5)
  })
})
