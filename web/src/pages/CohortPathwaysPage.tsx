import { useEffect, useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Info, Sigma } from 'lucide-react'
import { Link } from '@/app/router'
import { KpiCard } from '@/components/data/KpiCard'
import { StagingFilters } from '@/components/data/StagingFilters'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { CohortApiError, EMPTY_STAGING_FILTERS, PATH_KEYS, STAGING_LABELS, fetchCohortPathways, withStagingFilters } from '@/lib/cohortApi'
import type { CohortKind, CohortPathways, CohortStep, Modality, PathKey, StagingAnalysis, StagingFilters as Filters, StepLevelKey, SummaryMetric } from '@/lib/cohortApi'
import {
  GROUP_COLORS,
  GROUP_SHORT,
  axisMax,
  centralValue,
  effectSize,
  formatP,
  formatStat,
  isSignificant,
  meanPath,
  methodLabel,
  num,
  pct,
  statLabel,
} from '@/lib/cohortPaths'
import { cn } from '@/lib/utils'

const nf = new Intl.NumberFormat('es-ES')
const selectClass = 'h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40'
const th = 'px-3 py-2 text-left font-medium text-muted-foreground'
const td = 'px-3 py-2 align-top'

type Remote = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: CohortPathways }
const COHORT_OPTIONS: { value: CohortKind; label: string }[] = [
  { value: 'staging', label: 'Estadiaje clínico' },
  { value: 'confirmed', label: 'Inicio confirmado aquí (4 criterios)' },
  { value: 'incident', label: 'Inicio observado (sin los 60 primeros días)' },
  { value: 'all', label: 'Todos los pacientes' },
]
const LEVEL_OPTIONS: { value: StepLevelKey; label: string }[] = [
  { value: 'milestone', label: 'Hitos de la vía (criterios y tratamientos)' },
  { value: 'type', label: 'Tipo de prestación (TIPUS_PRESTACIO)' },
  { value: 'activity', label: 'Prestación concreta (DESCR_PRESTACIO)' },
]

function useCohort(cohort: CohortKind, filters: Filters) {
  const [result, setResult] = useState<{ key: string; state: Remote } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = `${cohort}:${filters.untilJune}:${filters.modalities.join(',')}:${attempt}`
  useEffect(() => {
    const controller = new AbortController()
    fetchCohortPathways(cohort, controller.signal, filters)
      .then((data) => {
        setResult({ key, state: { status: 'ready', data } })
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setResult({ key, state: { status: 'error', message: error instanceof CohortApiError || error instanceof Error ? error.message : 'Error inesperado' } })
      })
    return () => controller.abort()
  }, [cohort, filters, key])
  return { state: result?.key === key ? result.state : ({ status: 'loading' } as Remote), retry: () => setAttempt((n) => n + 1) }
}

function Sig({ p, star = true }: { p: number | null; star?: boolean }) {
  const on = star && isSignificant(p)
  return <span className={cn('tabular-nums whitespace-nowrap', on && 'font-semibold text-foreground')}>{formatP(p)}{on ? ' *' : ''}</span>
}

function Dot({ group }: { group: PathKey }) {
  return <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: GROUP_COLORS[group] }} />
}

