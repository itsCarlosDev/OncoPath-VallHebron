import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { ComparisonApiError, fetchPatientComparison } from '@/lib/comparisonApi'
import { NODE_H, NODE_W, NOT_OMISSION_NOTE, REASON_LABEL, STATUS_LABEL, layoutGraph, nodeLabel, statusMap, summarize } from '@/lib/clinicalPathway'
import type { ActivityStatus, PatientComparison, PlacedNode } from '@/lib/clinicalPathway'
import { formatDateTime } from '@/lib/patientJourney'
import { cn } from '@/lib/utils'
import { PathwayViewport } from './PathwayViewport'

type Remote = { status: 'loading' } | { status: 'error'; message: string; code: number | null } | { status: 'ready'; data: PatientComparison }

const NODE_STYLE: Record<ActivityStatus | 'none', string> = {
  observed_activity: 'fill-primary/15 stroke-primary',
  unrecorded_activity: 'fill-warning/10 stroke-warning',
  insufficient_information: 'fill-muted stroke-border [stroke-dasharray:4_3]',
  none: 'fill-card stroke-border',
}
const STATUS_ORDER: ActivityStatus[] = ['observed_activity', 'unrecorded_activity', 'insufficient_information']

const clip = (text: string, max = 26) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** Comparación del paciente con la vía de referencia y el escenario elegido: una sola carga para todas las pestañas. */
// oxlint-disable-next-line react/only-export-components
export function usePatientComparison(nhc: string) {
  const [scenario, setScenario] = useState<number | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<Remote>({ status: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    fetchPatientComparison(nhc, scenario, controller.signal)
      .then((data) => setState({ status: 'ready', data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const known = error instanceof ComparisonApiError
        setState({ status: 'error', message: error instanceof Error ? error.message : 'Error inesperado', code: known ? error.status : null })
      })
    return () => controller.abort()
  }, [nhc, scenario, attempt])

  const retry = useCallback(() => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [])
  const choose = useCallback((value: number | null) => {
    setState({ status: 'loading' })
    setScenario(value)
  }, [])
  return { state, scenario, choose, retry }
}
export type PatientComparisonState = ReturnType<typeof usePatientComparison>

export function ComparisonControls({ comparison }: { comparison: PatientComparisonState }) {
  const id = useId()
  const { state, scenario, choose } = comparison
  const scenarios = state.status === 'ready' ? state.data.graph.scenarios : [1, 2, 3, 4]
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <p className="text-xs text-muted-foreground">Comparación descriptiva con las prestaciones registradas; no es un juicio clínico.</p>
      <div className="grid gap-1 text-xs text-muted-foreground">
        <label htmlFor={id}>Escenario (solo si lo indica el equipo clínico)</label>
        <select id={id} value={scenario ?? ''} onChange={(e) => choose(e.target.value === '' ? null : Number(e.target.value))} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground">
          <option value="">No establecido</option>
          {scenarios.map((s) => (
            <option key={s} value={s}>Escenario {s}</option>
          ))}
        </select>
      </div>
    </div>
  )
}

function Pending({ comparison }: { comparison: PatientComparisonState }) {
  const { state, retry } = comparison
  if (state.status === 'loading') {
    return (
      <div aria-busy="true" className="space-y-2">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    )
  }
  if (state.status !== 'error') return null
  return state.code === 404 ? <EmptyState title="Vía de referencia no disponible" message={state.message} /> : <ErrorState title="No se pudo comparar con la vía" message={state.message} onRetry={retry} />
}

function Chip({ tone, children }: { tone: 'ok' | 'warn' | 'muted' | 'bad'; children: string }) {
  const style = { ok: 'border-primary/50 bg-primary/10', warn: 'border-warning-border bg-warning/10', muted: 'bg-muted', bad: 'border-destructive/50 bg-destructive/10' }[tone]
  return <span className={cn('rounded-full border px-2.5 py-1 text-xs', style)}>{children}</span>
}

export function ComparisonChips({ data }: { data: PatientComparison }) {
  const summary = summarize(data.comparison)
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5" aria-label="Resumen de la comparación">
        <Chip tone="ok">{`${summary.observed} realizadas (registradas)`}</Chip>
        <Chip tone="warn">{`${summary.unrecorded} sin registro`}</Chip>
        <Chip tone="muted">{`${summary.insufficient} con información insuficiente`}</Chip>
        <Chip tone="bad">{`${summary.deviations} posibles desviaciones de orden`}</Chip>
        <Chip tone="muted">{`${summary.additional} eventos adicionales`}</Chip>
      </div>
      {data.comparison.comparison_status === 'insufficient_information' && <p className="text-sm text-muted-foreground">Hay muy pocas actividades observadas coincidentes con la vía: no se concluye qué falta.</p>}
    </div>
  )
}

