import { useEffect } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Severity, Toast } from './notifications'
import { useNotifications } from './NotificationsProvider'

const TONE: Record<Severity, string> = {
  info: 'border-sky-600/40',
  success: 'border-emerald-600/40',
  warning: 'border-warning-border',
  error: 'border-destructive/40',
}

function ToastItem({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  useEffect(() => {
    const id = window.setTimeout(onClose, toast.durationMs)
    return () => window.clearTimeout(id)
  }, [toast.durationMs, onClose])
  return (
    <li className={cn('animate-in fade-in slide-in-from-right-4 pointer-events-auto flex items-start gap-2 rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl duration-200 motion-reduce:animate-none', TONE[toast.severity])}>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{toast.title}</p>
        {toast.message && <p className="mt-0.5 text-xs text-muted-foreground">{toast.message}</p>}
      </div>
      <button type="button" onClick={onClose} aria-label="Cerrar aviso temporal" className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </li>
  )
}

/** Avisos TEMPORALES (toasts): se retiran solos y no cuentan en la campana. Región `aria-live` educada, sin capturar clics fuera de ellos. */
export function ToastViewport() {
  const { toasts, dismissToast } = useNotifications()
  return (
    <ul role="status" aria-live="polite" aria-label="Avisos temporales" className="pointer-events-none fixed top-[calc(4rem+var(--safe-top))] right-[max(0.75rem,var(--safe-right))] z-[48] flex w-[min(22rem,calc(100vw-1.5rem))] flex-col gap-2">
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onClose={() => dismissToast(t.id)} />
      ))}
    </ul>
  )
}
