import type { ReactNode } from 'react'
import { AlertTriangle, Inbox } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const PANEL = 'flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-10 text-center'

/** Sin resultados: distinto de «cargando» y de «error». No inventa datos. */
export function EmptyState({ title = 'Sin datos', message, action, className }: { title?: string; message: string; action?: ReactNode; className?: string }) {
  return (
    <div className={cn(PANEL, className)}>
      <Inbox aria-hidden="true" className="size-6 text-muted-foreground" />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-sm text-sm text-muted-foreground">{message}</p>
      {action}
    </div>
  )
}

/** Fallo real de la operación, con reintento opcional. `role="alert"` lo anuncia a lectores de pantalla. */
export function ErrorState({ title = 'No se han podido cargar los datos', message, onRetry, className }: { title?: string; message: string; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={cn(PANEL, 'border-destructive/40', className)}>
      <AlertTriangle aria-hidden="true" className="size-6 text-destructive" />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-sm text-sm text-destructive">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Reintentar
        </Button>
      )}
    </div>
  )
}
