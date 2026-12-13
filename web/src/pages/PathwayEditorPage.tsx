import { useCallback, useEffect, useState } from 'react'
import { DraftWorkspace } from '@/components/pathways/DraftWorkspace'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { createObservedDraft, createDraft, describeError, fetchDraft, fetchStatus, listDrafts } from '@/lib/pathwaysApi'
import type { DraftSummary, DraftView, SourceKey } from '@/lib/pathwaysApi'
import { paginate } from '@/lib/oncopathTree'
import { Pager } from '@/components/oncopath/Pager'
import { PathwayBoard } from '@/components/pathways/PathwayBoard'

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; configured: boolean; reference: boolean; drafts: DraftSummary[] }
const SOURCE_LABEL: Record<SourceKey, string> = { 'sample-linear': 'Vía sintética de ejemplo (Visita → Prueba → Resultado)', reference: 'Vía de referencia local configurada' }
const PENDING_KEY = 'oncopath.selectedPathway'
const DRAFTS_PAGE = 8

/** Vía enviada desde OncoPath y aún sin convertir en borrador. */
function readPending(): { source: string; steps: string[] } | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null')
    if (!value || typeof value !== 'object' || !('steps' in value) || !Array.isArray(value.steps) || value.steps.length === 0 || !value.steps.every((s) => typeof s === 'string')) return null
    return { source: 'source' in value && typeof value.source === 'string' ? value.source : 'OncoPath', steps: value.steps as string[] }
  } catch {
    return null
  }
}

/**
 * Editor de vías clínicas TO-BE (administración). Tres vistas: referencia original y AS-IS observado, ambas de solo lectura,
 * y la propuesta TO-BE editable. Los borradores y versiones se guardan en el servidor, fuera de Git.
 * `embedded`: dentro de la pestaña «Diseñar vía» de OncoPath; `transferTick` cambia con cada transferencia y obliga a releer
 * la vía pendiente.
 */
