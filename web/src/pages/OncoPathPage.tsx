import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Link } from '@/app/router'
import { BottleneckPanel } from '@/components/oncopath/BottleneckPanel'
import { ClinicalSummaryPanel } from '@/components/oncopath/ClinicalSummaryPanel'
import { ContinuationTree } from '@/components/oncopath/ContinuationTree'
import { gapText } from '@/components/oncopath/format'
import { FrequentPath } from '@/components/oncopath/FrequentPath'
import { InsightsPanel } from '@/components/oncopath/InsightsPanel'
import { VariantList } from '@/components/oncopath/VariantList'
import { StagingFilters } from '@/components/data/StagingFilters'
import { KpiCard } from '@/components/data/KpiCard'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { Skeleton } from '@/components/ui/skeleton'
import type { StagingFilters as Filters } from '@/lib/cohortApi'
import { fetchOncoPathCatalog, fetchOncoPathExplore } from '@/lib/oncopathApi'
import type { BottleneckRow, Insight, OncoPathCatalog, OncoPathExplore } from '@/lib/oncopathApi'
import { isPrefixOf, transferBlocker } from '@/lib/oncopathTree'
import { fetchStatus } from '@/lib/pathwaysApi'
import { formatPct } from '@/lib/variantsApi'
import { cn } from '@/lib/utils'
import PathwayEditorPage from './PathwayEditorPage'

type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: OncoPathExplore }
type Tab = 'summary' | 'explorer' | 'insights' | 'design'
const TABS: { id: Tab; label: string }[] = [
  { id: 'summary', label: 'Resumen' },
  { id: 'explorer', label: 'Explorador de vías' },
  { id: 'insights', label: 'Insights' },
  { id: 'design', label: 'Diseñar vía' },
]
const n = new Intl.NumberFormat('es-ES')
const selectClass = 'h-9 rounded-lg border bg-background px-2 text-sm text-foreground'

