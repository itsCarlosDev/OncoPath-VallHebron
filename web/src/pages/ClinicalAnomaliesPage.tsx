import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import {
  loadClinicalAnomalies,
  saveClinicalAnomalyReview,
  saveClinicalAnomalyRule,
  type ClinicalAnomalyResponses,
} from '@/lib/clinicalAnomaliesApi'
import type {
  ClinicalAnomalyAlert,
  ClinicalAnomalyCombination,
  ClinicalAnomalyPriority,
  ClinicalAnomalyReviewStatus,
  ClinicalAnomalyRule,
  ClinicalAnomalyRuleStatus,
} from '@/lib/contracts'

const reviewStatuses: Record<ClinicalAnomalyReviewStatus, string> = {
  pending: 'Pendiente',
  validated: 'Validada',
  confirmed_anomaly: 'Anomalía confirmada',
  needs_context: 'Requiere contexto',
}
const reviewActions: Record<ClinicalAnomalyReviewStatus, string> = {
  pending: 'Volver a pendiente',
  validated: 'Validar alerta',
  confirmed_anomaly: 'Confirmar anomalía',
  needs_context: 'Pedir contexto',
}
const ruleStatuses: Record<ClinicalAnomalyRuleStatus, string> = {
  validated: 'Validada',
  requires_review: 'Requiere revisión',
  needs_context: 'Requiere contexto',
  restricted: 'Restringida',
}
const priorities: Record<ClinicalAnomalyPriority, string> = {
  high: 'Alta', medium: 'Media', low: 'Baja',
}
const priorityStyles: Record<ClinicalAnomalyPriority, string> = {
  high: 'bg-destructive/10 text-destructive',
  medium: 'bg-primary/10 text-foreground',
  low: 'bg-muted text-muted-foreground',
}
const field = 'grid min-w-0 content-start gap-1.5 text-sm font-medium'
const select = 'h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm font-normal focus-visible:outline-2 focus-visible:outline-ring'
const card = 'min-w-0 rounded-xl border border-border bg-card p-4'
const pageSize = 10
const number = new Intl.NumberFormat('es')
const percent = new Intl.NumberFormat('es', { style: 'percent', maximumFractionDigits: 2 })
const dateTime = new Intl.DateTimeFormat('es', { dateStyle: 'short', timeStyle: 'short' })

type ResourceState<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; message: string }
type Resource = keyof ClinicalAnomalyResponses

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'La operación no se pudo completar.'
}

function useAnomalyResource<K extends Resource>(resource: K, query = '', revision = 0) {
  type Data = ClinicalAnomalyResponses[K]
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ key: string; revision: number; state: ResourceState<Data> }>()
  const key = JSON.stringify([resource, query, attempt])

  useEffect(() => {
    const controller = new AbortController()
    void loadClinicalAnomalies(resource, query, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ key, revision, state: { status: 'ready', data } })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({ key, revision, state: { status: 'error', message: errorMessage(error) } })
        }
      })
    return () => controller.abort()
  }, [resource, query, key, revision])

  return {
    state: result?.key === key ? result.state : { status: 'loading' } as const,
    refreshing: result?.key === key && result.revision !== revision,
    retry: () => setAttempt((value) => value + 1),
  }
}

function Loading({ label }: { label: string }) {
  return (
    <div role="status" className="space-y-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  )
}

function ResourcePanel<T>({ state, retry, refreshing, label, children }: {
  state: ResourceState<T>; retry: () => void; refreshing: boolean; label: string; children: (data: T) => ReactNode
}) {
  if (state.status === 'loading') return <Loading label={label} />
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={retry} />
  return (
    <>
      {refreshing && <p role="status" className="text-sm text-muted-foreground">Actualizando…</p>}
      {children(state.data)}
    </>
  )
}

export default function ClinicalAnomaliesPage() {
  const status = useAnomalyResource('status')
  const [pane, setPane] = useState<'alerts' | 'rules'>('alerts')
  const [revision, setRevision] = useState(0)
  const [notice, setNotice] = useState('')
  function onSaved(message: string) {
    setNotice(message)
    setRevision((value) => value + 1)
  }

  return (
    <section className="mx-auto w-full max-w-5xl space-y-5">
      <h1 className="sr-only">Anomalías clínicas</h1>
      <ResourcePanel {...status} label="Comprobando disponibilidad de la demo…">
        {(data) => data.enabled ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-sm font-medium">Demo sintética</p>
              <div role="group" aria-label="Área de revisión" className="flex flex-wrap gap-2">
                <Button type="button" variant={pane === 'alerts' ? 'default' : 'outline'} aria-pressed={pane === 'alerts'} onClick={() => setPane('alerts')}>Alertas agrupadas</Button>
                <Button type="button" variant={pane === 'rules' ? 'default' : 'outline'} aria-pressed={pane === 'rules'} onClick={() => setPane('rules')}>Reglas generales</Button>
              </div>
            </div>
            <div role="status" className={notice ? 'rounded-lg border border-primary/30 px-3 py-2 text-sm' : 'sr-only'}>{notice}</div>
            {pane === 'alerts'
              ? <Alerts key="alerts" revision={revision} onSaved={onSaved} />
              : <Rules key="rules" revision={revision} onSaved={onSaved} />}
          </>
        ) : (
          <EmptyState title="Demo deshabilitada" message="Activa el modo de demo sintética en la API para consultar y revisar alertas." action={<Button variant="outline" onClick={status.retry}>Comprobar disponibilidad</Button>} />
        )}
      </ResourcePanel>
    </section>
  )
}

