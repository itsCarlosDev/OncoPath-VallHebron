import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { gapText } from '@/components/oncopath/format'
import { KpiCard } from '@/components/data/KpiCard'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { fetchOncoPathExplore } from '@/lib/oncopathApi'
import type { OncoPathExplore } from '@/lib/oncopathApi'
import { transferBlocker } from '@/lib/oncopathTree'
import { formatPct } from '@/lib/variantsApi'
import { cn } from '@/lib/utils'
import { barWidth, bestMeasuredGap, splitByThreshold } from './boardMetrics'
import type { NextStep } from './boardMetrics'

type Group = 'all' | 'colon' | 'recte'
type Detail = 'type' | 'description'
type Query = { group: Group; level: Detail; collapse: boolean }
const GROUP_LABEL: Record<Group, string> = { all: 'Todos', colon: 'Colon (C18)', recte: 'Recto (C19–C20)' }
const DETAIL_LABEL: Record<Detail, string> = { type: 'Tipo de prestación', description: 'Prestación concreta' }
const MIN_OPTIONS = [1, 3, 5, 10, 20]
const MAX_DEPTH = 20 // límite de `path` en la API
const n = new Intl.NumberFormat('es-ES')
const selectClass = 'h-9 w-full min-w-0 rounded-lg border bg-background px-2 text-sm text-foreground'
const keyOf = (prefix: readonly string[]) => prefix.join('\u0000')

