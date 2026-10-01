// Capture actions shared by the main window UI, global shortcuts and the
// overlay windows. Every action reports failures to the user via notify().
// Recording is only ever started and finished from the main window; other
// windows ask it to via events.
import { invoke } from '@tauri-apps/api/core'
import { emit } from '@tauri-apps/api/event'
import { homeDir } from '@tauri-apps/api/path'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ask, open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog'
import { useAppStore } from '../store/appStore'
import { countdownSeconds, hasUnsavedChanges, useSettingsStore } from '../store/settingsStore'
import { buildOutputPath, currentSettings } from './fs'
import { notifyError, notifyInfo, notifySuccess, notifyWarning, warnAboutError } from './notify'
import { rawErrorMessage } from './errors'
import { hideWindow, restoreMainWindow } from './windows'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let busy = false // guards against double-clicks / repeated shortcuts
// What the current/next recording captures: { region, area } (main window only)
let captureTarget = null

// ── Helpers ────────────────────────────────────────────────────────────────

/** Warn (without blocking) when free space is below the configured threshold. */
export async function checkDiskSpace(settings) {
  try {
    const info = await invoke('get_disk_space', { path: settings.storage.savePath })
    const thresholdBytes = settings.storage.diskWarningMB * 1024 * 1024
    if (info.availableBytes < thresholdBytes) {
      notifyWarning(
        'Low disk space in the save location',
        `Only ${(info.availableBytes / 1024 / 1024).toFixed(0)} MB free in ${settings.storage.savePath} (your warning threshold is ${settings.storage.diskWarningMB} MB). Long recordings may stop when the disk fills up.`,
        'Free up space, or choose a save location on another drive in Settings → Storage.'
      )
    }
    return info
  } catch (err) {
    warnAboutError('Free disk space could not be checked — continuing anyway', err,
      'Make sure the save location in Settings → Storage is a valid folder.')
    return null
  }
}

/** Bounding box of all monitors, used to place the webcam over full-screen captures. */
async function fullScreenArea() {
  try {
    const screens = await invoke('get_screens')
    if (screens.length > 0) {
      const minX = Math.min(...screens.map((s) => s.x))
      const minY = Math.min(...screens.map((s) => s.y))
      const maxX = Math.max(...screens.map((s) => s.x + s.width))
      const maxY = Math.max(...screens.map((s) => s.y + s.height))
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    }
  } catch { /* fall back to this monitor's size below */ }
  const dpr = window.devicePixelRatio || 1
  return { x: 0, y: 0, width: Math.round(window.screen.width * dpr), height: Math.round(window.screen.height * dpr) }
}

/**
 * The rectangle for the selected window/screen mode, or null for the whole
 * X screen. Throws a user-facing error when the mode needs a selection.
 */
function selectedTarget(app) {
  const pick = (t) => ({ x: t.x, y: t.y, width: t.width, height: t.height })
  if (app.captureMode === 'window') {
    if (!app.selectedWindow) throw new Error('No window selected. Click "Choose window" under Capture Area, or choose another mode.')
    // The backend brings the window to the front and re-reads its position
    return { ...pick(app.selectedWindow), windowId: app.selectedWindow.id }
  }
  if (app.captureMode === 'screen') {
    if (!app.selectedScreen) throw new Error('No screen selected. Pick a screen under Capture Area, or choose "All Screens".')
    return pick(app.selectedScreen)
  }
  return null
}

const warnNotRaised = () => notifyWarning(
  "The window couldn't be confirmed in front of other windows",
  'Your window manager did not report it as the top window, so parts of other windows may be captured.',
  'Click the window once to bring it forward, then try again.'
)

// Height of the recording-controls pill plus its margin (see show_webcam_overlay)
const CONTROLS_CLEARANCE = 120

/** Rectangle for the webcam bubble inside the captured area (mirrors the preview). */
function webcamRect(area, app) {
  const width = Math.round(area.width * app.webcamSize / 100)
  const height = Math.round(width * 3 / 4)
  const pad = Math.round(area.width * 0.02)
  const left = area.x + pad
  const right = area.x + area.width - width - pad
  const top = area.y + pad
  // Leave room above the recording controls, which sit at the bottom of the screen
  const bottom = area.y + area.height - height - Math.max(pad, CONTROLS_CLEARANCE)
  const pos = {
    tl: [left, top],
    tr: [right, top],
    bl: [left, bottom],
    br: [right, bottom],
  }[app.webcamPosition] || [right, bottom]
  return { x: pos[0], y: pos[1], width, height }
}

async function showWebcamBubble(area, app) {
  try {
    await invoke('show_webcam_bubble', webcamRect(area, app))
  } catch (err) {
    warnAboutError('The webcam overlay could not be shown — recording continues without it', err)
  }
}