function Alerts({ revision, onSaved }: { revision: number; onSaved: (message: string) => void }) {
  const [filters, setFilters] = useState('')
  const [offset, setOffset] = useState(0)
  const [expanded, setExpanded] = useState<string>()
  const query = new URLSearchParams(filters)
  query.set('offset', String(offset))
  query.set('limit', String(pageSize))
  const alerts = useAnomalyResource('alerts', query.toString(), revision)

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const next = new URLSearchParams()
    for (const field of ['service', 'prestation', 'priority', 'status']) {
      const value = String(values.get(field) ?? '').trim()
      if (value) next.set(field, value)
    }
    setOffset(0)
    setExpanded(undefined)
    setFilters(next.toString())
  }

  return (
    <>
      <form aria-label="Filtros de alertas" onSubmit={apply} className={`${card} grid gap-3 sm:grid-cols-2 lg:grid-cols-4`}>
        <label htmlFor="anomaly-filter-service" className={field}>Servicio solicitante<Input id="anomaly-filter-service" name="service" maxLength={256} /></label>
        <label htmlFor="anomaly-filter-prestation" className={field}>Prestación solicitada<Input id="anomaly-filter-prestation" name="prestation" maxLength={256} /></label>
        <label className={field}>Prioridad estadística
          <select name="priority" className={select}>
            <option value="">Todas</option>
            {Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className={field}>Estado de revisión
          <select name="status" className={select}>
            <option value="">Todos</option>
            {Object.entries(reviewStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
          <Button type="submit">Aplicar filtros</Button>
          <Button type="reset" variant="outline" onClick={() => { setFilters(''); setOffset(0); setExpanded(undefined) }}>Limpiar filtros</Button>
        </div>
      </form>

      <ResourcePanel {...alerts} label="Cargando alertas…">
        {({ summary, alerts: items, total, thresholds }) => (
          <>
            <dl className="grid gap-2 sm:grid-cols-3" aria-label="Resumen de la demo">
              {([
                ['Combinaciones analizadas', summary.combinations_analyzed],
                ['Alertas activas', summary.alerts_generated],
                ['Afectaciones en grupos', summary.affected_requests],
              ] as const).map(([label, value]) => (
                <div key={label} className={card}>
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="text-2xl font-semibold tabular-nums">{number.format(value)}</dd>
                </div>
              ))}
            </dl>
            <p className="text-sm text-muted-foreground">
              Umbral de cuota {percent.format(thresholds.share_threshold)} · Base mínima {number.format(thresholds.min_n)}
            </p>
            {items.length === 0
              ? <EmptyState title="Sin alertas" message="No hay alertas para estos filtros." />
              : <ul className="space-y-3">
                {items.map((alert) => (
                  <li key={alert.alert_id} className={card}>
                    <AlertCard alert={alert} expanded={expanded === alert.alert_id} onToggle={() => setExpanded((current) => current === alert.alert_id ? undefined : alert.alert_id)} />
                    {expanded === alert.alert_id && <ReviewPanel alert={alert} revision={revision} onSaved={onSaved} />}
                  </li>
                ))}
              </ul>}
            {(total > pageSize || offset > 0) && (
              <nav aria-label="Páginas de alertas" className="flex flex-wrap items-center gap-3">
                <Button variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - pageSize))}>Anterior</Button>
                <span className="text-sm text-muted-foreground">Página {Math.floor(offset / pageSize) + 1} · {number.format(total)} alertas</span>
                <Button variant="outline" disabled={offset + pageSize >= total} onClick={() => setOffset(offset + pageSize)}>Siguiente</Button>
              </nav>
            )}
          </>
        )}
      </ResourcePanel>
    </>
  )
}

