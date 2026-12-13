// Modelo de avisos. Lógica pura (sin React ni DOM): se prueba con `node --test tests/web/`.
// Dos canales SEPARADOS: avisos persistentes (campana, contador, leído/no leído) y toasts temporales (efímeros, no cuentan).
// No hay backend de avisos: el estado empieza vacío y solo lo rellenan eventos reales que alguien publique.

export type Severity = 'info' | 'success' | 'warning' | 'error'

export type AppNotification = {
  id: string
  title: string
  message?: string
  severity: Severity
  /** Epoch en ms (opcional: sin fecha verificable no se muestra ninguna). */
  createdAt?: number
  read: boolean
}

export type NotificationInput = {
  /** Si se repite un id, el aviso se ACTUALIZA (y vuelve a no leído) en lugar de duplicarse. */
  id?: string
  title: string
  message?: string
  severity?: Severity
  createdAt?: number
}

export const MAX_NOTIFICATIONS = 50

export type NotificationsAction =
  | { type: 'publish'; notification: AppNotification }
  | { type: 'markRead'; id: string }
  | { type: 'markAllRead' }
  | { type: 'dismiss'; id: string }
  | { type: 'clear' }

export function notificationsReducer(state: readonly AppNotification[], action: NotificationsAction): readonly AppNotification[] {
  switch (action.type) {
    case 'publish': {
      const rest = state.filter((n) => n.id !== action.notification.id)
      return [action.notification, ...rest].slice(0, MAX_NOTIFICATIONS)
    }
    case 'markRead':
      return state.some((n) => n.id === action.id && !n.read) ? state.map((n) => (n.id === action.id ? { ...n, read: true } : n)) : state
    case 'markAllRead':
      return state.some((n) => !n.read) ? state.map((n) => (n.read ? n : { ...n, read: true })) : state
    case 'dismiss':
      return state.some((n) => n.id === action.id) ? state.filter((n) => n.id !== action.id) : state
    case 'clear':
      return state.length === 0 ? state : []
  }
}

export const unreadCount = (state: readonly AppNotification[]) => state.reduce((n, x) => n + (x.read ? 0 : 1), 0)

/** Texto del contador de la campana: vacío con 0 (sin badge), «99+» por encima de 99. */
export const badgeText = (count: number) => (count <= 0 ? '' : count > 99 ? '99+' : String(count))

/** Nombre accesible de la campana. */
export const bellLabel = (count: number) => (count <= 0 ? 'Notificaciones, sin avisos nuevos' : `Notificaciones, ${count} ${count === 1 ? 'aviso sin leer' : 'avisos sin leer'}`)

export function toNotification(input: NotificationInput, id: string): AppNotification {
  return { id: input.id ?? id, title: input.title, message: input.message, severity: input.severity ?? 'info', createdAt: input.createdAt, read: false }
}

// ---- toasts (temporales; NO entran en la campana ni en el contador)

export type Toast = { id: string; title: string; message?: string; severity: Severity; durationMs: number }
export const MAX_TOASTS = 4
export const DEFAULT_TOAST_MS = 5000

export type ToastsAction = { type: 'add'; toast: Toast } | { type: 'remove'; id: string }

export function toastsReducer(state: readonly Toast[], action: ToastsAction): readonly Toast[] {
  if (action.type === 'remove') return state.some((t) => t.id === action.id) ? state.filter((t) => t.id !== action.id) : state
  return [...state.filter((t) => t.id !== action.toast.id), action.toast].slice(-MAX_TOASTS)
}
