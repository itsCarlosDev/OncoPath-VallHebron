import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MapPin, X } from 'lucide-react'
import LazyGeoMap from '@/components/LazyGeoMap'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { GEO_LIMITS } from '@/lib/contracts'
import type { DatasetCell, DatasetColumn, DatasetEncoding, GeoNode, GeoNodes, GeoNodesQuery } from '@/lib/contracts'
import { fetchGeoNodes, fetchGeoSuggestion } from '@/lib/geoApi'
import { categoryLegend, nodeForRow, nodesToFeatureCollection } from '@/lib/geoNodes'
import { DEFAULT_STYLE_BY_THEME, styleById } from '@/lib/mapStyles'
import { cn } from '@/lib/utils'

const MAP_HEIGHT = 420
const selectClass = 'h-9 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40'
const nf = new Intl.NumberFormat('es-ES')
const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

type Mapping = { lat: string; lng: string; title: string; id: string; category: string; status: string; description: string; properties: string[] }
const EMPTY: Mapping = { lat: '', lng: '', title: '', id: '', category: '', status: '', description: '', properties: [] }
type Nodes = { status: 'idle' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: GeoNodes }

type Props = {
  datasetId: string
  encoding?: DatasetEncoding
  columns: readonly DatasetColumn[]
  /** Búsqueda activa de la tabla: el mapa puede limitarse a las mismas filas. */
  search: string
  /** Datos sintéticos de ejemplo: el mapa de calles se activa por defecto (no hay datos reales que proteger). */
  synthetic: boolean
  /** Columnas de la página visible y filas marcadas en la tabla, para «ver la fila marcada en el mapa». */
  tableColumns: readonly DatasetColumn[]
  markedRows: readonly (readonly DatasetCell[])[]
  /** Salta a la página que contiene una fila del fichero (solo cuando la tabla no está ordenada ni filtrada). */
  onShowRow?: (row: number) => void
  onClose: () => void
}

