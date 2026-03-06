import { invoke } from '@tauri-apps/api/core'
import { homeDir } from '@tauri-apps/api/path'

const RECORDINGS_DIR = 'Captures'
const SCREENSHOTS_DIR = 'Screenshots'

/**
 * Read the user-configured save path from the persisted settings store.
 * Falls back to ~/Videos/Captures if no setting is found (matches the
 * default defined in settingsStore.js).
 */
export function readSavePath() {
  try {
    const raw = localStorage.getItem('screen-recorder-settings')
    if (raw) {
      const parsed = JSON.parse(raw)
      return parsed?.state?.settings?.storage?.savePath || '~/Videos/Captures'
    }
  } catch { /* ignore */ }
  return '~/Videos/Captures'
}

/**
 * Resolve the user-configured save path to an absolute directory path.
 * Reads from persisted settings and expands a leading ~ to the home directory.
 */
export async function resolveConfiguredSavePath() {
  const rawPath = readSavePath()
  const home = await homeDir()
  return rawPath.startsWith('~') ? rawPath.replace(/^~/, home) : rawPath
}

/**
 * Generate a sortable datetime timestamp string: YYYY-MM-DD_HH-MM-SS.
 * Used to build unique screenshot file names.
 */
export function generateTimestamp() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
}

/**
 * Generate a unique screenshot filename: screenshot_YYYY-MM-DD_HH-MM-SS.png
 */
export function generateScreenshotFilename() {
  return `screenshot_${generateTimestamp()}.png`
}

/**
 * Creates the default directories for recordings and screenshots
 * Creates ~/Videos/Captures and ~/Videos/Screenshots if they don't exist
 * This calls the Rust backend to ensure directories are created
 */
export async function ensureDefaultDirectories() {
  try {
    const result = await invoke('ensure_directories')
    console.log('Default directories ensured:', result)
    return result
  } catch (err) {
    console.error('Failed to ensure default directories:', err)
    return null
  }
}

/**
 * Get the path to the recordings directory
 */
export async function getRecordingsPath() {
  const home = await homeDir()
  return `${home}/Videos/${RECORDINGS_DIR}`
}

/**
 * Get the path to the screenshots directory
 */
export async function getScreenshotsPath() {
  const home = await homeDir()
  return `${home}/Videos/${SCREENSHOTS_DIR}`
}
