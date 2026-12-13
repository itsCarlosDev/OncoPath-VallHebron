import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import Map, { AttributionControl, Layer, Source } from 'react-map-gl/maplibre'
import type { MapRef } from 'react-map-gl/maplibre'
import { setWorkerUrl } from 'maplibre-gl'
import type { StyleSpecification } from 'maplibre-gl'
// MapLibre v6 con Vite: el worker se resuelve con ?worker&url (con ?url falta un fichero hermano).
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { FeatureCollection, Geometry, Position } from 'geojson'
import { Skeleton } from '@/components/ui/skeleton'
import { ALL_LAYERS, baseStatus, GEO_PALETTE } from './geoPalette'
import type { BaseStatus, GeoLayerVisibility, GeoTheme } from './geoPalette'
import { GeoMarkers } from './GeoMarkers'
import { hiddenPointPaint, POINT_RADIUS, routeGradient, useGeoReveal } from './useGeoReveal'
import type { GeoMarker } from './GeoMarkers'

setWorkerUrl(workerUrl)

// GeoJSON usa [lon, lat]. El backend entrega datos ya agregados: aquí no se hace análisis espacial.
type Props = {
  data: FeatureCollection
  /** Estilo base opcional (URL). Si no carga (sin red), se degrada a fondo en blanco con los datos. */
  styleUrl?: string
  /** Texto de atribución visible (obligatorio si el estilo usa datos de OpenStreetMap). */
  attribution?: string
  height?: number | string
  /** Paleta de la capa de datos y del fondo de reserva. Por defecto `light` (comportamiento anterior). */
  theme?: GeoTheme
  /** Visibilidad de cada tipo de capa de datos (todas visibles por defecto). */
  layers?: GeoLayerVisibility
  /** Estado del mapa base cada vez que cambia (ver `BaseStatus`): permite explicar «apagado» frente a «falló». */
  onBaseStatus?: (status: BaseStatus) => void
  /** Marcadores con icono, selección y tarjeta (se ocultan con `layers.markers = false`). */
  markers?: readonly GeoMarker[]
  /** Sin borde ni esquinas redondeadas: para mapas a pantalla completa. */
  bare?: boolean
  /** Animación de aparición de zonas, vértices, marcadores y rutas al llegar datos nuevos (por defecto sí; respeta reduced-motion). */
  reveal?: boolean
  /** Cambiar este valor reproduce la animación de nuevo con los mismos datos («Reproducir animación»). */
  revealKey?: string | number
  /** Dónde va la atribución del proveedor (siempre visible). Por defecto abajo a la derecha. */
  attributionPosition?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  /** Vuelve a encuadrar los datos cada vez que cambian, aunque el usuario haya movido el mapa (por defecto no: solo al cargar). */
  refitOnData?: boolean
  /** Zoom máximo del encuadre: un solo punto (o varios casi iguales) no debe acercarse hasta el máximo del mapa. */
  maxFitZoom?: number
  /** Punto seleccionado (propiedad `nodeId` de la feature): se resalta con un anillo. */
  selectedId?: string | null
  /** Clic en un punto (`nodeId`) o en el fondo (`null`). Sin esta prop los puntos no son interactivos. */
  onSelect?: (nodeId: string | null) => void
  /** Centra el mapa en un punto (p. ej. desde la tabla). Cambiar `key` repite el gesto. */
  focus?: { lng: number; lat: number; key: number } | null
  /** Capas o marcadores propios de la página, dentro del mapa (p. ej. `Source`/`Layer` de react-map-gl). No alteran el encuadre. */
  children?: ReactNode
}

const blank = (color: string): StyleSpecification => ({
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': color } }],
})

// Fondo de reserva (sin tiles): NO simula un mapa de calles; solo da contraste a los datos.
const BLANK = { light: blank('#eef2f7'), dark: blank('#111318') }

function collect(geometry: Geometry | null, out: Position[]) {
  if (!geometry) return
  if (geometry.type === 'GeometryCollection') {
    geometry.geometries.forEach((g) => collect(g, out))
    return
  }
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') out.push(c as Position)
    else if (Array.isArray(c)) c.forEach(walk)
  }
  walk(geometry.coordinates)
}

function boundsOf(data: FeatureCollection): [[number, number], [number, number]] | undefined {
  const points: Position[] = []
  data.features.forEach((f) => collect(f.geometry, points))
  if (points.length === 0) return undefined
  const lons = points.map((p) => p[0])
  const lats = points.map((p) => p[1])
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ]
}

