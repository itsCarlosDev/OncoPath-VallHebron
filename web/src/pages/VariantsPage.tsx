import { Fragment, useEffect, useId, useState } from 'react'
import { Link } from '@/app/router'
import { KpiCard } from '@/components/data/KpiCard'
import { StagingFilters } from '@/components/data/StagingFilters'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { shortCode } from '@/lib/patientJourney'
import { EMPTY_STAGING_FILTERS, stagingFiltersFromQuery } from '@/lib/cohortApi'
import { fetchVariants, formatGapDays, formatPct } from '@/lib/variantsApi'
import type { Variant, VariantGroup, VariantLevel, Variants } from '@/lib/variantsApi'

type Remote = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: Variants }
const selectClass = 'h-9 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground'
const nf = new Intl.NumberFormat('es-ES')

function Select<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[] }) {
  const id = useId()
  return (
    <div className="grid gap-1 text-xs text-muted-foreground">
      <label htmlFor={id}>{label}</label>
      <select id={id} className={selectClass} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>{text}</option>
        ))}
      </select>
    </div>
  )
}

function VariantRow({ v, denominator }: { v: Variant; denominator: number }) {
  return (
    <li className="space-y-2 rounded-xl border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Variante {v.rank}</h3>
        <p className="text-sm tabular-nums">
          <strong>{nf.format(v.patients)}</strong> de {nf.format(denominator)} pacientes · <strong>{formatPct(v.pct)}</strong>
        </p>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="h-full bg-primary" style={{ width: `${Math.max(1, Math.round((v.pct ?? 0) * 100))}%` }} />
      </div>
      <ol className="flex flex-wrap items-center gap-y-2 text-sm" aria-label={`Secuencia de la variante ${v.rank}`}>
        {v.steps.map((step, i) => (
          <Fragment key={`${step}-${i}`}>
            <li className="rounded-lg border bg-card px-2 py-1">
              {step}
              {v.days_from_treatment && <span className="block text-xs text-muted-foreground">Día relativo · {formatGapDays(v.days_from_treatment[i])}</span>}
            </li>
            {i < v.steps.length - 1 && (
              <li aria-label={`Tiempo entre ${step} y ${v.steps[i + 1]}`} className="mx-1 flex flex-col items-center text-[11px] leading-tight text-muted-foreground tabular-nums">
                <span aria-hidden="true">→</span>
                <span>{formatGapDays(v.gaps_days[i])}</span>
              </li>
            )}
          </Fragment>
        ))}
        {v.truncated && <li className="ml-2 text-xs text-muted-foreground">… {nf.format(v.n_steps)} pasos en total (se muestran los primeros)</li>}
      </ol>
      <p className="text-xs text-muted-foreground">
        Tiempo entre pasos: mediana [Q1–Q3] en días, entre los {nf.format(v.patients)} pacientes de la variante (n por intervalo: {v.gaps_days.map((g) => g.n).join(', ') || '—'}).
        {v.with_simultaneous > 0 && ` ${nf.format(v.with_simultaneous)} pacientes con pasos de orden temporal ambiguo.`}
      </p>
      {v.examples.length > 0 && (
        <p className="text-xs">
          Ejemplos:{' '}
          {v.examples.map((nhc) => (
            <Link key={nhc} to={`/pacientes?nhc=${nhc}`} title={nhc} className="mr-2 font-mono text-primary underline-offset-4 hover:underline">
              {shortCode(nhc, 10)}
            </Link>
          ))}
        </p>
      )}
    </li>
  )
}

