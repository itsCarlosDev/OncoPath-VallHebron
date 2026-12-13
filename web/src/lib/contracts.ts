// Espejo manual de src/hackcore/contracts.py. Si cambia el contrato, cambian los dos lados,
// tests/test_api.py (test_ts_contract_mirrors_python_dataclasses) y docs/PROJECT.md.
// Los tipos no validan la respuesta de red: para eso está isSummaryResult en api.ts.

export interface GroupStat {
  group: string
  count: number
  total: number
  mean: number
}

export interface SummaryResult {
  mode: string
  source: string
  row_count: number
  groups: GroupStat[]
}

// --- Transcripción local opcional (Whisper). Canal /api/stt/ws: docs/STT.md ---------------------

export type SttReason = 'ok' | 'missing-package' | 'missing-model'

export interface SttStatusResult {
  available: boolean
  reason: SttReason
  engine: string
  model: string | null
  detail: string
}

// --- Voz neuronal local opcional (Piper). Espejo de `hackcore/contracts.py`; docs/TTS.md ----------

export type TtsReason = 'ok' | 'missing-package' | 'missing-voice'
export type TtsLang = 'es' | 'ca'

export interface TtsVoice {
  id: string
  name: string
  lang: TtsLang
  installed: boolean
  /** Licencia del dataset de la voz (la del motor, GPL-3.0, es otra). */
  license: string
  attribution: string
}

export interface TtsStatusResult {
  available: boolean
  reason: TtsReason
  engine: string
  voices: TtsVoice[]
  detail: string
}

/** `partial` es provisional; `final` confirma y sustituye al `partial` con el mismo `seq`. */
export interface SttTranscriptEvent {
  kind: 'partial' | 'final'
  seq: number
  text: string
  start_s: number
  end_s: number
  decode_ms: number
}

/** Mensajes servidor -> cliente por WebSocket. Los de texto llevan además `type` = `kind`. */
export type SttServerMessage =
  | { type: 'status'; state: 'preparing' | 'ready' }
  | { type: 'status'; state: 'unavailable'; reason: SttReason; detail: string }
  | { type: 'status'; state: 'error'; detail: string; recoverable: boolean }
  | ({ type: 'partial' | 'final' } & SttTranscriptEvent)

// --- Asistente (docs/AI_ASSISTANT_PLAN.md). POST /api/assistant/query y GET /api/assistant/status ----
// Todo número, KPI y tabla sale de un cálculo local; el LLM opcional solo elige la herramienta (`routed_by`).

export const ASSISTANT_VERSION = 1
/** Únicos destinos que una acción `navigate` puede abrir (ids de `app/routes.tsx`). */
export const ASSISTANT_ROUTE_IDS: readonly string[] = ['map']
export const CLINICAL_ASSISTANT_ROUTE_IDS: readonly string[] = ['patients', 'variants', 'cohort-paths', 'clinical-anomalies']
export const ASSISTANT_MAX_QUESTION = 2000

export type AssistantLang = 'es' | 'ca' | 'en'
export type AssistantStatusKind = 'ok' | 'empty' | 'no_match' | 'error'

export interface AssistantToolCall {
  name: string
  params: Record<string, unknown>
}

export interface AssistantKpiBlock {
  type: 'kpi'
  label: string
  value: string
  hint: string | null
}

export interface AssistantTableColumn {
  key: string
  header: string
}

export interface AssistantTableBlock {
  type: 'table'
  caption: string
  columns: AssistantTableColumn[]
  rows: Record<string, string>[]
  truncated: boolean
}

export interface AssistantAction {
  type: 'navigate'
  route_id: string
  label: string
  nhc?: string | null
}

export interface AssistantError {
  code: 'tool_failed' | 'config'
  message: string
  retryable: boolean
}

export interface AssistantResponse {
  version: number
  status: AssistantStatusKind
  lang: AssistantLang
  question: string
  answer: string
  routed_by: 'rules' | 'llm'
  provider: string | null
  tool: AssistantToolCall | null
  blocks: (AssistantKpiBlock | AssistantTableBlock)[]
  actions: AssistantAction[]
  tts_text: string
  mode: string
  source: string
  notice: string | null
  error: AssistantError | null
  elapsed_ms: number
  /** Sin resolver en local y hay proveedor remoto: la interfaz puede OFRECER reenviarla con autorización. Nunca implica envío. */
  remote_available: boolean
}

