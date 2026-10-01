// Turn low-level errors (from Rust commands, ffmpeg, Tauri plugins, browser
// APIs) into something a user can act on: what went wrong, and what to do.

/** Raw text of anything thrown by invoke()/plugins/browser APIs. */
export function rawErrorMessage(err) {
  if (!err) return 'Unknown error'
  if (typeof err === 'string') return err
  if (err.name && err.message) {
    if (err.name === 'NotAllowedError') return 'Permission was denied'
    if (err.name === 'NotFoundError') return 'The requested device was not found'
    if (err.name === 'NotReadableError') return 'The device is already in use or could not be opened'
    if (err.name === 'OverconstrainedError') return 'The requested device was not found'
  }
  return err.message || String(err)
}

// Ordered: the first matching rule wins.
const RULES = [
  {
    // Checked before the device/audio rules so the interruption is the headline
    test: /recording stopped unexpectedly/i,
    cause: 'The recorder stopped on its own in the middle of the recording',
    hint: 'This usually means a microphone, camera or audio device was disconnected, the audio server restarted, or the disk filled up. Reconnect the device (or pick another in Settings → Audio) and record again.',
  },
  {
    test: /stopped automatically because the disk is almost full/i,
    cause: 'The disk was about to fill up, so the recording was stopped early to keep the file playable',
    hint: 'Free up space, or choose a save location on a drive with more room in Settings → Storage.',
  },
  // ── Video editor ──
  {
    test: /video file was not found/i,
    cause: 'The video file no longer exists',
    hint: 'It may have been moved, renamed or deleted. Click "Edit Video" in the main window and choose it from its new location.',
  },
  {
    test: /could not be read as a video|Unexpected ffprobe output/i,
    cause: 'This file is not a video the editor can read',
    hint: 'Choose an MP4, WebM, MKV, MOV or AVI file. If it is a recording, it may be damaged — try playing it in a video player.',
  },
  {
    test: /has no video stream/i,
    cause: 'The file contains no video (it may be audio only)',
    hint: 'Choose a file that has a picture, such as one of your recordings.',
  },
  {
    test: /length could not be determined/i,
    cause: 'The video looks incomplete',
    hint: 'If it is still being recorded or copied, wait for that to finish and open it again. Otherwise the file is damaged and cannot be edited.',
  },
  {
    test: /Nothing is left to export/i,
    cause: 'Every part of the video has been cut',
    hint: 'Press Undo (Ctrl+Z) or Reset to bring parts of the video back, then export again.',
  },
  {
    test: /Another export is already running/i,
    cause: 'An export is already in progress',
    hint: 'Wait for it to finish (or cancel it in the editor), then export again.',
  },
  {
    test: /Could not read a frame/i,
    cause: 'A preview frame could not be decoded at this position',
    hint: 'The file may be damaged here. Move the playhead a little; exporting still works for the readable parts.',
  },
  {
    test: /text overlays|drawtext|Cannot find a valid font|fontconfig/i,
    cause: 'The text overlays could not be drawn',
    hint: 'Install fonts ("sudo apt install fonts-dejavu-core") and an ffmpeg built with text support, or remove the captions and export again.',
  },
  {
    test: /export failed[\s\S]*(No space left|ENOSPC)/i,
    cause: 'The disk filled up during the export',
    hint: 'Free up space or export to a folder on another drive. The partial file was removed.',
  },
  {
    test: /export failed[\s\S]*(Permission denied|Read-only file system)|Could not save the exported video[\s\S]*(Permission denied|os error 13|Read-only)/i,
    cause: 'The app cannot write to the chosen export folder',
    hint: 'Export to a folder you own, such as ~/Videos.',
  },
  {
    test: /export failed[\s\S]*(libx264|libvpx|libopus|Unknown encoder|Encoder not found)/i,
    cause: 'This ffmpeg build lacks the encoder needed for the chosen export format',
    hint: 'Pick a different format (MP4, WebM or GIF) in the export options, or install a full ffmpeg build ("sudo apt install ffmpeg").',
  },
  {
    test: /Unsupported export format/i,
    cause: 'That export format is not supported',
    hint: 'Choose MP4, WebM or GIF.',
  },
  {
    test: /export failed|stopped without finishing the export|Could not save the exported video/i,
    cause: 'ffmpeg could not finish the export',
    hint: 'Check the details above. Try exporting again, or pick another format or quality. If the original plays in a video player but still fails here, it may have damaged frames — cut those parts out.',
  },
  {
    test: /selected window has been closed/i,
    cause: 'The selected window has been closed',
    hint: 'Click "Change" under Capture Area and pick the window again.',
  },
  {
    test: /completely off-screen/i,
    cause: 'The selected window is not on any screen',
    hint: 'Move the window onto a screen (or restore it), then try again.',
  },
  {
    test: /window manager with EWMH/i,
    cause: 'Your window manager does not publish its window list',
    hint: 'Use Screen, All Screens or Region capture instead, or run a standard desktop (GNOME, KDE, Xfce, Openbox…).',
  },
  {
    test: /Could not connect to the X display/i,
    cause: 'No X11 display is available',
    hint: 'Screen capture uses X11. If you are in a Wayland session, log out and choose an "Xorg"/"X11" session at the login screen.',
  },
  {
    test: /could not run ffmpeg|ffmpeg is installed|No such file or directory \(os error 2\).*ffmpeg/i,
    cause: 'ffmpeg is not installed',
    hint: 'Install it with "sudo apt install ffmpeg" (or your distribution\'s package manager), then try again.',
  },
  {
    test: /No window selected/i,
    cause: 'No window is selected',
    hint: 'Pick a window under Capture Area (click Refresh if the list is empty), or switch to Screen, All Screens or Region.',
  },
  {
    test: /No screen selected/i,
    cause: 'No screen is selected',
    hint: 'Pick a screen under Capture Area (click Refresh if the list is empty), or switch to All Screens.',
  },
  {
    test: /outside the screen area|Invalid argument.*x11grab|capture area .* outside/i,
    cause: 'The capture area lies outside the visible screen',
    hint: 'Click Refresh under Capture Area to update window/screen positions, or pick another window, screen or region.',
  },
  {
    test: /cannot open display|x11grab.*(error|failed)|XOpenDisplay|Can't open display/i,
    cause: 'The screen could not be captured (no X11 display available)',
    hint: 'Screen capture uses X11. If you are in a Wayland session, log out and choose an "Xorg"/"X11" session at the login screen.',
  },
  {
    test: /Unknown encoder|Encoder not found|Cannot load libcuda|nvenc|No NVENC capable devices|Failed to initialise VAAPI|vaapi|renderD128|No VA display/i,
    cause: 'The selected video encoder is not available on this system',
    hint: 'Open Settings → Video Quality and set Video Encoder to "x264 (CPU)", or install the GPU drivers for the hardware encoder.',
  },
  {
    test: /libopus|libvpx|prores|libmp3lame|Unknown decoder|codec not currently supported in container/i,
    cause: 'This ffmpeg build lacks a codec needed for the chosen format',
    hint: 'Choose MP4 in Settings → Video Quality and AAC in Settings → Audio, or install a full ffmpeg build.',
  },
  {
    test: /pactl/i,
    cause: 'PulseAudio tools (pactl) are missing or not responding',
    hint: 'Install them with "sudo apt install pulseaudio-utils" and make sure PulseAudio or PipeWire is running.',
  },
  {
    test: /pulse|pa_context|No such entity|Connection refused.*audio|@DEFAULT_MONITOR@|audio source/i,
    cause: 'An audio source could not be opened',
    hint: 'Check Settings → Audio: pick a different microphone/system source, or turn off system audio or set the microphone to "No microphone" to record without it. Make sure PulseAudio or PipeWire is running.',
  },
  {
    test: /wmctrl/i,
    cause: 'The window list is unavailable because wmctrl is not installed',
    hint: 'Install it with "sudo apt install wmctrl", or use Screen, All Screens or Region instead.',
  },
  {
    test: /xrandr/i,
    cause: 'The screen list is unavailable because xrandr is not installed',
    hint: 'Install it with "sudo apt install x11-xserver-utils", or use All Screens instead.',
  },
  {
    test: /xclip|wl-copy|wl-clipboard|clipboard/i,
    cause: 'Nothing could be copied to the clipboard',
    hint: 'Install a clipboard tool: "sudo apt install xclip" (X11) or "sudo apt install wl-clipboard" (Wayland). Saving still works.',
  },
  {
    test: /with its default app/i,
    cause: 'No app could be started to open this file',
    hint: 'Install a video player (for example "sudo apt install mpv" or "sudo apt install vlc") and xdg-utils, then try again.',
  },
  {
    test: /The file was not found/i,
    cause: 'The file no longer exists',
    hint: 'It may have been moved, renamed or deleted. Click "Recordings" to look in the save folder.',
  },
  {
    test: /Unsupported output size/i,
    cause: 'That export size is not supported',
    hint: 'Choose Original, 1080p, 720p, 480p or Vertical in the export options.',
  },
  {
    test: /xdg-open|file manager/i,
    cause: 'No file manager could be launched',
    hint: 'Install xdg-utils ("sudo apt install xdg-utils") or open the save folder manually.',
  },
  {
    test: /No space left|disk full|ENOSPC/i,
    cause: 'The disk is full',
    hint: 'Free up space or choose a save location on another drive in Settings → Storage.',
  },
  {
    test: /forbidden path|not allowed.*path|scope/i,
    cause: 'The app is not allowed to access that location',
    hint: 'Choose a save folder inside your home directory in Settings → Storage.',
  },
  {
    test: /Permission denied|EACCES|os error 13|Read-only file system/i,
    cause: 'The app does not have permission to write there',
    hint: 'Choose a save folder you own (for example ~/Videos/Captures) in Settings → Storage.',
  },
  {
    test: /save location is empty/i,
    cause: 'No save location is set',
    hint: 'Set one in Settings → Storage.',
  },
  {
    test: /already in progress|Already recording/i,
    cause: 'A recording is already running',
    hint: 'Stop the current recording first (the red button in the floating controls or the main window).',
  },
  {
    test: /Joining the recorded parts/i,
    cause: 'The recording was paused, and its parts could not be joined into one file',
    hint: 'Nothing is lost: the parts are kept in the save folder as hidden ".<name>.partN" files (show hidden files to see them) and can be played individually.',
  },
  {
    test: /recorder is busy/i,
    cause: 'The recorder is still finishing the previous action',
    hint: 'Wait a second and try again.',
  },
  {
    test: /still being saved/i,
    cause: 'The previous recording is still being finalised',
    hint: 'Wait a few seconds for the "Recording saved" message, then start again.',
  },
  {
    test: /No recording is in progress|Not recording/i,
    cause: 'No recording is running',
    hint: 'The recording may already have stopped. Check the save folder for the file.',
  },
  {
    test: /recording file is empty|did not capture anything/i,
    cause: 'ffmpeg stopped without recording anything',
    hint: 'Try again with a shorter test. If it keeps happening, switch the encoder to x264 and the format to MP4 in Settings → Video Quality.',
  },
  {
    test: /did not finish cleanly|may be incomplete/i,
    cause: 'The recorder had to be stopped forcibly',
    hint: 'The file may not play in every player. Try opening it; if it is broken, record again.',
  },
  {
    test: /Permission was denied|NotAllowedError/i,
    cause: 'Access to the camera or microphone was denied',
    hint: 'Allow camera/microphone access for Linux Capture in your system privacy settings, then restart the app.',
  },
  {
    test: /device was not found|already in use|device .*could not be opened/i,
    cause: 'The camera or microphone is unavailable',
    hint: 'Check it is plugged in and not being used by another application, then pick it again under Input Devices.',
  },
  {
    test: /window not found/i,
    cause: 'An application window is missing',
    hint: 'Restart Linux Capture. If the problem persists, reinstall the app.',
  },
  {
    test: /Settings file .* is invalid/i,
    cause: 'The saved settings file is corrupted',
    hint: 'Open Settings, review your choices and click Save Changes to rewrite it.',
  },
  {
    test: /too small/i,
    cause: 'The selected area is too small',
    hint: 'Drag out a larger area and try again.',
  },
]

const DEFAULT_HINT = 'Try again. If it keeps failing, restart the app; the details above say exactly what went wrong.'

/**
 * Explain an error. Returns { detail, hint }: `detail` is the specific cause
 * (including the underlying message) and `hint` tells the user how to recover.
 */
export function explainError(err) {
  const raw = rawErrorMessage(err).trim()
  const rule = RULES.find((r) => r.test.test(raw))
  if (!rule) return { detail: raw, hint: DEFAULT_HINT }
  // Keep the raw message when it adds information beyond the summary
  const detail = raw && raw.toLowerCase() !== rule.cause.toLowerCase() ? `${rule.cause}.\n${raw}` : rule.cause
  return { detail, hint: rule.hint }
}

/** One-line version for small spaces: "cause — what to do". */
export function explainErrorShort(err) {
  const raw = rawErrorMessage(err).trim()
  const rule = RULES.find((r) => r.test.test(raw))
  return rule ? `${rule.cause}. ${rule.hint}` : `${raw}. ${DEFAULT_HINT}`
}