function NotOmission() {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-warning-border bg-warning/10 p-2 text-xs">
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> {NOT_OMISSION_NOTE} Las prestaciones marcadas como excluidas en la importación (rojo) no cuentan como evidencia.
    </p>
  )
}

/** Fechas de los eventos asociados, tal como vienen en la respuesta; lo que no tiene fecha se dice, no se estima. */
function Events({ data, ids }: { data: PatientComparison; ids: string[] }) {
  const byId = useMemo(() => new Map(data.timeline.map((e) => [e.event_id, e])), [data])
  if (ids.length === 0) return null
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">{ids.length} evento(s) con sus fechas</summary>
      <ul className="max-h-40 overflow-auto pl-3">
        {ids.map((id) => {
          const event = byId.get(id)
          return <li key={id}>{event?.time ? formatDateTime(event.time, event.time.length > 10) : 'Sin fecha'}{event?.label && ` · ${event.label}`}{event?.decision && ` · ${event.decision}`}</li>
        })}
      </ul>
    </details>
  )
}

function Fold({ title, count, children, open }: { title: string; count: number; children: ReactNode; open?: boolean }) {
  return (
    <details className="rounded-xl border" open={open}>
      <summary className="cursor-pointer p-3 text-sm font-medium">{title} ({count})</summary>
      <div className="max-h-96 overflow-auto border-t p-3">{children}</div>
    </details>
  )
}

function Graph({ data, deviationNodes }: { data: PatientComparison; deviationNodes: Set<string> }) {
  const layout = useMemo(() => layoutGraph(data.graph, statusMap(data.comparison)), [data])
  const eventCount = useMemo(() => new Map(data.comparison.activities.map((a) => [a.node_id, a.event_ids.length])), [data])
  const marker = useId()
  const pad = 8
  const width = layout.width + pad * 2
  const height = layout.height + pad * 2 + (layout.detached > 0 ? 24 : 0)
  const point = (n: PlacedNode, side: 'out' | 'in') => ({ x: n.x + pad + (side === 'out' ? NODE_W : 0), y: n.y + pad + NODE_H / 2 })
  return (
    <PathwayViewport width={width} height={height} label="Vía de referencia con el recorrido observado">
      {(scale) => (
        <svg role="img" aria-label="Grafo de la vía clínica de referencia; el estado de cada actividad está en la lista inferior" width={width * scale} height={height * scale} viewBox={`0 0 ${width} ${height}`} className="max-w-none">
          <defs>
            <marker id={marker} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0L8 4L0 8z" className="fill-muted-foreground" />
            </marker>
          </defs>
          {layout.edges.map(({ id, from, to }) => {
            const a = point(from, 'out')
            const b = point(to, 'in')
            const mid = (a.x + b.x) / 2
            return <path key={id} d={`M${a.x} ${a.y}C${mid} ${a.y} ${mid} ${b.y} ${b.x - 1} ${b.y}`} fill="none" className="stroke-muted-foreground/60" strokeWidth={1} markerEnd={`url(#${marker})`} />
          })}
          {layout.detached > 0 && (
            <text x={pad} y={(layout.nodes.filter((n) => n.layer >= 0).reduce((m, n) => Math.max(m, n.y), 0) || 0) + NODE_H + pad + 22} className="fill-muted-foreground text-[11px]">
              Nodos sin conexión en el grafo ({layout.detached}): su posición en la vía no se puede determinar
            </text>
          )}
          {layout.nodes.map((n) => {
            const status = n.status ?? 'none'
            const count = eventCount.get(n.id) ?? 0
            return (
              <g key={n.id} transform={`translate(${n.x + pad} ${n.y + pad})`}>
                <title>{`${nodeLabel(n)} · ${n.status ? STATUS_LABEL[n.status] : 'Sin comparación (no es una actividad)'}`}</title>
                <rect width={NODE_W} height={NODE_H} rx={8} className={cn(NODE_STYLE[status])} strokeWidth={deviationNodes.has(n.id) ? 3 : 1.25} />
                {deviationNodes.has(n.id) && <rect width={NODE_W} height={NODE_H} rx={8} fill="none" className="stroke-destructive" strokeWidth={2} strokeDasharray="5 3" />}
                <text x={8} y={18} className="fill-foreground text-[11px] font-medium">{clip(nodeLabel(n))}</text>
                <text x={8} y={34} className="fill-muted-foreground text-[10px]">
                  {n.status ? (n.status === 'observed_activity' ? `${count} evento${count === 1 ? '' : 's'}` : STATUS_LABEL[n.status]) : n.role}
                </text>
              </g>
            )
          })}
        </svg>
      )}
    </PathwayViewport>
  )
}

