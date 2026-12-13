import type { DatasetEncoding, RowsQuery } from './contracts.ts'
import { DATASET_LIMITS } from './contracts.ts'
import type { Row } from './datasetExport.ts'

/**
 * Lógica pura del explorador (T-030): estado de la consulta, paginación, selección y descarte de respuestas tardías.
 * Búsqueda y orden SIEMPRE los ejecuta el servidor sobre todo el dataset; aquí solo se describe qué se pide.
 */

export type SortDir = 'asc' | 'desc'
export type SortState = { column: string; dir: SortDir } | null

export type ExplorerQuery = {
  search: string
  sort: SortState
  /** Página actual, empezando en 0. */
  page: number
  pageSize: number
  encoding?: DatasetEncoding
}

export const PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_PAGE_SIZE = 50
export const INITIAL_QUERY: ExplorerQuery = { search: '', sort: null, page: 0, pageSize: DEFAULT_PAGE_SIZE }

/** Ciclo del encabezado: sin orden → ascendente → descendente → sin orden. Cambiar de columna empieza en ascendente. */
export function nextSort(current: SortState, column: string): SortState {
  if (!current || current.column !== column) return { column, dir: 'asc' }
  return current.dir === 'asc' ? { column, dir: 'desc' } : null
}

export function toRowsQuery(query: ExplorerQuery): RowsQuery {
  const search = query.search.trim().slice(0, DATASET_LIMITS.maxSearch)
  return {
    offset: query.page * query.pageSize,
    limit: Math.min(Math.max(1, query.pageSize), DATASET_LIMITS.maxLimit),
    ...(search ? { search } : {}),
    ...(query.sort ? { sort: query.sort.column, sort_dir: query.sort.dir } : {}),
    ...(query.encoding ? { encoding: query.encoding } : {}),
  }
}

export const pageCount = (total: number, pageSize: number): number => Math.max(1, Math.ceil(total / Math.max(1, pageSize)))

export const clampPage = (page: number, total: number, pageSize: number): number => Math.min(Math.max(0, page), pageCount(total, pageSize) - 1)

/** Cualquier cambio en esto invalida la selección (los números de fila dejan de apuntar a lo mismo). */
export const selectionScope = (datasetId: string, query: ExplorerQuery): string =>
  JSON.stringify([datasetId, query.search.trim(), query.sort?.column ?? null, query.sort?.dir ?? null, query.pageSize, query.encoding ?? null])

/** Clave estable de fila: posición global en el resultado actual (válida mientras no cambie `selectionScope`). */
export const rowKey = (offset: number, index: number): string => String(offset + index)

export type Selection = ReadonlyMap<string, Row>

export function toggleRow(selection: Selection, key: string, row: Row): Selection {
  const next = new Map(selection)
  if (next.has(key)) next.delete(key)
  else next.set(key, row)
  return next
}

export function setPage(selection: Selection, keys: readonly string[], rows: readonly Row[], on: boolean): Selection {
  const next = new Map(selection)
  keys.forEach((key, i) => (on ? next.set(key, rows[i]) : next.delete(key)))
  return next
}

export const pageSelectionState = (selection: Selection, keys: readonly string[]): 'none' | 'some' | 'all' => {
  const count = keys.filter((k) => selection.has(k)).length
  return count === 0 ? 'none' : count === keys.length ? 'all' : 'some'
}

/** Filas seleccionadas en el orden en que aparecen en el resultado (no en el orden en que se marcaron). */
export const selectedRows = (selection: Selection): Row[] =>
  [...selection.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map(([, row]) => row)

/** Distingue la respuesta vigente de las tardías: cada petición toma un número y solo el último puede aplicarse. */
export function createLatest() {
  let current = 0
  return {
    next: () => ++current,
    isCurrent: (ticket: number) => ticket === current,
    invalidate: () => void ++current,
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i += 1
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`
}
