import { useEffect, useId, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, FilterX, Route, Search } from 'lucide-react'
import { Link } from '@/app/router'
import { DataTable } from '@/components/data/DataTable'
import type { Column, DataTableState } from '@/components/data/DataTable'
import { KpiCard } from '@/components/data/KpiCard'
import { TableSkeleton } from '@/components/data/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import {
  PATIENT_PAGE_SIZES,
  activeFilterCount,
  explorerSearch,
  formatDate,
  nextPatientSort,
  shortCode,
  toPatientQuery,
  typeColor,
} from '@/lib/patientJourney'
import type { ExplorerState, PatientSort } from '@/lib/patientJourney'
import type { PatientFacets, PatientList, PatientRow } from '@/lib/patientsApi'
import { cn } from '@/lib/utils'
import { usePatientFacets, usePatientList } from './usePatientsData'

const nf = new Intl.NumberFormat('es-ES')
const SEARCH_DEBOUNCE_MS = 300
const selectClass =
  'h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40'
const labelClass = 'grid min-w-0 gap-1 text-xs text-muted-foreground'

type Update = (patch: Partial<ExplorerState>) => void

function SearchBox({ value, onCommit }: { value: string; onCommit: (text: string) => void }) {
  const id = useId()
  const [text, setText] = useState(value)
  // Si la URL cambia desde fuera (limpiar filtros, atrás), el cuadro adopta el valor nuevo: se deriva en el render, sin efecto.
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setText(value)
  }
  useEffect(() => {
    if (text.trim() === value.trim()) return
    const timer = setTimeout(() => onCommit(text), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [text, value, onCommit])
  return (
    <div className={cn(labelClass, 'sm:col-span-2')}>
      <label htmlFor={id}>Código de paciente (NHC)</label>
      <span className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
        <Input
          id={id}
          type="search"
          value={text}
          maxLength={140}
          spellCheck={false}
          autoComplete="off"
          placeholder="Pega o escribe parte del código…"
          className="pl-8 font-mono"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              setText('')
              onCommit('')
            }
          }}
        />
      </span>
    </div>
  )
}

