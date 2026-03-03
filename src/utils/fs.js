import { invoke } from '@tauri-apps/api/core'
import { homeDir } from '@tauri-apps/api/path'

const RECORDINGS_DIR = 'Captures'
const SCREENSHOTS_DIR = 'Screenshots'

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
