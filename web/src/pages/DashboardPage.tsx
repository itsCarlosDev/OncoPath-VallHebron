import { RefreshCw } from 'lucide-react'
import { PageHeaderActions } from '@/app/headerSlot'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/data/DataTable'
import type { Column, DataTableState } from '@/components/data/DataTable'
import { KpiCard } from '@/components/data/KpiCard'
import { useSummary } from '@/app/summary'
import type { GroupStat } from '@/lib/contracts'

const COLUMNS: readonly Column<GroupStat>[] = [
  { key: 'group', header: 'Grupo', cell: (g) => g.group, rowHeader: true },
  { key: 'count', header: 'N', cell: (g) => g.count },
  { key: 'total', header: 'Total', cell: (g) => g.total },
  { key: 'mean', header: 'Media', cell: (g) => g.mean },
]

/** Resumen REAL de `/api/summary`. Los KPIs son derivaciones directas de ese resumen (sin valores inventados). */
export default function DashboardPage() {
  const { state, retry } = useSummary()
  const loading = state.status === 'loading'
  const ready = state.status === 'ready' ? state.data : undefined

  const table: DataTableState<GroupStat> =
    state.status === 'ready' ? { status: 'ready', rows: state.data.groups } : state.status === 'error' ? { status: 'error', message: state.message } : { status: 'loading' }

  return (
    <section className="space-y-4">
      {/* El título visible lo da la cabecera global; este encabezado es solo para lectores de pantalla. */}
      <h1 className="sr-only">Dashboard</h1>
      <PageHeaderActions>
        <Button variant="outline" size="sm" onClick={retry} disabled={loading} aria-label={state.status === 'error' ? 'Reintentar' : 'Actualizar'}>
          <RefreshCw aria-hidden="true" className={loading ? 'animate-spin motion-reduce:animate-none' : ''} />
          <span className="hidden sm:inline">{state.status === 'error' ? 'Reintentar' : 'Actualizar'}</span>
        </Button>
      </PageHeaderActions>

      {state.status !== 'error' && (
        <div className="grid gap-3 sm:grid-cols-3">
          <KpiCard label="Filas" value={ready?.row_count} loading={loading} />
          <KpiCard label="Grupos" value={ready?.groups.length} loading={loading} />
          <KpiCard label="Total acumulado" value={ready?.groups.reduce((sum, g) => sum + g.total, 0)} loading={loading} hint="Suma de los totales por grupo" />
        </div>
      )}

      <DataTable
        columns={COLUMNS}
        state={table}
        getRowKey={(g) => g.group}
        caption="Resumen por grupo"
        onRetry={retry}
        emptyMessage="Sin datos: el resumen no contiene grupos."
      />
    </section>
  )
}
