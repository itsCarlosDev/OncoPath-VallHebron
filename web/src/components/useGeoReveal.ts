import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { MapRef } from 'react-map-gl/maplibre'
import type { ExpressionSpecification } from 'maplibre-gl'
import type { Feature, FeatureCollection } from 'geojson'
import { bootGate } from '@/lib/bootGate'
import { GEO_PALETTE } from './geoPalette'
import type { GeoTheme } from './geoPalette'
import { MAX_ANIMATED_MARKERS, countGeometries, datasetSignature, easeInOutCubic, easeOutCubic, planReveal, progressIn, staggerStep } from './geoReveal'
import type { RevealPlan } from './geoReveal'

/** Tamaño base del círculo de los puntos (el mismo que la capa final). */
export const POINT_RADIUS = 6
const TRANSPARENT = 'rgba(0,0,0,0)'

/** Degradado de la ruta: `progress` es la fracción ya dibujada, medida sobre el trazado real (origen → destino). */
export function routeGradient(color: string, progress: number): ExpressionSpecification {
  if (progress >= 1) return ['interpolate', ['linear'], ['line-progress'], 0, color, 1, color]
  if (progress <= 0) return ['interpolate', ['linear'], ['line-progress'], 0, TRANSPARENT, 1, TRANSPARENT]
  return ['step', ['line-progress'], color, progress, TRANSPARENT]
}

/** 0..1 por punto según su escalón (`_ai`) y el tiempo `t`: una sola expresión para todos los puntos, sin tocarlos uno a uno. */
function pointProgress(t: number, startMs: number, stepMs: number, durationMs: number): ExpressionSpecification {
  const local: ExpressionSpecification = ['/', ['-', t - startMs, ['*', ['coalesce', ['get', '_ai'], 0], stepMs]], durationMs]
  return ['max', 0, ['min', 1, local]]
}

export function hiddenPointPaint() {
  return { 'circle-opacity': 0, 'circle-stroke-opacity': 0, 'circle-radius': 2 }
}

type Args = {
  mapRef: RefObject<MapRef | null>
  data: FeatureCollection
  theme: GeoTheme
  /** `false` desactiva la animación (los datos aparecen enteros). */
  enabled: boolean
  /** Cambiarlo reproduce la animación de nuevo (botón «Reproducir»). */
  revealKey?: string | number
  markerCount: number
  onEnd?: () => void
}

/**
 * Aparición progresiva de los datos: base → zonas (opacidad) → vértices y marcadores (escalonado) → rutas (dibujo). Una única
 * lógica para cualquier página. La animación se reproduce una vez por conjunto de datos (firma del contenido + `revealKey`):
 * zoom, desplazamiento, sidebar y cambio de tema NO la repiten. Los valores se actualizan por capa con `setPaintProperty`.
 */
