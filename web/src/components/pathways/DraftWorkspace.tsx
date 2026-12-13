import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/state-panel'
import { toLayoutGraph } from '@/lib/pathwayModel'
import { PathwaysApiError, applyOperation, describeError, fetchAsis, fetchDraft, fetchSimulation, restoreVersion, saveVersion } from '@/lib/pathwaysApi'
import type { Asis, DraftView, Issue, Operation, SourceKey } from '@/lib/pathwaysApi'
import { cn } from '@/lib/utils'
import { PathwayGraph } from './PathwayGraph'
import { TobeEditor } from './TobeEditor'

type Tab = 'reference' | 'asis' | 'tobe'
const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: 'reference', label: 'Referencia original', hint: 'Solo lectura. Es la vía de partida congelada con su huella; nunca se modifica.' },
  { id: 'asis', label: 'AS-IS observado', hint: 'Solo lectura. Pacientes con actividad observada que corresponde a cada prestación; sin predicciones.' },
  { id: 'tobe', label: 'Propuesta TO-BE', hint: 'Editable. Es una propuesta hipotética de diseño: no contiene métricas observadas ni afirma mejoras clínicas.' },
]
const NOTE_TEXT: Record<string, string> = { edge_properties_cleared: 'Al reconectar se descartaron la condición y el intervalo de las conexiones sustituidas (no se suman ni se inventan).' }

