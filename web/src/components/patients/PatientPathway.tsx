import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ArrowLeft, Check, Copy, Eye, EyeOff } from 'lucide-react'
import { Link } from '@/app/router'
import { KpiCard } from '@/components/data/KpiCard'
import { ComparisonChips, DeviationsView, PathwayGraphView, usePatientComparison } from './PathwayComparison'
import { PatientTimeline } from './PatientTimeline'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { formatDate, formatDateTime, formatGap, formatSecondsAsDays, shortCode, typeColor, visibleTimeline } from '@/lib/patientJourney'
import type { TimelineItem } from '@/lib/patientJourney'
import type { Activity, PatientJourney } from '@/lib/patientsApi'
import { groupRepeats, limitIncluding } from '@/lib/patientTimeline'
import { cn } from '@/lib/utils'
import { ActivityDetail } from './ActivityDetail'
import { usePatientFacets, usePatientJourney } from './usePatientsData'

const nf = new Intl.NumberFormat('es-ES')
const PAGE = 40
const DAY = 86_400

type Tab = 'summary' | 'pathway' | 'timeline' | 'deviations'
const TABS: { id: Tab; label: string }[] = [
  { id: 'summary', label: 'Resumen' },
  { id: 'pathway', label: 'Vía clínica' },
  { id: 'timeline', label: 'Cronología' },
  { id: 'deviations', label: 'Desviaciones' },
]

function CopyCode({ code }: { code: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Copiar el código completo del paciente"
      title="Copiar código"
      onClick={() => {
        void navigator.clipboard?.writeText(code).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        })
      }}
    >
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button>
  )
}

