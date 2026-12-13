import type { FeatureCollection, Point } from 'geojson'
import type { DatasetCell, GeoNode, GeoNodes } from './contracts.ts'

/** Lógica pura de los nodos geográficos (T-031): sin React ni MapLibre, para probarla con `node --test`. */

/** Color de cada categoría: estable (misma categoría → mismo color), sin lista cerrada. `null` y categorías nuevas son válidas. */
const CATEGORY_COLORS = ['#0284c7', '#059669', '#d97706', '#db2777', '#7c3aed', '#ea580c', '#0d9488', '#dc2626'] as const
export const GENERIC_NODE_COLOR = '#64748b'

export function categoryColor(category: string | null): string {
  if (!category) return GENERIC_NODE_COLOR
  let hash = 0
  for (let i = 0; i < category.length; i++) hash = (hash * 31 + category.charCodeAt(i)) >>> 0
  return CATEGORY_COLORS[hash % CATEGORY_COLORS.length]
}

/** Categorías presentes con su recuento, para la leyenda (más frecuentes primero). */
export function categoryLegend(nodes: readonly GeoNode[]): { category: string | null; color: string; count: number }[] {
  const counts = new Map<string | null, number>()
  for (const n of nodes) counts.set(n.category, (counts.get(n.category) ?? 0) + 1)
  return [...counts]
    .map(([category, count]) => ({ category, color: categoryColor(category), count }))
    .sort((a, b) => b.count - a.count || String(a.category).localeCompare(String(b.category)))
}

/**
 * Nodos → GeoJSON `[lng, lat]` para una sola capa de MapLibre (miles de puntos sin miles de componentes React).
 * Al mapa solo viajan la identidad y el color; título y propiedades se leen del nodo al seleccionarlo.
 */
export function nodesToFeatureCollection(nodes: readonly GeoNode[]): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: nodes.map((n) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [n.lng, n.lat] },
      properties: { nodeId: n.id, _color: categoryColor(n.category) },
    })),
  }
}

/** Encuadre de los nodos válidos: el `bbox` del servidor (todos los válidos), o el de los nodos recibidos. */
export function nodeBounds(result: Pick<GeoNodes, 'bbox' | 'nodes'>): [[number, number], [number, number]] | null {
  if (result.bbox) return [[result.bbox[0], result.bbox[1]], [result.bbox[2], result.bbox[3]]]
  if (result.nodes.length === 0) return null
  const lngs = result.nodes.map((n) => n.lng)
  const lats = result.nodes.map((n) => n.lat)
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]]
}

export type ColumnMap = { lat: string; lng: string; id?: string; title?: string }

const asNumber = (cell: DatasetCell | undefined): number | null => {
  if (typeof cell === 'number') return cell
  if (typeof cell === 'string' && cell.trim() !== '') {
    const n = Number(cell)
    return Number.isFinite(n) ? n : null
  }
  return null
}

/**
 * Nodo que corresponde a una fila de la tabla. Con columna de identificador se casa por ella; sin ella, por coordenadas
 * (y título si existe). Los nodos se piden siempre para el dataset de la tabla: no se vinculan filas con nodos ajenos.
 */
export function nodeForRow(
  nodes: readonly GeoNode[],
  columns: readonly { name: string }[],
  cells: readonly DatasetCell[],
  map: ColumnMap,
): GeoNode | undefined {
  const at = (name: string | undefined) => (name === undefined ? -1 : columns.findIndex((c) => c.name === name))
  const idIndex = at(map.id)
  if (idIndex >= 0 && cells[idIndex] != null) {
    const wanted = String(cells[idIndex]).trim()
    const byId = nodes.find((n) => n.id === wanted)
    if (byId) return byId
  }
  const lat = asNumber(cells[at(map.lat)])
  const lng = asNumber(cells[at(map.lng)])
  if (lat === null || lng === null) return undefined
  const titleIndex = at(map.title)
  const title = titleIndex >= 0 && cells[titleIndex] != null ? String(cells[titleIndex]).trim() : null
  const here = nodes.filter((n) => n.lat === lat && n.lng === lng)
  return here.find((n) => title !== null && n.title === title) ?? here[0]
}
