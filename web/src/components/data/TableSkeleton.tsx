import { Skeleton } from '@/components/ui/skeleton'

/** Aproxima el layout de `DataTable` (cabecera + filas) mientras la carga real está pendiente. */
export function TableSkeleton({ columns = 4, rows = 4, label = 'Cargando datos…' }: { columns?: number; rows?: number; label?: string }) {
  const template = { gridTemplateColumns: `2fr ${'1fr '.repeat(Math.max(columns - 1, 0))}`.trim() }
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="overflow-hidden rounded-lg border">
      <span className="sr-only">{label}</span>
      <div className="grid gap-4 border-b px-3 py-2" style={template}>
        {Array.from({ length: columns }, (_, c) => (
          <Skeleton key={c} className="h-4" style={{ width: c === 0 ? '5rem' : '3rem' }} />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="grid gap-4 border-b px-3 py-3 last:border-b-0" style={template}>
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton key={c} className="h-4" style={{ width: c === 0 ? '6rem' : '3.5rem' }} />
          ))}
        </div>
      ))}
    </div>
  )
}