/** Vista general: cada actividad es una marca en su posición temporal real. Clic = abrir esa actividad. */
function OverviewStrip({ items, total, colorOf, selected, onSelect }: { items: TimelineItem[]; total: number; colorOf: (t: string | null) => string; selected: number | null; onSelect: (a: Activity) => void }) {
  if (items.length === 0) return null
  const span = Math.max(total, 1)
  return (
    <div className="rounded-xl border p-3">
      <p className="mb-2 text-xs text-muted-foreground">Vista general del recorrido (posición = fecha real; clic para abrir la actividad)</p>
      <svg viewBox="0 0 1000 36" preserveAspectRatio="none" className="h-9 w-full" role="img" aria-label={`${items.length} actividades distribuidas a lo largo de ${formatSecondsAsDays(total)}`}>
        <line x1="0" x2="1000" y1="18" y2="18" className="stroke-border" strokeWidth="1" />
        {items.map(({ activity: a }) => {
          const x = ((a.since_start_seconds ?? 0) / span) * 990 + 5
          const on = a.row === selected
          return (
            <rect
              key={a.row}
              x={x - (on ? 2 : 1)}
              y={on ? 2 : 8}
              width={on ? 4 : 2}
              height={on ? 32 : 20}
              fill={colorOf(a.type)}
              opacity={on ? 1 : 0.75}
              className="cursor-pointer"
              onClick={() => onSelect(a)}
            >
              <title>{`${formatDateTime(a.performed_at, a.time_known !== false)} · ${a.description ?? ''}`}</title>
            </rect>
          )
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>Día 0</span>
        <span>Día {nf.format(Math.round(total / DAY))}</span>
      </div>
    </div>
  )
}

function Header({ data, backHref }: { data: PatientJourney; backHref: string }) {
  const s = data.summary
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Link to={backHref} className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft aria-hidden="true" className="size-4" /> Volver al listado
        </Link>
        {data.synthetic && <span className="rounded border border-warning-border px-1.5 text-[10px] tracking-wide text-warning uppercase">Datos sintéticos de ejemplo</span>}
      </div>
      <div>
        <h1 className="text-2xl font-semibold">Recorrido clínico del paciente</h1>
        <p className="mt-1 flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
          NHC <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all text-foreground">{data.nhc}</code>
          <CopyCode code={data.nhc} />
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Actividades" value={nf.format(s.n_activities)} hint={s.n_undated ? `${nf.format(s.n_undated)} sin fecha (fuera de la línea temporal)` : `${nf.format(s.n_types)} tipos distintos`} />
        <KpiCard label="Primera actividad" value={<span className="text-base">{formatDate(s.first_at)}</span>} hint={data.activities[0]?.description ?? undefined} />
        <KpiCard label="Última actividad" value={<span className="text-base">{formatDate(s.last_at)}</span>} hint={data.activities.at(-1)?.description ?? undefined} />
        <KpiCard label="Duración total" value={<span className="text-base">{s.duration_days === null ? '—' : `${nf.format(Math.round(s.duration_days))} días`}</span>} hint={s.duration_days !== null && s.duration_days >= 60 ? `≈ ${(s.duration_days / 30.44).toLocaleString('es-ES', { maximumFractionDigits: 1 })} meses, entre la primera y la última` : 'Entre la primera y la última realizada'} />
        <KpiCard label="Episodios" value={nf.format(s.n_episodes)} />
        <KpiCard label="Intervalo mediano" value={<span className="text-base">{s.median_gap_seconds === null ? '—' : formatGap(s.median_gap_seconds)}</span>} hint={s.max_gap_seconds ? `Máximo ${formatGap(s.max_gap_seconds)}` : undefined} />
      </div>
    </>
  )
}

function Metadata({ data }: { data: PatientJourney }) {
  const s = data.summary
  return (
      <details className="rounded-xl border p-3">
        <summary className="cursor-pointer text-sm font-medium">Metadatos del paciente</summary>
        <div className="mt-3 grid gap-4 text-sm md:grid-cols-3">
          <div>
            <h3 className="mb-1 text-xs font-medium text-muted-foreground">Diagnósticos oncológicos registrados</h3>
            <ul className="space-y-0.5">
              {s.diagnosis_codes.length === 0 && <li className="text-muted-foreground">—</li>}
              {s.diagnosis_codes.map((d) => (
                <li key={d.code}>
                  <span className="font-mono text-xs">{d.code}</span> {d.label}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-1 text-xs font-medium text-muted-foreground">Servicios solicitantes (top 10)</h3>
            <ul className="space-y-0.5">
              {s.by_service.map((x) => (
                <li key={x.value} className="flex justify-between gap-2">
                  <span className="truncate">{x.value}</span>
                  <span className="tabular-nums text-muted-foreground">{nf.format(x.count)}</span>
                </li>
              ))}
            </ul>
            <h3 className="mt-3 mb-1 text-xs font-medium text-muted-foreground">Estado</h3>
            <p>{s.by_status.map((x) => `${x.value}: ${nf.format(x.count)}`).join(' · ') || '—'}</p>
          </div>
          <div>
            <h3 className="mb-1 text-xs font-medium text-muted-foreground">Episodios</h3>
            <ul className="space-y-1">
              {s.episodes.map((e) => (
                <li key={e.episode ?? 'none'} className="text-xs">
                  <span className="font-mono" title={e.episode ?? undefined}>{shortCode(e.episode, 10)}</span> · {nf.format(e.activities)} act. · {formatDate(e.first_at)} – {formatDate(e.last_at)}
                  {e.diagnosis && <span className="block text-muted-foreground">{e.diagnosis}</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </details>
  )
}

/**
 * Recorrido clínico de un paciente. El resumen (cabecera) queda siempre visible y debajo cuatro pestañas; «Vía clínica» se abre
 * por defecto para que la referencia aparezca justo después del resumen. Nada se infiere: tipo, código y descripción son los
 * del fichero.
 */
export function PatientPathway({ nhc, backHref }: { nhc: string; backHref: string }) {
  const { state, retry } = usePatientJourney(nhc)
  const comparison = usePatientComparison(nhc)
  const facets = usePatientFacets()
  const typeOrder = useMemo(() => (facets.state.status === 'ready' ? facets.state.data.types.map((t) => t.value) : undefined), [facets.state])
  const colorOf = useCallback((t: string | null) => typeColor(t, typeOrder), [typeOrder])
  const [tab, setTab] = useState<Tab>('pathway')
  const [hidden, setHidden] = useState<Set<string>>(() => new Set())
  const [limit, setLimit] = useState(PAGE)
  const [openGroups, setOpenGroups] = useState<Set<number>>(() => new Set())
  const [selected, setSelected] = useState<number | null>(null)
  const nodes = useRef(new Map<number, HTMLElement>())
  const pendingScroll = useRef<number | null>(null)

  // El componente se monta con `key={nhc}`: cambiar de paciente reinicia pestaña, filtros, selección y paginación.
  useEffect(() => {
    document.querySelector('main')?.scrollTo({ top: 0 })
  }, [])

  const data = state.status === 'ready' ? state.data : null
  const items = useMemo(() => (data ? visibleTimeline(data.activities, hidden) : []), [data, hidden])
  const groups = useMemo(() => groupRepeats(items), [items])
  const total = data?.activities.at(-1)?.since_start_seconds ?? 0
  const all = useMemo(() => (data ? [...data.activities, ...data.undated] : []), [data])
  const current = all.find((a) => a.row === selected) ?? null
  const pos = items.findIndex((i) => i.activity.row === selected)

  /** Selecciona y deja a la vista: abre la pestaña, amplía la paginación y despliega el grupo que la contiene. */
  const select = useCallback(
    (a: Activity) => {
      setSelected(a.row)
      setTab('timeline')
      const i = groups.findIndex((g) => g.items.some((x) => x.activity.row === a.row))
      if (i >= 0) {
        if (i >= limit) setLimit(Math.ceil((i + 1) / PAGE) * PAGE)
        if (groups[i].items.length > 1) setOpenGroups((prev) => new Set(prev).add(groups[i].key))
      }
      pendingScroll.current = a.row
    },
    [groups, limit],
  )

  useEffect(() => {
    const row = pendingScroll.current
    if (row === null) return
    const el = nodes.current.get(row)
    if (el && el.getClientRects().length) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      el.focus({ preventScroll: true })
      pendingScroll.current = null
    }
  })

  if (state.status === 'loading') {
    return (
      <section className="space-y-4" aria-busy="true">
        <h1 className="sr-only">Recorrido clínico del paciente</h1>
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-8 w-96 max-w-full" />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
        <Skeleton className="h-96 w-full rounded-xl" />
      </section>
    )
  }
  if (state.status === 'error') {
    return (
      <section className="space-y-4">
        <Link to={backHref} className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm hover:bg-muted">
          <ArrowLeft aria-hidden="true" className="size-4" /> Volver al listado
        </Link>
        <ErrorState title="No se pudo cargar el recorrido" message={state.message} onRetry={retry} />
      </section>
    )
  }

  const d = state.data
  const toggleType = (t: string) =>
    setHidden((prev) => {
      const next = new Set(prev)
      if (next.has(t)) next.delete(t)
      else next.add(t)
      return next
    })
  const goToTab = (next: Tab) => {
    setTab(next)
    document.getElementById(`patient-tab-${next}`)?.focus()
  }
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!delta) return
    event.preventDefault()
    const next = TABS[(TABS.findIndex((x) => x.id === tab) + delta + TABS.length) % TABS.length].id
    setTab(next)
    document.getElementById(`patient-tab-${next}`)?.focus()
  }
  const panel = (id: Tab) => ({ role: 'tabpanel', id: `patient-panel-${id}`, 'aria-labelledby': `patient-tab-${id}`, className: cn('space-y-3', tab !== id && 'hidden') })
  const compared = comparison.state.status === 'ready' ? comparison.state.data : null

  return (
    <section className="space-y-3">
      <Header data={d} backHref={backHref} />
      {d.truncated && <p className="text-xs text-warning">Este paciente tiene más de 5.000 actividades: solo se muestran las 5.000 primeras.</p>}

      <div role="tablist" aria-label="Secciones del recorrido" className="sticky top-0 z-10 flex gap-1 overflow-x-auto rounded-xl border bg-background/95 p-1 backdrop-blur" onKeyDown={onTabKey}>
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" id={`patient-tab-${t.id}`} aria-controls={`patient-panel-${t.id}`} aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}
            className={cn('shrink-0 rounded-lg border px-2.5 py-1.5 text-sm outline-none sm:px-3 focus-visible:ring-2 focus-visible:ring-ring', tab === t.id ? 'border-primary bg-primary/10 font-medium' : 'bg-card')}>
            {t.label}
          </button>
        ))}
      </div>

      <div {...panel('summary')}>
        {compared && (
          <div className="space-y-2 rounded-xl border p-3">
            <h2 className="text-sm font-medium">Comparación con la vía de referencia</h2>
            <ComparisonChips data={compared} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => goToTab('pathway')}>Ver vía clínica</Button>
              <Button size="sm" variant="outline" onClick={() => goToTab('deviations')}>Ver desviaciones</Button>
            </div>
          </div>
        )}
        <OverviewStrip items={items} total={total} colorOf={colorOf} selected={selected} onSelect={select} />
        <Metadata data={d} />
      </div>

      <div {...panel('pathway')}>
        <PathwayGraphView comparison={comparison} />
      </div>

      <div {...panel('timeline')}>
        <details className="rounded-xl border">
          <summary className="cursor-pointer p-3 text-sm font-medium">Tipos de prestación ({d.summary.by_type.length}){hidden.size > 0 && ` · ${hidden.size} ocultos`}</summary>
          <div className="border-t p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">TIPUS_PRESTACIO: pulsa para mostrar u ocultar</p>
              {hidden.size > 0 && (
                <Button size="xs" variant="ghost" onClick={() => setHidden(new Set())}>
                  Mostrar todos
                </Button>
              )}
            </div>
            <ul className="flex flex-wrap gap-1.5">
              {d.summary.by_type.map((t) => {
                const key = t.value ?? ''
                const off = hidden.has(key)
                return (
                  <li key={key}>
                    <button
                      type="button"
                      aria-pressed={!off}
                      onClick={() => toggleType(key)}
                      className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring', off ? 'opacity-50 line-through' : 'bg-card')}
                    >
                      <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: colorOf(t.value) }} />
                      {t.value ?? 'Sin tipo'} <span className="tabular-nums text-muted-foreground">{nf.format(t.count)}</span>
                      {off ? <EyeOff aria-hidden="true" className="size-3" /> : <Eye aria-hidden="true" className="size-3 opacity-50" />}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        </details>
        {hidden.size > 0 && <p className="text-xs text-muted-foreground">Con tipos ocultos, el intervalo entre tarjetas es entre actividades visibles. El intervalo real desde la anterior está en el detalle.</p>}
        <p className="text-xs text-muted-foreground">{nf.format(items.length)} actividades en {nf.format(groups.length)} entradas: las repeticiones consecutivas de una prestación se pliegan.</p>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <PatientTimeline
            groups={groups}
            limit={limitIncluding(groups, selected, limit, PAGE)}
            page={PAGE}
            open={openGroups}
            onOpen={(key) => setOpenGroups((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next })}
            onMore={setLimit}
            selected={selected}
            colorOf={colorOf}
            onToggle={(a) => (a.row === selected ? setSelected(null) : select(a))}
            nodeRef={(row, el) => { if (el) nodes.current.set(row, el); else nodes.current.delete(row) }}
            footer={d.undated.length > 0 && (
              <li className="mt-4">
                <details className="rounded-xl border">
                  <summary className="cursor-pointer p-3 text-sm font-medium">Sin fecha de realización ({nf.format(d.undated.length)})</summary>
                  <div className="border-t p-3">
                    <p className="mb-2 text-xs text-muted-foreground">No se pueden colocar en la línea temporal: se muestran aparte, en el orden de la orden clínica.</p>
                    <ul className="max-h-80 space-y-1.5 overflow-auto">
                      {d.undated.map((a) => (
                        <li key={a.row}>
                          <button
                            type="button"
                            aria-pressed={a.row === selected}
                            onClick={() => setSelected(a.row === selected ? null : a.row)}
                            className={cn('flex w-full items-center gap-2 rounded-lg border border-dashed p-2 text-left text-sm hover:bg-accent/40', a.row === selected && 'border-primary')}
                          >
                            <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: colorOf(a.type) }} />
                            <span className="flex-1 truncate">{a.description}</span>
                            <span className="text-xs text-muted-foreground">orden {formatDate(a.ordered_at)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </details>
              </li>
            )}
          />

          <aside className={cn('order-first lg:sticky lg:top-14 lg:order-none', current && 'sticky top-14 z-[5] max-h-[45vh] overflow-auto rounded-xl bg-background lg:max-h-[calc(100vh-8rem)]')}>
            {current ? (
              <ActivityDetail
                activity={current}
                color={colorOf(current.type)}
                position={current.index === null ? 'Sin fecha de realización' : `Actividad ${nf.format(current.index + 1)} de ${nf.format(d.activities.length)}`}
                onClose={() => setSelected(null)}
                onPrev={pos > 0 ? () => select(items[pos - 1].activity) : undefined}
                onNext={pos >= 0 && pos + 1 < items.length ? () => select(items[pos + 1].activity) : undefined}
              />
            ) : (
              <p className="hidden rounded-xl border border-dashed p-4 text-sm text-muted-foreground lg:block">Selecciona una actividad para ver todos sus campos.</p>
            )}
          </aside>
        </div>
      </div>

      <div {...panel('deviations')}>
        <DeviationsView comparison={comparison} />
      </div>
    </section>
  )
}
