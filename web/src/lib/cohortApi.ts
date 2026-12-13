import { apiUrl, unreachableMessage } from './apiBase.ts'

/** Cliente de `/api/patients/cohort/pathways` (recorrido medio Colon vs Recto). Valida la forma en ejecución. */

export type GroupKey = 'colon' | 'recte'
export const GROUP_KEYS: readonly GroupKey[] = ['colon', 'recte']
/** Grupos con recorrido: Colon, Recto y ambos juntos (total, solo descriptivo). */
export type PathKey = GroupKey | 'total'
export const PATH_KEYS: readonly PathKey[] = ['colon', 'recte', 'total']
export type CohortKind = 'all' | 'incident' | 'confirmed' | 'staging'
export const STAGING_LABELS = {
  tc: 'TC', rm_rect: 'RM rectal', rm_hep: 'RM hepática', pet: 'PET',
  eco_endoanal: 'Ecografía endoanal',
  cirugia: 'Cirugía', qt: 'Quimioterapia', rt: 'Radioterapia', stent: 'Prótesis / stent',
} as const
export type Modality = keyof typeof STAGING_LABELS
export type StagingFilters = { untilJune: boolean; modalities: Modality[] }
export const EMPTY_STAGING_FILTERS: StagingFilters = { untilJune: false, modalities: [] }
export function withStagingFilters(params: URLSearchParams, filters: StagingFilters) {
  if (filters.untilJune) params.set('until_june', 'true')
  for (const modality of filters.modalities) params.append('modality', modality)
  return params
}
export type StepLevelKey = 'milestone' | 'type' | 'activity'

export type Normality = { test: string | null; statistic: number | null; p: number | null; normal: boolean | null; reason: string | null }

export type Describe = {
  n: number
  mean: number | null
  sd: number | null
  median: number | null
  q1: number | null
  q3: number | null
  min: number | null
  max: number | null
  normality: Normality
}

export type GroupTest = {
  n: [number, number]
  normality: [Normality, Normality]
  method: 'welch_t' | 'mann_whitney_u' | null
  parametric: boolean | null
  statistic: number | null
  p: number | null
  p_holm: number | null
  effect: { name: string; value: number | null } | null
  diff: { name: string; value: number | null; ci_low: number | null; ci_high: number | null } | null
  reason: string | null
  df?: number | null
  z?: number | null
}

export type ProportionTest = {
  method: 'chi2_yates' | 'fisher_exact' | null
  statistic: number | null
  p: number | null
  p_holm: number | null
  diff: number | null
  ci_low: number | null
  ci_high: number | null
}

export type StepGroup = { reached: number; pct: number | null; time: Describe; occurrences: Describe }

export type CohortStep = {
  step: string
  central: 'mean' | 'median'
  time_test: GroupTest
  reach_test: ProportionTest
  colon: StepGroup
  recte: StepGroup
  total: StepGroup
}

export type SummaryMetric = { key: string; label: string; unit: string; central: 'mean' | 'median'; colon: Describe; recte: Describe; total: Describe; test: GroupTest }

export type StepLevel = { steps: CohortStep[]; candidates: number; threshold: number }
export type Transition = { from: string; to: string; patients: number; pct: number | null; count: number }
export type FirstStep = { value: string; patients: number; pct: number | null }

export type Criterion = { key: string; label: string; values: string[]; field: string }
type Evidence = { positive: number; negative_only: number; unknown: number }
export type StagingAnalysis = {
  patients: number
  population: number
  incomplete: number
  flags: Record<string, number>
  incomplete_reasons: Record<string, number>
  unclassified_site: number
  until: string | null
  modalities: Modality[]
  staging_days: Describe
  wait_days: Describe
  upper_tail: { above_q3: number; total: number }
  bottlenecks: { from: string; to: string; patients: number; occurrences: number; days: Describe }[]
  repeats: { modality: Modality; catalog: string; patients: number; repeated_rows: number }[]
  combinations: { modalities: Modality[]; patients: number }[]
  ingressat: Evidence
  uci: Evidence
  reference: { available: false; reason: string } | { available: true; patients: number; compared: number; patients_with_deviation: number; deviations: number; pairs: { before: string; after: string; patients: number }[] }
  variability: { distinct_variants: number; top_variant_pct: number | null }
  catalog: { key: Modality; label: string; pattern: string; types: string[] }[]
}