export default function PathwayEditorPage({ embedded = false, transferTick = 0 }: { embedded?: boolean; transferTick?: number }) {
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [open, setOpen] = useState<DraftView | null>(null)
  const [source, setSource] = useState<SourceKey>('sample-linear')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [page, setPage] = useState(0)
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    let alive = true
    fetchStatus()
      .then(async (s) => ({ configured: s.configured, reference: s.reference_available !== false, drafts: s.configured ? await listDrafts() : [] }))
      .then((r) => alive && setState({ status: 'ready', ...r }))
      .catch((e: unknown) => alive && setState({ status: 'error', message: e instanceof Error ? e.message : 'Error inesperado' }))
    return () => {
      alive = false
    }
  }, [tick])

  const refresh = useCallback(() => setTick((n) => n + 1), [])
  const run = useCallback(async (fn: () => Promise<DraftView>) => {
    setError(null)
    try {
      setOpen(await fn())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error inesperado')
    }
  }, [])

  const pending = readPending()
  const importSelectedPath = () => {
    if (!pending || importing) return
    const sent = sessionStorage.getItem(PENDING_KEY)
    setImporting(true)
    void run(async () => {
      const view = await createObservedDraft(pending.source, pending.steps)
      // Solo se retira lo que se envió: una vía transferida mientras tanto sigue pendiente.
      if (sessionStorage.getItem(PENDING_KEY) === sent) sessionStorage.removeItem(PENDING_KEY)
      return view
    }).finally(() => setImporting(false))
  }
  /** Vía elegida en el tablero: se convierte en un borrador editable con esas prestaciones en orden. */
  const useBoardPath = (steps: string[], source: string) => {
    if (importing) return
    setImporting(true)
    void run(() => createObservedDraft(source, steps)).finally(() => setImporting(false))
  }
  const alert = error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
  const pendingBox = pending && (
    <div key={transferTick} role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary/5 p-3 text-sm">
      <p className="min-w-0">
        Vía observada pendiente: {pending.steps.length} {pending.steps.length === 1 ? 'prestación' : 'prestaciones'}
        <span className="block truncate text-xs text-muted-foreground">{pending.steps.slice(0, 4).join(' → ')}{pending.steps.length > 4 && ' → …'}</span>
      </p>
      <Button size="sm" disabled={importing} onClick={importSelectedPath}>Crear borrador desde la vía seleccionada</Button>
    </div>
  )

  const Title = embedded ? 'h2' : 'h1'
  if (state.status === 'loading') return <Skeleton className="h-48 w-full rounded-xl" aria-busy="true" />
  if (state.status === 'error') return <ErrorState title="No se pudo consultar el editor" message={state.message} onRetry={refresh} />
  if (!state.configured) {
    return (
      <div className="space-y-3">
        <EmptyState title="Almacén de borradores no configurado" message={describeError('store_unavailable')} />
        {pending && <p className="text-sm">La vía enviada desde OncoPath ({pending.steps.length} prestaciones) se conserva en esta pestaña del navegador hasta que el almacén esté disponible.</p>}
        <Button variant="outline" size="sm" onClick={refresh}>Volver a comprobar</Button>
      </div>
    )
  }
  if (open) {
    return (
      <div className="space-y-3">
        {alert}
        {pendingBox}
        <DraftWorkspace key={open.draft.id} initial={open} onClose={() => { setOpen(null); refresh() }} />
      </div>
    )
  }
  const drafts = paginate(state.drafts, page, DRAFTS_PAGE)
  return (
    <div className="space-y-4">
      <Title className="text-xl font-semibold">Editor de vías clínicas TO-BE</Title>
      <p className="text-sm text-muted-foreground">Recorre en el tablero los pasos que puede seguir un paciente, con los pacientes y el porcentaje observados en cada uno, y lleva la vía elegida a una propuesta editable. No inventa datos ni afirma mejoras clínicas.</p>
      {alert}
      {pendingBox}
      <section className="space-y-3 rounded-xl border p-4">
        <div>
          <h2 className="text-base font-semibold">Tablero de vías observadas</h2>
          <p className="text-sm text-muted-foreground">Elige una tarjeta de la primera columna para fijar el primer paso; cada elección abre la columna siguiente con las continuaciones de esos mismos pacientes.</p>
        </div>
        <PathwayBoard onUse={useBoardPath} busy={importing} />
      </section>
      <section className="space-y-3 rounded-xl border p-4">
        <h2 className="text-base font-semibold">Nuevo borrador</h2>
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="grid gap-1 text-xs text-muted-foreground" htmlFor="draft-source">
            Vía de partida
            <select id="draft-source" className="h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm text-foreground" value={source} onChange={(e) => setSource(e.target.value as SourceKey)}>
              {(Object.keys(SOURCE_LABEL) as SourceKey[]).map((k) => (
                <option key={k} value={k} disabled={k === 'reference' && !state.reference}>{SOURCE_LABEL[k]}{k === 'reference' && !state.reference && ' (no disponible)'}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground" htmlFor="draft-name">
            Nombre (opcional)
            <Input id="draft-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <Button onClick={() => void run(() => createDraft(source, name))}>Crear borrador</Button>
        </div>
        {!state.reference && <p className="text-xs text-warning">{describeError('reference_unavailable')}</p>}
      </section>
      <section className="space-y-2 rounded-xl border p-4">
        <h2 className="text-base font-semibold">Borradores guardados ({state.drafts.length})</h2>
        {state.drafts.length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay borradores.</p>
        ) : (
          <ul className="space-y-1" aria-label="Borradores guardados">
            {drafts.items.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <span className="min-w-0 break-words">
                  <strong>{d.name}</strong> · {d.updated_utc.slice(0, 16).replace('T', ' ')} · {d.versions} versión(es)
                </span>
                <Button size="sm" variant="outline" onClick={() => void run(() => fetchDraft(d.id))}>
                  Abrir
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Pager page={drafts.page} pages={drafts.pages} onPage={setPage} label="Páginas de borradores" />
      </section>
    </div>
  )
}
