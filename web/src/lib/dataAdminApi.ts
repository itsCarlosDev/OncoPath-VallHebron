import { apiUrl, unreachableMessage } from './apiBase.ts'

// Administración de datos: Excel de decisiones (verde/rojo/amarillo) -> reglas versionadas -> cargas CSV. Solo agregados y etiquetas de prestación.
export type Decision = 'keep' | 'exclude' | 'review'
export const DECISIONS: readonly Decision[] = ['keep', 'exclude', 'review']
export const DECISION_LABEL: Record<Decision, string> = { keep: 'Conservar (verde)', exclude: 'Excluir (rojo)', review: 'Pendiente (amarillo)' }

export type Group = { key: string; labels: Record<string, string>; decision: Decision; reason: string; votes: Record<string, number> }
export type ExcelPreview = {
  sha256: string
  name: string
  rows_by_color: Record<string, number>
  rows_by_decision: Record<string, number>
  rules_by_decision: Record<Decision, number>
  edited: number
  groups_total: number
  groups: Group[]
}
export type RuleVersion = { version: number; created_utc: string; source_name: string; note: string; changed_rules: number; rules_by_decision: Record<Decision, number>; rules_total: number }
export type RulesOverview = { versions: RuleVersion[]; latest: RuleVersion | null; groups: Group[] }
export type ImportMode = 'replace' | 'append' | 'correct'
export type ImportPreview = {
  grouped: boolean
  previous_rows: number
  result_rows: number
  new: number
  overlaps: number
  conflicts: number
  internal_conflicts: number
  unidentified: number
  errors: string[]
  conflict_rows: { row: number; active_rows: number; changed_columns: string[] }[]
}
export type ImportRecord = {
  import_id: string
  name: string
  rule_version: number | null
  status: 'staged' | 'confirmed'
  counts: Record<string, number>
  reasons: Record<string, number>
  created_utc: string
  confirmed_utc: string | null
  stale: boolean
  active: boolean
  mode: ImportMode
  preview: ImportPreview | null
  preview_token: string | null
}
export type CsvStage = { duplicate: boolean; import: ImportRecord; review_groups: { labels: Record<string, string>; reason: string; rows: number }[] }
export type AdminStatus = { configured: boolean; imports: ImportRecord[]; rules: RuleVersion | null; active_view?: boolean }

export class DataAdminError extends Error {
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

const BASE = '/api/admin/ingestion'
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

async function call<T>(path: string, guard: (v: unknown) => v is T, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(apiUrl(BASE + path), { cache: 'no-store', ...init })
  } catch (error) {
    throw new DataAdminError(unreachableMessage(error, 'No se pudo conectar con la API local.'))
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new DataAdminError(isRecord(body) && typeof body.detail === 'string' ? body.detail : `Error ${response.status}`, response.status)
  if (!guard(body)) throw new DataAdminError('La API devolvió una respuesta inesperada.')
  return body
}

const isStatus = (v: unknown): v is AdminStatus => isRecord(v) && typeof v.configured === 'boolean' && Array.isArray(v.imports)
const isPreview = (v: unknown): v is ExcelPreview => isRecord(v) && typeof v.sha256 === 'string' && Array.isArray(v.groups) && isRecord(v.rules_by_decision) && isRecord(v.rows_by_color)
const isRules = (v: unknown): v is RulesOverview => isRecord(v) && Array.isArray(v.versions) && Array.isArray(v.groups)
const isStage = (v: unknown): v is CsvStage => isRecord(v) && isRecord(v.import) && typeof v.duplicate === 'boolean' && Array.isArray(v.review_groups)
const isImport = (v: unknown): v is ImportRecord => isRecord(v) && typeof v.import_id === 'string' && (v.status === 'staged' || v.status === 'confirmed')
const isAny = (v: unknown): v is Record<string, unknown> => isRecord(v)

const octet = (file: File): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file })
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const fetchStatus = () => call('/status', isStatus)
export const uploadExcel = (file: File) => call(`/excel?name=${encodeURIComponent(file.name)}`, isPreview, octet(file))
export const fetchExcelPreview = (sha: string, search: string) => call(`/excel/${sha}?${new URLSearchParams({ search, limit: '200' })}`, isPreview)
export const setDecision = (sha: string, key: string, decision: Decision) => call(`/excel/${sha}/decision`, isAny, json('PUT', { key, decision }))
export const confirmExcel = (sha: string, note: string) => call(`/excel/${sha}/confirm`, isAny, json('POST', { note }))
export const fetchRules = (search: string) => call(`/rules?${new URLSearchParams({ search, limit: '200' })}`, isRules)
export const uploadCsv = (file: File, mode: ImportMode) => call(`/csv?${new URLSearchParams({ name: file.name, mode })}`, isStage, octet(file))
export const restageImport = (id: string) => call(`/imports/${id}/restage`, isImport, { method: 'POST' })
export const confirmImport = (id: string, previewToken: string) => call(`/imports/${id}/confirm`, isImport, json('POST', { preview_token: previewToken }))

export const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)
export const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)} %` : '—')
export const groupTitle = (g: { labels: Record<string, string> }) => g.labels.DESCR_PRESTACIO || '(sin descripción)'
export const groupContext = (g: { labels: Record<string, string> }) => [g.labels.DESCR_UT_GESTORA, g.labels.DESCR_SERVEI_SOLICITANT].filter(Boolean).join(' · ')
