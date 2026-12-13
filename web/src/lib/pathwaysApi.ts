import { apiUrl, unreachableMessage } from './apiBase.ts'

// Contrato `tobe-proposal.v2` del editor de vías clínicas TO-BE y cliente de `/api/pathways`. Refleja `hackcore.pathways`
// (tests/test_pathways_api.py comprueba que las constantes y los códigos de error coinciden). Sin datos inventados.
export const PROPOSAL_SCHEMA = 'tobe-proposal.v2'
export const UNITS = ['minutes', 'hours', 'days', 'weeks'] as const
export type Unit = (typeof UNITS)[number]
export const ACTIVITY_KINDS = ['activity', 'decision'] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]
export const ACTIVITY_TYPES = ['visit', 'test', 'treatment', 'surgical', 'committee', 'other'] as const
export type ActivityType = (typeof ACTIVITY_TYPES)[number]
export const UNIT_LABEL: Record<Unit, string> = { minutes: 'minutos', hours: 'horas', days: 'días', weeks: 'semanas' }
export const KIND_LABEL: Record<ActivityKind, string> = { activity: 'Prestación', decision: 'Decisión' }

export type Interval = { value: number; unit: Unit }
export type Activity = { id: string; label: string; kind: ActivityKind; activity_type: ActivityType | null; note: string | null }
export type Transition = { source: string; target: string; condition: string | null; planned_interval: Interval | null }
export type Proposal = {
  schema: typeof PROPOSAL_SCHEMA
  base: { kind: string; fingerprint: string; name: string }
  activities: Activity[]
  transitions: Transition[]
  starts: string[]
  ends: string[]
}
export type Issue = { code: string; ids: string[] }
export type Validation = { errors: Issue[]; warnings: Issue[]; info: Issue[]; valid: boolean }
export type DraftSummary = { id: string; name: string; created_utc: string; updated_utc: string; revision: number; versions: number }
export type VersionMeta = { version: number; saved_utc: string; note: string; fingerprint: string }
export type DraftView = {
  draft: DraftSummary
  base: Proposal
  working: Proposal
  validation: Validation
  order: string[]
  versions: VersionMeta[]
  notes: string[]
}
export type AsisNode = { node_id: string; label: string | null; patients_observed: number | null }
export type Asis = { schema: 'asis-observed.v1'; synthetic: boolean; source: string; patients_total: number; patients_compared: number; min_cell: number; nodes: AsisNode[]; note: string }
export type SourceKey = 'sample-linear' | 'reference'

export type Anchor = { after: string } | { before: string }
export type Operation =
  | ({ op: 'insert_activity'; activity: { id: string; label: string; kind?: ActivityKind; activity_type?: ActivityType | null; note?: string | null } } & Partial<{ after: string; before: string }>)
  | { op: 'remove_activity'; id: string; reconnect?: 'linear' | 'none' }
  | ({ op: 'move_activity'; id: string } & Anchor)
  | { op: 'update_activity'; id: string; changes: Partial<Pick<Activity, 'label' | 'kind' | 'activity_type' | 'note'>> }
  | { op: 'add_transition'; source: string; target: string; condition?: string | null; planned_interval?: Interval | null }
  | { op: 'remove_transition'; source: string; target: string }
  | { op: 'set_transition'; source: string; target: string; changes: Partial<Pick<Transition, 'condition' | 'planned_interval'>> }
  | { op: 'set_starts' | 'set_ends'; ids: string[] }

