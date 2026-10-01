import { emit } from '@tauri-apps/api/event'
import { useToastStore } from '../store/toastStore'
import { explainError } from './errors'

// Every window loads the same bundle; the ?window= param tells them apart.
export const windowLabel = new URLSearchParams(window.location.search).get('window') || 'main'

export const NOTIFICATION_EVENT = 'app_notification'
// Re-broadcast of every toast so windows that are on screen while the main
// window is hidden (recording controls, screenshot editor) can show it.
export const NOTIFICATION_MIRROR_EVENT = 'app_notification_shown'


/**
 * Show a toast in the main window. Secondary windows (overlays, editor,
 * region selector) forward the notification to the main window over the
 * Tauri event bus, so failures there are never silent.
 */
export function notify(type, message, detail, hint, actions) {
  const payload = { type, message, detail: detail || undefined, hint: hint || undefined }
  if (type === 'error') console.error(message, detail || '', hint || '')
  if (windowLabel === 'main') {
    showInMainWindow(actions?.length ? { ...payload, actions } : payload)
  } else {
    emit(NOTIFICATION_EVENT, payload).catch((err) => console.error('Could not deliver notification:', err))
  }
}

/** Add a toast in the main window and mirror it to the helper windows. */
export function showInMainWindow(payload) {
  useToastStore.getState().push(payload)
  // Actions (functions) only work in this window
  const { actions: _actions, ...mirrored } = payload
  emit(NOTIFICATION_MIRROR_EVENT, mirrored).catch(() => {})
}

/** `actions` ([{ label, icon?, run }]) add buttons to the toast (main window only). */
export const notifySuccess = (message, detail, actions) => notify('success', message, detail, undefined, actions)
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