function AlertCard({ alert, expanded, onToggle }: { alert: ClinicalAnomalyAlert; expanded: boolean; onToggle: () => void }) {
  const realizers = Object.entries(alert.realizer_context ?? {})
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-xs text-muted-foreground">{alert.alert_type === 'quality_incident' ? 'Incidencia de calidad' : 'Patrón inusual'}</p>
          <h2 className="text-base font-semibold break-words">{alert.requested_prestation ?? 'Prestación sin datos'}</h2>
          <p className="text-sm break-words">Servicio solicitante · {alert.requester_service ?? 'Sin datos'}</p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className={`rounded-full px-2.5 py-1 font-medium ${priorityStyles[alert.priority]}`}>Prioridad {priorities[alert.priority].toLowerCase()}</span>
          <span className="rounded-full border border-border px-2.5 py-1">{reviewStatuses[alert.review_status]}</span>
        </div>
      </div>
      <dl className="my-3 grid gap-x-3 gap-y-2 text-sm sm:grid-cols-3">
        <div><dt className="text-muted-foreground">Solicitudes afectadas</dt><dd>{number.format(alert.affected_count)}</dd></div>
        <div><dt className="text-muted-foreground">Base de la prestación</dt><dd>{alert.prestation_base === null ? 'Sin base aplicable' : number.format(alert.prestation_base)}</dd></div>
        <div><dt className="text-muted-foreground">Realizador · contexto</dt><dd className="break-words">{realizers.length
          ? realizers.map(([label, count]) => `${label} (${number.format(count)})`).join(', ')
          : 'Sin contexto disponible'}</dd></div>
      </dl>
      <p className="mb-3 text-sm text-muted-foreground break-words">{alert.reason}</p>
      <Button type="button" variant="outline" aria-expanded={expanded} onClick={onToggle}>{expanded ? 'Cerrar revisión' : 'Revisar alerta'}</Button>
    </>
  )
}