export type AssistantScreen = 'oncopath' | 'patients' | 'variants' | 'cohort-paths' | 'clinical-anomalies'

export interface AssistantContext {
  screen?: AssistantScreen
  selected_nhc?: string
  previous_nhc?: string
}

export interface AssistantStatus {
  provider: 'disabled' | 'gemini' | 'anthropic'
  model: string | null
  remote_enabled: boolean
  send_results: boolean
  notice: string | null
}

// --- Explorador de datasets (T-030). Espejo de src/hackcore/contracts.py ------------------------
// El navegador solo conoce ids opacos (`ds_` + 16 hex). Las celdas llegan ya serializadas: enteros
// fuera de ±2^53 y decimales como texto, NaN/Infinity como texto, fechas ISO-8601.

export type DatasetCell = string | number | boolean | null

export interface DatasetSummary {
  id: string
  name: string
  format: string
  bytes: number
}

export interface DatasetList {
  mode: string
  synthetic: boolean
  datasets: DatasetSummary[]
  truncated: boolean
}

export interface DatasetColumn {
  name: string
  type: string
}

export interface DatasetInfo {
  id: string
  name: string
  format: string
  bytes: number
  data_mode: string
  synthetic: boolean
  encoding: string | null
  column_count: number
  columns: DatasetColumn[]
  columns_truncated: boolean
  row_count: number | null
  row_count_exact: boolean
  warnings: string[]
}

export interface ColumnProfile {
  name: string
  type: string
  nulls: number
  null_pct: number | null
  distinct_approx: number
  min: string | null
  max: string | null
}

export interface DatasetProfile {
  dataset_id: string
  scope: 'exact' | 'sample'
  rows_examined: number
  row_count: number | null
  columns: ColumnProfile[]
  warnings: string[]
}

export interface DatasetRows {
  dataset_id: string
  offset: number
  limit: number
  total: number
  columns: DatasetColumn[]
  rows: DatasetCell[][]
  search: string | null
  sort: string | null
  sort_dir: 'asc' | 'desc' | null
  stable_order: boolean
  truncated_cells: number
  columns_truncated: boolean
}

export type FilterOp = 'eq' | 'neq' | 'contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'is_null' | 'not_null'
export type DatasetEncoding = 'utf-8' | 'latin-1' | 'utf-16'

/** Cuerpo de POST /api/datasets/{id}/rows (todo opcional salvo lo que el servidor rellena). */
export interface RowsQuery {
  offset?: number
  limit?: number
  search?: string
  sort?: string
  sort_dir?: 'asc' | 'desc'
  filters?: { column: string; op: FilterOp; value?: string }[]
  encoding?: DatasetEncoding
}

export const DATASET_LIMITS = { maxLimit: 200, maxSearch: 200, maxFilters: 8, maxColumns: 200 } as const

// --- Nodos geográficos universales (T-031). Espejo de src/hackcore/contracts.py. ---
// GET /api/datasets/{id}/geo/suggest -> GeoSuggestion · POST /api/datasets/{id}/geo/nodes -> GeoNodes.
// Un nodo mínimo es {id, title, lat, lng}; la categoría es texto libre (sin lista cerrada). Solo WGS84.

export interface GeoSuggestion {
  dataset_id: string
  lat: string | null
  lng: string | null
  title: string | null
  id: string | null
  category: string | null
  status: string | null
  description: string | null
}

export interface GeoNode {
  id: string
  row: number
  title: string
  lat: number
  lng: number
  category: string | null
  status: string | null
  description: string | null
  properties: Record<string, DatasetCell>
}

export interface GeoSkipped {
  missing: number
  non_finite: number
  out_of_range: number
}