/** Mensajes fijos por código de error (el servidor nunca devuelve texto libre ni reproduce la entrada). */
export const ERROR_TEXT = {
  ambiguous_reconnection: 'La operación afecta a una bifurcación o unión y no se puede reconectar sin ambigüedad. Edita las aristas explícitamente.',
  asis_unavailable: 'No se puede calcular lo observado (AS-IS) con la fuente de datos actual.',
  cannot_reach_end: 'Hay prestaciones desde las que no se llega a ningún final.',
  cycle_component: 'Hay un ciclo asistencial (permitido; solo informativo).',
  duplicate_activity: 'Ya existe una prestación con ese identificador.',
  duplicate_end: 'La lista de finales contiene duplicados.',
  duplicate_start: 'La lista de inicios contiene duplicados.',
  duplicate_transition: 'Esa conexión ya existe.',
  invalid_activity: 'La prestación no tiene una estructura válida.',
  invalid_base: 'La referencia de origen no es válida o ha sido alterada.',
  invalid_condition: 'La condición no es válida (máximo 200 caracteres, sin caracteres de control).',
  invalid_id: 'El identificador no cumple el formato permitido.',
  invalid_interval: 'El intervalo debe ser un número finito entre 0 y 100000.',
  invalid_kind: 'El tipo de nodo no es válido.',
  invalid_label: 'El nombre debe tener entre 1 y 80 caracteres sin caracteres de control.',
  invalid_note: 'La nota no es válida (máximo 500 caracteres).',
  invalid_operation: 'La operación no es válida.',
  invalid_proposal: 'La propuesta no es válida.',
  invalid_shape: 'La estructura no coincide con el esquema.',
  invalid_transition: 'Hay una conexión con estructura inválida.',
  invalid_unit: 'La unidad debe ser minutos, horas, días o semanas.',
  missing_end: 'Debe haber al menos un final.',
  missing_start: 'Debe haber al menos un inicio.',
  revision_conflict: 'El borrador cambió en otra sesión. Recarga antes de seguir editando.',
  reference_unavailable: 'La vía de referencia clínica no está disponible: revisa HACK_REFERENCE_GRAPH (o usa la vía sintética de ejemplo). El almacén de borradores no es el problema.',
  store_unavailable: 'El almacén de borradores no está configurado: define HACK_PATHWAYS_DIR con una carpeta existente, de ruta absoluta y fuera de cualquier repositorio, y reinicia la API.',
  transition_limit: 'Se supera el límite de conexiones.',
  activity_limit: 'Se supera el límite de prestaciones.',
  unknown_activity: 'La prestación indicada no existe.',
  unknown_draft: 'El borrador no existe.',
  unknown_end: 'Un final indica una prestación desconocida.',
  unknown_endpoint: 'Una conexión indica una prestación desconocida.',
  unknown_start: 'Un inicio indica una prestación desconocida.',
  unknown_transition: 'La conexión indicada no existe.',
  unknown_version: 'La versión indicada no existe.',
  unreachable_activity: 'Hay prestaciones a las que no se llega desde ningún inicio.',
  unsupported_schema: 'La versión del esquema no está soportada.',
  version_not_valid: 'Solo se pueden guardar versiones de una propuesta válida. Corrige los errores de validación.',
} as const
export type ErrorCode = keyof typeof ERROR_TEXT
export const describeError = (code: string): string => (ERROR_TEXT as Record<string, string>)[code] ?? 'No hay descripción disponible para este error.'