function ReviewPanel({ alert, revision, onSaved }: {
  alert: ClinicalAnomalyAlert; revision: number; onSaved: (message: string) => void
}) {
  const history = useAnomalyResource('reviews', new URLSearchParams({ alert_id: alert.alert_id }).toString(), revision)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setSaving(true)
    setFailure('')
    try {
      const result = await saveClinicalAnomalyReview({
        alert_id: alert.alert_id,
        scope: 'alert_group',
        status: String(values.get('decision')) as ClinicalAnomalyReviewStatus,
        reviewer: String(values.get('reviewer')).trim(),
        note: String(values.get('note')).trim() || null,
      })
      onSaved(`Revisión guardada · ${reviewStatuses[result.status]}.`)
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-label="Revisión de alerta agrupada" className="mt-4 space-y-4 border-t border-border pt-4">
      <form onSubmit={(event) => { void submit(event) }} className="space-y-3">
        <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-semibold">Decisión sobre este grupo</legend>
          <label className={field}>Decisión
            <select name="decision" className={select} defaultValue={alert.review_status}>
              {Object.entries(reviewActions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label htmlFor="anomaly-reviewer" className={field}>Etiqueta del revisor<Input id="anomaly-reviewer" name="reviewer" maxLength={80} required pattern=".*\S.*" /></label>
          <label className={`${field} sm:col-span-2`}>Nota opcional
            <textarea name="note" maxLength={500} rows={2} className={`${select} h-auto py-2`} />
          </label>
          <Button type="submit" className="justify-self-start">{saving ? 'Guardando decisión…' : 'Guardar decisión'}</Button>
        </fieldset>
        {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      </form>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Historial de la alerta</h3>
        <ResourcePanel {...history} label="Cargando historial…">
          {({ events }) => events.length ? (
            <ol className="space-y-2 text-sm">
              {events.map((event) => (
                <li key={event.event_id} className="border-l border-border pl-3 break-words">
                  <span className="font-medium">{reviewStatuses[event.previous_status]} → {reviewStatuses[event.status]}</span>
                  <p className="text-muted-foreground">{event.reviewer} · <time dateTime={event.created_at}>{dateTime.format(new Date(event.created_at))}</time></p>
                  {event.note && <p className="whitespace-pre-wrap">{event.note}</p>}
                </li>
              ))}
            </ol>
          ) : <p className="text-sm text-muted-foreground">Todavía no hay decisiones registradas.</p>}
        </ResourcePanel>
      </div>
    </section>
  )
}

function pairKey(pair: Pick<ClinicalAnomalyCombination, 'requester_service' | 'requested_prestation'>) {
  return JSON.stringify([pair.requester_service, pair.requested_prestation])
}

function Rules({ revision, onSaved }: { revision: number; onSaved: (message: string) => void }) {
  const rules = useAnomalyResource('rules', '', revision)
  const combinations = useAnomalyResource('combinations', 'limit=100', revision)
  return (
    <section aria-labelledby="clinical-rules" className="space-y-4">
      <div>
        <h2 id="clinical-rules" className="text-lg font-semibold">Reglas generales por combinación</h2>
        <p className="text-sm text-muted-foreground">Una regla validada oculta la alerta estadística equivalente en esta demo.</p>
      </div>
      <ResourcePanel {...rules} label="Cargando reglas…">
        {({ rules: current }) => (
          <>
            {current.length ? <ul className="space-y-2">
              {current.map((rule) => (
                <li key={rule.rule_id} className={card}>
                  <h3 className="font-medium break-words">{rule.requester_service} · {rule.requested_prestation}</h3>
                  <p className="text-sm break-words">{ruleStatuses[rule.status]} · {rule.reason}</p>
                  <p className="text-sm text-muted-foreground break-words">{rule.reviewer} · <time dateTime={rule.created_at}>{dateTime.format(new Date(rule.created_at))}</time></p>
                  {rule.constraints.length > 0 && <ul className="list-disc pl-5 text-sm">{rule.constraints.map((item, index) => <li key={index} className="break-words">{item}</li>)}</ul>}
                </li>
              ))}
            </ul> : <EmptyState title="Sin reglas generales" message="Todavía no se ha guardado ninguna regla." />}
            <ResourcePanel {...combinations} label="Cargando combinaciones…">
              {({ combinations: pairs }) => pairs.length
                ? <RuleForm pairs={pairs} rules={current} onSaved={onSaved} />
                : <EmptyState title="Sin combinaciones" message="La demo no tiene combinaciones disponibles para revisar." />}
            </ResourcePanel>
          </>
        )}
      </ResourcePanel>
    </section>
  )
}

function RuleForm({ pairs, rules, onSaved }: {
  pairs: ClinicalAnomalyCombination[]; rules: ClinicalAnomalyRule[]; onSaved: (message: string) => void
}) {
  const [choice, setChoice] = useState('')
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const selected = pairs.find((pair) => pairKey(pair) === choice)
  const current = rules.find((rule) => pairKey(rule) === choice)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    const values = new FormData(event.currentTarget)
    const constraints = String(values.get('constraints')).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (constraints.length > 8 || constraints.some((line) => line.length > 256)) {
      setFailure('Introduce hasta 8 anotaciones de un máximo de 256 caracteres cada una.')
      return
    }
    setSaving(true)
    setFailure('')
    try {
      await saveClinicalAnomalyRule({
        requester_service: selected.requester_service,
        requested_prestation: selected.requested_prestation,
        status: String(values.get('ruleStatus')) as ClinicalAnomalyRuleStatus,
        reviewer: String(values.get('reviewer')).trim(),
        reason: String(values.get('reason')).trim(),
        constraints,
      })
      onSaved('Regla general guardada.')
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form aria-label="Crear o editar una regla general" onSubmit={(event) => { void submit(event) }} className={card}>
      <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-3 font-semibold">Crear o editar una regla</legend>
        <label className={`${field} sm:col-span-2`}>Combinación
          <select className={select} value={choice} required onChange={(event) => { setChoice(event.target.value); setFailure('') }}>
            <option value="">Selecciona un servicio y una prestación</option>
            {pairs.map((pair) => <option key={pairKey(pair)} value={pairKey(pair)}>{pair.requester_service} · {pair.requested_prestation}</option>)}
          </select>
        </label>
        {selected && <RuleFields key={choice} current={current} saving={saving} />}
      </fieldset>
      {failure && <p role="alert" className="mt-3 text-sm text-destructive">{failure}</p>}
    </form>
  )
}

function RuleFields({ current, saving }: { current?: ClinicalAnomalyRule; saving: boolean }) {
  return (
    <>
      <label className={field}>Estado de la regla
        <select name="ruleStatus" className={select} defaultValue={current?.status ?? 'requires_review'}>
          {Object.entries(ruleStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label htmlFor="anomaly-rule-reviewer" className={field}>Etiqueta del revisor<Input id="anomaly-rule-reviewer" name="reviewer" maxLength={80} required pattern=".*\S.*" /></label>
      <label htmlFor="anomaly-rule-reason" className={`${field} sm:col-span-2`}>Motivo<Input id="anomaly-rule-reason" name="reason" defaultValue={current?.reason} maxLength={500} required pattern=".*\S.*" /></label>
      <label className={`${field} sm:col-span-2`}>Anotaciones de contexto · una por línea
        <textarea name="constraints" className={`${select} h-auto py-2`} rows={3} maxLength={2055} defaultValue={current?.constraints.join('\n')} />
      </label>
      <Button type="submit" className="justify-self-start">{saving ? 'Guardando regla…' : 'Guardar regla general'}</Button>
    </>
  )
}
