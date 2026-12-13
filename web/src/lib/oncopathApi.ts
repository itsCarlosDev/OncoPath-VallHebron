import { withStagingFilters } from './cohortApi.ts'
import type { StagingFilters } from './cohortApi.ts'
import { apiUrl, unreachableMessage } from './apiBase.ts'

export type OncoPathCatalog = { macros: { id: string; label: string; subcategories: string[] }[]; classification: string }
type Gap = { n: number; median: number | null; q1: number | null; q3: number | null; min: number | null; max: number | null }
export type OncoPathExplore = {
  synthetic: boolean; source: string; group: { key: string; label: string }; level: 'type' | 'description'; selected_path: string[]
  repeated_steps: { variant_rank: number; patients: number; labels: string[]; truncated: boolean }[]
  collapse_repeats: boolean
  filters: { cohort: 'all' | 'staging'; until_june: boolean; modalities: string[] }
  prefix: { complete: boolean; patients: number; scope: 'eligible_cohort' | 'displayed_variants' }
  denominator: { patients: number; complete: boolean; scope: string; cohort_patients: number }
  coverage: { patients: number; pct_of_cohort: number | null; cohort_patients: number; complete_variant_coverage: number | null; variants_returned: number; variants_total: number }
  variants: { rank: number; truncated: boolean; steps: string[]; patients: number; pct: number | null; gaps_days: Gap[]; with_simultaneous: number }[]
  most_frequent: { steps: string[]; patients: number; pct: number | null; truncated: boolean } | null
  end_of_sequence: { patients: number; pct: number | null }
  next_steps: { label: string; patients: number; pct_of_returned_prefix: number | null; subcategory: string | null; times_by_variant: { variant_rank: number; days: Gap }[] }[]
  long_intervals: {
    items: { variant_rank: number; from: string; to: string; patients_measured: number; denominator: number; cohort_pct: number | null; days: Gap }[]
    rule: string
    limitations: string
  }
  method: string; classification_limit: string
}
const record = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
export function isOncoPathExplore(x: unknown): x is OncoPathExplore {
  return record(x) && typeof x.synthetic === 'boolean' && typeof x.source === 'string' && record(x.prefix) && typeof x.prefix.complete === 'boolean' && typeof x.prefix.patients === 'number' && (x.prefix.scope === 'eligible_cohort' || x.prefix.scope === 'displayed_variants') && record(x.denominator) && typeof x.denominator.patients === 'number' && typeof x.denominator.complete === 'boolean' && record(x.coverage) && typeof x.coverage.cohort_patients === 'number' && Array.isArray(x.selected_path) && Array.isArray(x.next_steps) && record(x.end_of_sequence) && (x.most_frequent === null || record(x.most_frequent)) && Array.isArray(x.variants) && record(x.filters) && typeof x.collapse_repeats === 'boolean' && Array.isArray(x.repeated_steps) && record(x.long_intervals) && Array.isArray(x.long_intervals.items) && typeof x.long_intervals.rule === 'string' && typeof x.long_intervals.limitations === 'string' && typeof x.method === 'string' && typeof x.classification_limit === 'string'
}
async function get<T>(url: string, signal?: AbortSignal): Promise<T> {
  let response: Response
  try { response = await fetch(apiUrl(url), { signal }) } catch (e) { if (signal?.aborted) throw e; throw new Error(unreachableMessage(e, 'No se pudo conectar con la API.')) }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new Error(typeof body === 'object' && body && 'detail' in body ? String(body.detail) : `Error ${response.status}`)
  if (url.startsWith('/api/oncopath/explore') && !isOncoPathExplore(body)) throw new Error('La API OncoPath devolvió un contrato inesperado.')
  return body as T
}
export const fetchOncoPathCatalog = (signal?: AbortSignal) => get<OncoPathCatalog>('/api/oncopath/catalog', signal)
export function fetchOncoPathExplore(query: { group: string; level: string; path: string[]; staging?: StagingFilters; collapse?: boolean }, signal?: AbortSignal) {
  const p = new URLSearchParams({ group: query.group, level: query.level })
  if (query.collapse === false) p.set('collapse', 'false')
  if (query.staging) withStagingFilters(p, query.staging).set('cohort', 'staging')
  for (const step of query.path) p.append('path', step)
  return get<OncoPathExplore>(`/api/oncopath/explore?${p}`, signal)
}