export class PathwaysApiError extends Error {
  readonly status: number | null
  readonly code: string | null
  readonly ids: string[]
  constructor(message: string, status: number | null = null, code: string | null = null, ids: string[] = []) {
    super(message)
    this.status = status
    this.code = code
    this.ids = ids
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isList = (v: unknown): v is unknown[] => Array.isArray(v) && v.length <= 5000
const isInterval = (v: unknown): v is Interval | null =>
  v === null ||
  (isRecord(v) && Object.keys(v).length === 2 && typeof v.value === 'number' && Number.isFinite(v.value) && v.value >= 0 && v.value <= 100_000 && (UNITS as readonly unknown[]).includes(v.unit))

export function isProposal(v: unknown): v is Proposal {
  return (
    isRecord(v) &&
    v.schema === PROPOSAL_SCHEMA &&
    isRecord(v.base) &&
    isStr(v.base.fingerprint) &&
    isList(v.activities) &&
    v.activities.every((a) => isRecord(a) && isStr(a.id) && isStr(a.label) && (ACTIVITY_KINDS as readonly unknown[]).includes(a.kind)) &&
    isList(v.transitions) &&
    v.transitions.every((t) => isRecord(t) && isStr(t.source) && isStr(t.target) && (t.condition === null || isStr(t.condition)) && isInterval(t.planned_interval)) &&
    isList(v.starts) &&
    v.starts.every(isStr) &&
    isList(v.ends) &&
    v.ends.every(isStr)
  )
}

const isIssues = (v: unknown): v is Issue[] => isList(v) && v.every((i) => isRecord(i) && isStr(i.code) && isList(i.ids))

export function isDraftView(v: unknown): v is DraftView {
  return (
    isRecord(v) &&
    isRecord(v.draft) &&
    isStr(v.draft.id) &&
    typeof v.draft.revision === 'number' &&
    isProposal(v.base) &&
    isProposal(v.working) &&
    isRecord(v.validation) &&
    isIssues(v.validation.errors) &&
    isIssues(v.validation.warnings) &&
    isIssues(v.validation.info) &&
    typeof v.validation.valid === 'boolean' &&
    isList(v.order) &&
    v.order.every(isStr) &&
    isList(v.versions) &&
    isList(v.notes)
  )
}

async function call<T>(path: string, guard: (v: unknown) => v is T, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(apiUrl(`/api/pathways${path}`), { cache: 'no-store', ...init })
  } catch (error) {
    throw new PathwaysApiError(unreachableMessage(error, 'No se pudo conectar con la API local.'))
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = isRecord(body) ? body.detail : null
    if (isRecord(detail) && isStr(detail.code)) throw new PathwaysApiError(describeError(detail.code), response.status, detail.code, Array.isArray(detail.ids) ? detail.ids.filter(isStr) : [])
    throw new PathwaysApiError(typeof detail === 'string' ? detail : `Error ${response.status}`, response.status)
  }
  if (!guard(body)) throw new PathwaysApiError('La API devolvió una respuesta inesperada.')
  return body
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
export type PathwaysStatus = { configured: boolean; sources: string[]; reference_available?: boolean; explorer_configured?: boolean } // ausente = backend anterior
const isStatus = (v: unknown): v is PathwaysStatus => isRecord(v) && typeof v.configured === 'boolean' && isList(v.sources) && (v.reference_available === undefined || typeof v.reference_available === 'boolean')
const isReference = (v: unknown): v is { source: string; proposal: Proposal; fingerprint: string } => isRecord(v) && isProposal(v.proposal) && isStr(v.fingerprint)
const isAsis = (v: unknown): v is Asis => isRecord(v) && v.schema === 'asis-observed.v1' && isList(v.nodes) && typeof v.min_cell === 'number'
const isDrafts = (v: unknown): v is DraftSummary[] => isList(v) && v.every((d) => isRecord(d) && isStr(d.id))
const isVersionMeta = (v: unknown): v is VersionMeta => isRecord(v) && typeof v.version === 'number' && isStr(v.fingerprint)
const isVersion = (v: unknown): v is VersionMeta & { proposal: Proposal } => isVersionMeta(v) && isProposal((v as Record<string, unknown>).proposal)

export const fetchStatus = () => call('/status', isStatus)
export const fetchReference = (source: SourceKey) => call(`/reference?source=${source}`, isReference)
export const fetchAsis = (source: SourceKey) => call(`/asis?source=${source}`, isAsis)
export const listDrafts = () => call('/drafts', isDrafts)
export const createDraft = (source: SourceKey, name: string) => call('/drafts', isDraftView, json({ source, name }))
export const createObservedDraft = (source: string, steps: string[]) =>
  call('/drafts/from-observed', isDraftView, json({ source, steps }))
type Estimate = { days: number | null; reason: string | null }
const isEstimate = (v: unknown): v is Estimate =>
  isRecord(v) && (v.days === null || typeof v.days === 'number') &&
  (v.reason === null || isStr(v.reason))
type Simulation = { revision: number; baseline: Estimate; proposal: Estimate; assumptions: string }
const isSimulation = (v: unknown): v is Simulation =>
  isRecord(v) && typeof v.revision === 'number' && isEstimate(v.baseline) &&
  isEstimate(v.proposal) && isStr(v.assumptions)
export const fetchSimulation = (id: string) => call(`/drafts/${id}/simulation`, isSimulation)

type ObservedComparison = {
  reference: Proposal; matched: string[]; observed_only: string[]; reference_only: string[]; method: string
  observed_transitions: { from: string; to: string; in_reference: boolean }[]
}
const isObservedComparison = (v: unknown): v is ObservedComparison =>
  isRecord(v) && isProposal(v.reference) && isStr(v.method) &&
  [v.matched, v.observed_only, v.reference_only].every((x) => Array.isArray(x) && x.every(isStr)) &&
  Array.isArray(v.observed_transitions) && v.observed_transitions.every((x: unknown) =>
    isRecord(x) && isStr(x.from) && isStr(x.to) && typeof x.in_reference === 'boolean')
export const compareObserved = (source: string, steps: string[]) =>
  call('/compare-observed', isObservedComparison, json({ source, steps }))
export const fetchDraft = (id: string) => call(`/drafts/${id}`, isDraftView)
export const applyOperation = (id: string, operation: Operation, expectedRevision: number) =>
  call(`/drafts/${id}/operations`, isDraftView, json({ operation, expected_revision: expectedRevision }))
export const saveVersion = (id: string, note: string, expectedRevision: number) => call(`/drafts/${id}/versions`, isVersionMeta, json({ note, expected_revision: expectedRevision }))
export const fetchVersion = (id: string, version: number) => call(`/drafts/${id}/versions/${version}`, isVersion)
export const restoreVersion = (id: string, version: number, expectedRevision: number) => call(`/drafts/${id}/restore`, isDraftView, json({ version, expected_revision: expectedRevision }))
