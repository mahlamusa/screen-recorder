import { describe, expect, it } from 'vitest'
import { countdownSeconds, defaultSettings, normalizeSettings } from './settingsStore'

describe('normalizeSettings', () => {
  it('fills every missing section and key from the defaults', () => {
    expect(normalizeSettings(undefined)).toEqual(defaultSettings)
    const partial = normalizeSettings({ video: { fps: 24 } })
    expect(partial.video.fps).toBe(24)
    expect(partial.video.format).toBe(defaultSettings.video.format)
    expect(partial.audio).toEqual(defaultSettings.audio)
  })

  it('migrates values that are no longer supported', () => {
    const s = normalizeSettings({ recording: { showCursor: 'OnClick', countdownTimer: '7s' } })
    expect(s.recording.showCursor).toBe('Always')
    expect(s.recording.countdownTimer).toBe('Off')
  })
})

describe('countdownSeconds', () => {
  it.each([['Off', 0], ['3s', 3], ['10s', 10]])('%s → %i', (value, secs) => {
    expect(countdownSeconds({ recording: { countdownTimer: value } })).toBe(secs)
  })
})