function Panel({ title, children, hint, className }: { title: string; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <section className={cn('space-y-3 rounded-xl border p-4', className)}>
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

/** Un recorrido medio vertical: cada paso en su tiempo central desde el día 0 y la distancia al paso anterior. */
function PathColumn({ group, label, patients, steps, minPct }: { group: PathKey; label: string; patients: number; steps: CohortStep[]; minPct: number }) {
  const path = meanPath(steps, group, minPct)
  return (
    <div className="min-w-0">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <Dot group={group} /> {label} <span className="font-normal text-muted-foreground">· {nf.format(patients)} pacientes</span>
      </h3>
      {path.length === 0 && <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Ningún paso alcanza el umbral seleccionado.</p>}
      <ol className="relative">
        {path.map((node, i) => {
          const d = node.step[group].time
          return (
            <li key={node.step.step}>
              {i > 0 && (
                <div className="flex items-center gap-3 py-1 pl-[0.55rem]">
                  <span className="h-6 w-0.5 shrink-0 rounded" style={{ background: GROUP_COLORS[group], opacity: 0.35 }} />
                  <span className="text-[11px] text-muted-foreground tabular-nums">+{num(node.delta)} días</span>
                </div>
              )}
              <div className="flex items-start gap-3 rounded-xl border bg-card/70 p-2.5">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold text-white" style={{ background: GROUP_COLORS[group] }}>
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug font-medium break-words">{node.step.step}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Día <span className="font-medium text-foreground tabular-nums">{num(node.value)}</span>
                    {node.step.central === 'median' ? ` (RIC ${num(d.q1)}–${num(d.q3)})` : ` (DE ${num(d.sd)})`}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-sm font-semibold tabular-nums">{pct(node.reachedPct)}</p>
                  <p className="text-[10px] text-muted-foreground">alcanzan</p>
                </div>
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/** Gráfico comparativo: por paso, RIC (o media ± DE) de cada grupo en un eje común de días desde el día 0. */
function CompareChart({ steps, totalLabel }: { steps: CohortStep[]; totalLabel: string }) {
  const max = axisMax(steps)
  const min = Math.floor(Math.min(0, ...steps.flatMap((step) => PATH_KEYS.map((group) => {
    const d = step[group].time
    return step.central === 'mean' ? (d.mean ?? 0) - (d.sd ?? 0) : d.q1 ?? 0
  }))))
  const rows = [...steps].sort((a, b) => (centralValue(a.colon.time, a.central) ?? 0) - (centralValue(b.colon.time, b.central) ?? 0))
  const LABEL = 210
  const W = 1000
  const PLOT = W - LABEL - 90
  const ROW = 40
  const TOP = 30
  const H = rows.length * ROW + TOP + 30
  const x = (v: number | null) => LABEL + ((Math.min(Math.max(v ?? 0, min), max) - min) / (max - min)) * PLOT
  const ticks = [...new Set([0, ...Array.from({ length: 6 }, (_, i) => Math.round(min + ((max - min) / 5) * i))])].sort((a, b) => a - b)
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="min-w-[46rem] w-full" role="img" aria-label="Tiempo desde el día 0 hasta cada paso, Colon frente a Recto">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={TOP - 8} y2={H - 26} className="stroke-border" strokeDasharray="3 3" />
            <text x={x(t)} y={H - 10} textAnchor="middle" className="fill-muted-foreground text-[11px]">{nf.format(t)} d</text>
          </g>
        ))}
        <text x={W - 4} y={12} textAnchor="end" className="fill-muted-foreground text-[11px]">p (Holm)</text>
        {rows.map((s, i) => {
          const y = TOP + i * ROW
          const p = s.time_test.p_holm
          return (
            <g key={s.step}>
              <text x={LABEL - 10} y={y + 14} textAnchor="end" className="fill-foreground text-[12px]">
                {s.step.length > 30 ? `${s.step.slice(0, 29)}…` : s.step}
                <title>{s.step}</title>
              </text>
              {PATH_KEYS.map((g, k) => {
                const d = s[g].time
                if (d.n === 0) return null
                const lo = s.central === 'mean' ? (d.mean ?? 0) - (d.sd ?? 0) : d.q1
                const hi = s.central === 'mean' ? (d.mean ?? 0) + (d.sd ?? 0) : d.q3
                const c = centralValue(d, s.central)
                const yy = y + 2 + k * 9
                return (
                  <g key={g}>
                    <line x1={x(lo)} x2={x(hi)} y1={yy} y2={yy} stroke={GROUP_COLORS[g]} strokeWidth={5} strokeLinecap="round" opacity={0.35} />
                    <circle cx={x(c)} cy={yy} r={4.5} fill={GROUP_COLORS[g]}>
                      <title>{`${g === 'total' ? totalLabel : GROUP_SHORT[g]}: ${formatStat(d, s.central)} días · n=${d.n}`}</title>
                    </circle>
                  </g>
                )
              })}
              <text x={W - 4} y={y + 14} textAnchor="end" className={cn('text-[11px]', isSignificant(p) ? 'fill-foreground font-semibold' : 'fill-muted-foreground')}>
                {formatP(p)}{isSignificant(p) ? ' *' : ''}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function SummaryTable({ rows, totalLabel }: { rows: SummaryMetric[]; totalLabel: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <caption className="sr-only">Estadísticas por paciente, Colon frente a Recto</caption>
        <thead className="bg-muted/40">
          <tr className="border-b">
            <th scope="col" className={th}>Métrica (por paciente)</th>
            <th scope="col" className={th}><span className="inline-flex items-center gap-1.5"><Dot group="colon" /> Colon</span></th>
            <th scope="col" className={th}><span className="inline-flex items-center gap-1.5"><Dot group="recte" /> Recto</span></th>
            <th scope="col" className={th}><span className="inline-flex items-center gap-1.5"><Dot group="total" /> {totalLabel}</span></th>
            <th scope="col" className={th}>Diferencia (IC 95 %)</th>
            <th scope="col" className={th}>Prueba</th>
            <th scope="col" className={th}>p</th>
            <th scope="col" className={th}>p (Holm)</th>
            <th scope="col" className={th}>Efecto</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.key} className="border-b last:border-b-0">
              <th scope="row" className={cn(td, 'text-left font-normal')}>
                {m.label}
                <span className="block text-[11px] text-muted-foreground">{m.unit} · {statLabel(m.central)}</span>
              </th>
              <td className={cn(td, 'tabular-nums whitespace-nowrap')}>{formatStat(m.colon, m.central)}<span className="block text-[11px] text-muted-foreground">n={nf.format(m.colon.n)}</span></td>
              <td className={cn(td, 'tabular-nums whitespace-nowrap')}>{formatStat(m.recte, m.central)}<span className="block text-[11px] text-muted-foreground">n={nf.format(m.recte.n)}</span></td>
              <td className={cn(td, 'tabular-nums whitespace-nowrap')}>{formatStat(m.total, m.central)}<span className="block text-[11px] text-muted-foreground">n={nf.format(m.total.n)}</span></td>
              <td className={cn(td, 'tabular-nums whitespace-nowrap')}>
                {num(m.test.diff?.value)} <span className="text-muted-foreground">({num(m.test.diff?.ci_low)} a {num(m.test.diff?.ci_high)})</span>
              </td>
              <td className={cn(td, 'whitespace-nowrap')}>{methodLabel(m.test)}</td>
              <td className={cn(td, 'text-muted-foreground')}><Sig p={m.test.p} star={false} /></td>
              <td className={td}><Sig p={m.test.p_holm} /></td>
              <td className={cn(td, 'whitespace-nowrap')}>
                {num(m.test.effect?.value, 3)} <span className="text-muted-foreground">({effectSize(m.test)})</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function StepsTable({ steps, totalLabel }: { steps: CohortStep[]; totalLabel: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <caption className="sr-only">Alcance y tiempo hasta cada paso, Colon frente a Recto</caption>
        <thead className="bg-muted/40">
          <tr className="border-b">
            <th scope="col" className={th}>Paso</th>
            <th scope="col" className={th}>% Colon</th>
            <th scope="col" className={th}>% Recto</th>
            <th scope="col" className={th}>p alcance (Holm)</th>
            <th scope="col" className={th}>Días Colon</th>
            <th scope="col" className={th}>Días Recto</th>
            <th scope="col" className={th}>Días · {totalLabel}</th>
            <th scope="col" className={th}>Dif. (IC 95 %)</th>
            <th scope="col" className={th}>p tiempo (Holm)</th>
            <th scope="col" className={th}>Efecto</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => (
            <tr key={s.step} className="border-b last:border-b-0">
              <th scope="row" className={cn(td, 'max-w-[16rem] text-left font-normal break-words')}>{s.step}</th>
              <td className={cn(td, 'tabular-nums')}>{pct(s.colon.pct)}<span className="block text-[11px] text-muted-foreground">{nf.format(s.colon.reached)}</span></td>
              <td className={cn(td, 'tabular-nums')}>{pct(s.recte.pct)}<span className="block text-[11px] text-muted-foreground">{nf.format(s.recte.reached)}</span></td>
              <td className={td}>
                <Sig p={s.reach_test.p_holm} />
                <span className="block text-[11px] text-muted-foreground">{s.reach_test.method === 'fisher_exact' ? 'Fisher' : 'χ² Yates'}</span>
              </td>
              <td className={cn(td, 'tabular-nums whitespace-nowrap')}>{formatStat(s.colon.time, s.central)}</td>
              <td className={cn(td, 'tabular-nums whitespace-nowrap')}>{formatStat(s.recte.time, s.central)}</td>
              <td className={cn(td, 'tabular-nums whitespace-nowrap')}>{formatStat(s.total.time, s.central)}<span className="block text-[11px] text-muted-foreground">{pct(s.total.pct)} alcanzan</span></td>
              <td className={cn(td, 'tabular-nums whitespace-nowrap')}>
                {num(s.time_test.diff?.value)} <span className="text-muted-foreground">({num(s.time_test.diff?.ci_low)} a {num(s.time_test.diff?.ci_high)})</span>
              </td>
              <td className={td}>
                <Sig p={s.time_test.p_holm} />
                <span className="block text-[11px] text-muted-foreground">{methodLabel(s.time_test)}</span>
              </td>
              <td className={cn(td, 'whitespace-nowrap')}>{num(s.time_test.effect?.value, 3)} <span className="text-muted-foreground">({effectSize(s.time_test)})</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function MethodBox({ data, steps }: { data: CohortPathways; steps: CohortStep[] }) {
  const tests = [...data.summary.map((m) => m.test), ...steps.map((s) => s.time_test)]
  const parametric = tests.filter((t) => t.parametric).length
  const normalGroups = tests.flatMap((t) => t.normality).filter((n) => n.normal).length
  return (
    <Panel title="Método estadístico" hint="Elegido automáticamente para cada variable según la normalidad de sus datos.">
      <div className="flex items-start gap-3 rounded-lg bg-muted/40 p-3 text-sm">
        <Sigma aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
        <p>
          {parametric === 0 ? (
            <>
              <strong>Ninguna variable sigue una distribución normal</strong> ({nf.format(normalGroups)} de {nf.format(tests.length * 2)} distribuciones por grupo pasan la prueba de
              D'Agostino-Pearson, p ≥ 0,05). Por eso se usan <strong>pruebas no paramétricas</strong>: mediana y rango intercuartílico [Q1–Q3], U de Mann-Whitney, IC 95 %
              bootstrap de la diferencia de medianas y correlación biserial de rangos como tamaño del efecto.
            </>
          ) : (
            <>
              {nf.format(parametric)} de {nf.format(tests.length)} variables son normales en ambos grupos y usan media ± DE con t de Welch; el resto, mediana [Q1–Q3] y U de Mann-Whitney.
            </>
          )}
        </p>
      </div>
      <ul className="grid gap-1 text-xs text-muted-foreground md:grid-cols-2">
        <li><strong className="text-foreground">Normalidad:</strong> {String(data.method.normality)}.</li>
        <li><strong className="text-foreground">Si es normal:</strong> {String(data.method.parametric)}.</li>
        <li><strong className="text-foreground">Si no es normal:</strong> {String(data.method.nonparametric)}.</li>
        <li><strong className="text-foreground">Proporciones:</strong> {String(data.method.proportions)}.</li>
        <li><strong className="text-foreground">Comparaciones múltiples:</strong> {String(data.method.multiplicity)}. * = p (Holm) &lt; 0,05.</li>
        <li><strong className="text-foreground">Diferencias:</strong> Colon − Recto, en las unidades de cada fila.</li>
      </ul>
    </Panel>
  )
}

/** Cuántos pacientes de cada grupo cumplen cada criterio de inicio confirmado y los cuatro a la vez. */
function CriteriaFunnel({ data }: { data: CohortPathways }) {
  const f = data.criteria.funnel
  const rows = [...data.criteria.items.map((c) => ({ key: c.key, label: c.label, values: c.values, field: c.field })), { key: 'all', label: 'Los cuatro criterios', values: [], field: '' }]
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <caption className="sr-only">Pacientes que cumplen cada criterio de inicio confirmado</caption>
        <thead className="bg-muted/40">
          <tr className="border-b">
            <th scope="col" className={th}>Criterio (al menos una prestación realizada)</th>
            {PATH_KEYS.map((g) => (
              <th key={g} scope="col" className={th}><span className="inline-flex items-center gap-1.5"><Dot group={g} /> {GROUP_SHORT[g]}</span></th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={cn('border-b last:border-b-0', r.key === 'all' && 'bg-accent/30 font-medium')}>
              <th scope="row" className={cn(td, 'text-left font-normal', r.key === 'all' && 'font-semibold')}>
                {r.label}
                {r.values.length > 0 && <span className="block text-[11px] text-muted-foreground">{r.field}: {r.values.join(' · ')}</span>}
              </th>
              {PATH_KEYS.map((g) => {
                const base = f[g].base ?? 0
                const n = f[g][r.key] ?? 0
                return (
                  <td key={g} className={cn(td, 'tabular-nums whitespace-nowrap')}>
                    {nf.format(n)} <span className="text-muted-foreground">({pct(base ? n / base : null)})</span>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ByGroupLists<T>({ data, render, totalLabel }: { data: Record<PathKey, T[]>; render: (item: T) => { key: string; label: string; value: string }; totalLabel: string }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {PATH_KEYS.map((g) => (
        <ul key={g} className="min-w-0 space-y-1 text-sm">
          <li className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Dot group={g} /> {g === 'total' ? totalLabel : GROUP_SHORT[g]}</li>
          {data[g].map((item) => {
            const r = render(item)
            return (
              <li key={r.key} className="flex justify-between gap-2">
                <span className="truncate" title={r.label}>{r.label}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{r.value}</span>
              </li>
            )
          })}
        </ul>
      ))}
    </div>
  )
}

const EXCLUSION_LABELS: Record<string, string> = {
  sin_prestacion_observada: 'Sin prestaciones observadas',
  sin_tratamiento: 'Sin tratamiento identificado',
  tratamiento_sin_fecha: 'Tratamiento sin fecha',
  sin_imagen_de_estadiaje: 'Sin imagen identificada de estadiaje',
  sin_imagen_pretratamiento: 'Sin imagen fechada inequívocamente antes del tratamiento',
  estadiaje_despues_de_junio: 'Fin de estadiaje posterior al corte',
  fuera_del_subgrupo: 'Fuera de la combinación seleccionada',
}
const FLAG_LABELS: Record<string, string> = {
  varios_episodios: 'Hitos repartidos entre episodios',
  episodio_no_registrado: 'Hito sin episodio',
  catalogo_ambiguo: 'Modalidad ambigua en el catálogo',
  imagen_sin_fecha: 'Imagen sin fecha',
  tratamiento_sin_fecha: 'Tratamiento sin fecha',
  imagen_y_tratamiento_sin_orden: 'Orden imagen–tratamiento ambiguo',
  limite_de_imagen_ambiguo: 'Varias imágenes en el límite del estadiaje',
  primer_tratamiento_ambiguo: 'Varios candidatos al primer tratamiento',
  imagen_posterior_al_tratamiento: 'Imagen posterior al inicio del tratamiento',
}

function StagingFindings({ staging, excluded }: { staging: StagingAnalysis; excluded: Record<string, number> }) {
  const reference = staging.reference
  const label = (key: string) => Object.hasOwn(STAGING_LABELS, key) ? STAGING_LABELS[key as Modality] : key
  const variantParams = withStagingFilters(new URLSearchParams({ cohort: 'staging' }), {
    modalities: staging.modalities,
    untilJune: staging.until !== null,
  })
  return (
    <div className="grid gap-4">
      <Panel title="Indicadores de estadiaje" hint="Días de calendario. La cola superior describe la distribución observada y los hallazgos requieren interpretación clínica.">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard label="Duración del estadiaje" value={formatStat(staging.staging_days, 'median')} hint="días · mediana y rango intercuartílico" />
          <KpiCard label="Fin de estadiaje a tratamiento" value={formatStat(staging.wait_days, 'median')} hint={`días · ${nf.format(staging.upper_tail.above_q3)} de ${nf.format(staging.upper_tail.total)} superan Q3`} />
          <KpiCard label="Ingreso registrado" value={nf.format(staging.ingressat.positive)} hint={`${nf.format(staging.ingressat.unknown)} sin evidencia interpretable`} />
          <KpiCard label="UCI registrada" value={nf.format(staging.uci.positive)} hint={`${nf.format(staging.uci.unknown)} sin evidencia interpretable`} />
        </div>
        <p className="text-sm text-muted-foreground">{reference.available
          ? `${nf.format(reference.patients_with_deviation)} de ${nf.format(reference.compared)} pacientes comparables con posibles desviaciones de orden (${nf.format(reference.deviations)} discrepancias en total).`
          : reference.reason === 'sin_pacientes' ? 'La selección está vacía.' : 'La vía de referencia no está disponible para esta fuente.'}</p>
        {reference.available && reference.pairs.length > 0 && <ul className="space-y-1 text-sm">
          {reference.pairs.map((pair) => <li key={`${pair.before}:${pair.after}`}>Orden de referencia: {pair.before} → {pair.after} · {nf.format(pair.patients)} pacientes</li>)}
        </ul>}
        <p className="text-sm text-muted-foreground">
          {nf.format(staging.variability.distinct_variants)} variantes de secuencia · {pct(staging.variability.top_variant_pct)} en la más frecuente.{' '}
          <Link to={`/variantes?${variantParams}`} className="text-primary underline-offset-4 hover:underline">Ver variantes</Link>
        </p>
      </Panel>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Intervalos entre prestaciones" hint="Desde la primera imagen hasta el tratamiento, ordenados por pacientes afectados, mediana del intervalo y frecuencia.">
          {staging.bottlenecks.length ? <ol className="space-y-1 text-sm">{staging.bottlenecks.map((item) =>
            <li key={`${item.from}:${item.to}`}>{label(item.from)} → {label(item.to)} · {formatStat(item.days, 'median')} d · {nf.format(item.patients)} pacientes · {nf.format(item.occurrences)} intervalos</li>
          )}</ol> : <p className="text-sm text-muted-foreground">Sin pares de prestaciones ordenables.</p>}
        </Panel>
        <Panel title="Pruebas repetidas" hint="Mismo código de catálogo o misma descripción, antes del tratamiento.">
          {staging.repeats.length ? <ul className="space-y-1 text-sm">{staging.repeats.map((item) =>
            <li key={`${item.modality}:${item.catalog}`}>{STAGING_LABELS[item.modality]} · {item.catalog} · {nf.format(item.patients)} pacientes · {nf.format(item.repeated_rows)} filas adicionales</li>
          )}</ul> : <p className="text-sm text-muted-foreground">Sin pruebas repetidas en la selección.</p>}
        </Panel>
        <Panel title="Combinaciones de imagen y tratamiento">
          {staging.combinations.length ? <ol className="max-h-56 space-y-1 overflow-auto text-sm">{staging.combinations.map((item) =>
            <li key={item.modalities.join(',')}>{item.modalities.map((key) => STAGING_LABELS[key]).join(' + ')} · {nf.format(item.patients)} pacientes</li>
          )}</ol> : <p className="text-sm text-muted-foreground">Sin combinaciones en la selección.</p>}
        </Panel>
        <Panel title="Información incompleta y asociaciones" hint={`${nf.format(staging.incomplete)} de ${nf.format(staging.population)} pacientes de la fuente con algún dato relevante incompleto o ambiguo.`}>
          <ul className="space-y-1 text-sm">
            {Object.entries(excluded).filter(([, count]) => count > 0).map(([key, count]) =>
              <li key={key}>{EXCLUSION_LABELS[key] ?? key} · {nf.format(count)}</li>
            )}
            {Object.entries(staging.flags).map(([key, count]) =>
              <li key={key}>{FLAG_LABELS[key] ?? key} · {nf.format(count)}</li>
            )}
          </ul>
        </Panel>
      </div>
      <details className="rounded-xl border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Reglas del catálogo</summary>
        <ul className="mt-2 space-y-2">{staging.catalog.map((rule) =>
          <li key={rule.key}><strong>{rule.label}</strong> · {rule.types.join(', ')} <code className="block break-all text-xs">{rule.pattern}</code></li>
        )}</ul>
      </details>
    </div>
  )
}

/**
 * Panel del administrador: recorrido medio de los pacientes con cáncer de colon frente a recto (y de ambos juntos) y su
 * comparación estadística. Todo sale de `/api/patients/cohort/pathways`; aquí solo se filtra por umbral y se dibuja.
 */
export default function CohortPathwaysPage() {
  const [cohort, setCohort] = useState<CohortKind>('staging')
  const [staging, setStaging] = useState(EMPTY_STAGING_FILTERS)
  const [level, setLevel] = useState<StepLevelKey>('milestone')
  const [minPct, setMinPct] = useState(0.1)
  const { state, retry } = useCohort(cohort, cohort === 'staging' ? staging : EMPTY_STAGING_FILTERS)
  const ids = { level: useId(), min: useId(), cohort: useId() }
  const data = state.status === 'ready' ? state.data : null
  const allSteps = useMemo(() => data?.levels[level].steps ?? [], [data, level])
  const shown = useMemo(() => allSteps.filter((s) => Math.max(s.colon.pct ?? 0, s.recte.pct ?? 0, data?.staging ? s.total.pct ?? 0 : 0) >= minPct), [allSteps, data, minPct])
  const paths = data ? [...data.groups, data.total] : []
  const excludedOther = data ? (data.excluded.otro ?? 0) + (data.excluded.inicio_no_observado ?? 0) + (data.excluded.inicio_no_confirmado ?? 0) : 0

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-semibold">Recorrido medio: Colon vs Recto</h1>
        <span className="rounded border px-1.5 text-[10px] tracking-wide text-muted-foreground uppercase">Administrador</span>
        {data?.synthetic && <span className="rounded border border-warning-border px-1.5 text-[10px] tracking-wide text-warning uppercase">Datos sintéticos de ejemplo</span>}
      </div>
      <p className="max-w-4xl text-sm text-muted-foreground">
        Pacientes agrupados por el código CIE-10 del diagnóstico oncológico del episodio: <strong className="text-foreground">Colon</strong> = solo C18;{' '}
        <strong className="text-foreground">Recto</strong> = C19 o C20 sin C18.{' '}
        {cohort === 'staging'
          ? 'El día 0 es el primer tratamiento fechado. El estadiaje va de la primera a la última imagen inequívocamente anterior a ese tratamiento.'
          : 'El día 0 es la primera prestación observada en el fichero.'}{' '}
        <Link to="/pacientes" className="text-primary underline-offset-4 hover:underline">Ver pacientes individuales</Link>.
      </p>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border p-3">
        <div className="grid gap-1 text-xs text-muted-foreground">
          <label htmlFor={ids.cohort}>Cohorte</label>
          <select id={ids.cohort} className={selectClass} value={cohort} onChange={(e) => setCohort(e.target.value as CohortKind)}>
            {COHORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-1 text-xs text-muted-foreground">
          <label htmlFor={ids.level}>Paso del recorrido</label>
          <select id={ids.level} className={selectClass} value={level} onChange={(e) => setLevel(e.target.value as StepLevelKey)}>
            {LEVEL_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-1 text-xs text-muted-foreground">
          <label htmlFor={ids.min}>Mostrar pasos alcanzados por al menos</label>
          <select id={ids.min} className={selectClass} value={minPct} onChange={(e) => setMinPct(Number(e.target.value))}>
            {[0.05, 0.1, 0.25, 0.5].map((v) => (
              <option key={v} value={v}>{pct(v)} de los pacientes</option>
            ))}
          </select>
        </div>
      </div>
      {cohort === 'staging' && <StagingFilters value={staging} onChange={setStaging} />}

      {state.status === 'error' && <ErrorState title="No se pudo calcular el recorrido medio" message={state.message} onRetry={retry} />}
      {state.status === 'loading' && (
        <div className="space-y-3" aria-busy="true">
          <span className="sr-only">Calculando estadísticas…</span>
          <div className="grid gap-3 sm:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
          <Skeleton className="h-96 w-full rounded-xl" />
        </div>
      )}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {paths.map((g) => (
              <KpiCard key={g.key} label={g.label} value={<span className="inline-flex items-center gap-2"><Dot group={g.key} />{nf.format(g.patients)}</span>} hint="pacientes analizados" />
            ))}
            {data.staging ? <>
              <KpiCard label="Localización sin clasificar" value={nf.format(data.staging.unclassified_site)} hint="Incluidos en el total de la cohorte clínica" />
              <KpiCard label="Fuera de la selección" value={nf.format(data.staging.population - data.staging.patients)} hint="Según evidencia y filtros seleccionados" />
            </> : <>
              <KpiCard label="Excluidos: diagnóstico mixto" value={nf.format(data.excluded.mixto ?? 0)} hint="Tienen C18 y C19/C20 a la vez" />
              <KpiCard
              label="Otros excluidos"
              value={nf.format(excludedOther)}
              hint={[
                `${nf.format(data.excluded.otro ?? 0)} sin C18–C20`,
                data.cohort === 'incident' ? `${nf.format(data.excluded.inicio_no_observado ?? 0)} con inicio antes del ${data.window.cutoff?.slice(0, 10)}` : null,
                data.cohort === 'confirmed' ? `${nf.format(data.excluded.inicio_no_confirmado ?? 0)} sin los 4 criterios de inicio` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              />
            </>}
          </div>
          {data.staging && <StagingFindings staging={data.staging} excluded={data.excluded} />}

          {data.cohort === 'confirmed' && (
            <Panel
              title="Inicio confirmado aquí: criterios"
              hint="Solo entran los pacientes de Colon o Recto con al menos una prestación realizada de cada criterio dentro del fichero. Los valores son literales del fichero."
            >
              <CriteriaFunnel data={data} />
            </Panel>
          )}

          <MethodBox data={data} steps={allSteps} />

          <Panel
            title="Panel de recorridos medios"
            hint="Cada paso se sitúa en el día medio o mediano de su primera aparición entre los pacientes que lo alcanzan. Las pruebas comparan Colon con Recto."
          >
            <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
              {paths.map((g) => (
                <PathColumn key={g.key} group={g.key} label={g.label} patients={g.patients} steps={allSteps} minPct={minPct} />
              ))}
            </div>
          </Panel>

          <Panel
            title="Comparación del tiempo hasta cada paso"
            hint={`Punto = ${shown.some((s) => s.central === 'mean') ? 'media (barra ± DE) o ' : ''}mediana; barra = rango intercuartílico. Eje común en días desde el día 0. A la derecha, p de Mann-Whitney Colon vs Recto corregida por Holm.`}
          >
            <div className="flex gap-4 text-xs">
              {PATH_KEYS.map((g) => (
                <span key={g} className="inline-flex items-center gap-1.5"><Dot group={g} /> {g === 'total' ? data.total.label : GROUP_SHORT[g]}</span>
              ))}
            </div>
            {shown.length ? <CompareChart steps={shown} totalLabel={data.total.label} /> : <p className="text-sm text-muted-foreground">Ningún paso alcanza el umbral.</p>}
          </Panel>

          <Panel title="Estadísticas por paciente" hint="Una observación por paciente. La prueba compara Colon con Recto. La tasa por 30 días solo incluye recorridos de al menos 30 días.">
            <SummaryTable rows={data.summary} totalLabel={data.total.label} />
          </Panel>

          <Panel title="Alcance y tiempo por paso" hint="Porcentaje de pacientes de cada grupo que tiene al menos una prestación de ese paso, y días desde el día 0 hasta la primera.">
            <StepsTable steps={shown} totalLabel={data.total.label} />
          </Panel>

          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Primera prestación registrada" hint={data.staging ? 'Tipo de la primera prestación en el fichero.' : 'Tipo de la prestación del día 0.'}>
              <ByGroupLists data={data.first_steps} totalLabel={data.total.label} render={(f) => ({ key: f.value, label: f.value, value: pct(f.pct) })} />
            </Panel>
            <Panel title="Transiciones más frecuentes entre tipos" hint="Cambio de tipo entre dos prestaciones consecutivas; % de pacientes del grupo que lo tiene al menos una vez.">
              <ByGroupLists data={data.transitions} totalLabel={data.total.label} render={(t) => ({ key: `${t.from}>${t.to}`, label: `${t.from} → ${t.to}`, value: pct(t.pct) })} />
            </Panel>
          </div>

          <Panel title="Cómo leer estos datos">
            <ul className="space-y-1.5 text-sm text-muted-foreground">
              <li className="flex gap-2"><Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{data.staging
                ? 'Las imágenes inequívocamente previas definen el estadiaje. Los hitos pueden pertenecer a episodios distintos y se conserva el episodio de cada registro.'
                : `El día 0 es la primera prestación del fichero (${data.window.start?.slice(0, 10)} a ${data.window.end?.slice(0, 10)}).`}</li>
              <li className="flex gap-2"><Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />Los tiempos solo incluyen a quien alcanza el paso antes del final del fichero (censura a la derecha). Léelos siempre junto al porcentaje que lo alcanza.</li>
              <li className="flex gap-2"><Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />El recorrido medio es un resumen por pasos: ningún paciente concreto tiene por qué seguir exactamente ese orden. Para recorridos reales, abre un paciente en el explorador.</li>
              <li className="flex gap-2"><Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />Con grupos pequeños (p. ej. Recto con inicio confirmado) la potencia es baja: una p alta no demuestra que no haya diferencia. Mira el IC 95 %.</li>
            </ul>
          </Panel>
        </>
      )}
    </section>
  )
}