export type CohortPathways = {
  synthetic: boolean
  source: string
  cohort: CohortKind
  incident: boolean
  groups: { key: GroupKey; label: string; patients: number }[]
  total: { key: 'total'; label: string; patients: number }
  excluded: Record<string, number>
  criteria: { items: Criterion[]; funnel: Record<PathKey, Record<string, number>> }
  window: { start: string | null; end: string | null; cutoff: string | null; washout_days: number }
  method: Record<string, unknown>
  summary: SummaryMetric[]
  levels: Record<StepLevelKey, StepLevel>
  transitions: Record<PathKey, Transition[]>
  first_steps: Record<PathKey, FirstStep[]>
  staging?: StagingAnalysis
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown, max = 2000): v is string => typeof v === 'string' && v.length <= max
const isNStr = (v: unknown, max = 2000): v is string | null => v === null || isStr(v, max)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isNNum = (v: unknown): v is number | null => v === null || isNum(v)
const isCount = (v: unknown): v is number => isNum(v) && Number.isSafeInteger(v) && v >= 0
const isNBool = (v: unknown): v is boolean | null => v === null || typeof v === 'boolean'
const isList = <T>(v: unknown, item: (x: unknown) => x is T, max = 1000): v is T[] => Array.isArray(v) && v.length <= max && v.every(item)
const isGroupKey = (v: unknown): v is GroupKey => v === 'colon' || v === 'recte'
const isCentral = (v: unknown): v is 'mean' | 'median' => v === 'mean' || v === 'median'

const isNormality = (v: unknown): v is Normality => isRecord(v) && isNStr(v.test, 64) && isNNum(v.statistic) && isNNum(v.p) && isNBool(v.normal) && isNStr(v.reason)

const isDescribe = (v: unknown): v is Describe =>
  isRecord(v) && isCount(v.n) && (['mean', 'sd', 'median', 'q1', 'q3', 'min', 'max'] as const).every((k) => isNNum(v[k])) && isNormality(v.normality)

const isEffect = (v: unknown) => v === null || (isRecord(v) && isStr(v.name, 100) && isNNum(v.value))
const isDiff = (v: unknown) => v === null || (isRecord(v) && isStr(v.name, 100) && isNNum(v.value) && isNNum(v.ci_low) && isNNum(v.ci_high))

const isGroupTest = (v: unknown): v is GroupTest =>
  isRecord(v) &&
  Array.isArray(v.n) &&
  v.n.length === 2 &&
  v.n.every(isCount) &&
  Array.isArray(v.normality) &&
  v.normality.length === 2 &&
  v.normality.every(isNormality) &&
  (v.method === null || v.method === 'welch_t' || v.method === 'mann_whitney_u') &&
  isNBool(v.parametric) &&
  isNNum(v.statistic) &&
  isNNum(v.p) &&
  isNNum(v.p_holm) &&
  isEffect(v.effect) &&
  isDiff(v.diff) &&
  isNStr(v.reason)

const isProportionTest = (v: unknown): v is ProportionTest =>
  isRecord(v) &&
  (v.method === null || v.method === 'chi2_yates' || v.method === 'fisher_exact') &&
  (['statistic', 'p', 'p_holm', 'diff', 'ci_low', 'ci_high'] as const).every((k) => isNNum(v[k]))

const isStepGroup = (v: unknown): v is StepGroup => isRecord(v) && isCount(v.reached) && isNNum(v.pct) && isDescribe(v.time) && isDescribe(v.occurrences)

const isStep = (v: unknown): v is CohortStep =>
  isRecord(v) && isStr(v.step) && isCentral(v.central) && isGroupTest(v.time_test) && isProportionTest(v.reach_test) && isStepGroup(v.colon) && isStepGroup(v.recte) && isStepGroup(v.total)

const isLevel = (v: unknown): v is StepLevel => isRecord(v) && isList(v.steps, isStep, 200) && isCount(v.candidates) && isNum(v.threshold)

const isSummary = (v: unknown): v is SummaryMetric =>
  isRecord(v) && isStr(v.key, 64) && isStr(v.label, 200) && isStr(v.unit, 64) && isCentral(v.central) && isDescribe(v.colon) && isDescribe(v.recte) && isDescribe(v.total) && isGroupTest(v.test)

const isTransition = (v: unknown): v is Transition => isRecord(v) && isStr(v.from) && isStr(v.to) && isCount(v.patients) && isNNum(v.pct) && isCount(v.count)
const isFirstStep = (v: unknown): v is FirstStep => isRecord(v) && isStr(v.value) && isCount(v.patients) && isNNum(v.pct)

const isByGroup = <T>(v: unknown, item: (x: unknown) => x is T): v is Record<PathKey, T[]> =>
  isRecord(v) && isList(v.colon, item, 100) && isList(v.recte, item, 100) && isList(v.total, item, 100)
