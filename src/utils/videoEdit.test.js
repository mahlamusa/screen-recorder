import { describe, expect, it } from 'vitest'
import {
  cutRange, trimTo, nextPlayable, removedRanges, keptDuration, isUnedited, fullVideo, snapToFrame, formatTimecode,
} from './videoEdit'

const full = fullVideo(10)

describe('video edits', () => {
  it('cuts a range out of the middle, start and end', () => {
    expect(cutRange(full, 3, 5)).toEqual([{ start: 0, end: 3 }, { start: 5, end: 10 }])
    expect(cutRange(full, 0, 2)).toEqual([{ start: 2, end: 10 }])
    expect(cutRange(full, 8, 10)).toEqual([{ start: 0, end: 8 }])
    // cutting across an existing gap
    expect(cutRange([{ start: 0, end: 3 }, { start: 5, end: 10 }], 2, 6)).toEqual([{ start: 0, end: 2 }, { start: 6, end: 10 }])
    expect(cutRange(full, 0, 10)).toEqual([])
  })

  it('trims to a selection', () => {
    expect(trimTo(full, 2, 7)).toEqual([{ start: 2, end: 7 }])
    expect(trimTo([{ start: 0, end: 3 }, { start: 5, end: 10 }], 2, 6)).toEqual([{ start: 2, end: 3 }, { start: 5, end: 6 }])
  })

  it('skips removed parts during playback', () => {
    const segs = [{ start: 0, end: 3 }, { start: 5, end: 10 }]
    expect(nextPlayable(segs, 1)).toBe(1)
    expect(nextPlayable(segs, 3)).toBe(5) // end of a segment jumps to the next
    expect(nextPlayable(segs, 4)).toBe(5)
    expect(nextPlayable(segs, 10)).toBeNull()
  })

  it('reports removed ranges, kept length and whether anything changed', () => {
    const segs = [{ start: 1, end: 3 }, { start: 5, end: 9 }]
    expect(removedRanges(segs, 10)).toEqual([{ start: 0, end: 1 }, { start: 3, end: 5 }, { start: 9, end: 10 }])
    expect(keptDuration(segs)).toBe(6)
    expect(isUnedited(full, 10)).toBe(true)
    expect(isUnedited(segs, 10)).toBe(false)
  })

  it('snaps to frames and formats timecodes', () => {
    expect(snapToFrame(1.013, 30)).toBeCloseTo(1.0)
    expect(snapToFrame(1.02, 30)).toBeCloseTo(1.0333, 3)
    expect(formatTimecode(83.456)).toBe('01:23.45')
    expect(formatTimecode(3723.5)).toBe('1:02:03.50')
  })
})