// ── Screenshots ────────────────────────────────────────────────────────────

export async function takeScreenshot() {
  if (busy) return
  busy = true
  const app = useAppStore.getState()

  try {
    const settings = await currentSettings()
    checkDiskSpace(settings)

    if (app.captureMode === 'region') {
      await openRegionSelector(app, 'screenshot')
      return
    }

    const target = selectedTarget(app)
    const drawMouse = settings.recording.showCursor !== 'Hidden'
    const filePath = await buildOutputPath('png', settings)
    await hideWindow('main')
    await delay(300) // let the window disappear before grabbing the screen

    if (target?.windowId) {
      const [, raised] = await invoke('take_screenshot_window', { windowId: target.windowId, outputPath: filePath, drawMouse })
      if (!raised) warnNotRaised()
    } else if (target) {
      await invoke('take_screenshot_region', { ...target, outputPath: filePath, drawMouse })
    } else {
      await invoke('take_screenshot', { outputPath: filePath, drawMouse })
    }

    notifySuccess('Screenshot saved', filePath)
    await invoke('show_screenshot_editor', { path: filePath })
  } catch (err) {
    await restoreMainWindow()
    notifyError("Couldn't take the screenshot", err)
  } finally {
    busy = false
  }
}

/** Open the interactive region selector for a screenshot or a recording. */
async function openRegionSelector(app, purpose) {
  const screen = app.selectedScreen
  try {
    await hideWindow('main')
    await delay(300)
    // The selector gets the monitor origin back in its open event, to turn
    // window-relative pointer coords into absolute x11grab coordinates.
    await invoke('show_region_selector', screen ? {
      purpose, screenX: screen.x, screenY: screen.y, screenWidth: screen.width, screenHeight: screen.height,
    } : { purpose })
  } catch (err) {
    await restoreMainWindow()
    throw new Error(`The region selector could not be opened: ${rawErrorMessage(err)}`)
  }
}

// ── Recording ──────────────────────────────────────────────────────────────

/**
 * Entry point for "Start Recording" (button, shortcut, region selector).
 * Runs the countdown if configured, otherwise starts immediately.
 */
export async function startRecordingFlow(regionOverride = null) {
  const app = useAppStore.getState()
  if (app.isRecording) {
    notifyInfo('A recording is already in progress')
    return
  }
  if (app.countdownActive) {
    notifyInfo('The countdown is already running', 'Press Start/Stop again or Esc to cancel it.')
    return
  }
  if (busy) return
  busy = true
  try {
    if (app.captureMode === 'region' && !regionOverride) {
      await openRegionSelector(app, 'record')
      return // the selector calls back with the chosen region
    }

    const settings = useSettingsStore.getState().settings
    const target = regionOverride || selectedTarget(app)
    captureTarget = {
      region: target?.windowId ? null : target,
      windowId: target?.windowId,
      area: target || await fullScreenArea(),
    }
    checkDiskSpace(settings)

    const seconds = countdownSeconds(settings)
    if (seconds > 0) {
      try {
        // The countdown window emits countdown_finished → beginRecording()
        await invoke('show_countdown_window', { seconds })
      } catch (err) {
        console.error('Countdown window unavailable, using in-app countdown:', err)
        await restoreMainWindow()
        useAppStore.getState().setActiveView('countdown')
      }
      return
    }

    await beginRecording()
  } catch (err) {
    await restoreMainWindow()
    notifyError("Couldn't start the recording", err)
  } finally {
    busy = false
  }
}

/**
 * Actually start ffmpeg and swap the UI to recording mode (main window).
 * Throws on failure, after bringing the main window back.
 */
export async function beginRecording() {
  const settings = useSettingsStore.getState().settings
  const app = useAppStore.getState()
  const target = captureTarget || { region: null, area: await fullScreenArea() }
  const { region } = target

  const outputPath = await buildOutputPath(settings.video.format, settings)

  // Get our own windows off screen before ffmpeg starts grabbing it
  await Promise.all([
    hideWindow('countdown-overlay').catch(() => {}),
    hideWindow('main').catch((err) => warnAboutError('The main window could not be hidden, so it may appear in the recording', err,
      'Minimize the window manually, or use a Window/Region capture that excludes it.')),
  ])
  await delay(200)

  let started
  try {
    started = await invoke('start_recording', {
      config: {
        width: region?.width || 0,
        height: region?.height || 0,
        captureX: region?.x,
        captureY: region?.y,
        windowId: target.windowId,
        outputPath,
      },
      settings,
    })
  } catch (err) {
    await restoreMainWindow()
    throw err
  }
  if (!started.raised) warnNotRaised()
  // What is actually recorded (a window's live position, clipped to the screen)
  const area = target.windowId ? started.region : target.area
  if (captureTarget) captureTarget.area = area

  if (app.webcamEnabled && area) await showWebcamBubble(area, app)

  // The controls pill is the only way back while the main window is hidden;
  // shown last so it stays above the webcam, on the monitor being recorded
  try {
    await invoke('show_webcam_overlay', {
      centerX: Math.round(area.x + area.width / 2),
      centerY: Math.round(area.y + area.height / 2),
    })
  } catch (err) {
    await restoreMainWindow()
    warnAboutError('The floating recording controls could not be shown', err,
      'Recording is running. Use the Stop button in the main window, the tray icon, or the Start/Stop shortcut.')
  }
}

