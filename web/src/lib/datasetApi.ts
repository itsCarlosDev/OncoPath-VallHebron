import { apiUrl, unreachableMessage } from './apiBase.ts'
import { DATASET_LIMITS } from './contracts.ts'
import type {
  ColumnProfile,
  DatasetCell,
  DatasetColumn,
  DatasetEncoding,
  DatasetInfo,
  DatasetList,
  DatasetProfile,
  DatasetRows,
  DatasetSummary,
  RowsQuery,
} from './contracts.ts'

/** Cliente del explorador de datasets (T-030). Valida la forma en ejecución: el typecheck no valida la red. */

export class DatasetApiError extends Error {
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown, max = 5000): v is string => typeof v === 'string' && v.length <= max
const isNullableStr = (v: unknown, max = 5000): v is string | null => v === null || isStr(v, max)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const isNullableCount = (v: unknown): v is number | null => v === null || isCount(v)
const ID_RE = /^ds_[0-9a-f]{16}$/

export const isDatasetId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v)

const isCell = (v: unknown): v is DatasetCell =>
  v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 2100)
const isColumn = (v: unknown): v is DatasetColumn => isRecord(v) && isStr(v.name, 4096) && isStr(v.type, 1024)
const isColumns = (v: unknown): v is DatasetColumn[] => Array.isArray(v) && v.length <= DATASET_LIMITS.maxColumns && v.every(isColumn)
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 300 && v.every((s) => isStr(s, 5000))

function isSummary(v: unknown): v is DatasetSummary {
  return isRecord(v) && isDatasetId(v.id) && isStr(v.name, 1024) && isStr(v.format, 16) && isCount(v.bytes)
}

export function isDatasetList(v: unknown): v is DatasetList {
  return (
    isRecord(v) &&
    isStr(v.mode, 16) &&
    typeof v.synthetic === 'boolean' &&
    typeof v.truncated === 'boolean' &&
    Array.isArray(v.datasets) &&
    v.datasets.length <= 1000 &&
    v.datasets.every(isSummary)
  )
}

export function isDatasetInfo(v: unknown): v is DatasetInfo {
  return (
    isRecord(v) &&
    isDatasetId(v.id) &&
    isStr(v.name, 1024) &&
    isStr(v.format, 16) &&
    isCount(v.bytes) &&
    isStr(v.data_mode, 16) &&
    typeof v.synthetic === 'boolean' &&
    isNullableStr(v.encoding, 16) &&
    isCount(v.column_count) &&
    isColumns(v.columns) &&
    typeof v.columns_truncated === 'boolean' &&
    isNullableCount(v.row_count) &&
    typeof v.row_count_exact === 'boolean' &&
    isStrings(v.warnings)
  )
}

function isColumnProfile(v: unknown): v is ColumnProfile {
  return (
    isRecord(v) &&
    isStr(v.name, 4096) &&
    isStr(v.type, 1024) &&
    isCount(v.nulls) &&
    (v.null_pct === null || (typeof v.null_pct === 'number' && Number.isFinite(v.null_pct))) &&
    isCount(v.distinct_approx) &&
    isNullableStr(v.min, 200) &&
    isNullableStr(v.max, 200)
  )
}

export function isDatasetProfile(v: unknown): v is DatasetProfile {
  return (
    isRecord(v) &&
    isDatasetId(v.dataset_id) &&
    (v.scope === 'exact' || v.scope === 'sample') &&
    isCount(v.rows_examined) &&
    isNullableCount(v.row_count) &&
    Array.isArray(v.columns) &&
    v.columns.length <= DATASET_LIMITS.maxColumns &&
    v.columns.every(isColumnProfile) &&
    isStrings(v.warnings)
  )
}

export function isDatasetRows(v: unknown): v is DatasetRows {
  if (!isRecord(v) || !isColumns(v.columns) || !Array.isArray(v.rows)) return false
  const width = v.columns.length
  return (
    isDatasetId(v.dataset_id) &&
    isCount(v.offset) &&
    isCount(v.limit) &&
    v.limit <= DATASET_LIMITS.maxLimit &&
    isCount(v.total) &&
    v.rows.length <= DATASET_LIMITS.maxLimit &&
    v.rows.every((row) => Array.isArray(row) && row.length === width && row.every(isCell)) &&
    isNullableStr(v.search, 1000) &&
    isNullableStr(v.sort, 512) &&
    (v.sort_dir === null || v.sort_dir === 'asc' || v.sort_dir === 'desc') &&
    typeof v.stable_order === 'boolean' &&
    isCount(v.truncated_cells) &&
    typeof v.columns_truncated === 'boolean'
  )
}

async function detail(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json()
    if (isRecord(body) && typeof body.detail === 'string') return body.detail
  } catch {
    // cuerpo vacío o no JSON (p. ej. el proxy de Vite sin API detrás)
  }
  return `Error ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`
}

async function request<T>(url: string, init: RequestInit, guard: (v: unknown) => v is T): Promise<T> {
  let response: Response
  try {
    response = await fetch(apiUrl(url), init)
  } catch (error) {
    if (init.signal?.aborted) throw error // cancelación: quien llama la distingue de un fallo
    throw new DatasetApiError(unreachableMessage(error, 'No se pudo conectar con la API. ¿Está arrancada (puerto 8000)?'))
  }
  if (!response.ok) throw new DatasetApiError(await detail(response), response.status)
  const body: unknown = await response.json().catch(() => null)
  if (init.signal?.aborted) throw new DOMException('Cancelada', 'AbortError')
  if (!guard(body)) throw new DatasetApiError('La API devolvió una respuesta inesperada.')
  return body
}

const qs = (params: Record<string, string | undefined>): string => {
  const entries = Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined)
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : ''
}

export const fetchDatasets = (signal?: AbortSignal): Promise<DatasetList> => request('/api/datasets', { signal }, isDatasetList)

export const fetchDatasetInfo = (id: string, encoding?: DatasetEncoding, signal?: AbortSignal): Promise<DatasetInfo> =>
  request(`/api/datasets/${id}${qs({ encoding })}`, { signal }, isDatasetInfo)

export const fetchDatasetProfile = (id: string, encoding?: DatasetEncoding, signal?: AbortSignal): Promise<DatasetProfile> =>
  request(`/api/datasets/${id}/profile${qs({ encoding })}`, { signal }, isDatasetProfile)

export const fetchDatasetRows = (id: string, query: RowsQuery, signal?: AbortSignal): Promise<DatasetRows> =>
  request(
    `/api/datasets/${id}/rows`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query), signal },
    isDatasetRows,
  )