function StepCard({ step, total, selected, onPick }: { step: NextStep; total: number; selected: boolean; onPick: () => void }) {
  const gap = bestMeasuredGap(step)
  return (
    <li>
      <button type="button" aria-pressed={selected} onClick={onPick}
        className={cn('w-full rounded-xl border p-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring', selected ? 'border-primary bg-primary/10' : 'bg-background hover:border-primary/50 hover:bg-muted/50')}>
        <span className="flex items-start justify-between gap-2">
          <span className="min-w-0 text-sm font-medium break-words">{step.label}</span>
          <span className="shrink-0 text-sm font-semibold tabular-nums">{formatPct(step.pct_of_returned_prefix)}</span>
        </span>
        <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted">
          <span className={cn('block h-full rounded-full', selected ? 'bg-primary' : 'bg-primary/60')} style={{ width: `${barWidth(step.pct_of_returned_prefix)}%` }} />
        </span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {n.format(step.patients)} de {n.format(total)} pacientes siguen por aquí
        </span>
        {gap && (
          <span className="mt-1 inline-block rounded-lg bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            Intervalo: {gapText(gap.days)} · vía {gap.variant_rank}
          </span>
        )}
      </button>
      {step.times_by_variant.length > 1 && (
        <details className="mt-1 text-xs text-muted-foreground">
          <summary className="cursor-pointer">Intervalos por vía ({step.times_by_variant.length})</summary>
          <ul className="pl-3">
            {step.times_by_variant.map((entry) => (
              <li key={entry.variant_rank}>Vía {entry.variant_rank}: {gapText(entry.days)}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}

type ColumnProps = {
  prefix: string[]
  index: number
  selected: string | null
  query: Query
  minPatients: number
  onPick: (step: string | null) => void
  onData: (prefix: string[], data: OncoPathExplore) => void
}

/**
 * Columna del tablero: las continuaciones observadas de su prefijo. Cada columna pide su propio prefijo a
 * `/api/oncopath/explore`, así que recuentos, porcentajes y denominador son los del servidor.
 */
function Column({ prefix, index, selected, query, minPatients, onPick, onData }: ColumnProps) {
  const [loaded, setLoaded] = useState<{ key: string; data?: OncoPathExplore; error?: string } | null>(null)
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([query, prefix, retry])
  useEffect(() => {
    const controller = new AbortController()
    const [wanted, path] = JSON.parse(key) as [Query, string[], number]
    fetchOncoPathExplore({ ...wanted, path }, controller.signal)
      .then((data) => {
        setLoaded({ key, data })
        onData(path, data)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoaded({ key, error: error instanceof Error ? error.message : 'Error de consulta' })
      })
    return () => controller.abort()
  }, [key, onData])
  const title = index === 0 ? 'Primer paso del paciente' : `Después de ${prefix[prefix.length - 1]}`
  const shell = (body: ReactNode, patients?: number) => (
    <section className="w-72 shrink-0 snap-start space-y-2 rounded-xl border bg-card p-3" aria-label={`Paso ${index + 1}: ${title}`}>
      <header className="flex items-start justify-between gap-2 border-b pb-2">
        <span className="flex min-w-0 items-center gap-2">
          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-foreground text-xs font-semibold text-background">{index + 1}</span>
          <span className="min-w-0 text-sm font-semibold break-words">{title}</span>
        </span>
        {patients !== undefined && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums">n = {n.format(patients)}</span>}
      </header>
      {body}
    </section>
  )
  const current = loaded?.key === key ? loaded : null
  if (!current) return shell(<Skeleton className="h-40 w-full" aria-busy="true" />)
  if (current.error !== undefined || !current.data) {
    return shell(
      <p role="alert" className="text-xs text-destructive">
        {current.error} <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>Reintentar</button>
      </p>,
    )
  }
  const data = current.data
  const { visible, hidden, hiddenPatients } = splitByThreshold(data.next_steps, minPatients, selected)
  if (prefix.length >= MAX_DEPTH) {
    return shell(
      <p className="text-xs text-warning">
        La consulta admite {MAX_DEPTH} pasos como máximo: desde aquí no se piden más continuaciones.
      </p>,
      data.prefix.patients,
    )
  }
  return shell(
    <>
      {!data.prefix.complete && (
        <p className="rounded-lg border border-warning-border px-2 py-1 text-xs text-warning">
          Cobertura parcial: solo cuenta los pacientes de las vías mostradas por la API.
        </p>
      )}
      {visible.length === 0 ? (
        <div className="space-y-2 rounded-xl border border-dashed p-3 text-center">
          <p className="text-sm font-medium">Fin de la vía observada</p>
          <p className="text-xs text-muted-foreground">
            {data.next_steps.length === 0
              ? 'No hay ninguna prestación observada a continuación.'
              : `Ninguna continuación llega a ${minPatients} pacientes: ${hidden} grupo(s) con ${n.format(hiddenPatients)} paciente(s) en total.`}
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {visible.map((step) => (
            <StepCard key={step.label} step={step} total={data.prefix.patients} selected={step.label === selected}
              onPick={() => onPick(step.label === selected ? null : step.label)} />
          ))}
        </ul>
      )}
      {visible.length > 0 && hidden > 0 && (
        <p className="rounded-lg border border-dashed px-2 py-1 text-xs text-muted-foreground">
          + {hidden} grupo(s) con menos de {minPatients} pacientes ({n.format(hiddenPatients)} en total).
        </p>
      )}
      {prefix.length > 0 && data.end_of_sequence.patients > 0 && (
        <p className="text-xs text-muted-foreground">
          Aquí termina lo observado en {n.format(data.end_of_sequence.patients)} de {n.format(data.prefix.patients)} pacientes ({formatPct(data.end_of_sequence.pct)}).
        </p>
      )}
    </>,
    data.prefix.patients,
  )
}

/**
 * Tablero progresivo de vías clínicas: la primera columna son los primeros pasos observados y cada elección abre la
 * columna siguiente con sus continuaciones, sus pacientes y su porcentaje sobre el paso anterior. La vía elegida se
 * puede llevar al editor TO-BE como borrador.
 */
export function PathwayBoard({ onUse, busy = false }: { onUse: (steps: string[], source: string) => void; busy?: boolean }) {
  const [group, setGroup] = useState<Group>('all')
  const [level, setLevel] = useState<Detail>('type')
  const [minPatients, setMinPatients] = useState(1)
  const [path, setPath] = useState<string[]>([])
  const [columns, setColumns] = useState<Record<string, OncoPathExplore>>({})
  const board = useRef<HTMLDivElement>(null)
  const query: Query = { group, level, collapse: true }
  // Al cambiar cohorte o detalle cambian las etiquetas: se descarta la selección y lo ya consultado.
  const changeQuery = (next: { group?: Group; level?: Detail }) => {
    setPath([])
    setColumns({})
    if (next.group) setGroup(next.group)
    if (next.level) setLevel(next.level)
  }
  useEffect(() => {
    board.current?.scrollTo({ left: board.current.scrollWidth, behavior: 'smooth' })
  }, [path])
  const onData = useCallback((prefix: string[], data: OncoPathExplore) => {
    setColumns((current) => ({ ...current, [keyOf(prefix)]: data }))
  }, [])
  const root = columns[''] ?? null
  const active = columns[keyOf(path)] ?? null
  const cohortPatients = root?.denominator.cohort_patients ?? null
  const frequent = root?.most_frequent ?? null
  const blocker = path.length === 0 ? 'Elige al menos un paso del tablero.' : transferBlocker(path, false)
  return (
    <section className="space-y-3" aria-label="Tablero de vías clínicas observadas">
      <div className="space-y-3 rounded-xl border p-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Cohorte
            <select className={selectClass} value={group} onChange={(event) => changeQuery({ group: event.target.value as Group })}>
              {(Object.keys(GROUP_LABEL) as Group[]).map((key) => <option key={key} value={key}>{GROUP_LABEL[key]}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Detalle de la prestación
            <select className={selectClass} value={level} onChange={(event) => changeQuery({ level: event.target.value as Detail })}>
              {(Object.keys(DETAIL_LABEL) as Detail[]).map((key) => <option key={key} value={key}>{DETAIL_LABEL[key]}</option>)}
            </select>
          </label>
          <div className="grid gap-1 text-xs text-muted-foreground">
            <span id="board-minn">Continuaciones con</span>
            <div role="group" aria-labelledby="board-minn" className="flex gap-1">
              {MIN_OPTIONS.map((value) => (
                <button key={value} type="button" aria-pressed={minPatients === value} onClick={() => setMinPatients(value)}
                  className={cn('h-9 flex-1 rounded-lg border px-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring', minPatients === value ? 'border-primary bg-primary/10 font-medium text-foreground' : 'bg-card')}>
                  {value === 1 ? 'Todas' : `≥ ${value}`}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Button size="sm" variant="outline" disabled={!frequent || frequent.steps.length === 0}
              onClick={() => frequent && setPath(frequent.steps.slice(0, MAX_DEPTH))}>
              Ver la vía más frecuente
            </Button>
            <Button size="sm" variant="ghost" disabled={path.length === 0} onClick={() => setPath([])}>Limpiar</Button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <KpiCard label="Pacientes que siguen esta vía" value={active ? n.format(active.prefix.patients) : undefined} loading={!active}
            hint={cohortPatients !== null ? `de ${n.format(cohortPatients)} de la cohorte (${formatPct(active && cohortPatients ? active.prefix.patients / cohortPatients : null)})` : undefined} />
          <KpiCard label="Pasos elegidos" value={`${path.length}`}
            hint={path.length === 0 ? 'Elige una tarjeta de la primera columna' : 'Cada columna filtra la cohorte del paso anterior'} />
          <KpiCard label="Terminan en este paso" value={active ? formatPct(active.end_of_sequence.pct) : undefined} loading={!active}
            hint={active ? `${n.format(active.end_of_sequence.patients)} pacientes sin más prestaciones observadas` : undefined} />
        </div>
      </div>

      <nav aria-label="Vía seleccionada" className="flex flex-wrap items-center gap-1.5 rounded-xl border p-2 text-sm">
        <span className="text-xs text-muted-foreground">Vía:</span>
        {path.length === 0 ? (
          <span className="text-xs text-muted-foreground">sin pasos; empieza por la primera columna.</span>
        ) : (
          path.map((step, index) => (
            <span key={`${index}-${step}`} className="flex items-center gap-1.5">
              {index > 0 && <span aria-hidden="true" className="text-muted-foreground">→</span>}
              <button type="button" className="rounded-lg border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Recortar la vía hasta ${step}`} onClick={() => setPath(path.slice(0, index + 1))}>
                {step}
              </button>
            </span>
          ))
        )}
      </nav>

      <div ref={board} tabIndex={0} role="region" aria-label="Columnas del tablero (desplazable en horizontal)"
        className="flex snap-x gap-3 overflow-x-auto pb-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {Array.from({ length: path.length + 1 }, (_, index) => {
          const prefix = path.slice(0, index)
          return (
            <Column key={keyOf(prefix) + `#${index}`} prefix={prefix} index={index} selected={path[index] ?? null} query={query} minPatients={minPatients}
              onPick={(step) => setPath(step === null ? prefix : [...prefix, step])} onData={onData} />
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
        <Button size="sm" disabled={busy || blocker !== null || !active}
          onClick={() => active && onUse(path, active.source)}>
          Crear borrador TO-BE con esta vía
        </Button>
        <p className="min-w-0 flex-1 basis-48 text-xs text-muted-foreground">
          {blocker ?? `Se copian los ${path.length} pasos elegidos a una propuesta editable; lo observado no se modifica.`}
        </p>
      </div>

      {active && (
        <p className="text-xs text-muted-foreground">
          Fuente: {active.source}{active.synthetic && ' (sintética)'}. {active.method} {active.classification_limit}
        </p>
      )}
    </section>
  )
}
