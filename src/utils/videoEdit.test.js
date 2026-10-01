import { describe, expect, it } from 'vitest'
import {
  cutRange, trimTo, nextPlayable, removedRanges, keptDuration, isUnedited, fullVideo, snapToFrame, formatTimecode, newTitle, titlesAt, fitInside, captionMaxChars, wrapCaption,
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

describe('text overlays', () => {
  it('covers the selection, or 3 s from the playhead within the video', () => {
    expect(newTitle({ start: 2, end: 4 }, 0, 10)).toMatchObject({ start: 2, end: 4, position: 'bottom', size: 'medium' })
    expect(newTitle(null, 1, 10)).toMatchObject({ start: 1, end: 4 })
    expect(newTitle(null, 9, 10)).toMatchObject({ start: 7, end: 10 })
    expect(newTitle(null, 0, 2)).toMatchObject({ start: 0, end: 2 })
    expect(newTitle(null, 0, 10).id).not.toBe(newTitle(null, 0, 10).id)
  })

  it('shows only non-empty captions whose range contains the time', () => {
    const titles = [{ text: 'a', start: 0, end: 2 }, { text: '  ', start: 0, end: 5 }, { text: 'b', start: 1, end: 3 }]
    expect(titlesAt(titles, 1.5).map((t) => t.text)).toEqual(['a', 'b'])
    expect(titlesAt(titles, 2).map((t) => t.text)).toEqual(['b'])
    expect(titlesAt(titles, 4)).toEqual([])
  })

  it('fits the picture inside the preview box', () => {
    expect(fitInside(800, 600, 1920, 1080)).toEqual({ width: 800, height: 450 })
    expect(fitInside(800, 300, 1920, 1080)).toEqual({ width: 300 * 16 / 9, height: 300 })
    expect(fitInside(0, 300, 1920, 1080)).toEqual({ width: 0, height: 0 })
  })
})

describe('caption wrapping (same results as the Rust export)', () => {
  it('wraps words, keeps line breaks and splits long words', () => {
    expect(wrapCaption('one two three four', 9)).toBe('one two\nthree\nfour')
    expect(wrapCaption('  keep\nmy   breaks ', 20)).toBe('keep\nmy breaks')
    expect(wrapCaption('abcdefghijkl x', 5)).toBe('abcde\nfghij\nkl x')
  })

  it('fits the line length to the frame', () => {
    expect(captionMaxChars(1280, 720, 'medium')).toBe(44)
    expect(captionMaxChars(1080, 1920, 'medium')).toBeLessThan(20)
    expect(captionMaxChars(100, 1000, 'large')).toBe(8)
  })
})
