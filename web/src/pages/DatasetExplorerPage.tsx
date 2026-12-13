import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, MapPin, Search, X } from 'lucide-react'
import { DataTable } from '@/components/data/DataTable'
import type { Column, DataTableState } from '@/components/data/DataTable'
import { DatasetProfilePanel } from '@/components/data/DatasetProfilePanel'
import { ExportMenu } from '@/components/data/ExportMenu'
import { GeoNodesPanel } from '@/components/data/GeoNodesPanel'
import { TableSkeleton } from '@/components/data/TableSkeleton'
import { useDatasetExplorer } from '@/components/data/useDatasetExplorer'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import type { DatasetCell, DatasetEncoding, DatasetInfo, DatasetRows } from '@/lib/contracts'
import { pageCount, pageSelectionState, PAGE_SIZES, rowKey, selectedRows, formatBytes } from '@/lib/datasetQuery'
import type { Row } from '@/lib/datasetExport'
import { cn } from '@/lib/utils'

const nf = new Intl.NumberFormat('es-ES')
const NUMERIC = /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|FLOAT|DOUBLE|DECIMAL)/i
const SEARCH_DEBOUNCE_MS = 300

type TableRow = { key: string; cells: Row }

function Cell({ value }: { value: DatasetCell }): ReactNode {
  if (value === null) return <span className="text-muted-foreground italic">nulo</span>
  if (typeof value === 'boolean') return String(value)
  return <span title={String(value)}>{String(value)}</span>
}

const selectClass = 'h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40'

/** Búsqueda con espera: el servidor filtra TODO el dataset; no se lanza una petición por pulsación. */
function SearchBox({ value, onCommit }: { value: string; onCommit: (text: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => {
    if (text.trim() === value.trim()) return
    const timer = setTimeout(() => onCommit(text), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [text, value, onCommit])
  return (
    <div className="relative min-w-48 flex-1">
      <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
      <Input
        type="search"
        value={text}
        maxLength={200}
        aria-label="Buscar en todo el dataset"
        placeholder="Buscar en todas las columnas…"
        className="pl-8"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation() // no debe cerrar a la vez otro elemento (p. ej. el asistente móvil)
            setText('')
            onCommit('')
          }
        }}
      />
    </div>
  )
}

