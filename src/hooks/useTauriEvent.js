import { useEffect, useRef } from 'react'
import { listen } from '@tauri-apps/api/event'

/**
 * Subscribe to a Tauri event for the component's lifetime. The latest
 * handler is always called, so callers don't need to manage dependencies.
 * The listen() promise is kept so cleanup works even if the component
 * unmounts before it resolves (StrictMode mounts effects twice).
 */
export function useTauriEvent(name, handler) {
  const handlerRef = useRef(handler)
  handlerRef.current = handler

  useEffect(() => {
    const unlisten = listen(name, (event) => handlerRef.current(event.payload))
    return () => { unlisten.then((fn) => fn()).catch(() => {}) }
  }, [name])
}