/** Variantes frecuentes: secuencias completas de prestaciones, con frecuencia absoluta, porcentaje, denominador y tiempos entre pasos. */
export default function VariantsPage() {
  const [level, setLevel] = useState<VariantLevel>('type')
  const [group, setGroup] = useState<VariantGroup>('all')
  const [initialFilters] = useState(() => stagingFiltersFromQuery(new URLSearchParams(window.location.search)))
  const [cohort, setCohort] = useState<'all' | 'staging'>(initialFilters ? 'staging' : 'all')
  const [staging, setStaging] = useState(initialFilters ?? EMPTY_STAGING_FILTERS)
  const [top, setTop] = useState(10)
  const [collapse, setCollapse] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<Remote>({ status: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    fetchVariants({ level, group, top, collapse, staging: cohort === 'staging' ? staging : undefined }, controller.signal)
      .then((data) => setState({ status: 'ready', data }))
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setState({ status: 'error', message: e instanceof Error ? e.message : 'Error inesperado' })
      })
    return () => controller.abort()
  }, [level, group, top, collapse, attempt, cohort, staging])

  const change = <T,>(set: (v: T) => void) => (v: T) => {
    setState({ status: 'loading' })
    set(v)
  }
  const data = state.status === 'ready' ? state.data : null

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Variantes frecuentes de recorrido</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Agrupa a los pacientes por la <strong>secuencia completa</strong> de prestaciones que han tenido. No es el recorrido medio (<Link to="/recorrido-medio" className="text-primary underline-offset-4 hover:underline">Colon vs Recto</Link>), que
          ordena pasos por su tiempo central.
        </p>
      </div>

      <div className="grid gap-3 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Select label="Cohorte" value={cohort} onChange={change(setCohort)} options={[['all', 'Todos los pacientes'], ['staging', 'Estadiaje clínico']] as const} />
        <Select label="Paso de la secuencia" value={level} onChange={change(setLevel)} options={[['type', 'Tipo de prestación'], ['description', 'Prestación concreta']] as const} />
        <Select label="Grupo (denominador)" value={group} onChange={change(setGroup)} options={[['all', 'Todos los pacientes'], ['colon', 'Colon (C18)'], ['recte', 'Recto (C19–C20)']] as const} />
        <Select label="Variantes a mostrar" value={String(top)} onChange={change((v: string) => setTop(Number(v)))} options={[['5', '5'], ['10', '10'], ['20', '20'], ['50', '50']] as const} />
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={collapse} onChange={(e) => change(setCollapse)(e.target.checked)} />
          Agrupar repeticiones consecutivas
        </label>
      </div>
      {cohort === 'staging' && <StagingFilters value={staging} onChange={change(setStaging)} />}

      {state.status === 'loading' && (
        <div aria-busy="true" className="space-y-2">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      )}
      {state.status === 'error' && <ErrorState title="No se pudieron calcular las variantes" message={state.message} onRetry={() => { setState({ status: 'loading' }); setAttempt((n) => n + 1) }} />}
      {data && (
        <>
          {data.synthetic && <p className="w-fit rounded border border-warning-border px-1.5 text-[10px] tracking-wide text-warning uppercase">Datos sintéticos de ejemplo</p>}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Denominador" value={nf.format(data.denominator.patients)} hint={`${data.group.label}: pacientes con prestación realizada, con fecha y etiqueta`} />
            <KpiCard label="Variantes distintas" value={nf.format(data.variants_total)} hint={data.collapse_repeats ? 'Repeticiones consecutivas agrupadas' : 'Cada prestación cuenta'} />
            <KpiCard label="Cobertura mostrada" value={formatPct(data.coverage.pct)} hint={`${nf.format(data.coverage.patients)} pacientes en las ${data.coverage.shown} variantes`} />
            <KpiCard label={cohort === 'staging' ? 'Fuera del denominador' : 'Sin fecha o etiqueta'} value={data.denominator.excluded === null ? '—' : nf.format(data.denominator.excluded)} hint="Pacientes de la fuente fuera del denominador" />
          </div>
          {data.variants.length === 0 ? (
            <EmptyState title="Sin variantes" message="No hay pacientes con prestaciones realizadas y fechadas en este grupo." />
          ) : (
            <ol className="space-y-3" aria-label="Variantes ordenadas por frecuencia">
              {data.variants.map((v) => (
                <VariantRow key={v.rank} v={v} denominator={data.denominator.patients} />
              ))}
            </ol>
          )}
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
            <li>Orden: {data.method.ordering}.</li>
            <li>Intervalos: {data.method.gap}. Sin hora en el fichero el dato es a nivel de día.</li>
            <li>Simultáneas: {data.method.ties}.</li>
            <li>Los porcentajes son sobre el denominador indicado, no sobre toda la cohorte del reto.</li>
          </ul>
        </>
      )}
    </section>
  )
}
