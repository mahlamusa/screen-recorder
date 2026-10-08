import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useToastStore } from '../../store/toastStore'
import { NOTIFICATION_EVENT, showInMainWindow } from '../../utils/notify'
import { MaterialSymbol } from './MaterialSymbol'

const STYLES = {
  success: { icon: 'check_circle', className: 'border-green-500/40 text-green-400' },
  info:    { icon: 'info',         className: 'border-accent/50 text-blue-300' },
  warning: { icon: 'warning',      className: 'border-yellow-500/50 text-yellow-400' },
  error:   { icon: 'error',        className: 'border-red-500/50 text-red-400' },
}

/** Toast stack for the main window; also receives notifications from other windows. */
export function Toaster() {
  const toasts = useToastStore((s) => s.toasts)
  const dismiss = useToastStore((s) => s.dismiss)

  useEffect(() => {
    const unlisten = listen(NOTIFICATION_EVENT, (event) => showInMainWindow(event.payload))
    return () => { unlisten.then((fn) => fn()).catch(() => {}) }
  }, [])

  if (toasts.length === 0) return null

  return (
    <div className="dark fixed top-12 right-4 z-[100] flex flex-col gap-2 w-96 max-w-[calc(100vw-2rem)]" role="status" aria-live="polite">
      {toasts.map((t) => {
        const style = STYLES[t.type] || STYLES.info
        return (
          <div
            key={t.id}
            className={`flex items-start gap-3 p-3 rounded-lg bg-slate-900/95 backdrop-blur-md border shadow-2xl ${style.className}`}
          >
            <MaterialSymbol icon={style.icon} className="text-xl flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-100">{t.message}</p>
              {t.detail && (
                <p className="text-xs text-slate-400 mt-1 whitespace-pre-wrap break-words max-h-32 overflow-y-auto select-text">{t.detail}</p>
              )}
              {t.hint && (
                <p className="text-xs text-slate-200 mt-1.5 flex items-start gap-1">
                  <MaterialSymbol icon="lightbulb" className="text-sm text-yellow-400" />
                  <span>{t.hint}</span>
                </p>
              )}
              {t.actions?.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {t.actions.map((action) => (
                    <button
                      key={action.label}
                      onClick={() => { if (!action.keepOpen) dismiss(t.id); action.run() }}
                      className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-semibold text-slate-100 bg-white/10 hover:bg-white/20"
                    >
                      {action.icon && <MaterialSymbol icon={action.icon} className="text-sm" />}
                      {action.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              onClick={() => dismiss(t.id)}
              className="size-6 flex items-center justify-center rounded text-slate-500 hover:text-slate-200 hover:bg-white/10 flex-shrink-0"
              title="Dismiss"
            >
              <MaterialSymbol icon="close" className="text-base" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
