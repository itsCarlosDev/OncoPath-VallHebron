import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { fetchOncoPathExplore } from '@/lib/oncopathApi'
import type { OncoPathExplore } from '@/lib/oncopathApi'
import { isPrefixOf } from '@/lib/oncopathTree'
import type { StagingFilters } from '@/lib/cohortApi'
import { formatPct } from '@/lib/variantsApi'
import { cn } from '@/lib/utils'
import { gapText } from './format'

export type TreeQuery = { group: string; level: string; collapse: boolean; staging?: StagingFilters }

const n = new Intl.NumberFormat('es-ES')
const MAX_DEPTH = 20 // límite de `path` en la API

type Loaded = { key: string; data: OncoPathExplore } | { key: string; error: string }
type Common = { query: TreeQuery; selected: string[]; onSelect: (path: string[]) => void }

/**
 * Continuaciones de un prefijo. Cada nivel pide su propio prefijo a `/api/oncopath/explore`: recuentos, porcentajes,
 * denominador y cobertura son los del servidor, aquí no se agrega nada. Solo se consulta lo que se despliega.
 */
function Level({ prefix, query, selected, onSelect }: Common & { prefix: string[] }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([query, prefix, retry])
  useEffect(() => {
    const controller = new AbortController()
    const [wanted, path] = JSON.parse(key) as [TreeQuery, string[], number]
    fetchOncoPathExplore({ ...wanted, path }, controller.signal)
      .then((data) => setLoaded({ key, data }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoaded({ key, error: error instanceof Error ? error.message : 'Error de consulta' })
      })
    return () => controller.abort()
  }, [key])

  const current = loaded?.key === key ? loaded : null
  if (!current) return <Skeleton className="my-1 h-8 w-full" aria-busy="true" />
  if ('error' in current) {
    return <p role="alert" className="py-1 text-xs text-destructive">
      {current.error} <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>Reintentar</button>
    </p>
  }
  const data = current.data
  const partial = !data.prefix.complete
  return <div className="space-y-1">
    <p className="text-xs text-muted-foreground">
      Denominador: {n.format(data.prefix.patients)} pacientes {prefix.length === 0 ? 'representados' : 'de este prefijo'}
      {partial && <span className="ml-1 rounded border border-warning-border px-1 text-warning">cobertura parcial: solo variantes mostradas</span>}
    </p>
    {data.next_steps.length === 0 && <p className="text-xs text-muted-foreground">{partial ? 'Sin continuaciones entre las variantes mostradas.' : 'Sin más continuaciones observadas.'}</p>}
    <ul className="space-y-1">
      {data.next_steps.map((step) => <Node key={step.label} step={step} total={data.prefix.patients} path={[...prefix, step.label]} query={query} selected={selected} onSelect={onSelect} />)}
    </ul>
    {prefix.length > 0 && data.end_of_sequence.patients > 0 && <p className="text-xs text-muted-foreground">
      Fin de la secuencia observada: {n.format(data.end_of_sequence.patients)} de {n.format(data.prefix.patients)} ({formatPct(data.end_of_sequence.pct)}).
    </p>}
  </div>
}

function Node({ step, total, path, query, selected, onSelect }: Common & { step: OncoPathExplore['next_steps'][number]; total: number; path: string[] }) {
  const onSelectedPath = isPrefixOf(path, selected)
  const [open, setOpen] = useState(onSelectedPath && selected.length > path.length)
  const isSelected = onSelectedPath && selected.length === path.length
  const expandable = path.length <= MAX_DEPTH
  return <li>
    <div className={cn('flex min-w-52 items-start gap-1 rounded-lg border', isSelected && 'border-primary bg-primary/10')}>
      <button type="button" aria-expanded={open} aria-label={`${open ? 'Plegar' : 'Desplegar'} continuaciones de ${step.label}`} disabled={!expandable}
        className="grid size-9 shrink-0 place-items-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40" onClick={() => setOpen(!open)}>
        {open ? <ChevronDown aria-hidden="true" className="size-4" /> : <ChevronRight aria-hidden="true" className="size-4" />}
      </button>
      <button type="button" aria-pressed={isSelected} disabled={!expandable} className="min-w-0 flex-1 rounded-lg py-1.5 pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onSelect(path)}>
        <span className="flex justify-between gap-2 text-sm font-medium"><span className="min-w-0 break-words">{step.label}</span><span className="tabular-nums">{formatPct(step.pct_of_returned_prefix)}</span></span>
        <span className="block text-xs text-muted-foreground">{n.format(step.patients)} de {n.format(total)} pacientes del prefijo</span>
      </button>
    </div>
    {step.times_by_variant.length > 0 && <details className="pl-10 text-xs text-muted-foreground">
      <summary className="cursor-pointer">Intervalos observados por variante</summary>
      <ul className="pl-3">{step.times_by_variant.map((entry) => <li key={entry.variant_rank}>Vía {entry.variant_rank}: {gapText(entry.days)}</li>)}</ul>
    </details>}
    {open && expandable && <div className="mt-1 ml-3 border-l pl-2 sm:ml-4 sm:pl-3"><Level prefix={path} query={query} selected={selected} onSelect={onSelect} /></div>}
  </li>
}

export function ContinuationTree({ query, selected, onSelect }: Common) {
  return <section aria-label="Árbol de continuaciones" className="space-y-2 rounded-xl border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Árbol de continuaciones</h2>
      {selected.length > 0 && <button type="button" className="text-sm text-primary underline" onClick={() => onSelect([])}>Quitar selección</button>}
    </div>
    <p className="text-xs text-muted-foreground">Despliega una prestación para ver lo observado a continuación; selecciónala para filtrar las vías.</p>
    <div className="max-h-[32rem] overflow-auto" tabIndex={0} role="region" aria-label="Continuaciones observadas (desplazable)">
      <Level key={JSON.stringify(query)} prefix={[]} query={query} selected={selected} onSelect={onSelect} />
    </div>
  </section>
}