function IssueList({ title, issues, labelOf, tone }: { title: string; issues: Issue[]; labelOf: (id: string) => string; tone: 'error' | 'info' }) {
  if (issues.length === 0) return null
  return (
    <div>
      <h4 className="text-xs font-semibold tracking-wide uppercase">{title}</h4>
      <ul className="mt-1 space-y-1 text-sm">
        {issues.map((i, n) => (
          <li key={`${i.code}-${n}`} className={cn('rounded-lg border px-2 py-1', tone === 'error' ? 'border-destructive/40 bg-destructive/10' : 'bg-muted/40')}>
            {describeError(i.code)}
            {i.ids.length > 0 && <span className="block text-xs text-muted-foreground">{i.ids.map(labelOf).join(', ')}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function DraftWorkspace({ initial, onClose }: { initial: DraftView; onClose: () => void }) {
  const [view, setView] = useState(initial)
  const [tab, setTab] = useState<Tab>('tobe')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notes, setNotes] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [asis, setAsis] = useState<{ status: 'idle' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: Asis }>({ status: 'idle' })
  const labelOf = useCallback((id: string) => view.working.activities.find((a) => a.id === id)?.label ?? id, [view.working])
  const source = (view.base.base.name as SourceKey) || 'sample-linear'
  const imported = view.base.base.kind === 'observed-sequence.v1'
  const [simulation, setSimulation] = useState<Awaited<ReturnType<typeof fetchSimulation>> | null>(null)
  const currentSimulation = simulation?.revision === view.draft.revision ? simulation : null

  const run = useCallback(
    async (operation: Operation) => {
      setBusy(true)
      setError(null)
      setSaved(null)
      try {
        const next = await applyOperation(view.draft.id, operation, view.draft.revision)
        setView(next)
        setNotes(next.notes)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Error inesperado')
      } finally {
        setBusy(false)
      }
    },
    [view.draft.id, view.draft.revision],
  )

  const act = async (fn: () => Promise<DraftView | { version: number } | unknown>, onOk: (r: unknown) => void) => {
    setBusy(true)
    setError(null)
    try {
      onOk(await fn())
    } catch (e) {
      setError(e instanceof PathwaysApiError ? e.message : 'Error inesperado')
    } finally {
      setBusy(false)
    }
  }

  const save = () =>
    act(
      async () => saveVersion(view.draft.id, note, view.draft.revision),
      async (meta) => {
        const m = meta as { version: number }
        setSaved(`Versión ${m.version} guardada.`)
        setNote('')
        setView(await fetchDraft(view.draft.id))
      },
    )
  const restore = (n: number) =>
    act(
      () => restoreVersion(view.draft.id, n, view.draft.revision),
      (next) => {
        setView(next as DraftView)
        setSaved(`Propuesta restaurada desde la versión ${n}.`)
      },
    )

  const asisStarted = useRef(false)
  useEffect(() => {
    if (imported || tab !== 'asis' || asisStarted.current) return
    asisStarted.current = true // una sola carga por borrador abierto (lo observado no depende de las ediciones)
    setAsis({ status: 'loading' })
    fetchAsis(source)
      .then((data) => setAsis({ status: 'ready', data }))
      .catch((e: unknown) => setAsis({ status: 'error', message: e instanceof Error ? e.message : 'Error inesperado' }))
  }, [tab, source, imported])

  const refGraph = useMemo(() => toLayoutGraph(view.base), [view.base])
  const asisByNode = useMemo(() => (asis.status === 'ready' ? new Map(asis.data.nodes.map((n) => [n.node_id, n.patients_observed])) : new Map<string, number | null>()), [asis])
  const hint = TABS.find((t) => t.id === tab)?.hint

  return (
    <section className="space-y-4" aria-label="Borrador del editor de vías">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{view.draft.name}</h2>
          <p className="text-xs text-muted-foreground">
            Revisión {view.draft.revision} · {view.versions.length} versión(es) guardada(s) · {imported ? 'origen AS-IS' : 'referencia'} {view.base.base.fingerprint.slice(0, 10)}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onClose}>
          Volver a los borradores
        </Button>
      </div>

      <div role="tablist" aria-label="Vistas de la vía" className="flex flex-wrap gap-1">
        {TABS.filter((t) => !imported || t.id !== 'reference').map((t) => (
          <button key={t.id} role="tab" type="button" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls="pathway-panel" onClick={() => setTab(t.id)} className={cn('rounded-lg border px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring', tab === t.id ? 'border-primary bg-primary/10 font-medium' : 'bg-card')}>
            {t.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{imported && tab === 'asis' ? `Secuencia congelada · ${view.base.base.name}` : hint}</p>

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {notes.map((n) => (
        <p key={n} role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          {NOTE_TEXT[n] ?? n}
        </p>
      ))}

      <div id="pathway-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="space-y-3">
        {tab === 'reference' && <PathwayGraph graph={refGraph} label="Vía de referencia original (solo lectura)" caption={(id) => { const t = view.base.transitions.find((x) => x.source === id && x.planned_interval); return t ? 'con intervalo' : null }} />}
        {tab === 'asis' && imported && <PathwayGraph graph={refGraph} label="Secuencia AS-IS importada" />}
        {tab === 'asis' && !imported && (
          <>
            {asis.status === 'loading' && <Skeleton className="h-48 w-full rounded-xl" aria-busy="true" />}
            {asis.status === 'error' && <EmptyState title="AS-IS no disponible" message="No hay una fuente de datos procesada y un grafo de referencia configurados para calcular lo observado. No se muestra ninguna cifra inventada." />}
            {asis.status === 'ready' && (
              <>
                <p className="text-sm">
                  {asis.data.patients_compared} de {asis.data.patients_total} pacientes comparables · fuente <strong>{asis.data.source}</strong>
                  {asis.data.synthetic && ' (sintética)'}
                </p>
                <PathwayGraph graph={refGraph} label="AS-IS observado sobre la vía de referencia (solo lectura)" caption={(id) => { if (!asisByNode.has(id)) return null; const n = asisByNode.get(id); return n === null ? `observados: < ${asis.data.min_cell} o sin datos` : `observados: ${n} pacientes` }} />
                <p className="text-xs text-muted-foreground">{asis.data.note}</p>
              </>
            )}
          </>
        )}
        {tab === 'tobe' && <TobeEditor view={view} busy={busy} run={(op) => void run(op)} />}
      </div>

      <details className="rounded-xl border">
        <summary className="cursor-pointer p-3 text-sm font-semibold">Simulación hipotética y exportación</summary>
        <div className="space-y-2 border-t p-3">
        <Button size="sm" disabled={busy} onClick={() => void act(
          () => fetchSimulation(view.draft.id),
          (result) => setSimulation(result as Awaited<ReturnType<typeof fetchSimulation>>),
        )}>Calcular con los intervalos planificados</Button>
        <Button size="sm" variant="outline" onClick={() => {
          const report = { base: view.base, proposal: view.working, simulation: currentSimulation }
          const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }))
          const link = document.createElement('a')
          link.href = url
          link.download = 'oncopath-propuesta.json'
          link.click()
          setTimeout(() => URL.revokeObjectURL(url), 1000)
        }}>Exportar propuesta y simulación</Button>
        {currentSimulation && <div className="space-y-1 text-sm" aria-live="polite">
          <p>Base: {currentSimulation.baseline.days ?? 'Sin estimación'} {currentSimulation.baseline.days != null && 'días'}</p>
          <p>Propuesta: {currentSimulation.proposal.days ?? 'Sin estimación'} {currentSimulation.proposal.days != null && 'días'}</p>
          <p className="text-muted-foreground">{currentSimulation.assumptions}</p>
          {currentSimulation.proposal.reason && <p>Restricción: {currentSimulation.proposal.reason}</p>}
        </div>}
        </div>
      </details>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-2 rounded-xl border p-3" aria-live="polite">
          <h3 className="text-sm font-semibold">Validación de la propuesta</h3>
          <p className={cn('text-sm', view.validation.valid ? 'text-primary' : 'text-destructive')}>{view.validation.valid ? 'Íntegra y conexa: se puede guardar una versión.' : 'Hay errores que impiden guardar una versión.'}</p>
          <IssueList title="Errores" issues={view.validation.errors} labelOf={labelOf} tone="error" />
          {view.validation.warnings.length + view.validation.info.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm">Avisos e información ({view.validation.warnings.length + view.validation.info.length})</summary>
              <IssueList title="Avisos" issues={view.validation.warnings} labelOf={labelOf} tone="info" />
              <IssueList title="Información" issues={view.validation.info} labelOf={labelOf} tone="info" />
            </details>
          )}
        </div>
        <div className="space-y-2 rounded-xl border p-3">
          <h3 className="text-sm font-semibold">Versiones</h3>
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-48 flex-1 gap-1 text-xs text-muted-foreground" htmlFor="version-note">
              Nota de la versión (opcional)
              <Input id="version-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            </label>
            <Button size="sm" disabled={busy || !view.validation.valid} onClick={() => void save()}>
              Guardar versión
            </Button>
          </div>
          {saved && <p role="status" className="text-sm text-primary">{saved}</p>}
          {view.versions.length === 0 ? (
            <p className="text-xs text-muted-foreground">Todavía no hay versiones guardadas. Los cambios del borrador se conservan automáticamente.</p>
          ) : (
            <ol className="max-h-56 space-y-1 overflow-auto text-sm" aria-label="Versiones guardadas">
              {[...view.versions].reverse().map((v) => (
                <li key={v.version} className="flex items-center justify-between gap-2 rounded-lg border px-2 py-1">
                  <span>
                    <strong>v{v.version}</strong> · {v.saved_utc.slice(0, 16).replace('T', ' ')} {v.note && `· «${v.note}»`}
                  </span>
                  <Button size="xs" variant="outline" disabled={busy} onClick={() => void restore(v.version)}>
                    Restaurar
                  </Button>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  )
}
