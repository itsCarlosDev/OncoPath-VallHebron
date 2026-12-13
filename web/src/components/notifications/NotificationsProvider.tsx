import { createContext, useCallback, useContext, useMemo, useReducer, useRef } from 'react'
import type { ReactNode } from 'react'
import { DEFAULT_TOAST_MS, notificationsReducer, toNotification, toastsReducer, unreadCount } from './notifications'
import type { AppNotification, NotificationInput, Severity, Toast } from './notifications'

type ToastInput = { title: string; message?: string; severity?: Severity; durationMs?: number }

type NotificationsApi = {
  notifications: readonly AppNotification[]
  unread: number
  /** Publica un aviso PERSISTENTE (campana). Mismo `id` = actualizar. Devuelve el id. */
  publish: (input: NotificationInput) => string
  markRead: (id: string) => void
  markAllRead: () => void
  dismiss: (id: string) => void
  clear: () => void
  /** Muestra un aviso TEMPORAL (no entra en la campana ni en el contador). */
  toast: (input: ToastInput) => string
  toasts: readonly Toast[]
  dismissToast: (id: string) => void
}

const NotificationsContext = createContext<NotificationsApi | null>(null)

/**
 * Estado de avisos de la app. Sin backend de avisos: empieza VACÍO. Futuras funciones publican eventos reales con
 * `useNotifications().publish(...)`. Sin polling, sin WebSockets y sin persistencia (solo memoria). Una demo puede montar su
 * propio proveedor para no mezclar datos sintéticos con los avisos reales.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [notifications, dispatch] = useReducer(notificationsReducer, [])
  const [toasts, dispatchToast] = useReducer(toastsReducer, [])
  const counter = useRef(0)

  const publish = useCallback((input: NotificationInput) => {
    const notification = toNotification(input, `n-${++counter.current}`)
    dispatch({ type: 'publish', notification })
    return notification.id
  }, [])
  const toast = useCallback((input: ToastInput) => {
    const id = `t-${++counter.current}`
    dispatchToast({ type: 'add', toast: { id, title: input.title, message: input.message, severity: input.severity ?? 'info', durationMs: input.durationMs ?? DEFAULT_TOAST_MS } })
    return id
  }, [])

  // Todas las acciones son ESTABLES (no cambian con el estado): un efecto que publique/descarte no debe volver a dispararse
  // por el propio cambio de avisos.
  const markRead = useCallback((id: string) => dispatch({ type: 'markRead', id }), [])
  const markAllRead = useCallback(() => dispatch({ type: 'markAllRead' }), [])
  const dismiss = useCallback((id: string) => dispatch({ type: 'dismiss', id }), [])
  const clear = useCallback(() => dispatch({ type: 'clear' }), [])
  const dismissToast = useCallback((id: string) => dispatchToast({ type: 'remove', id }), [])

  const api = useMemo<NotificationsApi>(
    () => ({ notifications, unread: unreadCount(notifications), publish, markRead, markAllRead, dismiss, clear, toast, toasts, dismissToast }),
    [notifications, toasts, publish, markRead, markAllRead, dismiss, clear, toast, dismissToast],
  )
  return <NotificationsContext.Provider value={api}>{children}</NotificationsContext.Provider>
}

export function useNotifications(): NotificationsApi {
  const ctx = useContext(NotificationsContext)
  if (!ctx) throw new Error('useNotifications debe usarse dentro de <NotificationsProvider>')
  return ctx
}
