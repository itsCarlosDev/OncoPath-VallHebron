import { useCallback, useEffect, useState } from 'react'
import { ExcelDecisions } from '@/components/dataadmin/ExcelDecisions'
import { Notice } from '@/components/dataadmin/common'
import { CsvImports, SavedRules } from '@/components/dataadmin/RulesAndImports'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { fetchStatus } from '@/lib/dataAdminApi'
import type { AdminStatus } from '@/lib/dataAdminApi'

type Remote = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: AdminStatus }

/**
 * Administración de datos clínicos: importar el Excel de decisiones médicas, revisar y corregir la clasificación,
 * confirmar reglas versionadas y cargar prestaciones con ellas. Todo es local: nada sale del equipo.
 */
export default function DataAdminPage() {
  const [state, setState] = useState<Remote>({ status: 'loading' })
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    let alive = true
    fetchStatus()
      .then((data) => alive && setState({ status: 'ready', data }))
      .catch((error: unknown) => alive && setState({ status: 'error', message: error instanceof Error ? error.message : 'Error inesperado' }))
    return () => {
      alive = false
    }
  }, [tick])

  if (state.status === 'loading') return <Skeleton className="h-64 w-full rounded-xl" aria-busy="true" />
  if (state.status === 'error') return <ErrorState title="No se pudo consultar la administración de datos" message={state.message} onRetry={refresh} />
  const { data } = state
  if (!data.configured) {
    return <EmptyState title="Administración de datos no configurada" message="Define HACK_INGESTION_DIR con una carpeta local fuera de Git y reinicia la API. Los ficheros se guardan solo ahí." />
  }
  return (
    <div className="space-y-4">
      <h1 className="sr-only">Administración de datos clínicos</h1>
      <Notice>
        Los datos se procesan solo en este equipo. {data.active_view ? 'Hay una vista procesada activa: el explorador, los recorridos y la comparación la usan y respetan las exclusiones.' : 'Aún no hay vista procesada activa: confirma una importación para activarla.'}
      </Notice>
      <ExcelDecisions onConfirmed={refresh} />
      <SavedRules version={data.rules?.version ?? 0} />
      <CsvImports status={data} onChange={refresh} />
    </div>
  )
}
