import { apiUrl, unreachableMessage } from './apiBase.ts'

/**
 * Cliente del explorador de pacientes y del recorrido asistencial (`apps/patients_api.py`). Tipos propios del reto, fuera de
 * `contracts.ts`: el núcleo no depende de ellos. Valida la forma en ejecución: el typecheck no valida la red.
 */

export type ValueCount = { value: string; activities: number; patients: number }
export type DiagnosisOption = { code: string; label: string | null; patients: number; group: boolean }

export type PatientFacets = {
  synthetic: boolean
  source: string
  totals: { activities: number; patients: number; episodes: number; undated_activities: number; first_at: string | null; last_at: string | null }
  types: ValueCount[]
  services: ValueCount[]
  statuses: { value: string; activities: number }[]
  diagnoses: DiagnosisOption[]
  quality: Record<string, number>
}

export type PatientRow = {
  nhc: string
  n_activities: number
  n_dated: number
  n_episodes: number
  n_types: number
  first_at: string | null
  last_at: string | null
  duration_days: number | null
  main_diagnosis: string | null
  main_type: string | null
}

export type PatientList = {
  synthetic: boolean
  source: string
  offset: number
  limit: number
  total: number
  sort: string
  sort_dir: 'asc' | 'desc'
  patients: PatientRow[]
}

export type Activity = {
  index: number | null
  row: number
  episode: string | null
  activity_id: string | null
  performed_at: string | null
  ordered_at: string | null
  type: string | null
  code: string | null
  description: string | null
  status: string | null
  service_code: string | null
  service: string | null
  unit_requester_code: string | null
  unit_requester: string | null
  unit_manager_code: string | null
  unit_manager: string | null
  plan: string | null
  diagnosis_episode: string | null
  diagnosis_order: string | null
  performer: string | null
  agenda: string | null
  /** Indicadores originales. Las fechas clínicas no se infieren a partir de ellos. */
  ingressat?: string | null
  uci?: string | null
  relacion_ccr?: string | null
  /** Metadatos de agrupación del fichero. Una actividad visible puede representar varias filas. */
  n_registros?: string | null
  duracion_min?: string | null
  gap_seconds: number | null
  /** La hora consta en el fichero; si es `false` solo hay fecha y no se muestra hora. Ausente en respuestas antiguas. */
  time_known?: boolean
  /** Intervalo exacto (ambas prestaciones con hora); `false` = fiable solo a nivel de día; `null` = sin intervalo. */
  gap_exact?: boolean | null
  since_start_seconds: number | null
  wait_seconds: number | null
}

export type Count = { value: string | null; count: number }

export type PatientJourney = {
  synthetic: boolean
  source: string
  nhc: string
  summary: {
    n_activities: number
    n_dated: number
    n_undated: number
    n_episodes: number
    n_types: number
    first_at: string | null
    last_at: string | null
    duration_days: number | null
    main_diagnosis: string | null
    main_type: string | null
    diagnosis_codes: { code: string; label: string | null }[]
    median_gap_seconds: number | null
    max_gap_seconds: number | null
    by_type: Count[]
    by_service: Count[]
    by_status: Count[]
    episodes: { episode: string | null; activities: number; first_at: string | null; last_at: string | null; diagnosis: string | null }[]
  }
  truncated: boolean
  activities: Activity[]
  undated: Activity[]
}

export type PatientQuery = {
  search?: string
  activity_type?: string
  service?: string
  diagnosis?: string
  date_from?: string
  date_to?: string
  min_activities?: number
  sort?: string
  sort_dir?: 'asc' | 'desc'
  offset?: number
  limit?: number
}

export class PatientsApiError extends Error {
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown, max = 5000): v is string => typeof v === 'string' && v.length <= max
const isNStr = (v: unknown, max = 5000): v is string | null => v === null || isStr(v, max)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isNNum = (v: unknown): v is number | null => v === null || isNum(v)
const isList = <T>(v: unknown, item: (x: unknown) => x is T, max = 100_000): v is T[] => Array.isArray(v) && v.length <= max && v.every(item)
const NHC_RE = /^[0-9A-F]{1,128}$/

const isValueCount = (v: unknown): v is ValueCount => isRecord(v) && isStr(v.value, 2000) && isCount(v.activities) && isCount(v.patients)
const isDiagnosis = (v: unknown): v is DiagnosisOption =>
  isRecord(v) && isStr(v.code, 16) && isNStr(v.label, 2000) && isCount(v.patients) && typeof v.group === 'boolean'
const isCountItem = (v: unknown): v is Count => isRecord(v) && isNStr(v.value, 2000) && isCount(v.count)

export function isPatientFacets(v: unknown): v is PatientFacets {
  if (!isRecord(v) || !isRecord(v.totals) || !isRecord(v.quality)) return false
  const t = v.totals
  return (
    typeof v.synthetic === 'boolean' &&
    isStr(v.source, 32) &&
    isCount(t.activities) &&
    isCount(t.patients) &&
    isCount(t.episodes) &&
    isCount(t.undated_activities) &&
    isNStr(t.first_at, 40) &&
    isNStr(t.last_at, 40) &&
    isList(v.types, isValueCount, 1000) &&
    isList(v.services, isValueCount, 1000) &&
    isList(v.statuses, (s): s is { value: string; activities: number } => isRecord(s) && isStr(s.value, 2000) && isCount(s.activities), 1000) &&
    isList(v.diagnoses, isDiagnosis, 2000) &&
    Object.values(v.quality).every(isCount)
  )
}