/** Called when the countdown window finishes counting. */
export async function onCountdownFinished() {
  // Block Start/Stop until ffmpeg is running (or has failed)
  busy = true
  try {
    await beginRecording()
  } catch (err) {
    await hideWindow('countdown-overlay').catch(() => {})
    await restoreMainWindow()
    notifyError("Couldn't start the recording", err)
  } finally {
    busy = false
    useAppStore.getState().setCountdownActive(false)
  }
}

/** Abort a running pre-recording countdown (separate window or in-app). */
export async function cancelCountdown() {
  if (busy) {
    notifyInfo('The recording is already starting')
    return
  }
  const app = useAppStore.getState()
  if (app.activeView === 'countdown') app.setActiveView('main')
  await emit('cancel_countdown').catch(() => {})
  app.setCountdownActive(false)
  notifyInfo('Recording cancelled')
}

/**
 * Ask the backend to stop. Any window may call this; the outcome arrives
 * as `recording_stopped` and is handled once by finishRecording().
 */
export async function stopRecording() {
  try {
    await invoke('stop_recording')
  } catch (err) {
    notifyError("Couldn't stop the recording", err)
  }
}

/** Main window: clean up, save (prompting if auto-save is off) and reveal. */
export async function finishRecording({ path, error, saved }) {
  const app = useAppStore.getState()
  app.setRecording(false)
  app.setPaused(false)
  captureTarget = null
  await Promise.all([
    hideWindow('webcam-bubble').catch(() => {}),
    hideWindow('webcam-overlay').catch(() => {}),
    restoreMainWindow(),
  ])
  if (error) {
    notifyError(saved ? 'The recording was interrupted — the part captured so far was saved' : 'The recording could not be saved', error)
    if (saved) await revealFile(path)
    return
  }

  const settings = useSettingsStore.getState().settings
  let finalPath = path
  if (!settings.storage.autoSave) {
    try {
      const ext = path.split('.').pop()
      const chosen = await saveDialog({
        title: 'Save recording',
        defaultPath: path,
        filters: [{ name: 'Video', extensions: [ext] }],
      })
      if (chosen) {
        finalPath = await invoke('move_file', { from: path, to: chosen })
      } else {
        notifyInfo('Save cancelled — the recording was kept in the save folder', path)
      }
    } catch (err) {
      notifyError(`Couldn't move the recording to the chosen location. It is still at ${path}`, err,
        'Pick a folder you can write to, or copy the file from the save folder manually.')
    }
  }

  notifySuccess('Recording saved', finalPath, recordingActions(finalPath))
  await revealFile(finalPath)
}

async function revealFile(path) {
  const dir = path.substring(0, path.lastIndexOf('/'))
  await invoke('open_folder', { path: dir }).catch((err) => warnAboutError(`The recording is saved, but its folder couldn't be opened (${dir})`, err))
}

export async function togglePause() {
  const { isRecording, isPaused, setPaused } = useAppStore.getState()
  if (!isRecording) {
    notifyInfo('Nothing to pause — no recording is in progress')
    return
  }
  try {
    await invoke(isPaused ? 'resume_recording' : 'pause_recording')
    setPaused(!isPaused)
  } catch (err) {
    notifyError(isPaused ? "Couldn't resume the recording" : "Couldn't pause the recording", err,
      'The recording keeps running as before. If this repeats, stop the recording to save what you have.')
  }
}

export async function toggleWebcam() {
  const app = useAppStore.getState()
  app.toggleWebcamEnabled()
  const enabled = !app.webcamEnabled
  if (app.isRecording) {
    if (enabled) {
      if (captureTarget?.area) await showWebcamBubble(captureTarget.area, useAppStore.getState())
    } else {
      await hideWindow('webcam-bubble').catch((err) => notifyError("Couldn't hide the webcam overlay", err))
    }
  }
  notifyInfo(enabled ? 'Webcam overlay on' : 'Webcam overlay off')
}

