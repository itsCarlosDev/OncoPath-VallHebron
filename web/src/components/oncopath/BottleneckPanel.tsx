import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { fetchBottlenecks } from '@/lib/oncopathApi'
import type { BottleneckReport, BottleneckRow } from '@/lib/oncopathApi'
import { paginate } from '@/lib/oncopathTree'
import { Pager } from './Pager'

const number = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
const hours = (value: number | null) => value === null ? '—' : number.format(value) + ' h'
const options = [['all', 'Todos'], ['yes', 'Sí'], ['no', 'No'], ['unknown', 'Sin dato']]

type Result = { key: string; data: BottleneckReport } | { key: string; error: string }
type Props = {
  group: string
  modalities: string[]
  staging: boolean
  untilJune: boolean
  selected: BottleneckRow | null
  onSelect: (row: BottleneckRow | null) => void
}

export function BottleneckPanel({ group, modalities, staging, untilJune, selected, onSelect }: Props) {
  const [indicator, setIndicator] = useState<'wait' | 'gap'>('wait')
  const [admission, setAdmission] = useState('all')
  const [icu, setIcu] = useState('all')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [retry, setRetry] = useState(0)
  const [paging, setPaging] = useState({ key: '', page: 0 })
  const params = new URLSearchParams({ group, admission, icu })
  modalities.forEach((value) => params.append('modality', value))
  if (staging) params.set('staging', 'true')
  if (untilJune) params.set('until_june', 'true')
  if (start) params.set('start', start)
  if (end) params.set('end', end)
  const key = params.toString()

  useEffect(() => {
    const controller = new AbortController()
    fetchBottlenecks(new URLSearchParams(key), controller.signal)
      .then((data) => setResult({ key, data }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResult({ key, error: error instanceof Error ? error.message : 'Consulta no disponible.' })
      })
    return () => controller.abort()
  }, [key, retry])

  const current = result?.key === key ? result : null
  const data = current && 'data' in current ? current.data : null
  const rows = data?.rankings[indicator] ?? []
  const maxPatients = Math.max(1, ...rows.map((row) => row.patients))
  const scale = Math.max(1, ...rows.map((row) => row.p90 ?? 0))
  const pageKey = `${key}|${indicator}` // otra consulta vuelve a la primera página
  const view = paginate(rows, paging.key === pageKey ? paging.page : 0, 5)
  return <section aria-labelledby="bottleneck-heading" className="space-y-4 rounded-xl border bg-card p-4">
    <header>
      <h2 id="bottleneck-heading" className="text-lg font-semibold">Cuellos de botella</h2>
      <p className="text-sm text-muted-foreground">Indicadores observados de toda la cohorte elegible. El ranking sirve para revisar posibles problemas asistenciales.</p>
    </header>
    <div className="flex flex-wrap gap-3 text-sm">
      <label className="grid gap-1">Indicador
        <select className="rounded border bg-background p-2" value={indicator} onChange={(e) => {
          setIndicator(e.target.value as 'wait' | 'gap')
          onSelect(null)
        }}>
          <option value="wait">Espera desde la orden</option>
          <option value="gap">Intervalo entre prestaciones</option>
        </select>
      </label>
      <label className="grid gap-1">Ingreso documentado
        <select className="rounded border bg-background p-2" value={admission} onChange={(e) => { setAdmission(e.target.value); onSelect(null) }}>
          {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="grid gap-1">UCI documentada
        <select className="rounded border bg-background p-2" value={icu} onChange={(e) => { setIcu(e.target.value); onSelect(null) }}>
          {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="grid gap-1">Desde
        <input className="rounded border bg-background p-2" type="date" value={start} onChange={(e) => { setStart(e.target.value); onSelect(null) }} />
      </label>
      <label className="grid gap-1">Hasta
        <input className="rounded border bg-background p-2" type="date" value={end} onChange={(e) => { setEnd(e.target.value); onSelect(null) }} />
      </label>
    </div>
    {!current && <Skeleton className="h-32 w-full" aria-busy="true" />}
    {current && 'error' in current && <ErrorState title="Análisis no disponible" message={current.error} onRetry={() => setRetry((value) => value + 1)} />}
    {data && <>
      <p className="text-sm">{data.method[indicator]} {data.method.ranking}</p>
      <p className="text-sm">{data.cohort.patients ?? '—'} pacientes · {data.cohort.activities ?? '—'} prestaciones en el periodo y segmento</p>
      <details className="text-xs text-muted-foreground">
        <summary>Definición y calidad de datos</summary>
        <p>{data.method.precision} {data.method.segment} {data.method.reference}</p>
        <p>Prestaciones sin fecha válida antes del filtro de periodo e ingreso/UCI: {data.cohort.undated_before_period_and_care_filters ?? '—'}.</p>
        <p>Se muestran agregados. El acceso a pacientes requiere permisos asistenciales verificados.</p>
      </details>
      {rows.length === 0 && <p className="text-sm">No hay resultados publicables para esta selección.</p>}
      <ol className="grid gap-2">
        {rows.map((row, index) => <li key={JSON.stringify([row.previous, row.label, row.service])} className={index >= view.start && index < view.start + view.items.length ? 'rounded-lg border p-3' : 'hidden rounded-lg border p-3 print:list-item'}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-medium">{row.previous ? row.previous + ' → ' : ''}{row.label}</p>
              <p className="text-xs text-muted-foreground">{row.service ?? 'Servicio solicitante sin dato'} · {row.patients} pacientes</p>
            </div>
            <Button size="sm" variant="outline" aria-pressed={selected === row} onClick={() => onSelect(selected === row ? null : row)}>
              {selected === row ? 'Quitar resaltado' : 'Resaltar en las vías'}
            </Button>
          </div>
          <p className="mt-2 text-sm">Mediana {hours(row.median)} · IQR {hours(row.iqr)} · P90 {hours(row.p90)}</p>
          {row.p90 !== null && <meter aria-label="Percentil 90 en horas" min={0} max={scale} value={row.p90} className="h-2 w-full" />}
          <meter aria-label="Pacientes únicos de la fila" min={0} max={maxPatients} value={row.patients} className="h-2 w-full" />
          <details className="mt-1">
          <summary className="cursor-pointer text-xs font-medium">Cobertura y umbral</summary>
          <p className="text-xs text-muted-foreground">{row.valid}/{row.observations} válidas · {row.missing} sin dato · {row.negative} negativas · {row.imprecise} sin hora confirmada</p>
          <p className="text-xs text-muted-foreground">Pacientes con etiqueta repetida: {row.repeat_patients ?? 'suprimido'}.</p>
          {row.threshold_hours === null
            ? <p className="text-xs text-muted-foreground">Sin umbral autorizado para esta fila.</p>
            : <p className="text-sm">Umbral {hours(row.threshold_hours)} ({row.threshold_authority}) · {row.prolonged_patients ?? '—'} pacientes afectados · exceso agregado {hours(row.excess_hours)}</p>}
          </details>
          {row.reference_deviation && <p className="text-sm">Par de etiquetas ausente en la referencia configurada.</p>}
        </li>)}
      </ol>
      <Pager page={view.page} pages={view.pages} onPage={(page) => setPaging({ key: pageKey, page })} label="Páginas de cuellos de botella" />
    </>}
  </section>
}