export type BottleneckRow = {
  metric: 'wait' | 'gap'
  label: string
  previous: string | null
  service: string | null
  patients: number
  valid: number
  observations: number
  median: number | null
  p90: number | null
  iqr: number | null
  negative: number
  missing: number
  imprecise: number
  coverage: number
  threshold_hours: number | null
  threshold_authority: string | null
  prolonged_patients: number | null
  excess_hours: number | null
  repeat_patients: number | null
  reference_deviation: boolean | null
}
export type BottleneckReport = {
  cohort: { activities: number | null; patients: number | null; undated_before_period_and_care_filters: number | null }
  minimum_cell: number
  rankings: Record<'wait' | 'gap', BottleneckRow[]>
  method: Record<'wait' | 'gap' | 'precision' | 'segment' | 'ranking' | 'reference', string>
}
export async function fetchBottlenecks(params: URLSearchParams, signal?: AbortSignal): Promise<BottleneckReport> {
  const data = await get<unknown>(`/api/oncopath/bottlenecks?${params}`, signal)
  if (!record(data) || !record(data.rankings) || !Array.isArray(data.rankings.wait) ||
      !Array.isArray(data.rankings.gap) || !record(data.cohort) || !record(data.method)) {
    throw new Error('La API devolvió un informe de cuellos de botella no válido.')
  }
  return data as BottleneckReport
}


export type InsightKind = 'load' | 'deterioration' | 'pre_treatment' | 'association' | 'pattern'
export type Insight = {
  kind: InsightKind
  metric: 'wait' | 'gap'
  label: string
  previous: string | null
  service: string | null
  patients: number
  affected: number
  valid: number
  observations: number
  excluded: number
  excluded_by_reason: Record<string, number>
  median: number
  iqr: number
  p90: number
  coverage: number
  excess_hours: number | null
  observed_hours?: number
  historically_observed?: boolean
  observed_phases: { phase: string; patients: number }[]
  historical: { segments: { segment: string; historical_median: number; historical_valid_patients: number; change_in_patient_median: number }[] } | null
  associated_segments: { segment: string; median: number; patients: number }[]
  remains_in_top_after_sensitivity: boolean
  other_findings: { kind: InsightKind }[]
}
export type InsightsReport = {
  findings: Insight[]
  window: [string, string]
  historical_window: [string, string]
  method: { history: string; priority: string; limits: string }
}
export async function fetchInsights(params: URLSearchParams, signal?: AbortSignal): Promise<InsightsReport> {
  const body = await get<unknown>(`/api/oncopath/insights?${params}`, signal)
  if (!record(body) || !Array.isArray(body.findings) || !Array.isArray(body.window) ||
    !Array.isArray(body.historical_window) || !record(body.method)) {
    throw new Error('La API devolvió un informe de hallazgos no válido.')
  }
  return body as InsightsReport
}


type ClinicalTime = { n: number; median: number | null; q1: number | null; q3: number | null }
export type ClinicalSummary = {
  denominator: number
  rows: {
    id: string; label: string; patients: number | null; pct: number | null
    most_frequent: { steps: string[]; patients: number; pct: number | null; truncated: boolean } | null
    start_to_treatment: ClinicalTime | null
    end_to_treatment: ClinicalTime | null
    guide: string | null
    deviation_days: number | null
    can_overlap: boolean
  }[]
  definitions: { start: string; end: string; unit: string; classification: string; guide: string }
}
export async function fetchClinicalSummary(query: string, signal?: AbortSignal): Promise<ClinicalSummary> {
  const body = await get<unknown>(`/api/oncopath/clinical-summary?${query}`, signal)
  if (!record(body) || typeof body.denominator !== 'number' || !Array.isArray(body.rows) ||
      !record(body.definitions)) throw new Error('El resumen clínico tiene un formato no reconocido.')
  return body as ClinicalSummary
}