const deviationNodesOf = (data: PatientComparison) => new Set(data.comparison.possible_deviations.flatMap((d) => [d.expected_before, d.expected_after]))

/** Pestaña «Vía clínica»: grafo de referencia con lo observado y, plegado, el estado de cada actividad. */
export function PathwayGraphView({ comparison }: { comparison: PatientComparisonState }) {
  const { state, retry } = comparison
  const data = state.status === 'ready' ? state.data : null
  const deviationNodes = useMemo(() => (data ? deviationNodesOf(data) : new Set<string>()), [data])
  return (
    <section aria-labelledby="pathway-title" className="space-y-3">
      <h2 id="pathway-title" className="text-base font-semibold">Vía clínica de referencia</h2>
      <ComparisonControls comparison={comparison} />
      <Pending comparison={comparison} />
      {data && (
        <>
          <ComparisonChips data={data} />
          <Graph data={data} deviationNodes={deviationNodes} />
          <p className="text-xs text-muted-foreground" aria-hidden="true">▭ azul: realizada · ámbar: sin registro · gris discontinuo: insuficiente · borde rojo discontinuo: posible desviación</p>
          <NotOmission />
          {STATUS_ORDER.map((status) => {
            const items = data.comparison.activities.filter((a) => a.status === status)
            if (items.length === 0) return null
            return (
              <Fold key={status} title={`Actividades de la vía · ${STATUS_LABEL[status]}`} count={items.length}>
                <ul className="space-y-1 text-sm" aria-label={`Actividades: ${STATUS_LABEL[status]}`}>
                  {items.map((a) => (
                    <li key={a.node_id} className="rounded-lg border px-2 py-1">
                      <span className="font-medium">{a.label || a.node_id}</span> — {STATUS_LABEL[a.status]}
                      {a.reason && <span className="block text-xs text-muted-foreground">{REASON_LABEL[a.reason] ?? a.reason}</span>}
                      <Events data={data} ids={a.event_ids} />
                    </li>
                  ))}
                </ul>
              </Fold>
            )
          })}
          <Button variant="ghost" size="xs" onClick={retry}>Recargar comparación</Button>
        </>
      )}
    </section>
  )
}

/** Pestaña «Desviaciones»: posibles inversiones de orden, actividades fuera de la vía y límites de la comparación. */
export function DeviationsView({ comparison }: { comparison: PatientComparisonState }) {
  const data = comparison.state.status === 'ready' ? comparison.state.data : null
  const nodeById = useMemo(() => new Map(data?.graph.nodes.map((n) => [n.id, n]) ?? []), [data])
  const name = (id: string) => nodeLabel(nodeById.get(id) ?? { id, label: null })
  return (
    <section aria-labelledby="deviations-title" className="space-y-3">
      <h2 id="deviations-title" className="text-base font-semibold">Desviaciones respecto a la vía</h2>
      <ComparisonControls comparison={comparison} />
      <Pending comparison={comparison} />
      {data && (
        <>
          <ComparisonChips data={data} />
          <NotOmission />
          <Fold title="Posibles desviaciones de orden" count={data.comparison.possible_deviations.length} open={data.comparison.possible_deviations.length > 0 && data.comparison.possible_deviations.length <= 8}>
            {data.comparison.possible_deviations.length === 0 ? (
              <p className="text-xs text-muted-foreground">Ninguna con orden inequívoco.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {data.comparison.possible_deviations.map((d) => (
                  <li key={`${d.expected_before}-${d.expected_after}`} className="rounded-lg border border-destructive/40 px-2 py-1">
                    «{name(d.expected_after)}» consta antes que «{name(d.expected_before)}», al revés del orden de la vía.
                    <Events data={data} ids={d.event_ids} />
                  </li>
                ))}
              </ul>
            )}
          </Fold>
          <Fold title="Actividades adicionales (fuera de la vía)" count={data.comparison.additional_activities.length}>
            {data.comparison.additional_activities.length === 0 ? (
              <p className="text-xs text-muted-foreground">Ninguna.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {data.comparison.additional_activities.map((a) => (
                  <li key={`${a.category}-${a.label}`} className="rounded-lg border px-2 py-1">
                    {a.label || '(sin descripción)'} <span className="text-xs text-muted-foreground">· {a.category} · ×{a.n_events}</span>
                    <Events data={data} ids={a.event_ids} />
                  </li>
                ))}
              </ul>
            )}
          </Fold>
          <ul className="list-disc pl-5 text-xs text-muted-foreground">
            {data.comparison.limitations.map((l) => <li key={l}>{l}</li>)}
          </ul>
        </>
      )}
    </section>
  )
}
