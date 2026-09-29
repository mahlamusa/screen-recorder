import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => '/tmp/settings.json') }))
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

describe('persistQuickSetting', () => {
  it('saves only the changed key on top of the last saved settings', async () => {
    const { invoke } = await import('@tauri-apps/api/core')
    const { useSettingsStore, defaultSettings: defaults } = await import('./settingsStore')
    const store = useSettingsStore
    // Last saved: defaults. Unsaved edit on a Settings page: fps 24.
    store.setState({ settings: defaults, savedSnapshot: JSON.stringify(defaults) })
    store.getState().updateVideo('fps', 24)
    await store.getState().persistQuickSetting('recording', 'countdownTimer', '5s')

    const saved = invoke.mock.calls.at(-1)[1].settings
    expect(saved.recording.countdownTimer).toBe('5s')
    expect(saved.video.fps).toBe(defaults.video.fps) // unsaved edit not written
    // In memory both apply, and the fps edit is still "unsaved"
    expect(store.getState().settings.recording.countdownTimer).toBe('5s')
    expect(store.getState().settings.video.fps).toBe(24)
    expect(JSON.parse(store.getState().savedSnapshot).recording.countdownTimer).toBe('5s')
  })
})
