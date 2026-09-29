import { create } from 'zustand'

let nextId = 1

// Errors stay until dismissed so they can't be missed; everything else fades.
const AUTO_DISMISS_MS = { success: 4000, info: 4000, warning: 7000 }

export const useToastStore = create((set, get) => ({
  toasts: [],

  push: ({ type = 'info', message, detail, hint, action }) => {
    const id = nextId++
    set((state) => ({ toasts: [...state.toasts, { id, type, message, detail, hint, action }].slice(-5) }))
    // Toasts with a button stay a little longer so there's time to use it
    const ms = AUTO_DISMISS_MS[type] && (action ? AUTO_DISMISS_MS[type] * 2 : AUTO_DISMISS_MS[type])
    if (ms) setTimeout(() => get().dismiss(id), ms)
    return id
  },

  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}))