export async function toggleMicMute() {
  try {
    const settings = await currentSettings()
    const muted = await invoke('toggle_mic_mute', { source: settings.audio.micSource })
    notifyInfo(muted ? 'Microphone muted' : 'Microphone unmuted')
  } catch (err) {
    notifyError("Couldn't mute or unmute the microphone", err)
  }
}

export async function toggleMainWindow() {
  try {
    await invoke('toggle_main_window')
  } catch (err) {
    notifyError("Couldn't show or hide the main window", err)
  }
}

export async function openRecordingsFolder() {
  try {
    const settings = await currentSettings()
    await invoke('open_folder', { path: settings.storage.savePath })
  } catch (err) {
    notifyError("Couldn't open the recordings folder", err)
  }
}

// ── Video editor ───────────────────────────────────────────────────────────

/** Buttons on the "Recording saved" message. */
const recordingActions = (path) => [
  { label: 'Play', icon: 'play_arrow', keepOpen: true, run: () => playFile(path) },
  { label: 'Edit video', icon: 'movie_edit', run: () => openVideoEditor(path) },
  { label: 'Copy path', icon: 'content_copy', keepOpen: true, run: () => copyPath(path) },
]

/** Open a recording in the desktop's default video player. */
export async function playFile(path) {
  try {
    await invoke('open_file', { path })
  } catch (err) {
    notifyError(`Couldn't play ${path.split('/').pop()}`, err)
  }
}

/** Put a file's path on the clipboard. */
export async function copyPath(path) {
  try {
    await invoke('copy_text_to_clipboard', { text: path })
    notifyInfo('Path copied to the clipboard', path)
  } catch (err) {
    notifyError("Couldn't copy the path", err)
  }
}

const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v']

/** Open a video in the editor window; failures (not a video, missing file…) are reported. */
export async function openVideoEditor(path) {
  try {
    await invoke('open_video_editor', { path })
  } catch (err) {
    notifyError(`Couldn't open ${path.split('/').pop()} in the video editor`, err)
  }
}

/** Ask for a video (starting in the recordings folder) and open it in the editor. */
export async function pickVideoToEdit() {
  let path
  try {
    const settings = await currentSettings()
    const home = await homeDir().catch(() => '')
    const dir = settings.storage.savePath.replace(/^~(?=\/|$)/, home.replace(/\/$/, ''))
    path = await openDialog({
      title: 'Choose a video to edit',
      defaultPath: dir,
      multiple: false,
      directory: false,
      filters: [{ name: 'Videos', extensions: VIDEO_EXTENSIONS }],
    })
  } catch (err) {
    notifyError("Couldn't open the file chooser", err)
    return
  }
  if (!path) return // chooser closed
  await openVideoEditor(typeof path === 'string' ? path : path.path)
}

// ── Quitting ───────────────────────────────────────────────────────────────

/**
 * Quit the app (main window's close button, tray "Quit"), first warning
 * about anything that would be lost: a recording, unsaved settings, or
 * the video editor's unexported edits or running export.
 */
export async function requestQuit() {
  const recording = useAppStore.getState().isRecording
  const editor = await invoke('video_editor_status').catch(() => null)
  const warnings = []
  if (recording) warnings.push('A recording is in progress. It will be stopped and saved before quitting.')
  if (hasUnsavedChanges(useSettingsStore.getState())) warnings.push('You have settings changes that are not saved to disk.')
  if (editor?.exporting) warnings.push('A video export is running. It will be cancelled and its partial file removed.')
  else if (editor?.unexported) warnings.push('The video editor has edits that have not been exported. They will be lost.')
  if (warnings.length > 0) {
    // Hidden while recording: show it to ask, and hide it again on Cancel
    // so it doesn't end up in the recording
    const wasVisible = await getCurrentWindow().isVisible().catch(() => true)
    await restoreMainWindow()
    let confirmed
    try {
      confirmed = await ask(`${warnings.join('\n\n')}\n\nQuit anyway?`, {
        title: 'Quit Linux Capture?', kind: 'warning', okLabel: 'Quit', cancelLabel: 'Cancel',
      })
    } catch {
      confirmed = window.confirm(`${warnings.join('\n\n')}\n\nQuit anyway?`)
    }
    if (!confirmed) {
      if (!wasVisible) await hideWindow('main').catch(() => {})
      return
    }
  }
  if (recording) await stopRecording()
  try {
    await invoke('quit_app')
  } catch (err) {
    notifyError("Couldn't quit", err, 'Try again. If the app stops responding, use the tray icon\'s Quit twice.')
  }
}