function InfoLine({ info }: { info: DatasetInfo }) {
  const rows =
    info.row_count === null ? 'filas: se calculan al consultar' : `${nf.format(info.row_count)} filas`
  return (
    <div className="space-y-1">
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{info.name}</span> · {info.format.toUpperCase()} · {formatBytes(info.bytes)} · {rows} ·{' '}
        {nf.format(info.column_count)} columnas
        {info.encoding ? ` · codificación ${info.encoding}` : ''}
      </p>
      {info.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-warning">
          {info.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Pagination({ data, page, pageSize, onPage }: { data: DatasetRows; page: number; pageSize: number; onPage: (p: number) => void }) {
  const pages = pageCount(data.total, pageSize)
  const from = data.total === 0 ? 0 : data.offset + 1
  const to = data.offset + data.rows.length
  return (
    <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p aria-live="polite" className="text-muted-foreground">
        Filas {nf.format(from)}–{nf.format(to)} de {nf.format(data.total)}
        {data.search ? ' coincidentes' : ''}
      </p>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={page <= 0} onClick={() => onPage(page - 1)}>
          <ChevronLeft aria-hidden="true" /> Anterior
        </Button>
        <span className="tabular-nums">
          {page + 1} / {nf.format(pages)}
        </span>
        <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>
          Siguiente <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </nav>
  )
}

/**
 * Explorador genérico (T-030): elige un dataset autorizado y lo recorre sin código específico de sus columnas. Orden y búsqueda
 * se aplican en el servidor sobre todo el dataset; la selección y la exportación son de la página o de las filas marcadas.
 */
export default function DatasetExplorerPage() {
  const x = useDatasetExplorer()
  const info = x.info.status === 'ready' ? x.info.data : null
  const rowsData = x.rows.status === 'ready' ? x.rows.data : null
  const [showProfile, setShowProfile] = useState(false) // cerrado: la tabla es lo primero que se ve
  const [showMap, setShowMap] = useState(false) // T-031: el mapa de nodos solo se monta (y carga MapLibre) si se pide

  const tableRows = useMemo<TableRow[]>(() => (rowsData ? rowsData.rows.map((cells, i) => ({ key: rowKey(rowsData.offset, i), cells })) : []), [rowsData])
  const columns = useMemo<Column<TableRow>[]>(
    () =>
      (rowsData?.columns ?? []).map((c, i) => ({
        key: c.name,
        header: c.name,
        sortable: true,
        align: NUMERIC.test(c.type) ? 'right' : 'left',
        cellClassName: NUMERIC.test(c.type) ? undefined : 'max-w-[22rem] truncate',
        cell: (r) => <Cell value={r.cells[i]} />,
      })),
    [rowsData],
  )

  if (x.list.status === 'loading') {
    return (
      <section className="space-y-4" aria-busy="true">
        <h1 className="sr-only">Datos</h1>
        <Skeleton className="h-9 w-72" />
        <TableSkeleton columns={5} rows={8} label="Buscando datasets…" />
      </section>
    )
  }
  if (x.list.status === 'error') {
    return (
      <section className="space-y-4">
        <h1 className="sr-only">Datos</h1>
        <ErrorState title="No se pudo obtener la lista de datasets" message={x.list.message} onRetry={x.retryList} />
      </section>
    )
  }
  const list = x.list.data
  if (list.datasets.length === 0) {
    return (
      <section className="space-y-4">
        <h1 className="sr-only">Datos</h1>
        <EmptyState
          title="No hay datasets autorizados"
          message={`Copia un CSV, TSV, Parquet o JSON/JSONL a la carpeta de datos (${list.mode === 'sample' ? 'tests/fixtures' : 'la de HACK_DATA_ROOT'}) y recarga. Los archivos ocultos no se listan.`}
          action={<Button variant="outline" size="sm" onClick={x.retryList}>Recargar</Button>}
        />
      </section>
    )
  }

  const keys = tableRows.map((r) => r.key)
  const chosenRows = selectedRows(x.selection)
  // Del listado, no de `info`: si el archivo no es UTF-8 `info` falla y aun así hay que poder elegir la codificación.
  const chosenFormat = list.datasets.find((d) => d.id === x.selectedId)?.format
  const csvLike = chosenFormat === 'csv' || chosenFormat === 'tsv'
  const state: DataTableState<TableRow> = { status: 'ready', rows: tableRows }

  let body: ReactNode
  if (x.info.status === 'error') {
    body = <ErrorState title="No se pudo abrir el dataset" message={x.info.message} onRetry={x.retry} />
  } else if (x.rows.status === 'error') {
    body = <ErrorState title="No se pudieron cargar las filas" message={x.rows.message} onRetry={x.retry} />
  } else if (!rowsData) {
    body = <TableSkeleton columns={Math.min(info?.column_count ?? 5, 8)} rows={10} label="Cargando filas…" />
  } else if (rowsData.total === 0) {
    body = (
      <EmptyState
        title={rowsData.search ? 'Sin resultados' : 'El dataset no tiene filas'}
        message={rowsData.search ? `Ninguna fila contiene «${rowsData.search}» en ninguna columna.` : 'El archivo solo tiene la cabecera o está vacío.'}
        action={rowsData.search ? <Button variant="outline" size="sm" onClick={() => x.setSearch('')}>Limpiar búsqueda</Button> : undefined}
      />
    )
  } else {
    body = (
      <div className={cn('space-y-3 transition-opacity', x.fetching && 'opacity-60')} aria-busy={x.fetching}>
        <DataTable
          columns={columns}
          state={state}
          getRowKey={(r) => r.key}
          caption={`Filas de ${info?.name ?? 'dataset'}`}
          stagger={false}
          sort={x.query.sort ? { key: x.query.sort.column, dir: x.query.sort.dir } : null}
          onSort={x.toggleSort}
          selection={{
            disabled: x.fetching,
            isSelected: (k) => x.selection.has(k),
            onToggle: (k, r) => x.toggleOne(k, r.cells),
            pageState: pageSelectionState(x.selection, keys),
            onTogglePage: (on) => x.togglePage(keys, tableRows.map((r) => r.cells), on),
            rowLabel: (r) => `Seleccionar la fila ${Number(r.key) + 1}`,
          }}
        />
        {rowsData.truncated_cells > 0 && (
          <p className="text-xs text-warning">{rowsData.truncated_cells} celdas de texto se han recortado a 2000 caracteres.</p>
        )}
        {rowsData.columns_truncated && <p className="text-xs text-warning">El archivo tiene más de 200 columnas: solo se muestran las 200 primeras.</p>}
        <Pagination data={rowsData} page={x.query.page} pageSize={x.query.pageSize} onPage={x.goToPage} />
      </div>
    )
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-semibold">Datos</h1>
        {list.synthetic && (
          <span className="rounded border border-warning-border px-1.5 text-[10px] tracking-wide text-warning uppercase">Datos sintéticos de ejemplo</span>
        )}
        <span className="rounded border px-1.5 text-[10px] tracking-wide text-muted-foreground uppercase">modo {list.mode}</span>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-muted-foreground">
          Dataset
          <select className={cn(selectClass, 'max-w-full min-w-56 text-foreground')} value={x.selectedId ?? ''} onChange={(e) => x.selectDataset(e.target.value)}>
            {list.datasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.format}, {formatBytes(d.bytes)})
              </option>
            ))}
          </select>
        </label>
        {csvLike && (
          <label className="grid gap-1 text-xs text-muted-foreground">
            Codificación
            <select
              className={cn(selectClass, 'text-foreground')}
              value={x.encoding ?? 'utf-8'}
              onChange={(e) => x.setEncoding(e.target.value === 'utf-8' ? undefined : (e.target.value as DatasetEncoding))}
            >
              <option value="utf-8">UTF-8 (por defecto)</option>
              <option value="latin-1">Latin-1</option>
              <option value="utf-16">UTF-16</option>
            </select>
          </label>
        )}
        {list.truncated && <p className="text-xs text-warning">Hay más archivos de los que se listan (máx. 500).</p>}
      </div>

      {info && <InfoLine info={info} />}

      <details open={showProfile} onToggle={(e) => setShowProfile(e.currentTarget.open)} className="rounded-xl border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          Perfil de columnas
          {x.profile.status === 'ready' && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {x.profile.data.columns.filter((c) => c.nulls > 0).length} con nulos · {x.profile.data.scope === 'sample' ? 'sobre una muestra' : 'sobre todas las filas'}
            </span>
          )}
        </summary>
        <div className="mt-2">
          <DatasetProfilePanel profile={x.profile} onRetry={x.retry} />
        </div>
      </details>

      {info && (
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox key={`${x.selectedId}:${x.encoding ?? ''}`} value={x.query.search} onCommit={x.setSearch} />
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Filas por página
            <select className={cn(selectClass, 'h-8 text-foreground')} value={x.query.pageSize} onChange={(e) => x.setPageSize(Number(e.target.value))}>
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>
          {x.selection.size > 0 && (
            <Button size="sm" variant="ghost" onClick={x.clearSelection}>
              <X aria-hidden="true" /> Quitar selección ({x.selection.size})
            </Button>
          )}
          <Button size="sm" variant={showMap ? 'secondary' : 'outline'} aria-pressed={showMap} onClick={() => setShowMap((v) => !v)}>
            <MapPin aria-hidden="true" /> Ver en mapa
          </Button>
          <ExportMenu name={info.name} columns={rowsData?.columns ?? info.columns} pageRows={rowsData?.rows ?? []} selectedRows={chosenRows} />
        </div>
      )}

      {showMap && info && (
        <GeoNodesPanel
          key={`${info.id}:${x.encoding ?? ''}`}
          datasetId={info.id}
          encoding={x.encoding}
          columns={info.columns}
          search={x.query.search}
          synthetic={list.synthetic}
          tableColumns={rowsData?.columns ?? info.columns}
          markedRows={chosenRows}
          onShowRow={x.query.sort || x.query.search ? undefined : (row) => x.goToPage(Math.floor((row - 1) / x.query.pageSize))}
          onClose={() => setShowMap(false)}
        />
      )}

      {body}
    </section>
  )
}