function ColumnSelect({ label, value, onChange, columns, optional }: { label: string; value: string; onChange: (v: string) => void; columns: readonly DatasetColumn[]; optional?: boolean }) {
  return (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <select className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{optional ? '— ninguna —' : 'Elige una columna…'}</option>
        {columns.map((c) => (
          <option key={c.name} value={c.name}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  )
}

function Inspector({ node, onShowRow, onClose }: { node: GeoNode; onShowRow?: (row: number) => void; onClose: () => void }) {
  const entries = Object.entries(node.properties)
  return (
    <aside aria-label="Nodo seleccionado" className="space-y-2 rounded-xl border p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-medium break-words">{node.title}</h3>
          <p className="text-xs text-muted-foreground break-all">
            {node.id} · fila {nf.format(node.row)} del fichero
          </p>
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="Cerrar detalle del nodo" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Coordenadas</dt>
        <dd className="tabular-nums">
          {node.lat}, {node.lng}
        </dd>
        {node.category && (
          <>
            <dt className="text-muted-foreground">Categoría</dt>
            <dd className="break-words">{node.category}</dd>
          </>
        )}
        {node.status && (
          <>
            <dt className="text-muted-foreground">Estado</dt>
            <dd className="break-words">{node.status}</dd>
          </>
        )}
        {node.description && (
          <>
            <dt className="text-muted-foreground">Descripción</dt>
            <dd className="break-words">{node.description}</dd>
          </>
        )}
        {entries.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground break-words">{name}</dt>
            <dd className="break-words">{value === null ? <em className="text-muted-foreground">nulo</em> : String(value)}</dd>
          </div>
        ))}
      </dl>
      {onShowRow && (
        <Button size="sm" variant="outline" onClick={() => onShowRow(node.row)}>
          Ir a su fila en la tabla
        </Button>
      )}
    </aside>
  )
}

/**
 * «Ver en mapa» (T-031): elige columnas de latitud/longitud (y opcionalmente título, id, categoría y atributos) de CUALQUIER dataset
 * del explorador y dibuja los nodos. El servidor valida las coordenadas (WGS84) y cuenta lo descartado; aquí solo se presenta.
 * El mapa base externo está APAGADO por defecto con datos reales: pedir calles envía las zonas visibles a un tercero.
 */
export function GeoNodesPanel({ datasetId, encoding, columns, search, synthetic, tableColumns, markedRows, onShowRow, onClose }: Props) {
  const [mapping, setMapping] = useState<Mapping>(EMPTY)
  const [suggested, setSuggested] = useState<'loading' | 'found' | 'none'>('loading')
  const [nodes, setNodes] = useState<Nodes>({ status: 'idle' })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ lng: number; lat: number; key: number } | null>(null)
  const [streets, setStreets] = useState(synthetic)
  const [notice, setNotice] = useState<string | null>(null)
  const [loadedSearch, setLoadedSearch] = useState('')
  const controller = useRef<AbortController | null>(null)
  const viewRef = useRef<HTMLDivElement>(null)

  // Sugerencia de columnas por nombre (la cambia el usuario si no acierta).
  useEffect(() => {
    const abort = new AbortController()
    fetchGeoSuggestion(datasetId, encoding, abort.signal)
      .then((s) => {
        setMapping({ ...EMPTY, lat: s.lat ?? '', lng: s.lng ?? '', title: s.title ?? '', id: s.id ?? '', category: s.category ?? '', status: s.status ?? '', description: s.description ?? '' })
        setSuggested(s.lat && s.lng ? 'found' : 'none')
      })
      .catch((error: unknown) => {
        if (!isAbort(error)) setSuggested('none')
      })
    return () => abort.abort()
  }, [datasetId, encoding])

  useEffect(() => () => controller.current?.abort(), [])

  const load = useCallback(() => {
    if (!mapping.lat || !mapping.lng) return
    controller.current?.abort()
    const abort = new AbortController()
    controller.current = abort
    const query: GeoNodesQuery = { lat: mapping.lat, lng: mapping.lng, limit: GEO_LIMITS.defaultNodes, encoding }
    if (mapping.title) query.title = mapping.title
    if (mapping.id) query.id_column = mapping.id
    if (mapping.category) query.category = mapping.category
    if (mapping.status) query.status = mapping.status
    if (mapping.description) query.description = mapping.description
    if (mapping.properties.length > 0) query.properties = mapping.properties
    if (search.trim()) query.search = search.trim()
    setNodes({ status: 'loading' })
    setLoadedSearch(search.trim())
    setSelectedId(null)
    setNotice(null)
    fetchGeoNodes(datasetId, query, abort.signal)
      .then((data) => setNodes({ status: 'ready', data }))
      .catch((error: unknown) => {
        if (!isAbort(error)) setNodes({ status: 'error', message: error instanceof Error ? error.message : 'Error desconocido.' })
      })
  }, [mapping, datasetId, encoding, search])

  const result = nodes.status === 'ready' ? nodes.data : null
  const collection = useMemo(() => nodesToFeatureCollection(result?.nodes ?? []), [result])
  const legend = useMemo(() => categoryLegend(result?.nodes ?? []), [result])
  const selected = result?.nodes.find((n) => n.id === selectedId) ?? null

  // Tras pulsar «Ver en mapa» el resultado puede quedar bajo el formulario (sobre todo en móvil): se lleva a la vista.
  useEffect(() => {
    if (nodes.status === 'ready') viewRef.current?.scrollIntoView({ block: 'nearest' })
  }, [nodes])

  const showMarked = () => {
    if (!result) return
    const cells = markedRows[0]
    if (!cells) {
      setNotice('Marca una fila de la tabla para verla en el mapa.')
      return
    }
    const node = nodeForRow(result.nodes, tableColumns, cells, { lat: mapping.lat, lng: mapping.lng, id: mapping.id || undefined, title: mapping.title || undefined })
    if (!node) {
      setNotice('Esa fila no tiene un nodo en el mapa (coordenadas ausentes o inválidas, o fuera de la muestra mostrada).')
      return
    }
    setNotice(null)
    setSelectedId(node.id)
    setFocus((f) => ({ lng: node.lng, lat: node.lat, key: (f?.key ?? 0) + 1 }))
  }

  const toggleProperty = (name: string) =>
    setMapping((m) => {
      if (m.properties.includes(name)) return { ...m, properties: m.properties.filter((p) => p !== name) }
      return m.properties.length >= GEO_LIMITS.maxProperties ? m : { ...m, properties: [...m.properties, name] }
    })

  const set = (key: keyof Omit<Mapping, 'properties'>) => (value: string) => setMapping((m) => ({ ...m, [key]: value }))

  let view
  if (nodes.status === 'idle') {
    view = (
      <EmptyState
        title="Elige las columnas de coordenadas"
        message={suggested === 'none' ? 'No se reconocieron columnas de latitud y longitud por su nombre: elígelas a mano. Deben estar en grados (WGS84).' : 'Revisa las columnas propuestas y pulsa «Ver en mapa».'}
      />
    )
  } else if (nodes.status === 'loading') {
    view = (
      <div role="status" aria-live="polite" aria-busy="true" className="relative w-full overflow-hidden rounded-xl border" style={{ height: MAP_HEIGHT }}>
        <span className="sr-only">Preparando los nodos…</span>
        <Skeleton className="h-full w-full rounded-none" />
      </div>
    )
  } else if (nodes.status === 'error') {
    view = <ErrorState title="No se pudieron preparar los nodos" message={nodes.message} onRetry={load} />
  } else if (result && result.valid === 0) {
    view = <EmptyState title="Ningún nodo válido" message={result.warnings[0] ?? 'Ninguna fila tiene coordenadas válidas con esas columnas.'} />
  } else if (result) {
    view = (
      <div className="grid gap-3 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-2">
          <div className="overflow-hidden rounded-xl border">
            <LazyGeoMap
              bare
              data={collection}
              theme="light"
              height={MAP_HEIGHT}
              reveal={false}
              refitOnData
              maxFitZoom={14}
              layers={{ areas: false, lines: false, points: true, markers: false }}
              styleUrl={streets ? styleById(DEFAULT_STYLE_BY_THEME.light).url : undefined}
              selectedId={selectedId}
              onSelect={setSelectedId}
              focus={focus}
            />
          </div>
          <label className="flex items-start gap-2 text-xs text-muted-foreground">
            <input type="checkbox" className="mt-0.5" checked={streets} onChange={(e) => setStreets(e.target.checked)} />
            <span>
              Mapa de calles externo (OpenFreeMap). {synthetic ? 'Datos sintéticos de ejemplo.' : 'Con datos reales, esto envía a un tercero las zonas que miras: déjalo apagado si el dato es sensible.'}
            </span>
          </label>
          {legend.length > 0 && (
            <ul aria-label="Categorías" className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
              {legend.slice(0, 12).map((l) => (
                <li key={String(l.category)} className="flex items-center gap-1">
                  <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: l.color }} />
                  {l.category ?? 'sin categoría'} ({nf.format(l.count)})
                </li>
              ))}
              {legend.length > 12 && <li className="text-muted-foreground">+{legend.length - 12} más</li>}
            </ul>
          )}
        </div>
        <div className="space-y-2">
          {selected ? (
            <Inspector node={selected} onShowRow={onShowRow} onClose={() => setSelectedId(null)} />
          ) : (
            <p className="rounded-xl border p-3 text-sm text-muted-foreground">Pulsa un nodo del mapa para ver sus datos.</p>
          )}
        </div>
      </div>
    )
  }

  return (
    <section aria-label="Mapa de nodos del dataset" className="space-y-3 rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-medium">
          <MapPin aria-hidden="true" className="size-4" /> Ver en mapa
        </h2>
        <Button size="sm" variant="ghost" onClick={onClose}>
          <X aria-hidden="true" /> Cerrar mapa
        </Button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <ColumnSelect label="Latitud" value={mapping.lat} onChange={set('lat')} columns={columns} />
        <ColumnSelect label="Longitud" value={mapping.lng} onChange={set('lng')} columns={columns} />
        <ColumnSelect label="Título" value={mapping.title} onChange={set('title')} columns={columns} optional />
        <ColumnSelect label="Identificador" value={mapping.id} onChange={set('id')} columns={columns} optional />
        <ColumnSelect label="Categoría" value={mapping.category} onChange={set('category')} columns={columns} optional />
        <ColumnSelect label="Estado" value={mapping.status} onChange={set('status')} columns={columns} optional />
        <ColumnSelect label="Descripción" value={mapping.description} onChange={set('description')} columns={columns} optional />
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground">Atributos adicionales ({mapping.properties.length}/{GEO_LIMITS.maxProperties})</summary>
        <div className="mt-2 flex max-h-32 flex-wrap gap-x-4 gap-y-1 overflow-auto">
          {columns.map((c) => (
            <label key={c.name} className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={mapping.properties.includes(c.name)} onChange={() => toggleProperty(c.name)} />
              {c.name}
            </label>
          ))}
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={load} disabled={!mapping.lat || !mapping.lng || mapping.lat === mapping.lng || nodes.status === 'loading'}>
          Ver en mapa
        </Button>
        {result && (
          <Button size="sm" variant="outline" onClick={showMarked}>
            Ver la fila marcada en el mapa
          </Button>
        )}
        {search.trim() && <span className="text-xs text-muted-foreground">Solo filas que coinciden con «{search.trim()}».</span>}
        {result && search.trim() !== loadedSearch && <span role="status" className="text-xs text-warning">La búsqueda de la tabla cambió: pulsa «Ver en mapa» para actualizar el mapa.</span>}
      </div>

      {result && (
        <div className={cn('space-y-1 text-xs', result.warnings.length ? 'text-warning' : 'text-muted-foreground')} aria-live="polite">
          <p className="text-muted-foreground">
            {nf.format(result.valid)} nodos válidos de {nf.format(result.total_rows)} filas
            {result.sampled ? ` · se muestra una muestra de ${nf.format(result.shown)}` : ''}
            {result.skipped.missing + result.skipped.non_finite + result.skipped.out_of_range > 0
              ? ` · descartadas: ${nf.format(result.skipped.missing)} sin valor, ${nf.format(result.skipped.non_finite)} no finitas, ${nf.format(result.skipped.out_of_range)} fuera de rango`
              : ''}
          </p>
          {result.warnings.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5">
              {result.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {notice && (
        <p role="status" className="text-xs text-warning">
          {notice}
        </p>
      )}
      <div ref={viewRef}>{view}</div>
    </section>
  )
}
