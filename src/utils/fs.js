import { invoke } from '@tauri-apps/api/core'
import { useSettingsStore } from '../store/settingsStore'
import { windowLabel } from './notify'

/**
 * Current settings for this window. Secondary windows each have their own
 * store instance, so re-read the copy the main window persisted to
 * localStorage to pick up changes made since this window loaded.
 */
export async function currentSettings() {
  if (windowLabel !== 'main') {
    await useSettingsStore.persist.rehydrate()
  }
  return useSettingsStore.getState().settings
}

/** Local date/time strings used by the {date} and {time} naming variables. */
export function dateTimeParts(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`,
  }
}

/** Preview a file name for the naming pattern (used in Settings → Storage). */
export function previewFileName(pattern, ext) {
  const { date, time } = dateTimeParts()
  const base = (pattern || '').replace('{date}', date).replace('{time}', time).replace('{n}', '001')
  return `${base.replace(/\//g, '_') || 'Capture'}.${ext}`
}

/**
 * Build a unique output path in the configured save folder using the
 * configured naming pattern. The folder is created if needed.
 */
export async function buildOutputPath(ext, settings) {
  const s = settings || (await currentSettings())
  const { date, time } = dateTimeParts()
  return invoke('resolve_output_path', {
    dir: s.storage.savePath,
    pattern: s.storage.namingPattern,
    ext,
    date,
    time,
  })
}

/**
 * Creates the default directories for recordings and screenshots
 * (~/Videos/Captures and ~/Videos/Screenshots). Throws on failure.
 */
export async function ensureDefaultDirectories() {
  return invoke('ensure_directories')
}