const isPatientRow = (v: unknown): v is PatientRow =>
  isRecord(v) &&
  isStr(v.nhc, 128) &&
  NHC_RE.test(v.nhc) &&
  isCount(v.n_activities) &&
  isCount(v.n_dated) &&
  isCount(v.n_episodes) &&
  isCount(v.n_types) &&
  isNStr(v.first_at, 40) &&
  isNStr(v.last_at, 40) &&
  isNNum(v.duration_days) &&
  isNStr(v.main_diagnosis) &&
  isNStr(v.main_type, 2000)

export function isPatientList(v: unknown): v is PatientList {
  return (
    isRecord(v) &&
    typeof v.synthetic === 'boolean' &&
    isStr(v.source, 32) &&
    isCount(v.offset) &&
    isCount(v.limit) &&
    isCount(v.total) &&
    isStr(v.sort, 32) &&
    (v.sort_dir === 'asc' || v.sort_dir === 'desc') &&
    isList(v.patients, isPatientRow, 200)
  )
}

const ACTIVITY_TEXT = [
  'episode', 'activity_id', 'performed_at', 'ordered_at', 'type', 'code', 'description', 'status', 'service_code', 'service',
  'unit_requester_code', 'unit_requester', 'unit_manager_code', 'unit_manager', 'plan', 'diagnosis_episode', 'diagnosis_order',
  'performer', 'agenda',
] as const

const isActivity = (v: unknown): v is Activity =>
  isRecord(v) &&
  (v.index === null || isCount(v.index)) &&
  isCount(v.row) &&
  ACTIVITY_TEXT.every((k) => isNStr(v[k])) &&
  isNNum(v.gap_seconds) &&
  (v.time_known === undefined || typeof v.time_known === 'boolean') &&
  (v.gap_exact === undefined || v.gap_exact === null || typeof v.gap_exact === 'boolean') &&
  isNNum(v.since_start_seconds) &&
  isNNum(v.wait_seconds)

export function isPatientJourney(v: unknown): v is PatientJourney {
  if (!isRecord(v) || !isRecord(v.summary)) return false
  const s = v.summary
  return (
    typeof v.synthetic === 'boolean' &&
    isStr(v.source, 32) &&
    isStr(v.nhc, 128) &&
    NHC_RE.test(v.nhc) &&
    isCount(s.n_activities) &&
    isCount(s.n_dated) &&
    isCount(s.n_undated) &&
    isCount(s.n_episodes) &&
    isCount(s.n_types) &&
    isNStr(s.first_at, 40) &&
    isNStr(s.last_at, 40) &&
    isNNum(s.duration_days) &&
    isNStr(s.main_diagnosis) &&
    isNStr(s.main_type, 2000) &&
    isList(s.diagnosis_codes, (d): d is { code: string; label: string | null } => isRecord(d) && isStr(d.code, 16) && isNStr(d.label, 2000), 500) &&
    isNNum(s.median_gap_seconds) &&
    isNNum(s.max_gap_seconds) &&
    isList(s.by_type, isCountItem, 1000) &&
    isList(s.by_service, isCountItem, 100) &&
    isList(s.by_status, isCountItem, 100) &&
    isList(
      s.episodes,
      (e): e is PatientJourney['summary']['episodes'][number] =>
        isRecord(e) && isNStr(e.episode, 128) && isCount(e.activities) && isNStr(e.first_at, 40) && isNStr(e.last_at, 40) && isNStr(e.diagnosis),
      10_000,
    ) &&
    typeof v.truncated === 'boolean' &&
    isList(v.activities, isActivity, 5000) &&
    isList(v.undated, isActivity, 5000)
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

async function request<T>(url: string, signal: AbortSignal | undefined, guard: (v: unknown) => v is T): Promise<T> {
  let response: Response
  try {
    response = await fetch(apiUrl(url), { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new PatientsApiError(unreachableMessage(error, 'No se pudo conectar con la API. ¿Está arrancada (puerto 8000)?'))
  }
  if (!response.ok) throw new PatientsApiError(await detail(response), response.status)
  const body: unknown = await response.json().catch(() => null)
  if (signal?.aborted) throw new DOMException('Cancelada', 'AbortError')
  if (!guard(body)) throw new PatientsApiError('La API devolvió una respuesta inesperada.')
  return body
}

export function patientQueryString(query: PatientQuery): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === '' || value === null) continue
    params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

export const fetchPatientFacets = (signal?: AbortSignal): Promise<PatientFacets> => request('/api/patients/facets', signal, isPatientFacets)

export const fetchPatients = (query: PatientQuery, signal?: AbortSignal): Promise<PatientList> =>
  request(`/api/patients${patientQueryString(query)}`, signal, isPatientList)

export const fetchPatientJourney = (nhc: string, signal?: AbortSignal): Promise<PatientJourney> => {
  const key = nhc.trim().toUpperCase()
  if (!NHC_RE.test(key)) return Promise.reject(new PatientsApiError('Código de paciente no válido.', 422))
  return request(`/api/patients/${key}`, signal, isPatientJourney)
}
