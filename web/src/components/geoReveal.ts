// Línea temporal de la animación de aparición del mapa (zonas → vértices/marcadores → rutas). Lógica pura, sin MapLibre ni
// React: se prueba con `node --test tests/web/`. El renderizado la consume en `useGeoReveal`.
import type { FeatureCollection } from 'geojson'

export const POLYGON_FADE_MS = 500
export const POINT_DURATION_MS = 350
export const POINT_WINDOW_MS = 700
export const ROUTE_DURATION_MS = 600
export const MAX_POINT_STEP_MS = 90
/** Tope de escalones distintos: con cientos o miles de elementos se agrupan en como mucho estos pasos. */
export const MAX_STAGGER_STEPS = 24
/** Los marcadores son DOM (uno a uno): por encima de este número no se animan individualmente. */
export const MAX_ANIMATED_MARKERS = 40

export type RevealCounts = { polygons: number; points: number; markers: number; lines: number }

export type RevealPlan = {
  /** Fase de zonas (opacidad). `null` si no hay polígonos: la fase se omite. */
  polygons: { start: number; end: number } | null
  /** Vértices y marcadores comparten ventana y escalón. `null` si no hay ninguno. */
  points: { start: number; durationMs: number; stepMs: number } | null
  /** Dibujo de rutas, de origen a destino. `null` si no hay líneas. */
  routes: { start: number; end: number } | null
  totalMs: number
}

export function planReveal(counts: RevealCounts): RevealPlan {
  let cursor = 0
  let polygons: RevealPlan['polygons'] = null
  if (counts.polygons > 0) {
    polygons = { start: 0, end: POLYGON_FADE_MS }
    cursor = 300 // los puntos empiezan cuando las zonas ya se ven a medias
  }
  let points: RevealPlan['points'] = null
  const pointItems = Math.max(counts.points, counts.markers)
  if (pointItems > 0) {
    const steps = Math.min(pointItems, MAX_STAGGER_STEPS)
    const stepMs = steps > 1 ? Math.min(MAX_POINT_STEP_MS, (POINT_WINDOW_MS - POINT_DURATION_MS) / (steps - 1)) : 0
    points = { start: cursor, durationMs: POINT_DURATION_MS, stepMs }
    cursor += POINT_DURATION_MS + stepMs * (steps - 1) - 300 // las rutas empiezan antes de que terminen los últimos puntos
  }
  let routes: RevealPlan['routes'] = null
  if (counts.lines > 0) {
    const start = Math.max(cursor, 0)
    routes = { start, end: start + ROUTE_DURATION_MS }
  }
  const totalMs = Math.max(polygons?.end ?? 0, points ? points.start + points.durationMs + points.stepMs * (Math.min(Math.max(counts.points, counts.markers), MAX_STAGGER_STEPS) - 1) : 0, routes?.end ?? 0)
  return { polygons, points, routes, totalMs }
}

/** Progreso lineal 0..1 de `t` dentro de [start, end] (acotado). */
export function progressIn(t: number, start: number, end: number): number {
  if (end <= start) return t >= end ? 1 : 0
  return Math.min(1, Math.max(0, (t - start) / (end - start)))
}

export const easeOutCubic = (p: number) => 1 - Math.pow(1 - p, 3)
export const easeInOutCubic = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2)

/** Escalón (0..steps-1) del elemento `i` de `n`: con muchos elementos se agrupan; con pocos, uno por elemento. */
export function staggerStep(i: number, n: number, steps = MAX_STAGGER_STEPS): number {
  if (n <= steps) return Math.max(0, i)
  return Math.min(steps - 1, Math.floor((i * steps) / n))
}

/**
 * Identidad de un conjunto de datos: cambia si llegan datos realmente nuevos (otro nº de elementos o geometrías distintas)
 * y NO por un objeto nuevo con el mismo contenido. Muestrea hasta 50 geometrías: barato incluso con miles de elementos.
 */
export function datasetSignature(data: FeatureCollection): string {
  const n = data.features.length
  const stride = Math.max(1, Math.floor(n / 50))
  let hash = 2166136261
  for (let i = 0; i < n; i += stride) {
    const text = JSON.stringify(data.features[i]?.geometry ?? null)
    for (let k = 0; k < text.length; k++) hash = Math.imul(hash ^ text.charCodeAt(k), 16777619)
  }
  return `${n}:${(hash >>> 0).toString(36)}`
}

export function countGeometries(data: FeatureCollection): { polygons: number; points: number; lines: number } {
  let polygons = 0
  let points = 0
  let lines = 0
  for (const f of data.features) {
    const type = f.geometry?.type
    if (type === 'Polygon' || type === 'MultiPolygon') polygons++
    else if (type === 'LineString' || type === 'MultiLineString') lines++
    else if (type === 'Point') points++
  }
  return { polygons, points, lines }
}
