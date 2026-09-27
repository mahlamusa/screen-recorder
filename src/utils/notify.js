import { emit } from '@tauri-apps/api/event'
import { useToastStore } from '../store/toastStore'
import { explainError, rawErrorMessage } from './errors'

// Every window loads the same bundle; the ?window= param tells them apart.
export const windowLabel = new URLSearchParams(window.location.search).get('window') || 'main'

export const NOTIFICATION_EVENT = 'app_notification'
// Re-broadcast of every toast so windows that are on screen while the main
// window is hidden (recording controls, screenshot editor) can show it.
export const NOTIFICATION_MIRROR_EVENT = 'app_notification_shown'

/** Turn anything thrown by invoke()/plugins into a readable string. */
export const errorMessage = rawErrorMessage

/**
 * Show a toast in the main window. Secondary windows (overlays, editor,
 * region selector) forward the notification to the main window over the
 * Tauri event bus, so failures there are never silent.
 */
export function notify(type, message, detail, hint) {
  const payload = { type, message, detail: detail || undefined, hint: hint || undefined }
  if (type === 'error') console.error(message, detail || '', hint || '')
  if (windowLabel === 'main') {
    showInMainWindow(payload)
  } else {
    emit(NOTIFICATION_EVENT, payload).catch((err) => console.error('Could not deliver notification:', err))
  }
}

/** Add a toast in the main window and mirror it to the helper windows. */
export function showInMainWindow(payload) {
  useToastStore.getState().push(payload)
  emit(NOTIFICATION_MIRROR_EVENT, payload).catch(() => {})
}

export const notifySuccess = (message, detail) => notify('success', message, detail)
export const notifyInfo = (message, detail) => notify('info', message, detail)
export const notifyWarning = (message, detail, hint) => notify('warning', message, detail, hint)

/**
 * Report a failure: `title` says what failed, the explanation says why and
 * what to do about it. Pass `hint` to override the suggested fix.
 */
export function notifyError(title, err, hint) {
  const explained = explainError(err)
  notify('error', title, explained.detail, hint || explained.hint)
}

/** Same as notifyError, for failures that don't stop the main action. */
export function warnAboutError(title, err, hint) {
  const explained = explainError(err)
  notify('warning', title, explained.detail, hint || explained.hint)
}
