// Capture actions shared by the main window UI, global shortcuts and the
// overlay windows. Every action reports failures to the user via notify().
import { invoke } from '@tauri-apps/api/core'
import { emit } from '@tauri-apps/api/event'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { useAppStore } from '../store/appStore'
import { countdownSeconds } from '../store/settingsStore'
import { buildOutputPath, currentSettings } from './fs'
import { notifyError, notifyInfo, notifySuccess, notifyWarning, warnAboutError, windowLabel } from './notify'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Keys shared with the countdown / region-selector windows via localStorage
export const STORAGE_KEYS = {
  captureTarget: 'linuxCapture_captureTarget',
  countdownSeconds: 'linuxCapture_countdownSeconds',
  recordingStartedAt: 'linuxCapture_recordingStartedAt',
  regionPurpose: 'linuxCapture_regionPurpose',
  regionScreenX: 'linuxCapture_regionScreenX',
  regionScreenY: 'linuxCapture_regionScreenY',
  editorImagePath: 'linuxCapture_editorImagePath',
}

let busy = false // guards against double-clicks / repeated shortcuts

async function currentAppState() {
  if (windowLabel !== 'main') await useAppStore.persist.rehydrate()
  return useAppStore.getState()
}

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
 * Work out what to record from the selected capture mode.
 * Returns { region, area } where region is null for "whole X screen"
 * and area is always the on-screen rectangle being captured.
 */
async function resolveRecordingTarget(app, regionOverride) {
  if (regionOverride) return { region: regionOverride, area: regionOverride }
  const { captureMode, selectedWindow, selectedScreen } = app
  const pick = (t) => ({ x: t.x, y: t.y, width: t.width, height: t.height })

  if (captureMode === 'window') {
    if (!selectedWindow) throw new Error('No window selected. Pick a window under Capture Area (requires wmctrl) or choose another mode.')
    return { region: pick(selectedWindow), area: pick(selectedWindow) }
  }
  if (captureMode === 'screen') {
    if (!selectedScreen) throw new Error('No screen selected. Pick a screen under Capture Area (requires xrandr) or choose "All Screens".')
    return { region: pick(selectedScreen), area: pick(selectedScreen) }
  }
  return { region: null, area: await fullScreenArea() }
}

/** Rectangle for the webcam bubble inside the captured area (mirrors the preview). */
function webcamRect(area, app) {
  const width = Math.round(area.width * (app.webcamSize * 2) / 100)
  const height = Math.round(width * 3 / 4)
  const pad = Math.round(area.width * 0.02)
  const left = area.x + pad
  const right = area.x + area.width - width - pad
  const top = area.y + pad
  const bottom = area.y + area.height - height - pad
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

    const drawMouse = settings.recording.showCursor !== 'Hidden'
    const target = app.captureMode === 'window' ? app.selectedWindow
      : app.captureMode === 'screen' ? app.selectedScreen
      : null
    if (app.captureMode === 'window' && !target) {
      throw new Error('No window selected. Pick a window under Capture Area (requires wmctrl) or choose another mode.')
    }
    if (app.captureMode === 'screen' && !target) {
      throw new Error('No screen selected. Pick a screen under Capture Area (requires xrandr) or choose "All Screens".')
    }

    const filePath = await buildOutputPath('png', settings)
    await invoke('hide_main_window')
    await delay(300) // let the window disappear before grabbing the screen

    if (target) {
      await invoke('take_screenshot_region', {
        x: target.x, y: target.y, width: target.width, height: target.height,
        outputPath: filePath, drawMouse,
      })
    } else {
      await invoke('take_screenshot', { outputPath: filePath, drawMouse })
    }

    // Hand the captured image to the annotation editor
    localStorage.setItem(STORAGE_KEYS.editorImagePath, filePath)
    notifySuccess('Screenshot saved', filePath)
    await invoke('show_screenshot_editor')
  } catch (err) {
    await invoke('show_main_window').catch(() => {})
    notifyError("Couldn't take the screenshot", err)
  } finally {
    busy = false
  }
}