function MapSkeleton({ height, bare }: { height: number | string; bare?: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={bare ? 'relative w-full overflow-hidden' : 'relative w-full overflow-hidden rounded-xl border'}
      style={{ height }}
    >
      <span className="sr-only">Cargando mapa…</span>
      <Skeleton className="h-full w-full rounded-none" />
    </div>
  )
}

// `maxZoom: undefined` explícito impide que MapLibre 6 inicialice el mapa (queda gris, sin worker ni `load`): se omite la clave.
const maxZoomOption = (maxZoom: number | undefined) => (maxZoom === undefined ? {} : { maxZoom })

export default function GeoMap({ data, styleUrl, attribution, height = 420, theme = 'light', layers = ALL_LAYERS, onBaseStatus, markers, bare, attributionPosition = 'bottom-right', reveal = true, revealKey, selectedId = null, onSelect, focus = null, refitOnData = false, maxFitZoom, children }: Props) {
  // Sin styleUrl: fondo de reserva. Con styleUrl: se descarga ANTES de montar el mapa y, si falla (sin red, 4xx/5xx,
  // timeout), se usa el fondo de reserva y se avisa en pantalla. Cambiar de estilo con el mapa montado dejaba el mapa
  // sin las capas de datos: por eso el mapa se remonta (`key`) al cambiar de estilo o de tema.
  const fallback = BLANK[theme]
  const [loaded, setLoaded] = useState<{ url: string; style: StyleSpecification | null } | null>(null)
  const bounds = useMemo(() => boundsOf(data), [data])
  // `attempt` fuerza una nueva descarga del estilo (botón «Reintentar» o vuelta de la conexión).
  const [attempt, setAttempt] = useState(0)
  // El estilo cargó pero sus tiles fallan (p. ej. bloqueados): el mapa queda sin calles aunque no haya error de estilo.
  const [tilesFailed, setTilesFailed] = useState(false)

  useEffect(() => {
    if (!styleUrl) return
    let cancelled = false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4000)
    fetch(styleUrl, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status))
        return r.json() as Promise<StyleSpecification>
      })
      .then((style) => setLoaded({ url: styleUrl, style }))
      .catch(() => {
        if (!cancelled) setLoaded({ url: styleUrl, style: null }) // red caída, HTTP no OK o timeout
      })
      .finally(() => clearTimeout(timer))
    return () => {
      cancelled = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [styleUrl, attempt])

  const pending = Boolean(styleUrl) && loaded?.url !== styleUrl
  const remote = styleUrl && loaded?.url === styleUrl ? loaded.style : null
  const status = baseStatus({ requested: Boolean(styleUrl), pending, styleFailed: Boolean(styleUrl) && !pending && remote === null, tilesFailed })
  const degraded = status === 'failed'
  useEffect(() => onBaseStatus?.(status), [onBaseStatus, status])

  const retry = useCallback(() => {
    setTilesFailed(false)
    setLoaded(null)
    setAttempt((n) => n + 1)
  }, [])
  // Al volver la conexión se reintenta solo (solo si la base falló).
  useEffect(() => {
    if (!degraded) return
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [degraded, retry])
  const style = pending ? undefined : (remote ?? fallback)
  const colors = GEO_PALETTE[theme]

  // MapLibre encuadra `bounds` UNA vez, con el tamaño que tiene el contenedor al construir el mapa, y después solo ajusta
  // el lienzo si cambia el tamaño. Si el layout aún se asentaba (lazy + Suspense, sidebar, fuentes) el encuadre quedaba
  // calculado para otro tamaño. Mientras el usuario no mueva el mapa, se reencuadra con cada cambio real de tamaño.
  const mapRef = useRef<MapRef>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const refit = useCallback(() => {
    const map = mapRef.current
    if (!map || !bounds || !following.current) return
    map.resize()
    map.fitBounds(bounds, { padding: 40, animate: false, ...maxZoomOption(maxFitZoom) })
  }, [bounds, maxFitZoom])
  // Datos nuevos (otro dataset): se vuelve a encuadrar aunque el usuario hubiera movido el mapa antes.
  useEffect(() => {
    if (refitOnData) following.current = true
  }, [bounds, refitOnData])
  useEffect(() => {
    const map = mapRef.current
    if (!focus || !map) return
    following.current = false // el reencuadre automático no debe deshacer el gesto
    map.easeTo({ center: [focus.lng, focus.lat], zoom: Math.max(map.getZoom(), 12), duration: 600 })
  }, [focus])
  const { animating, animData, markerReveal, onMapLoad, onMapUnmount } = useGeoReveal({
    mapRef,
    data,
    theme,
    enabled: reveal,
    revealKey,
    markerCount: markers && layers.markers ? markers.length : 0,
  })
  useEffect(() => onMapUnmount, [onMapUnmount, theme, styleUrl, attempt])
  const ready = Boolean(style)
  useEffect(() => {
    const el = wrapperRef.current
    if (!ready || !el) return
    const observer = new ResizeObserver(refit)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ready, refit])

  if (!style) return <MapSkeleton height={height} bare={bare} />

  return (
    <div ref={wrapperRef} data-geo-theme={theme} style={{ height, position: 'relative' }}>
      <Map
        ref={mapRef}
        onLoad={() => {
          following.current = true
          refit()
          onMapLoad()
        }}
        // `originalEvent` solo existe en gestos del usuario; el reencuadre programático no lo desactiva.
        onMoveStart={(e) => {
          if (e.originalEvent) following.current = false
        }}
        key={`${theme}:${remote ? styleUrl : 'blank'}:${attempt}`}
        // Un error de un source REMOTO (tiles) = sin calles; un error de la capa de datos no cuenta.
        onError={(e) => {
          const sourceId = (e as { sourceId?: string }).sourceId // MapLibre lo añade en errores de tiles; el tipo no lo declara
          if (sourceId && sourceId !== 'data') setTilesFailed(true)
        }}
        mapStyle={style}
        interactiveLayerIds={onSelect ? ['points'] : undefined}
        cursor={onSelect ? 'pointer' : undefined}
        onClick={(e) => {
          if (!onSelect) return
          const id = e.features?.[0]?.properties?.nodeId
          onSelect(typeof id === 'string' ? id : null)
        }}
        initialViewState={
          bounds
            ? { bounds, fitBoundsOptions: { padding: 40, ...maxZoomOption(maxFitZoom) } }
            : { longitude: 0, latitude: 0, zoom: 1 }
        }
        // Una sola atribución: la del control de MapLibre (la del estilo, con los enlaces del proveedor), nunca duplicada.
        attributionControl={false}
      >
        {remote && <AttributionControl position={attributionPosition} compact={false} />}
        <Source id="data" type="geojson" data={animData} lineMetrics>
          <Layer
            id="areas"
            type="fill"
            filter={['==', ['geometry-type'], 'Polygon']}
            layout={{ visibility: layers.areas ? 'visible' : 'none' }}
            paint={{ 'fill-color': colors.area, 'fill-opacity': animating ? 0 : colors.areaOpacity }}
          />
          <Layer
            id="lines"
            type="line"
            filter={['==', ['geometry-type'], 'LineString']}
            layout={{ visibility: layers.lines ? 'visible' : 'none', 'line-cap': 'round', 'line-join': 'round' }}
            // `line-gradient` (no `line-color`) permite dibujar la ruta progresivamente sobre su trazado real.
            paint={{ 'line-gradient': routeGradient(colors.line, animating ? 0 : 1), 'line-width': 4 }}
          />
          <Layer
            id="points"
            type="circle"
            filter={['==', ['geometry-type'], 'Point']}
            layout={{ visibility: layers.points ? 'visible' : 'none' }}
            paint={{
              ...(animating ? hiddenPointPaint() : { 'circle-opacity': 1, 'circle-stroke-opacity': 1, 'circle-radius': POINT_RADIUS }),
              'circle-color': ['coalesce', ['get', '_color'], ['match', ['get', 'kind'], 'new', colors.pointNew, colors.point]],
              'circle-stroke-width': 1.5,
              'circle-stroke-color': colors.stroke,
            }}
          />
          {selectedId !== null && (
            <Layer
              id="selected"
              type="circle"
              filter={['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'nodeId'], selectedId]]}
              paint={{ 'circle-radius': POINT_RADIUS + 5, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': 3, 'circle-stroke-color': colors.pointNew }}
            />
          )}
        </Source>
        {markers && layers.markers && <GeoMarkers markers={markers} theme={theme} reveal={markerReveal} />}
        {children}
      </Map>
      {degraded && (
        <div
          role="status"
          className={`absolute top-2 left-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-x-2 gap-y-1 rounded px-2 py-1 text-[11px] ${theme === 'dark' ? 'bg-black/70 text-slate-200' : 'bg-white/90 text-zinc-700'}`}
        >
          <span>No se pudo cargar el mapa de calles (¿sin conexión?). Se muestran solo los datos.</span>
          <button type="button" onClick={retry} className="rounded underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
            Reintentar
          </button>
        </div>
      )}
      {attribution && (
        <small
          className={`absolute bottom-1 left-1 rounded px-1 text-[10px] ${theme === 'dark' ? 'bg-black/60 text-slate-200' : 'bg-white/80'}`}
        >
          {attribution}
        </small>
      )}
    </div>
  )
}
