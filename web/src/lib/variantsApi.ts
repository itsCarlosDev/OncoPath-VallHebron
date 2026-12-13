import { apiUrl, unreachableMessage } from './apiBase.ts'
import { withStagingFilters } from './cohortApi.ts'
import type { StagingFilters } from './cohortApi.ts'

// Cliente de `/api/patients/variants`: variantes frecuentes (secuencias completas de prestaciones). NO es el recorrido medio.
export type VariantLevel = 'type' | 'description'
export type VariantGroup = 'all' | 'colon' | 'recte'
export type GapStats = { n: number; mean: number | null; median: number | null; q1: number | null; q3: number | null; min: number | null; max: number | null }
export type Variant = {
  rank: number
  steps: string[]
  n_steps: number
  truncated: boolean
  patients: number
  pct: number | null
  with_simultaneous: number
  gaps_days: GapStats[]
  days_from_treatment?: GapStats[]
  examples: string[]
}
export type Variants = {
  synthetic: boolean
  source: string
  level: VariantLevel
  group: { key: VariantGroup; label: string }
  collapse_repeats: boolean
  denominator: { patients: number; definition: string; patients_in_source: number; excluded: number | null }
  variants_total: number
  coverage: { patients: number; pct: number | null; shown: number }
  variants: Variant[]
  method: Record<string, string>
}
export type VariantQuery = { level: VariantLevel; group: VariantGroup; top: number; collapse: boolean; staging?: StagingFilters }

export class VariantsApiError extends Error {
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNNum = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v))
const isGap = (v: unknown): v is GapStats => isRecord(v) && typeof v.n === 'number' && ['mean', 'median', 'q1', 'q3', 'min', 'max'].every((k) => isNNum(v[k]))
const isVariant = (v: unknown): v is Variant =>
  isRecord(v) &&
  typeof v.rank === 'number' &&
  Array.isArray(v.steps) &&
  v.steps.every((s) => typeof s === 'string') &&
  typeof v.patients === 'number' &&
  isNNum(v.pct) &&
  typeof v.with_simultaneous === 'number' &&
  Array.isArray(v.gaps_days) &&
  v.gaps_days.every(isGap) &&
  (v.days_from_treatment === undefined || (Array.isArray(v.days_from_treatment) && v.days_from_treatment.length === v.steps.length && v.days_from_treatment.every(isGap))) &&
  Array.isArray(v.examples)

export function isVariants(v: unknown): v is Variants {
  return (
    isRecord(v) &&
    typeof v.synthetic === 'boolean' &&
    isRecord(v.denominator) &&
    typeof v.denominator.patients === 'number' &&
    isRecord(v.coverage) &&
    isNNum(v.coverage.pct) &&
    typeof v.variants_total === 'number' &&
    Array.isArray(v.variants) &&
    v.variants.every(isVariant)
  )
}

export function variantsQueryString(q: VariantQuery): string {
  const params = new URLSearchParams({ level: q.level, group: q.group, top: String(q.top), collapse: String(q.collapse) })
  if (q.staging) withStagingFilters(params, q.staging).set('cohort', 'staging')
  return `?${params}`
}

export async function fetchVariants(query: VariantQuery, signal?: AbortSignal): Promise<Variants> {
  let response: Response
  try {
    response = await fetch(apiUrl(`/api/patients/variants${variantsQueryString(query)}`), { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new VariantsApiError(unreachableMessage(error, 'No se pudo conectar con la API.'))
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new VariantsApiError(isRecord(body) && typeof body.detail === 'string' ? body.detail : `Error ${response.status}`, response.status)
  if (!isVariants(body)) throw new VariantsApiError('La API devolvió una respuesta inesperada.')
  return body
}

const pctFmt = new Intl.NumberFormat('es-ES', { style: 'percent', maximumFractionDigits: 1 })
const numFmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 })
export const formatPct = (p: number | null) => (p === null ? '—' : pctFmt.format(p))
/** Mediana [Q1–Q3] en días; `n` pacientes con ese intervalo. Sin datos: «—». */
export function formatGapDays(g: GapStats | undefined): string {
  if (!g || g.median === null) return '—'
  const range = g.q1 !== null && g.q3 !== null ? ` [${numFmt.format(g.q1)}–${numFmt.format(g.q3)}]` : ''
  return `${numFmt.format(g.median)} d${range}`
}
