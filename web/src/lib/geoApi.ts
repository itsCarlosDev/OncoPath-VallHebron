import { apiUrl, unreachableMessage } from './apiBase.ts'
import { GEO_LIMITS } from './contracts.ts'
import type { DatasetCell, DatasetEncoding, GeoNode, GeoNodes, GeoNodesQuery, GeoSuggestion } from './contracts.ts'
import { DatasetApiError, isDatasetId } from './datasetApi.ts'

/** Cliente de los nodos geográficos (T-031). Valida la forma en ejecución: el typecheck no valida la red. */

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown, max = 5000): v is string => typeof v === 'string' && v.length <= max
const isNullableStr = (v: unknown, max = 5000): v is string | null => v === null || isStr(v, max)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isCell = (v: unknown): v is DatasetCell =>
  v === null || typeof v === 'boolean' || isNum(v) || (typeof v === 'string' && v.length <= 2100)

export function isGeoSuggestion(v: unknown): v is GeoSuggestion {
  return (
    isRecord(v) &&
    isDatasetId(v.dataset_id) &&
    isNullableStr(v.lat, 4096) &&
    isNullableStr(v.lng, 4096) &&
    isNullableStr(v.title, 4096) &&
    isNullableStr(v.id, 4096) &&
    isNullableStr(v.category, 4096) &&
    isNullableStr(v.status, 4096) &&
    isNullableStr(v.description, 4096)
  )
}

function isGeoNode(v: unknown): v is GeoNode {
  return (
    isRecord(v) &&
    isStr(v.id, 600) &&
    isCount(v.row) &&
    isStr(v.title, 600) &&
    isNum(v.lat) &&
    v.lat >= -90 &&
    v.lat <= 90 &&
    isNum(v.lng) &&
    v.lng >= -180 &&
    v.lng <= 180 &&
    isNullableStr(v.category, 600) &&
    isNullableStr(v.status, 600) &&
    isNullableStr(v.description, 1100) &&
    isRecord(v.properties) &&
    Object.values(v.properties).every(isCell)
  )
}

export function isGeoNodes(v: unknown): v is GeoNodes {
  if (!isRecord(v) || !isRecord(v.skipped) || !Array.isArray(v.nodes) || !Array.isArray(v.warnings)) return false
  const bbox = v.bbox
  const bboxOk = bbox === null || (Array.isArray(bbox) && bbox.length === 4 && bbox.every(isNum))
  return (
    isDatasetId(v.dataset_id) &&
    isCount(v.total_rows) &&
    isCount(v.valid) &&
    isCount(v.shown) &&
    typeof v.sampled === 'boolean' &&
    isCount(v.skipped.missing) &&
    isCount(v.skipped.non_finite) &&
    isCount(v.skipped.out_of_range) &&
    isCount(v.zero_zero) &&
    isCount(v.duplicate_coordinates) &&
    isCount(v.suspected_swapped) &&
    bboxOk &&
    v.warnings.length <= 20 &&
    v.warnings.every((w) => isStr(w, 1000)) &&
    typeof v.properties_truncated === 'boolean' &&
    v.nodes.length <= GEO_LIMITS.maxNodes &&
    v.shown === v.nodes.length &&
    v.nodes.every(isGeoNode)
  )
}

async function detail(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json()
    if (isRecord(body) && typeof body.detail === 'string') return body.detail
  } catch {
    // cuerpo vacío o no JSON
  }
  return `Error ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`
}

async function request<T>(url: string, init: RequestInit, guard: (v: unknown) => v is T): Promise<T> {
  let response: Response
  try {
    response = await fetch(apiUrl(url), init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new DatasetApiError(unreachableMessage(error, 'No se pudo conectar con la API. ¿Está arrancada (puerto 8000)?'))
  }
  if (!response.ok) throw new DatasetApiError(await detail(response), response.status)
  const body: unknown = await response.json().catch(() => null)
  if (init.signal?.aborted) throw new DOMException('Cancelada', 'AbortError')
  if (!guard(body)) throw new DatasetApiError('La API devolvió una respuesta inesperada.')
  return body
}

export const fetchGeoSuggestion = (id: string, encoding?: DatasetEncoding, signal?: AbortSignal): Promise<GeoSuggestion> =>
  request(`/api/datasets/${id}/geo/suggest${encoding ? `?${new URLSearchParams({ encoding })}` : ''}`, { signal }, isGeoSuggestion)

export const fetchGeoNodes = (id: string, query: GeoNodesQuery, signal?: AbortSignal): Promise<GeoNodes> =>
  request(
    `/api/datasets/${id}/geo/nodes`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query), signal },
    isGeoNodes,
  )