/** Open the interactive region selector for a screenshot or a recording. */
async function openRegionSelector(app, purpose) {
  const screen = app.selectedScreen
  localStorage.setItem(STORAGE_KEYS.regionPurpose, purpose)
  // The selector translates window-relative pointer coords into absolute
  // x11grab coordinates using the chosen monitor's origin.
  if (screen) {
    localStorage.setItem(STORAGE_KEYS.regionScreenX, String(screen.x))
    localStorage.setItem(STORAGE_KEYS.regionScreenY, String(screen.y))
  } else {
    localStorage.removeItem(STORAGE_KEYS.regionScreenX)
    localStorage.removeItem(STORAGE_KEYS.regionScreenY)
  }
  try {
    await invoke('hide_main_window')
    await delay(300)
    await invoke('show_region_selector', screen ? {
      screenX: screen.x, screenY: screen.y, screenWidth: screen.width, screenHeight: screen.height,
    } : {})
  } catch (err) {
    await invoke('show_main_window').catch(() => {})
    throw new Error(`The region selector could not be opened: ${err?.message || err}`)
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

    const settings = await currentSettings()
    const { region, area } = await resolveRecordingTarget(app, regionOverride)
    localStorage.setItem(STORAGE_KEYS.captureTarget, JSON.stringify({ region, area }))
    await checkDiskSpace(settings)

    const secs = countdownSeconds(settings)
    if (secs > 0) {
      localStorage.setItem(STORAGE_KEYS.countdownSeconds, String(secs))
      try {
        await invoke('show_countdown_window')
      } catch (err) {
        console.error('Countdown window unavailable, using in-app countdown:', err)
        await invoke('show_main_window').catch(() => {})
        useAppStore.getState().setActiveView('countdown')
      }
      return
    }

    await beginRecording()
  } catch (err) {
    await invoke('show_main_window').catch(() => {})
    notifyError("Couldn't start the recording", err)
  } finally {
    busy = false
  }
}

/**
 * Actually start ffmpeg and swap the UI to recording mode. Called from the
 * main window (no countdown) or the countdown windows. Throws on failure so
 * the caller can show the error in place.
 */
export async function beginRecording() {
  const settings = await currentSettings()
  const app = await currentAppState()
  const { region, area } = JSON.parse(localStorage.getItem(STORAGE_KEYS.captureTarget) || '{}')

  const outputPath = await buildOutputPath(settings.video.format, settings)

  // Get our own windows off screen before ffmpeg starts grabbing it
  await invoke('hide_countdown_window').catch(() => {})
  await invoke('hide_main_window').catch((err) => warnAboutError('The main window could not be hidden, so it may appear in the recording', err,
    'Minimize the window manually, or use a Window/Region capture that excludes it.'))
  await delay(200)

  localStorage.setItem(STORAGE_KEYS.recordingStartedAt, String(Date.now()))
  try {
    await invoke('start_recording', {
      config: {
        width: region?.width || 0,
        height: region?.height || 0,
        captureX: region?.x,
        captureY: region?.y,
        outputPath,
      },
      settings,
    })
  } catch (err) {
    // Bring the UI back so the error is visible
    await invoke('show_main_window').catch(() => {})
    throw err
  }

  // The controls pill is the only way back while the main window is hidden
  try {
    await invoke('show_webcam_overlay')
  } catch (err) {
    await invoke('show_main_window').catch(() => {})
    warnAboutError('The floating recording controls could not be shown', err,
      'Recording is running. Use the Stop button in the main window, or the Start/Stop shortcut.')
  }

  if (app.webcamEnabled && area) await showWebcamBubble(area, app)
  return outputPath
}

let stopping = false

/** Stop, save (prompting if auto-save is off) and reveal the recording. */
/** Abort a running pre-recording countdown (separate window or in-app). */
export async function cancelCountdown() {
  const app = useAppStore.getState()
  if (app.activeView === 'countdown') app.setActiveView('main')
  await emit('cancel_countdown').catch(() => {})
  app.setCountdownActive(false)
  notifyInfo('Recording cancelled')
}

export async function stopRecording() {
  if (stopping) return
  stopping = true
  let path
  try {
    path = await invoke('stop_recording')
  } catch (err) {
    notifyError('The recording could not be saved', err)
  }

  await invoke('hide_webcam_bubble').catch(() => {})
  await invoke('hide_webcam_overlay').catch(() => {})
  await invoke('show_main_window').catch((err) => notifyError("Couldn't bring back the main window", err,
    'Use the Show/Hide shortcut or click the app in your taskbar.'))
  const app = useAppStore.getState()
  app.setRecording(false)
  app.setPaused(false)
  stopping = false
  if (!path) return

  const settings = await currentSettings()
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

  notifySuccess('Recording saved', finalPath)
  const dir = finalPath.substring(0, finalPath.lastIndexOf('/'))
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
      const { area } = JSON.parse(localStorage.getItem(STORAGE_KEYS.captureTarget) || '{}')
      if (area) await showWebcamBubble(area, useAppStore.getState())
    } else {
      await invoke('hide_webcam_bubble').catch((err) => notifyError("Couldn't hide the webcam overlay", err))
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
