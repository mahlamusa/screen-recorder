import { describe, expect, it } from 'vitest'
import { dateTimeParts, previewFileName } from './fs'

describe('file naming', () => {
  it('formats local date/time with zero padding', () => {
    expect(dateTimeParts(new Date(2026, 0, 2, 3, 4, 5))).toEqual({ date: '2026-01-02', time: '03-04-05' })
  })

  it('previews the naming pattern like the backend resolves it', () => {
    const name = previewFileName('Cap_{date}_{n}', 'mp4')
    expect(name).toMatch(/^Cap_\d{4}-\d{2}-\d{2}_001\.mp4$/)
    expect(previewFileName('a/b', 'png')).toBe('a_b.png')
    expect(previewFileName('', 'png')).toBe('Capture.png')
  })
})
