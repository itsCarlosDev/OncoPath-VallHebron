import type { ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

type Props = {
  label: string
  /** Valor ya formateado. `undefined` + `loading` muestra skeleton; nunca se inventa un valor durante la carga. */
  value?: ReactNode
  hint?: string
  loading?: boolean
  /** Marca visible de datos no reales (fixtures, simulaciones). */
  badge?: string
  className?: string
}

/** Tarjeta de métrica. Sin animaciones infinitas ni contadores falsos: muestra el dato tal cual llega. */
export function KpiCard({ label, value, hint, loading, badge, className }: Props) {
  return (
    <div className={cn('rounded-xl border bg-card/70 p-4', className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {badge && <span className="rounded border border-warning-border px-1.5 text-[10px] tracking-wide text-warning uppercase">{badge}</span>}
      </div>
      {loading ? (
        <Skeleton className="mt-2 h-8 w-24" />
      ) : (
        <p className="mt-1 text-2xl font-semibold tabular-nums">{value ?? '—'}</p>
      )}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