const isCriterion = (v: unknown): v is Criterion => isRecord(v) && isStr(v.key, 64) && isStr(v.label, 200) && isList(v.values, (s): s is string => isStr(s), 50) && isStr(v.field, 64)
const isFunnel = (v: unknown) => isRecord(v) && (['colon', 'recte', 'total'] as const).every((k) => isRecord(v[k]) && Object.values(v[k]).every(isCount))
const isModality = (v: unknown): v is Modality => typeof v === 'string' && Object.hasOwn(STAGING_LABELS, v)
export function stagingFiltersFromQuery(params: URLSearchParams): StagingFilters | null {
  if (params.get('cohort') !== 'staging') return null
  return {
    untilJune: params.get('until_june') === 'true',
    modalities: [...new Set(params.getAll('modality').filter(isModality))],
  }
}
const isCounts = (v: unknown) => isRecord(v) && Object.values(v).every(isCount)
const isEvidence = (v: unknown) => isRecord(v) && isCount(v.positive) && isCount(v.negative_only) && isCount(v.unknown)
const isReference = (v: unknown) => isRecord(v) && (v.available === false
  ? isStr(v.reason)
  : v.available === true && isCount(v.patients) && isCount(v.compared) && isCount(v.patients_with_deviation) && isCount(v.deviations)
    && Array.isArray(v.pairs) && v.pairs.every((pair) => isRecord(pair) && isStr(pair.before) && isStr(pair.after) && isCount(pair.patients)))
const isStaging = (v: unknown): v is StagingAnalysis => isRecord(v)
  && isCount(v.patients) && isCount(v.population) && isCount(v.incomplete) && isCount(v.unclassified_site)
  && isCounts(v.flags) && isCounts(v.incomplete_reasons) && isNStr(v.until, 10) && isList(v.modalities, isModality, 9)
  && isDescribe(v.staging_days) && isDescribe(v.wait_days)
  && isRecord(v.upper_tail) && isCount(v.upper_tail.above_q3) && isCount(v.upper_tail.total)
  && isEvidence(v.ingressat) && isEvidence(v.uci) && isReference(v.reference)
  && isRecord(v.variability) && isCount(v.variability.distinct_variants) && isNNum(v.variability.top_variant_pct)
  && Array.isArray(v.bottlenecks) && v.bottlenecks.every((x) => isRecord(x) && isStr(x.from) && isStr(x.to) && isCount(x.patients) && isCount(x.occurrences) && isDescribe(x.days))
  && Array.isArray(v.repeats) && v.repeats.every((x) => isRecord(x) && isModality(x.modality) && isStr(x.catalog) && isCount(x.patients) && isCount(x.repeated_rows))
  && Array.isArray(v.combinations) && v.combinations.every((x) => isRecord(x) && isList(x.modalities, isModality, 9) && isCount(x.patients))
  && Array.isArray(v.catalog) && v.catalog.every((x) => isRecord(x) && isModality(x.key) && isStr(x.label) && isStr(x.pattern) && Array.isArray(x.types) && x.types.every((t) => isStr(t)))

export function isCohortPathways(v: unknown): v is CohortPathways {
  if (!isRecord(v) || !isRecord(v.window) || !isRecord(v.levels) || !isRecord(v.excluded) || !isRecord(v.method) || !isRecord(v.total) || !isRecord(v.criteria)) return false
  return (
    typeof v.synthetic === 'boolean' &&
    isStr(v.source, 32) &&
    (v.cohort === 'all' || v.cohort === 'incident' || v.cohort === 'confirmed' || (v.cohort === 'staging' && isStaging(v.staging))) &&
    typeof v.incident === 'boolean' &&
    v.total.key === 'total' &&
    isCount(v.total.patients) &&
    isList(v.criteria.items, isCriterion, 20) &&
    isFunnel(v.criteria.funnel) &&
    isList(v.groups, (g): g is CohortPathways['groups'][number] => isRecord(g) && isGroupKey(g.key) && isStr(g.label, 100) && isCount(g.patients), 2) &&
    Object.values(v.excluded).every(isCount) &&
    isNStr(v.window.start, 40) &&
    isNStr(v.window.end, 40) &&
    isNStr(v.window.cutoff, 40) &&
    isCount(v.window.washout_days) &&
    isList(v.summary, isSummary, 50) &&
    isLevel(v.levels.milestone) &&
    isLevel(v.levels.type) &&
    isLevel(v.levels.activity) &&
    isByGroup(v.transitions, isTransition) &&
    isByGroup(v.first_steps, isFirstStep)
  )
}

export class CohortApiError extends Error {}

export async function fetchCohortPathways(cohort: CohortKind, signal?: AbortSignal, filters = EMPTY_STAGING_FILTERS): Promise<CohortPathways> {
  let response: Response
  try {
    const params = new URLSearchParams({ cohort })
    if (cohort === 'staging') withStagingFilters(params, filters)
    response = await fetch(apiUrl(`/api/patients/cohort/pathways?${params}`), { signal, cache: 'no-store' })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new CohortApiError(unreachableMessage(error, 'No se pudo conectar con la API. ¿Está arrancada (puerto 8000)?'))
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new CohortApiError(isRecord(body) && typeof body.detail === 'string' ? body.detail : `Error ${response.status}`)
  if (signal?.aborted) throw new DOMException('Cancelada', 'AbortError')
  if (!isCohortPathways(body)) throw new CohortApiError('La API devolvió una respuesta inesperada.')
  return body
}
