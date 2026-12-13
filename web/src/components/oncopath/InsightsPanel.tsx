import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { fetchInsights } from '@/lib/oncopathApi'
import type { Insight, InsightKind, InsightsReport } from '@/lib/oncopathApi'
import { paginate } from '@/lib/oncopathTree'
import { Pager } from './Pager'

const titles: Record<InsightKind, string> = {
  load: 'Carga temporal registrada',
  deterioration: 'Aumento frente al periodo anterior',
  pre_treatment: 'Tiempo registrado antes del tratamiento',
  association: 'Diferencia entre grupos observados',
  pattern: 'Variabilidad o repeticiones',
}
const review: Record<InsightKind, string> = {
  load: 'Revisar cómo se vinculan las órdenes con las prestaciones y qué parte del intervalo corresponde a programación clínica.',
  deterioration: 'Contrastar cambios de agenda, criterios de registro y composición de los pacientes con el servicio.',
  pre_treatment: 'Revisar qué prestaciones precedieron al tratamiento y si sus tiempos se solapan.',
  association: 'Comprobar si la indicación, la complejidad y la composición de los grupos explican la diferencia.',
  pattern: 'Distinguir seguimientos programados y actividad paralela de repeticiones que necesiten revisión.',
}
const format = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 })
const hours = (value: number) => format.format(value) + ' h'

type State = { key: string; report: InsightsReport } | { key: string; error: string }

export function InsightsPanel({ query, onLocate }: { query: string; onLocate: (item: Insight, alternative?: boolean) => void }) {
  const [state, setState] = useState<State | null>(null)
  const [retry, setRetry] = useState(0)
  const key = query + ':' + retry
  useEffect(() => {
    const controller = new AbortController()
    fetchInsights(new URLSearchParams(query), controller.signal)
      .then((report) => setState({ key, report }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ key, error: error instanceof Error ? error.message : 'Error de consulta' })
      })
    return () => controller.abort()
  }, [query, key])
  const current = state?.key === key ? state : null
  const report = current && 'report' in current ? current.report : null
  const [paging, setPaging] = useState({ key: '', page: 0 })
  const view = paginate(report?.findings ?? [], paging.key === key ? paging.page : 0, 3)
  return <section aria-labelledby="insights-heading" className="space-y-4 rounded-xl border bg-card p-4">
    <h2 id="insights-heading" className="text-xl font-semibold">Hallazgos y oportunidades de mejora</h2>
    {!current && <Skeleton className="h-32 w-full" aria-busy="true" />}
    {current && 'error' in current && <ErrorState title="Informe no disponible" message={current.error} onRetry={() => setRetry((value) => value + 1)} />}
    {report && <>
      <p className="text-sm text-muted-foreground">Periodo observado: {report.window.join(' a ')}. Comparación histórica: {report.historical_window.join(' a ')}.</p>
      {report.findings.length === 0 && <p className="text-sm">Los datos no reúnen la cobertura y el número de pacientes necesarios para destacar un hallazgo.</p>}
      <ol className="space-y-3">{report.findings.map((item, index) => <li
        key={JSON.stringify([item.metric, item.label, item.previous, item.service])}
        className={`space-y-2 rounded-lg border p-3 ${index === 0 ? 'border-primary bg-primary/5' : ''} ${index >= view.start && index < view.start + view.items.length ? '' : 'hidden print:list-item'}`}
      >
        <h3 className="font-semibold">{titles[item.kind]} · {item.previous && item.previous + ' → '}{item.label}</h3>
        <p className="text-sm">{item.service ?? 'Servicio solicitante sin dato'} · {format.format(item.affected)} pacientes de {format.format(item.patients)}</p>
        <p className="text-sm">{item.metric === 'wait' ? 'Orden a realización' : 'Intervalo entre prestaciones'} · mediana {hours(item.median)} · P90 {hours(item.p90)}</p>
        <p className="text-sm">{review[item.kind]}</p>
        <details className="space-y-1 text-sm">
          <summary className="cursor-pointer font-medium">Examinar evidencia</summary>
          <p>{item.valid} de {item.observations} observaciones válidas · cobertura {format.format(item.coverage * 100)} % · IQR {hours(item.iqr)}.</p>
          <p>{item.excluded} observaciones excluidas. {item.remains_in_top_after_sensitivity ? 'El grupo se mantiene entre los primeros en la prueba de sensibilidad.' : 'La posición cambia en la prueba de sensibilidad.'}</p>
          {item.observed_hours != null && <p>Carga acumulada de esta fila: {hours(item.observed_hours)}. Puede solaparse con otros tiempos.</p>}
          {item.observed_phases.map(({ phase, patients }) => <p key={phase}>
            {phase === 'staging' ? 'Imagen de estadiaje' : phase === 'treatment' ? 'Tratamiento identificado' : 'Posterior al primer tratamiento'}: {patients} pacientes.
          </p>)}
          {item.observed_phases.some((row) => row.phase === 'after_first_treatment') &&
            <p>La fecha posterior al tratamiento no confirma por sí sola una visita de seguimiento.</p>}
          {item.historical
            ? <ul>{item.historical.segments.map((row) => <li key={row.segment}>{row.segment}: mediana histórica {hours(row.historical_median)} ({row.historical_valid_patients} pacientes).</li>)}</ul>
            : <p>Referencia histórica comparable no disponible.</p>}
          {item.excess_hours !== null && <p>Exceso observado frente al histórico {hours(item.excess_hours)}.</p>}
          {item.associated_segments.map((row) => <p key={row.segment}>{row.segment}: mediana {hours(row.median)}, {row.patients} pacientes.</p>)}
          {item.other_findings.length > 0 && <p>Otras señales en el mismo grupo: {item.other_findings.map((other) => titles[other.kind]).join(', ')}.</p>}
          <p>{report.method.history} {report.method.priority} {report.method.limits}</p>
        </details>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => onLocate(item)}>Ver en la vía clínica</Button>
          <Button size="sm" variant="outline" onClick={() => onLocate(item, true)}>Explorar alternativa TO-BE</Button>
        </div>
      </li>)}</ol>
      <Pager page={view.page} pages={view.pages} onPage={(page) => setPaging({ key, page })} label="Páginas de hallazgos" />
    </>}
  </section>
}