export function useGeoReveal({ mapRef, data, theme, enabled, revealKey, markerCount, onEnd }: Args) {
  const signature = useMemo(() => datasetSignature(data), [data])
  const key = `${signature}|${revealKey ?? ''}`
  const counts = useMemo(() => countGeometries(data), [data])
  const plan = useMemo(() => planReveal({ ...counts, markers: markerCount }), [counts, markerCount])

  const played = useRef(new Set<string>())
  const [, setVersion] = useState(0)
  // El reloj de las capas ya corre: los marcadores DOM esperan a este momento para que todo vaya a la vez.
  const [started, setStarted] = useState(false)
  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const animating = enabled && !reduced && plan.totalMs > 0 && !played.current.has(key)

  // Índice de escalón por punto (la capa final no lo usa). No altera coordenadas ni propiedades del usuario.
  const animData = useMemo<FeatureCollection>(() => {
    let i = 0
    const total = counts.points
    return {
      ...data,
      features: data.features.map((f): Feature => {
        if (f.geometry?.type !== 'Point') return f
        return { ...f, properties: { ...f.properties, _ai: staggerStep(i++, total) } }
      }),
    }
  }, [data, counts.points])

  const latest = useRef({ key, plan, theme, animating, onEnd })
  useEffect(() => {
    latest.current = { key, plan, theme, animating, onEnd }
  })
  const cancelRef = useRef<() => void>(() => undefined)
  const loadedRef = useRef(false)

  const begin = useCallback(() => {
    cancelRef.current()
    const { key: runKey, plan: runPlan, theme: runTheme, animating: run } = latest.current
    const map = mapRef.current?.getMap()
    if (!map || !run) return
    setStarted(false)
    const colors = GEO_PALETTE[runTheme]
    let raf = 0
    let timer = 0
    let started = false
    let cancelled = false
    let t0: number | null = null

    const frame = (now: number) => {
      if (cancelled) return
      // Las capas las añade react-map-gl tras la carga del estilo: el reloj no corre hasta que existen.
      const need = [runPlan.polygons && 'areas', runPlan.points && 'points', runPlan.routes && 'lines'].filter(Boolean) as string[]
      if (need.some((id) => !map.getLayer(id))) {
        raf = requestAnimationFrame(frame)
        return
      }
      if (t0 === null) setStarted(true)
      t0 ??= now
      const t = now - t0
      applyFrame(map, runPlan, colors, t)
      if (t >= runPlan.totalMs) {
        played.current.add(runKey) // los valores finales los fija React al re-renderizar
        setVersion((v) => v + 1)
        latest.current.onEnd?.()
        return
      }
      raf = requestAnimationFrame(frame)
    }
    const go = () => {
      if (started || cancelled) return
      started = true
      window.clearTimeout(timer)
      raf = requestAnimationFrame(frame)
    }
    // La cartografía base va primero: se arranca en cuanto el mapa está en reposo (o a los 600 ms como mucho; sin esperas fijas).
    const whenMapReady = () => {
      if (map.loaded()) go()
      else {
        map.once('idle', go)
        timer = window.setTimeout(go, 600)
      }
    }
    // En una carga directa el overlay del arranque tapa la app unos 2 s: se espera a que termine para que la animación se vea.
    // Navegando dentro de la app no hay arranque y esto es inmediato.
    const stopGate = bootGate.whenDone(whenMapReady)
    cancelRef.current = () => {
      cancelled = true
      stopGate()
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      map.off('idle', go)
    }
  }, [mapRef])

  /** Llamar desde `onLoad` del mapa. */
  const onMapLoad = useCallback(() => {
    loadedRef.current = true
    begin()
  }, [begin])

  // Reproducción por cambio de datos o de `revealKey` con el mapa ya cargado.
  useEffect(() => {
    // Defensa ante la carrera con `onLoad`: si el estilo ya estaba cargado cuando se registra este efecto, no se espera un evento pasado.
    const map = mapRef.current?.getMap()
    if (loadedRef.current || map?.isStyleLoaded()) begin()
    return () => cancelRef.current()
  }, [key, begin, mapRef])

  // Un mapa nuevo (cambio de tema, de estilo) vuelve a empezar sin cargar: onLoad lo arranca si procede.
  const onMapUnmount = useCallback(() => {
    loadedRef.current = false
    cancelRef.current()
  }, [])

  const markerReveal = useMemo(() => {
    if (!animating || !plan.points || markerCount === 0) return null
    return { started, startMs: plan.points.start, stepMs: markerCount > MAX_ANIMATED_MARKERS ? 0 : plan.points.stepMs, durationMs: plan.points.durationMs }
  }, [animating, plan, markerCount, started])

  return { animating, animData, plan, markerReveal, onMapLoad, onMapUnmount }
}

function applyFrame(map: ReturnType<NonNullable<MapRef['getMap']>>, plan: RevealPlan, colors: (typeof GEO_PALETTE)[GeoTheme], t: number) {
  if (plan.polygons) {
    map.setPaintProperty('areas', 'fill-opacity', colors.areaOpacity * easeOutCubic(progressIn(t, plan.polygons.start, plan.polygons.end)))
  }
  if (plan.points) {
    const p = plan.points
    const local = pointProgress(t, p.start, p.stepMs, p.durationMs)
    map.setPaintProperty('points', 'circle-opacity', local)
    map.setPaintProperty('points', 'circle-stroke-opacity', local)
    // Pequeña expansión con rebote suave: 2 → 8 → 6 px.
    map.setPaintProperty('points', 'circle-radius', ['interpolate', ['linear'], local, 0, 2, 0.6, POINT_RADIUS * 1.3, 1, POINT_RADIUS] as ExpressionSpecification)
  }
  if (plan.routes) {
    map.setPaintProperty('lines', 'line-gradient', routeGradient(colors.line, easeInOutCubic(progressIn(t, plan.routes.start, plan.routes.end))))
  }
}
