import { useEffect, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { staggerIndex } from '@/lib/stagger'
import { cn } from '@/lib/utils'
import { TableSkeleton } from './TableSkeleton'

export type Column<T> = {
  key: string
  header: string
  cell: (row: T) => ReactNode
  align?: 'left' | 'right'
  /** La celda es el encabezado de la fila (`<th scope="row">`): úsalo en la columna identificadora. */
  rowHeader?: boolean
  /** El encabezado es un botón que llama a `onSort(key)` (requiere la prop `sort`/`onSort` de la tabla). */
  sortable?: boolean
  /** Clases extra para las celdas de la columna (p. ej. ancho máximo y truncado). */
  cellClassName?: string
}

/** Orden vigente que la tabla solo MUESTRA: quien la usa decide si se aplica en el servidor o en memoria. */
export type TableSort = { key: string; dir: 'asc' | 'desc' } | null

/** Selección controlada por el padre. Las claves son las de `getRowKey`. */
export type TableSelection<T> = {
  isSelected: (key: string) => boolean
  onToggle: (key: string, row: T) => void
  /** `none | some | all` para las filas visibles; con `onTogglePage` aparece la casilla del encabezado. */
  pageState?: 'none' | 'some' | 'all'
  onTogglePage?: (on: boolean) => void
  /** Casillas inactivas (p. ej. mientras llega una respuesta nueva y las filas visibles ya no son las vigentes). */
  disabled?: boolean
  /** Texto accesible de la casilla de cada fila. */
  rowLabel?: (row: T) => string
}

export type DataTableState<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; rows: readonly T[] }

type Props<T> = {
  columns: readonly Column<T>[]
  state: DataTableState<T>
  /** Clave ESTABLE por fila (no el índice): con claves estables un refresco no reanima la tabla. */
  getRowKey: (row: T) => string
  /** Título accesible de la tabla (se lee con lectores de pantalla). */
  caption: string
  onRetry?: () => void
  emptyMessage?: string
  /** Entrada escalonada de filas (CSS, respeta prefers-reduced-motion). Por defecto activada. */
  stagger?: boolean
  skeletonRows?: number
  className?: string
  sort?: TableSort
  onSort?: (key: string) => void
  selection?: TableSelection<T>
}

function HeaderCheckbox({ state, onChange, disabled }: { state: 'none' | 'some' | 'all'; onChange: (on: boolean) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'some'
  }, [state])
  return (
    <input ref={ref} type="checkbox" aria-label="Seleccionar las filas de esta página" checked={state === 'all'} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-primary" />
  )
}

/**
 * Tabla semántica con los cuatro estados: loading (skeleton), error (reintento), vacío y datos. Las filas entran con
 * fade + 8 px, una tras otra (máx. `STAGGER_LIMIT`); la animación solo ocurre al montar la fila, nunca retrasa el dato.
 */
export function DataTable<T>({ columns, state, getRowKey, caption, onRetry, emptyMessage = 'No hay filas que mostrar.', stagger = true, skeletonRows = 4, className, sort, onSort, selection }: Props<T>) {
  if (state.status === 'loading') return <TableSkeleton columns={columns.length} rows={skeletonRows} />
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={onRetry} />
  if (state.rows.length === 0) return <EmptyState message={emptyMessage} />

  return (
    <div className={cn('overflow-x-auto rounded-lg border', className)}>
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className={cn('bg-muted/40', stagger && 'row-reveal')}>
          <tr className="border-b">
            {selection && (
              <th scope="col" className="w-10 px-3 py-2">
                {selection.onTogglePage && selection.pageState ? (
                  <HeaderCheckbox state={selection.pageState} onChange={selection.onTogglePage} disabled={selection.disabled} />
                ) : (
                  <span className="sr-only">Selección</span>
                )}
              </th>
            )}
            {columns.map((col) => {
              const active = sort?.key === col.key
              const ariaSort = col.sortable ? (active ? (sort?.dir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined
              return (
                <th key={col.key} scope="col" aria-sort={ariaSort} className={cn('px-3 py-2 font-medium text-muted-foreground', col.align === 'right' && 'text-right')}>
                  {col.sortable && onSort ? (
                    <button
                      type="button"
                      onClick={() => onSort(col.key)}
                      className={cn('inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring', active && 'text-foreground')}
                    >
                      <span>{col.header}</span>
                      {active ? sort?.dir === 'asc' ? <ArrowUp aria-hidden="true" className="size-3.5" /> : <ArrowDown aria-hidden="true" className="size-3.5" /> : <ChevronsUpDown aria-hidden="true" className="size-3.5 opacity-50" />}
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {state.rows.map((row, index) => {
            const step = stagger ? staggerIndex(index) : undefined
            const key = getRowKey(row)
            const selected = selection?.isSelected(key) ?? false
            return (
              <tr
                key={key}
                aria-selected={selection ? selected : undefined}
                className={cn('border-b last:border-b-0 hover:bg-accent/30', selected && 'bg-accent/40', step !== undefined && 'row-reveal')}
                style={step !== undefined ? ({ '--i': step + 1 } as CSSProperties) : undefined}
              >
                {selection && (
                  <td className="w-10 px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={selection.rowLabel ? selection.rowLabel(row) : 'Seleccionar fila'}
                      checked={selected}
                      disabled={selection.disabled}
                      onChange={() => selection.onToggle(key, row)}
                      className="size-4 accent-primary"
                    />
                  </td>
                )}
                {columns.map((col) => {
                  const cls = cn('px-3 py-2', col.align === 'right' && 'text-right tabular-nums', col.cellClassName)
                  return col.rowHeader ? (
                    <th key={col.key} scope="row" className={cn(cls, 'font-normal')}>
                      {col.cell(row)}
                    </th>
                  ) : (
                    <td key={col.key} className={cls}>
                      {col.cell(row)}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