function DateField({ label, value, min, max, onChange }: { label: string; value: string; min?: string; max?: string; onChange: (v: string) => void }) {
  const id = useId()
  return (
    <div className={labelClass}>
      <label htmlFor={id}>{label}</label>
      <Input id={id} type="date" value={value} min={min || undefined} max={max || undefined} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

function Filters({ state, facets, update }: { state: ExplorerState; facets: PatientFacets | null; update: Update }) {
  const count = activeFilterCount(state)
  const minId = useId()
  return (
    <fieldset className="grid gap-3 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
      <legend className="px-1 text-xs font-medium text-muted-foreground">Buscar y filtrar en toda la cohorte</legend>
      <SearchBox value={state.search} onCommit={(search) => update({ search, page: 0 })} />
      <label className={labelClass}>
        Tipo de prestación
        <select className={selectClass} value={state.type} onChange={(e) => update({ type: e.target.value, page: 0 })} disabled={!facets}>
          <option value="">Todos</option>
          {facets?.types.map((t) => (
            <option key={t.value} value={t.value}>
              {t.value} ({nf.format(t.patients)} pac.)
            </option>
          ))}
        </select>
      </label>
      <label className={labelClass}>
        Servicio solicitante
        <select className={selectClass} value={state.service} onChange={(e) => update({ service: e.target.value, page: 0 })} disabled={!facets}>
          <option value="">Todos</option>
          {facets?.services.map((s) => (
            <option key={s.value} value={s.value}>
              {s.value} ({nf.format(s.patients)} pac.)
            </option>
          ))}
        </select>
      </label>
      <label className={labelClass}>
        Diagnóstico oncológico
        <select className={selectClass} value={state.diagnosis} onChange={(e) => update({ diagnosis: e.target.value, page: 0 })} disabled={!facets}>
          <option value="">Todos</option>
          {facets?.diagnoses.map((d) => (
            <option key={d.code} value={d.code}>
              {d.group ? `${d.code} · todas las subcategorías` : `   ${d.code}${d.label ? ` · ${d.label}` : ''}`} ({nf.format(d.patients)})
            </option>
          ))}
        </select>
      </label>
      <DateField label="Con actividad desde" value={state.from} max={state.to} onChange={(from) => update({ from, page: 0 })} />
      <DateField label="hasta" value={state.to} min={state.from} onChange={(to) => update({ to, page: 0 })} />
      <div className="flex items-end gap-2">
        <div className={cn(labelClass, 'flex-1')}>
          <label htmlFor={minId}>Mín. actividades</label>
          <Input
            id={minId}
            type="number"
            min={1}
            inputMode="numeric"
            value={state.min ?? ''}
            onChange={(e) => {
              const n = Number(e.target.value)
              update({ min: e.target.value && Number.isSafeInteger(n) && n > 0 ? n : null, page: 0 })
            }}
          />
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-9"
          disabled={count === 0}
          aria-label={`Limpiar filtros (${count} activos)`}
          title="Limpiar filtros"
          onClick={() => update({ search: '', type: '', service: '', diagnosis: '', from: '', to: '', min: null, page: 0 })}
        >
          <FilterX aria-hidden="true" />
        </Button>
      </div>
    </fieldset>
  )
}

function Pagination({ data, state, update }: { data: PatientList; state: ExplorerState; update: Update }) {
  const pages = Math.max(1, Math.ceil(data.total / state.size))
  const from = data.total === 0 ? 0 : data.offset + 1
  const to = data.offset + data.patients.length
  return (
    <nav aria-label="Paginación de pacientes" className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p aria-live="polite" className="text-muted-foreground">
        Pacientes {nf.format(from)}–{nf.format(to)} de {nf.format(data.total)}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Por página
          <select className={cn(selectClass, 'h-8 w-auto')} value={state.size} onChange={(e) => update({ size: Number(e.target.value), page: 0 })}>
            {PATIENT_PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <Button size="sm" variant="outline" disabled={state.page <= 0} onClick={() => update({ page: state.page - 1 })}>
          <ChevronLeft aria-hidden="true" /> Anterior
        </Button>
        <span className="tabular-nums">
          {nf.format(state.page + 1)} / {nf.format(pages)}
        </span>
        <Button size="sm" variant="outline" disabled={state.page + 1 >= pages} onClick={() => update({ page: state.page + 1 })}>
          Siguiente <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </nav>
  )
}

/**
 * Explorador de pacientes (vista administrador). Búsqueda, filtros, orden y paginación se ejecutan en el servidor sobre toda la
 * cohorte: el navegador solo recibe la página visible. El estado vive en la URL, así que volver del recorrido lo conserva.
 */
export function PatientExplorer({ state, update }: { state: ExplorerState; update: Update }) {
  const facets = usePatientFacets()
  const query = useMemo(() => toPatientQuery(state), [state])
  const list = usePatientList(query)
  const f = facets.state.status === 'ready' ? facets.state.data : null
  const typeOrder = useMemo(() => f?.types.map((t) => t.value) ?? [], [f])
  const hrefFor = (nhc: string) => `/pacientes${explorerSearch({ ...state, nhc })}`

  const columns = ((): Column<PatientRow>[] => {
    const sortable = (key: PatientSort, header: string, cell: Column<PatientRow>['cell'], extra: Partial<Column<PatientRow>> = {}): Column<PatientRow> => ({
      key,
      header,
      cell,
      sortable: true,
      ...extra,
    })
    return [
      sortable(
        'nhc',
        'Paciente',
        (p) => (
          <Link to={hrefFor(p.nhc)} title={p.nhc} className="font-mono text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            {shortCode(p.nhc, 12)}
          </Link>
        ),
        { rowHeader: true },
      ),
      sortable('n_activities', 'Actividades', (p) => nf.format(p.n_activities), { align: 'right' }),
      sortable('n_episodes', 'Episodios', (p) => nf.format(p.n_episodes), { align: 'right' }),
      sortable('n_types', 'Tipos', (p) => nf.format(p.n_types), { align: 'right' }),
      sortable('first_at', 'Primera', (p) => formatDate(p.first_at), { cellClassName: 'whitespace-nowrap' }),
      sortable('last_at', 'Última', (p) => formatDate(p.last_at), { cellClassName: 'whitespace-nowrap' }),
      sortable('duration_days', 'Duración', (p) => (p.duration_days === null ? '—' : `${nf.format(Math.round(p.duration_days))} d`), {
        align: 'right',
        cellClassName: 'whitespace-nowrap',
      }),
      sortable('main_diagnosis', 'Diagnóstico principal', (p) => <span title={p.main_diagnosis ?? undefined}>{p.main_diagnosis ?? '—'}</span>, {
        cellClassName: 'max-w-[16rem] truncate',
      }),
      {
        key: 'main_type',
        header: 'Tipo frecuente',
        cellClassName: 'whitespace-nowrap',
        cell: (p) =>
          p.main_type ? (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2 rounded-full" style={{ background: typeColor(p.main_type, typeOrder) }} />
              {p.main_type}
            </span>
          ) : (
            '—'
          ),
      },
      {
        key: 'open',
        header: 'Recorrido',
        cell: (p) => (
          <Link to={hrefFor(p.nhc)} aria-label={`Ver el recorrido del paciente ${shortCode(p.nhc, 12)}`} className="inline-flex items-center gap-1 rounded text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            <Route aria-hidden="true" className="size-3.5" /> Ver
          </Link>
        ),
      },
    ]
  })()

  const data = list.state.status === 'ready' ? list.state.data : null
  let body
  if (list.state.status === 'error') {
    body = <ErrorState title="No se pudo cargar el listado de pacientes" message={list.state.message} onRetry={list.retry} />
  } else if (!data) {
    body = <TableSkeleton columns={8} rows={10} label="Cargando pacientes…" />
  } else if (data.total === 0) {
    body = (
      <EmptyState
        title="Ningún paciente coincide"
        message="Prueba con otra parte del código o quita algún filtro."
        action={
          activeFilterCount(state) > 0 ? (
            <Button variant="outline" size="sm" onClick={() => update({ search: '', type: '', service: '', diagnosis: '', from: '', to: '', min: null, page: 0 })}>
              Limpiar filtros
            </Button>
          ) : undefined
        }
      />
    )
  } else {
    const table: DataTableState<PatientRow> = { status: 'ready', rows: data.patients }
    body = (
      <div className={cn('space-y-3 transition-opacity', list.fetching && 'opacity-60')} aria-busy={list.fetching}>
        <DataTable
          columns={columns}
          state={table}
          getRowKey={(p) => p.nhc}
          caption="Pacientes de la cohorte"
          stagger={false}
          sort={state.sort ? { key: state.sort, dir: state.dir } : null}
          onSort={(key) => update({ ...nextPatientSort(state, key as PatientSort), page: 0 })}
        />
        <Pagination data={data} state={state} update={update} />
      </div>
    )
  }

  const totals = f?.totals
  const repaired = f?.quality.rows_repaired ?? 0
  const invalid = f?.quality.rows_invalid_patient ?? 0
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-semibold">Explorador de pacientes</h1>
        <span className="rounded border px-1.5 text-[10px] tracking-wide text-muted-foreground uppercase">Jefe de servicio</span>
        {f?.synthetic && (
          <span className="rounded border border-warning-border px-1.5 text-[10px] tracking-wide text-warning uppercase">Datos sintéticos de ejemplo</span>
        )}
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Prestaciones asistenciales de la cohorte de cáncer colorrectal agrupadas por paciente. Abre un paciente para ver su recorrido
        cronológico real.
      </p>

      {facets.state.status === 'error' ? (
        <ErrorState title="No se pudo cargar la cohorte" message={facets.state.message} onRetry={facets.retry} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard label="Pacientes" value={totals && nf.format(totals.patients)} loading={!totals} />
          <KpiCard label="Prestaciones" value={totals && nf.format(totals.activities)} loading={!totals} hint={totals?.undated_activities ? `${nf.format(totals.undated_activities)} sin fecha de realización` : undefined} />
          <KpiCard label="Episodios" value={totals && nf.format(totals.episodes)} loading={!totals} />
          <KpiCard label="Periodo" value={totals && <span className="text-base">{formatDate(totals.first_at)} – {formatDate(totals.last_at)}</span>} loading={!totals} hint="Fecha de realización de la prestación" />
        </div>
      )}
      {(repaired > 0 || invalid > 0) && (
        <p className="text-xs text-muted-foreground">
          Calidad del fichero:
          {repaired > 0 && ` ${nf.format(repaired)} registro(s) partido(s) por un salto de línea dentro de un campo se han unido al leer.`}
          {invalid > 0 && ` ${nf.format(invalid)} fila(s) sin un código de paciente válido se han excluido.`}
        </p>
      )}

      <Filters state={state} facets={f} update={update} />
      {body}
    </section>
  )
}
