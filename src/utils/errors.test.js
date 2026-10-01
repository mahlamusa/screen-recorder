import { describe, expect, it } from 'vitest'
import { explainError, explainErrorShort, rawErrorMessage } from './errors'

// Messages as produced by the Rust commands / ffmpeg / browser APIs
const cases = [
  ['Could not run ffmpeg: No such file or directory (os error 2). Make sure ffmpeg is installed (sudo apt install ffmpeg).', /ffmpeg is not installed/],
  ['Screenshot failed: [x11grab @ 0x55] Cannot open display :0, error 1.', /no X11 display/],
  ['Region screenshot failed: [x11grab @ 0x5] Capture area 1920x1080 at position 100.100 outside the screen size 1920x1080', /outside the visible screen/],
  ['ffmpeg could not start recording:\n[h264_nvenc @ 0x1] Cannot load libcuda.so.1', /video encoder is not available/],
  ['ffmpeg could not start recording:\n[pulse @ 0x1] pa_context_connect() failed: Connection refused', /audio source could not be opened/],
  ['Could not create save folder /root/x: Permission denied (os error 13)', /permission to write/],
  ['Could not list audio sources — is pactl installed? (No such file or directory (os error 2))', /pactl\) are missing/],
  ['The selected window has been closed. Pick another window under Capture Area.', /has been closed/],
  ['The selected window is completely off-screen. Move it onto a screen and try again.', /not on any screen/],
  ['Could not connect to the X display (Connection refused). Screen capture needs an X11 session.', /No X11 display/],
  ['Could not list windows — install wmctrl (No such file or directory (os error 2))', /wmctrl is not installed/],
  ['Failed to copy image to clipboard. Install xclip or wl-clipboard.', /clipboard/],
  ['The recorder is busy finishing the previous action — try again in a moment', /still finishing/],
  ['The device is already in use or could not be opened', /camera or microphone is unavailable/],
  ['Failed to copy to the clipboard. Install xclip or wl-clipboard.', /Nothing could be copied/],
  ['Could not open the file with its default app (xdg-open): No such file or directory (os error 2)', /No app could be started/],
  ['The file was not found: /home/u/Videos/a.mp4', /no longer exists/],
  ['The export failed:\n[Parsed_drawtext_7 @ 0x1] Cannot find a valid font for the family Sans', /text overlays could not be drawn/],
  ['Joining the recorded parts failed: [concat @ 0x1] Impossible to open', /parts could not be joined/],
  ['The video file was not found: /home/u/a.mp4', /no longer exists/],
  ['This file could not be read as a video: /home/u/notes.txt: Invalid data found when processing input', /not a video the editor can read/],
  ['This file has no video stream', /contains no video/],
  ["The video's length could not be determined (the file may be incomplete or still being written)", /looks incomplete/],
  ['Nothing is left to export — every part of the video has been cut', /has been cut/],
  ['Another export is already running', /already in progress/],
  ['The export failed:\n/home/u/.a.mp4.exporting: No space left on device', /disk filled up during the export/],
  ['The export failed:\n/ro/.a.mp4.exporting: Permission denied', /cannot write to the chosen export folder/],
  ['Could not save the exported video as /ro/a.mp4: Permission denied (os error 13)', /cannot write to the chosen export folder/],
  ['The export failed:\nUnknown encoder \'libvpx-vp9\'', /lacks the encoder needed for the chosen export format/],
  ['The export failed:\n[h264 @ 0x1] Invalid NAL unit size', /could not finish the export/],
]

describe('explainError', () => {
  it.each(cases)('explains %s', (message, cause) => {
    const { detail, hint } = explainError(message)
    expect(detail).toMatch(cause)
    expect(detail).toContain(message) // the original text is kept
    expect(hint.length).toBeGreaterThan(10)
  })

  it('prefers the specific rule when several could match', () => {
    // mentions wmctrl, but the actual problem is that nothing is selected
    expect(explainError('No window selected. Pick a window under Capture Area (requires wmctrl) or choose another mode.').detail)
      .toMatch(/^No window is selected/)
    // the log tail mentions pulse, but the headline is the interruption
    expect(explainError('The recording stopped unexpectedly: [pulse @ 0x1] Input/output error').detail)
      .toMatch(/^The recorder stopped on its own/)
    // a window that failed to open is not a camera problem
    expect(explainError('The region selector could not be opened: window not found').detail)
      .not.toMatch(/camera or microphone/)
    expect(explainError('The recording was stopped automatically because the disk is almost full (only 120 MB free).').detail)
      .toMatch(/^The disk was about to fill up/)
  })

  it('falls back to the raw message with a generic hint', () => {
    const { detail, hint } = explainError('something odd happened')
    expect(detail).toBe('something odd happened')
    expect(hint).toMatch(/Try again/)
  })

  it('handles Error objects, DOMException-like errors and empty values', () => {
    expect(rawErrorMessage(new Error('boom'))).toBe('boom')
    expect(rawErrorMessage({ name: 'NotAllowedError', message: 'x' })).toBe('Permission was denied')
    expect(rawErrorMessage(null)).toBe('Unknown error')
    expect(explainErrorShort({ name: 'NotAllowedError', message: 'x' })).toMatch(/camera or microphone was denied/)
  })
})
