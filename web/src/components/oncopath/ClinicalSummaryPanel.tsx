import { useEffect, useState } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { fetchClinicalSummary } from '@/lib/oncopathApi'
import type { ClinicalSummary } from '@/lib/oncopathApi'
import { formatPct } from '@/lib/variantsApi'

const fmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 })
type Result = { key: string; data: ClinicalSummary } | { key: string; error: string }

export function ClinicalSummaryPanel({ query = '' }: { query?: string }) {
  const [result, setResult] = useState<Result | null>(null)
  const [retry, setRetry] = useState(0)
  const key = query + ':' + retry
  useEffect(() => {
    const controller = new AbortController()
    fetchClinicalSummary(query, controller.signal)
      .then((data) => setResult({ key, data }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResult({ key, error: error instanceof Error ? error.message : 'Error de consulta' })
      })
    return () => controller.abort()
  }, [query, key])
  const current = result?.key === key ? result : null
  const data = current && 'data' in current ? current.data : null
  return <section aria-labelledby="clinical-summary" className="space-y-3 rounded-xl border bg-card p-4">
    <h2 id="clinical-summary" className="text-lg font-semibold">Resumen por estado clínico · Guía Vall d’Hebron vs. Hospital real</h2>
    {!current && <Skeleton className="h-32 w-full" aria-busy="true" />}
    {current && 'error' in current && <ErrorState title="Resumen no disponible" message={current.error}
      onRetry={() => setRetry((value) => value + 1)} />}
    {data && <>
      <p className="text-sm text-muted-foreground">Base: {fmt.format(data.denominator)} pacientes elegibles para estadiaje con los filtros indicados. {data.definitions.unit}</p>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabla del resumen de estadiaje">
        <table className="w-full min-w-[58rem] border-collapse text-left text-sm">
          <thead><tr className="border-b">
            {['Estado clínico', 'Pacientes y porcentaje', 'Vía más frecuente real', 'Inicio estadiaje → tratamiento',
              'Fin estadiaje → tratamiento · mediana y RIC', 'Objetivo de la guía VH', 'Desviación respecto al objetivo']
              .map((label) => <th scope="col" key={label} className="p-2 align-top font-medium">{label}</th>)}
          </tr></thead>
          <tbody>{data.rows.map((row) => <tr key={row.id} className="border-b align-top">
            <th scope="row" className="p-2 font-medium">{row.label}{row.can_overlap && <small className="block text-muted-foreground">Puede solaparse</small>}</th>
            <td className="p-2">{row.patients === null ? 'No evaluable' : `${fmt.format(row.patients)} (${formatPct(row.pct)})`}</td>
            <td className="p-2">{row.most_frequent
              ? <><span>{row.most_frequent.steps.join(' → ')}</span>{row.most_frequent.truncated && ' · vista truncada'}</>
              : '—'}</td>
            <td className="p-2">{row.start_to_treatment?.median != null ? fmt.format(row.start_to_treatment.median) + ' d' : '—'}</td>
            <td className="p-2">{row.end_to_treatment?.median != null
              ? `${fmt.format(row.end_to_treatment.median)} d [${row.end_to_treatment.q1 == null ? '—' : fmt.format(row.end_to_treatment.q1)}–${row.end_to_treatment.q3 == null ? '—' : fmt.format(row.end_to_treatment.q3)}]`
              : '—'}</td>
            <td className="p-2">{row.guide ?? 'Sin objetivo validado'}</td>
            <td className="p-2">{row.deviation_days == null ? 'No evaluable' : fmt.format(row.deviation_days) + ' d'}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <details className="text-sm text-muted-foreground">
        <summary>Definiciones y límites</summary>
        <p>{data.definitions.start} {data.definitions.end}</p>
        <p>{data.definitions.classification} {data.definitions.guide}</p>
      </details>
    </>}
  </section>
}
