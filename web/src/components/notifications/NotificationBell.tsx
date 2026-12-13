import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { AlertTriangle, Bell, CheckCircle2, Info, OctagonAlert, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { badgeText, bellLabel } from './notifications'
import type { AppNotification, Severity } from './notifications'
import { useNotifications } from './NotificationsProvider'

const ICON: Record<Severity, { Icon: typeof Info; tone: string }> = {
  info: { Icon: Info, tone: 'text-sky-700' },
  success: { Icon: CheckCircle2, tone: 'text-emerald-700' },
  warning: { Icon: AlertTriangle, tone: 'text-amber-700' },
  error: { Icon: OctagonAlert, tone: 'text-destructive' },
}

const dateFormat = new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short' })

function Item({ n, onRead, onDismiss }: { n: AppNotification; onRead: () => void; onDismiss: () => void }) {
  const { Icon, tone } = ICON[n.severity]
  return (
    <li className={cn('flex items-start gap-2 rounded-lg p-2', !n.read && 'bg-accent/40')}>
      <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', tone)} />
      <button type="button" onClick={onRead} className="min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          {!n.read && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />}
          <span className="truncate">{n.title}</span>
          {!n.read && <span className="sr-only">(sin leer)</span>}
        </span>
        {n.message && <span className="mt-0.5 block text-xs text-muted-foreground">{n.message}</span>}
        {n.createdAt !== undefined && <time dateTime={new Date(n.createdAt).toISOString()} className="mt-0.5 block text-[11px] text-muted-foreground">{dateFormat.format(n.createdAt)}</time>}
      </button>
      <button type="button" onClick={onDismiss} aria-label={`Descartar aviso: ${n.title}`} className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </li>
  )
}

/**
 * Campana de avisos PERSISTENTES con contador real y panel desplegable (estado vacío incluido). Los toasts temporales no se
 * cuentan aquí. Teclado: Enter/Espacio abre, Escape cierra y devuelve el foco, clic fuera cierra. Sin animaciones con
 * `prefers-reduced-motion`. El badge es propio (inspirado visualmente en el «Notification Badge» de SmoothUI; no se ha copiado código).
 */
export function NotificationBell({ className }: { className?: string }) {
  const { notifications, unread, markRead, markAllRead, dismiss, clear } = useNotifications()
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const text = badgeText(unread)

  useEffect(() => {
    if (!open) return
    panelRef.current?.focus()
    const onDown = (event: PointerEvent) => {
      const t = event.target as Node
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || !open) return
    event.stopPropagation() // que el Escape del AI Dock o del mapa no actúe a la vez
    setOpen(false)
    buttonRef.current?.focus()
  }

  return (
    <div className={cn('relative', className)} onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={bellLabel(unread)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="notifications-panel"
        onClick={() => setOpen((v) => !v)}
        className="relative grid size-9 place-items-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
      >
        <Bell aria-hidden="true" className="size-5" />
        {text && (
          <span key={text} aria-hidden="true" data-badge className="animate-in zoom-in-50 absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground duration-200 motion-reduce:animate-none">
            {text}
          </span>
        )}
      </button>
      {open && (
        <div
          id="notifications-panel"
          ref={panelRef}
          role="dialog"
          aria-label="Notificaciones"
          tabIndex={-1}
          className="animate-in fade-in absolute top-full right-0 z-40 mt-2 w-[min(24rem,calc(100vw-1rem))] glass-popover rounded-xl p-2 outline-none duration-150 motion-reduce:animate-none"
        >
          <div className="flex items-center justify-between gap-2 px-1 pb-1">
            <h2 className="text-sm font-semibold">Notificaciones</h2>
            {notifications.length > 0 && (
              <div className="flex gap-1">
                <button type="button" onClick={markAllRead} disabled={unread === 0} className="rounded px-1.5 py-0.5 text-xs text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 disabled:no-underline">
                  Marcar todas como leídas
                </button>
                <button type="button" onClick={clear} className="rounded px-1.5 py-0.5 text-xs text-muted-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  Limpiar
                </button>
              </div>
            )}
          </div>
          {notifications.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">No hay avisos.</p>
          ) : (
            <ul className="max-h-80 space-y-1 overflow-y-auto">
              {notifications.map((n) => (
                <Item key={n.id} n={n} onRead={() => markRead(n.id)} onDismiss={() => dismiss(n.id)} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