export interface GeoNodes {
  dataset_id: string
  total_rows: number
  valid: number
  shown: number
  sampled: boolean
  skipped: GeoSkipped
  zero_zero: number
  duplicate_coordinates: number
  suspected_swapped: number
  bbox: [number, number, number, number] | null
  warnings: string[]
  properties_truncated: boolean
  nodes: GeoNode[]
}

/** Cuerpo de POST /api/datasets/{id}/geo/nodes. Solo `lat` y `lng` son obligatorios. */
export interface GeoNodesQuery {
  lat: string
  lng: string
  title?: string
  id_column?: string
  category?: string
  status?: string
  description?: string
  properties?: string[]
  search?: string
  filters?: { column: string; op: FilterOp; value?: string }[]
  limit?: number
  encoding?: DatasetEncoding
}

export const GEO_LIMITS = { defaultNodes: 5000, maxNodes: 10000, maxProperties: 20 } as const

// --- Anomalías clínicas (VH-ANOM-02). Espejo de src/hackcore/contracts.py. ---

export type ClinicalAnomalyReviewStatus = 'pending' | 'validated' | 'confirmed_anomaly' | 'needs_context'
export type ClinicalAnomalyRuleStatus = 'validated' | 'requires_review' | 'needs_context' | 'restricted'
export type ClinicalAnomalyPriority = 'high' | 'medium' | 'low'

export interface ClinicalAnomalyStatus {
  enabled: boolean
  mode: 'synthetic_demo' | 'disabled'
  synthetic: boolean
}

export interface ClinicalAnomalyDemo {
  contract_version: 1
  mode: 'synthetic_demo'
  synthetic: true
}

export interface ClinicalAnomalyThresholds {
  min_n: number
  share_threshold: number
}

export interface ClinicalAnomalySummary {
  combinations_analyzed: number
  alerts_generated: number
  affected_requests: number
}

export interface ClinicalAnomalyAlert {
  alert_id: string
  alert_type: 'unusual_pattern' | 'quality_incident'
  requester_service: string | null
  requested_prestation: string | null
  realizer_context: Record<string, number> | null
  affected_count: number
  count_suppressed: boolean
  prestation_base: number | null
  service_share: number | null
  evidence_sufficient: boolean
  priority: ClinicalAnomalyPriority
  reason: string
  review_status: ClinicalAnomalyReviewStatus
}

export interface ClinicalAnomalyList extends ClinicalAnomalyDemo {
  thresholds: ClinicalAnomalyThresholds
  summary: ClinicalAnomalySummary
  total: number
  offset: number
  limit: number
  alerts: ClinicalAnomalyAlert[]
}

export interface ClinicalAnomalyCombination {
  requester_service: string
  requested_prestation: string
  count: number
  joint_frequency: number
  prestation_base: number
  service_share_in_prestation: number
  evidence_sufficient: boolean
  has_alert: boolean
  realizer_context: Record<string, number> | null
}

export interface ClinicalAnomalyCombinations extends ClinicalAnomalyDemo {
  total: number
  offset: number
  limit: number
  combinations: ClinicalAnomalyCombination[]
}

export interface ClinicalAnomalyReviewInput {
  alert_id: string
  scope: 'alert_group'
  status: ClinicalAnomalyReviewStatus
  reviewer: string
  note?: string | null
}

export interface ClinicalAnomalyReviewEvent extends ClinicalAnomalyDemo, ClinicalAnomalyReviewInput {
  event_id: string
  created_at: string
  previous_status: ClinicalAnomalyReviewStatus
  note: string | null
}

export interface ClinicalAnomalyReviews extends ClinicalAnomalyDemo {
  events: ClinicalAnomalyReviewEvent[]
}

export interface ClinicalAnomalyRuleInput {
  requester_service: string
  requested_prestation: string
  status: ClinicalAnomalyRuleStatus
  reviewer: string
  reason: string
  constraints: string[]
}

export interface ClinicalAnomalyRule extends ClinicalAnomalyDemo, ClinicalAnomalyRuleInput {
  rule_id: string
  event_id: string
  created_at: string
}

export interface ClinicalAnomalyRules extends ClinicalAnomalyDemo {
  rules: ClinicalAnomalyRule[]
}
