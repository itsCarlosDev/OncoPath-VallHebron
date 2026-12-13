// Colores de la capa de datos del mapa. Fichero aparte (sin MapLibre) para que la leyenda los use sin cargar el chunk del mapa.
export const GEO_PALETTE = {
  light: { area: '#2563eb', areaOpacity: 0.25, line: '#dc2626', point: '#2563eb', pointNew: '#dc2626', stroke: '#ffffff' },
  dark: { area: '#22d3ee', areaOpacity: 0.22, line: '#f472b6', point: '#67e8f9', pointNew: '#fb7185', stroke: '#0a1024' },
} as const

export type GeoTheme = keyof typeof GEO_PALETTE
export type GeoLayerKey = 'areas' | 'lines' | 'points' | 'markers'
export type GeoLayerVisibility = Record<GeoLayerKey, boolean>
export const ALL_LAYERS: GeoLayerVisibility = { areas: true, lines: true, points: true, markers: true }
export const NO_LAYERS: GeoLayerVisibility = { areas: false, lines: false, points: false, markers: false }

/** Color luminoso de cada tipo de marcador (el mismo en ambos temas; el brillo se atenúa en claro). */
export const MARKER_COLORS = { hub: '#0369a1', sensor: '#047857', alert: '#b45309' } as const

/**
 * Estado del mapa base (calles):
 * - `off`: no se pidió (decisión del usuario o de la página). NO es un fallo.
 * - `loading`: descargando el estilo.
 * - `ready`: estilo y tiles cargando con normalidad.
 * - `failed`: se pidió y no está disponible (sin red, HTTP no OK, timeout o tiles bloqueados).
 */
export type BaseStatus = 'off' | 'loading' | 'ready' | 'failed'

export function baseStatus(input: { requested: boolean; pending: boolean; styleFailed: boolean; tilesFailed: boolean }): BaseStatus {
  if (!input.requested) return 'off'
  if (input.pending) return 'loading'
  return input.styleFailed || input.tilesFailed ? 'failed' : 'ready'
}