export default function OncoPathPage() {
  const [tab, setTab] = useState<Tab>('summary')
  // El editor se monta al visitarlo por primera vez y luego se conserva (no se pierde el borrador abierto al cambiar de pestaña).
  const [designVisited, setDesignVisited] = useState(false)
  const [transferTick, setTransferTick] = useState(0)
  const [showFrequent, setShowFrequent] = useState(false)
  const [insight, setInsight] = useState<Insight | null>(null)
  const [alternative, setAlternative] = useState(false)
  const [level, setLevel] = useState<'type' | 'description'>('type')
  const [group, setGroup] = useState<'all' | 'colon' | 'recte'>('all')
  const [highlight, setHighlight] = useState<BottleneckRow | null>(null)
  const [collapse, setCollapse] = useState(true)
  const [staging, setStaging] = useState(false)
  const [filters, setFilters] = useState<Filters>({ untilJune: false, modalities: [] })
  const [path, setPath] = useState<string[]>([])
  const [picked, setPicked] = useState<{ query: string; rank: number; steps: string[] } | null>(null)
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [catalog, setCatalog] = useState<OncoPathCatalog | null>(null)
  const [storeReady, setStoreReady] = useState<boolean | null>(null)
  const [retry, setRetry] = useState(0)
  const report = useRef<HTMLDivElement>(null)

  useEffect(() => { const c = new AbortController(); fetchOncoPathCatalog(c.signal).then(setCatalog).catch(() => {}); return () => c.abort() }, [])
  useEffect(() => { let alive = true; fetchStatus().then((s) => alive && setStoreReady(s.configured)).catch(() => {}); return () => { alive = false } }, [])
  useEffect(() => {
    const c = new AbortController(); setState({ kind: 'loading' })
    fetchOncoPathExplore({ group, level, path, collapse, ...(staging ? { staging: filters } : {}) }, c.signal)
      .then((data) => setState({ kind: 'ready', data }))
      .catch((e: unknown) => { if (!c.signal.aborted) setState({ kind: 'error', message: e instanceof Error ? e.message : 'Error inesperado' }) })
    return () => c.abort()
  }, [group, level, path, retry, staging, filters, collapse])

  // La impresión incluye todo el informe: se despliegan las secciones plegadas y se restauran después.
  useEffect(() => {
    let opened: HTMLDetailsElement[] = []
    const before = () => {
      opened = [...(report.current?.querySelectorAll<HTMLDetailsElement>('details:not([open])') ?? [])]
      opened.forEach((d) => { d.open = true })
    }
    const after = () => { opened.forEach((d) => { d.open = false }); opened = [] }
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after) }
  }, [])

  const insightParams = new URLSearchParams({ group })
  if (staging) {
    insightParams.set('staging', 'true')
    if (filters.untilJune) insightParams.set('until_june', 'true')
    filters.modalities.forEach((value) => insightParams.append('modality', value))
  }
  const query = { group, level, collapse, ...(staging ? { staging: filters } : {}) }
  const queryKey = JSON.stringify(query)
  const data = state.kind === 'ready' ? state.data : null
  const chosen = picked?.query === queryKey && isPrefixOf(path, picked.steps) ? picked : null
  const target = chosen ?? (path.length === 0 ? data?.most_frequent ?? null : null)
  const targetBlocker = target ? transferBlocker(target.steps, 'truncated' in target ? target.truncated : false) : null
  const mark = highlight ?? insight

  const openTab = useCallback((next: Tab) => {
    setTab(next)
    if (next === 'design') setDesignVisited(true)
  }, [])
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!delta) return
    event.preventDefault()
    const next = TABS[(TABS.findIndex((t) => t.id === tab) + delta + TABS.length) % TABS.length].id
    openTab(next)
    document.getElementById(`onco-tab-${next}`)?.focus()
  }
  const resetSelection = () => { setHighlight(null); setInsight(null); setAlternative(false); setPath([]) }
  const exportReport = () => {
    if (!data) return
    const body = { title: 'OncoPath · informe para revisión médica', generated_at: new Date().toISOString(), source: data.source, synthetic: data.synthetic, cohort: data.group, filters: data.filters, collapse_repeats: data.collapse_repeats, repeated_steps: data.repeated_steps, long_intervals: data.long_intervals, level: data.level, selected_path: data.selected_path, prefix: data.prefix, denominator: data.denominator, coverage: data.coverage, variants: data.variants, next_steps: data.next_steps, method: data.method, limitations: data.classification_limit }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' })); a.download = 'oncopath-review.json'; a.click(); URL.revokeObjectURL(a.href)
  }
  const transfer = (steps: string[]) => {
    sessionStorage.setItem('oncopath.selectedPathway', JSON.stringify({ source: data?.source, steps, sentAt: Date.now() }))
    setTransferTick((value) => value + 1)
    openTab('design')
    document.getElementById('onco-tab-design')?.focus()
  }
  const panel = (id: Tab) => ({ role: 'tabpanel', id: `onco-panel-${id}`, 'aria-labelledby': `onco-tab-${id}`, className: cn('space-y-3', tab !== id && 'hidden', id === 'design' ? 'print:hidden' : 'print:block') })
  const pending = state.kind === 'loading'
    ? <div aria-busy="true"><Skeleton className="h-24 w-full" /></div>
    : state.kind === 'error' ? <ErrorState title="No se pudo cargar OncoPath" message={state.message} onRetry={() => setRetry((x) => x + 1)} /> : null

  return <div className="space-y-3" ref={report}>
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Vall d’Hebron · CCR</p>
        <h1 className="text-2xl font-semibold">OncoPath</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Secuencias observadas en la fuente procesada. Las estadísticas describen los datos disponibles y requieren revisión clínica.</p>
      </div>
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button size="sm" variant="outline" onClick={exportReport} disabled={!data}>Exportar informe JSON</Button>
        <Button size="sm" variant="outline" onClick={() => window.print()} disabled={!data}>Imprimir</Button>
        <Link to="/admin/editor-vias" className="inline-flex h-8 items-center rounded-lg border px-3 text-sm">Editar protocolo</Link>
      </div>
    </header>

    <p className="hidden text-xs print:block">
      Filtros: cohorte {group === 'all' ? 'Todos' : group === 'colon' ? 'Colon (C18)' : 'Recto (C19–C20)'} · {level === 'type' ? 'Tipo de prestación' : 'Prestación concreta'}
      {' · '}{staging ? 'estadiaje observado' : 'sin filtro de estadiaje'}{staging && filters.untilJune && ' · corte de junio'}
      {staging && filters.modalities.length > 0 && ` · modalidades: ${filters.modalities.join(', ')}`}
      {' · '}{collapse ? 'repeticiones consecutivas agrupadas' : 'con repeticiones consecutivas'}{path.length > 0 && ` · prefijo: ${path.join(' → ')}`}
    </p>

    <details className="rounded-xl border print:hidden">
      <summary className="cursor-pointer p-3 text-sm">
        <strong>Filtros</strong> · {group === 'all' ? 'Todos' : group === 'colon' ? 'Colon (C18)' : 'Recto (C19–C20)'} · {level === 'type' ? 'Tipo de prestación' : 'Prestación concreta'}
        {staging && ' · estadiaje observado'}{!collapse && ' · con repeticiones'}
      </summary>
      <div className="space-y-3 border-t p-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="grid gap-1 text-xs text-muted-foreground">Cohorte
            <select className={selectClass} value={group} onChange={(e) => { setGroup(e.target.value as typeof group); resetSelection() }}><option value="all">Todos</option><option value="colon">Colon (C18)</option><option value="recte">Recto (C19–C20)</option></select>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">Detalle de secuencia
            <select className={selectClass} value={level} onChange={(e) => { setLevel(e.target.value as typeof level); setPath([]) }}><option value="type">Tipo de prestación</option><option value="description">Prestación concreta</option></select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={staging} onChange={(event) => { setStaging(event.target.checked); resetSelection() }} />
            Cohorte con estadiaje observado
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!collapse} onChange={(event) => { setCollapse(!event.target.checked); setPath([]) }} />
            Conservar las prestaciones repetidas consecutivas
          </label>
        </div>
        {staging && <StagingFilters value={filters} onChange={(value) => { setFilters(value); resetSelection() }} />}
      </div>
    </details>

    <div className="sticky top-0 z-10 space-y-2 rounded-xl border bg-background/95 p-2 backdrop-blur print:hidden">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" aria-expanded={showFrequent} disabled={!data?.most_frequent} onClick={() => setShowFrequent(!showFrequent)}>
          {showFrequent ? 'Ocultar vía más frecuente' : 'Ver vía más frecuente'}
        </Button>
        <Button size="sm" disabled={!target || targetBlocker !== null} aria-describedby="onco-transfer-target" onClick={() => target && transfer(target.steps)}>
          Transferir al editor TO-BE
        </Button>
        <p id="onco-transfer-target" className="min-w-0 flex-1 basis-48 self-center text-xs text-muted-foreground">
          {targetBlocker ?? (chosen ? `Se transfiere la secuencia ${chosen.rank} elegida.` : target ? 'Se transfiere la vía más frecuente.' : path.length > 0 ? 'Hay un prefijo seleccionado: elige una vía en el Explorador para transferirla.' : 'Sin vía disponible para transferir.')}
          {chosen && path.length === 0 && <button type="button" className="ml-1 text-primary underline" onClick={() => setPicked(null)}>Usar la más frecuente</button>}
          {storeReady === false && <span className="block text-warning">El almacén de borradores no está configurado: no se podrá crear el borrador.</span>}
        </p>
      </div>
      <div role="tablist" aria-label="Secciones de OncoPath" className="flex gap-1 overflow-x-auto" onKeyDown={onTabKey}>
        {TABS.map((t) => <button key={t.id} type="button" role="tab" id={`onco-tab-${t.id}`} aria-controls={`onco-panel-${t.id}`} aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} onClick={() => openTab(t.id)}
          className={cn('shrink-0 rounded-lg border px-2.5 py-1.5 text-sm outline-none sm:px-3 focus-visible:ring-2 focus-visible:ring-ring', tab === t.id ? 'border-primary bg-primary/10 font-medium' : 'bg-card')}>{t.label}</button>)}
      </div>
    </div>

    {showFrequent && data?.most_frequent && <FrequentPath variant={data.most_frequent} denominator={data.denominator.cohort_patients} transfer={transfer} />}
    {path.length > 0 && <nav aria-label="Ruta seleccionada" className="flex flex-wrap items-center gap-2 rounded-xl border p-2 text-sm"><button type="button" className="text-primary underline" onClick={() => setPath([])}>Inicio</button>{path.map((step, i) => <Fragment key={`${i}-${step}`}><span aria-hidden="true">/</span><button type="button" className="text-primary underline" onClick={() => setPath(path.slice(0, i + 1))}>{step}</button></Fragment>)}</nav>}
    {data && !data.prefix.complete && <p role="status" className={cn('rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-xs', tab === 'design' && 'hidden')}>
      <strong>Frecuencias de prefijo parciales.</strong> Los recuentos y porcentajes se calculan sobre {n.format(data.prefix.patients)} pacientes de las variantes mostradas que coinciden con la selección. Las variantes omitidas pueden aportar pacientes y ramas adicionales.
    </p>}

    <div {...panel('summary')}>
      {pending}
      {data && <>
        <div className="grid gap-3 sm:grid-cols-3"><KpiCard label="Pacientes elegibles" value={n.format(data.denominator.cohort_patients)} hint="Total de la cohorte antes del límite de variantes" /><KpiCard label="Cobertura de la cohorte" value={formatPct(data.coverage.pct_of_cohort)} hint={`${n.format(data.coverage.patients)} representados de ${n.format(data.coverage.cohort_patients)} en cohorte`} /><KpiCard label="Variantes retornadas" value={`${data.coverage.variants_returned} / ${data.coverage.variants_total}`} hint="Limitado al máximo de variantes solicitado por el motor" /></div>
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-xs text-muted-foreground">{data.classification_limit}</p>
      </>}
      <ClinicalSummaryPanel query={insightParams.toString()} />
      {data && <>
        <details className="rounded-xl border">
          <summary className="cursor-pointer p-3 font-semibold">Intervalos largos para revisión ({data.long_intervals.items.length})</summary>
          <div className="space-y-2 border-t p-3">
            <p className="text-xs text-muted-foreground">{data.long_intervals.rule} {data.long_intervals.limitations}</p>
            {data.long_intervals.items.length === 0 && <p className="text-sm">Sin intervalos medidos.</p>}
            <ol className="space-y-1 text-sm">{data.long_intervals.items.map((item, index) => (
              <li key={index} className="flex flex-wrap justify-between gap-2 rounded border px-2 py-1">
                <span>Vía {item.variant_rank} · {item.from} → {item.to}</span>
                <span>{gapText(item.days)} · {item.patients_measured}/{item.denominator} de la cohorte ({formatPct(item.cohort_pct)})</span>
              </li>
            ))}</ol>
          </div>
        </details>
        {data.repeated_steps.length > 0 && <details className="rounded-xl border">
          <summary className="cursor-pointer p-3 font-semibold">Prestaciones con etiqueta repetida ({data.repeated_steps.length} vías)</summary>
          <div className="space-y-2 border-t p-3">
            <p className="text-xs text-muted-foreground">Dentro de las secuencias mostradas. Las repeticiones pueden corresponder a atención programada.</p>
            <ul className="max-h-64 overflow-auto text-sm print:max-h-none">{data.repeated_steps.map((item) => (
              <li key={item.variant_rank}>Vía {item.variant_rank} · {item.patients} pacientes · {item.labels.join(', ')}{item.truncated ? ' · secuencia parcial' : ''}</li>
            ))}</ul>
          </div>
        </details>}
        <p className="text-xs text-muted-foreground">Fuente: {data.source}{data.synthetic && ' (sintética)'}. {data.method} {catalog?.classification}</p>
      </>}
    </div>

    <div {...panel('explorer')}>
      {insight && <p className="rounded-lg border p-2 text-sm">
        Se señala {insight.previous && insight.previous + ' → '}{insight.label} cuando aparece en las variantes visibles por etiqueta exacta.
        {alternative && ' Elige una vía completa y usa Transferir para examinar una alternativa en el editor.'}
        <button type="button" className="ml-2 text-primary underline" onClick={() => { setInsight(null); setAlternative(false) }}>Quitar señal</button>
      </p>}
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <ContinuationTree query={query} selected={path} onSelect={setPath} />
        <div className="space-y-2">
          {pending}
          {data && path.length > 0 && <p className="text-sm">
            Prefijo: {n.format(data.prefix.patients)} de {n.format(data.denominator.cohort_patients)} pacientes de la cohorte{data.prefix.complete ? '' : ' representados como mínimo por las variantes visibles'}.
            {data.end_of_sequence.patients > 0 && ` Fin de la secuencia observada: ${n.format(data.end_of_sequence.patients)} de ${n.format(data.prefix.patients)} (${formatPct(data.end_of_sequence.pct)}).`}
          </p>}
          {data && (data.variants.length === 0
            ? <EmptyState title="No hay variantes observadas" message={data.prefix.complete ? 'La selección no contiene secuencias en la cohorte elegible.' : 'La selección no contiene secuencias entre las variantes mostradas. Puede haber coincidencias en las omitidas.'} />
            : <VariantList key={`${queryKey}|${path.join('\u0000')}|${mark ? `${mark.previous}>${mark.label}` : ''}`} variants={data.variants} source={data.source} mark={mark} picked={chosen ? chosen.steps.join('\u0000') : null}
                onPick={(v) => setPicked({ query: queryKey, rank: v.rank, steps: v.steps })} transfer={transfer} />)}
        </div>
      </div>
    </div>

    <div {...panel('insights')}>
      <InsightsPanel query={insightParams.toString()} onLocate={(item, openAlternative = false) => {
        setHighlight(null)
        setInsight(item)
        setAlternative(openAlternative)
        setLevel('description')
        setPath([])
        openTab('explorer')
        document.getElementById('onco-tab-explorer')?.focus()
      }} />
      <BottleneckPanel key={group + JSON.stringify(staging ? filters : null)} group={group}
        modalities={staging ? filters.modalities : []} staging={staging} untilJune={staging && filters.untilJune} selected={highlight}
        onSelect={(row) => {
          setHighlight(row)
          if (!row) return
          setInsight(null)
          setLevel('description')
          setPath([])
          openTab('explorer')
          document.getElementById('onco-tab-explorer')?.focus()
        }} />
    </div>

    <div {...panel('design')}>
      {designVisited && <PathwayEditorPage embedded transferTick={transferTick} />}
    </div>
  </div>
}
