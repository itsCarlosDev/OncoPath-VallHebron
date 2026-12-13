"""Contratos de resultado. Solo stdlib: la capa HTTP/UI los serializa, no los define."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal


@dataclass(frozen=True)
class GroupStat:
    group: str
    count: int
    total: float
    mean: float


@dataclass(frozen=True)
class SummaryResult:
    mode: str
    source: str
    row_count: int
    groups: list[GroupStat] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


# --- Transcripción local opcional (Whisper). Espejo en web/src/lib/contracts.ts. ---------------
# El canal /api/stt/ws usa estos mensajes JSON (ver docs/STT.md):
#   servidor -> cliente: {"type": "status", ...} y {"type": "partial" | "final", ...evento}
#   cliente -> servidor: start, language, stop (JSON) + audio PCM int16 a 16 kHz (binario)


@dataclass(frozen=True)
class SttStatusResult:
    available: bool
    reason: Literal["ok", "missing-package", "missing-model"]
    engine: str
    model: str | None  # solo el nombre del archivo, nunca la ruta
    detail: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class SttTranscriptEvent:
    kind: Literal["partial", "final"]  # `partial` es provisional; `final` está confirmado
    seq: int  # id de la frase: un `final` sustituye al `partial` de su mismo seq
    text: str
    start_s: float
    end_s: float
    decode_ms: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


# --- Asistente (docs/AI_ASSISTANT_PLAN.md). Espejo en web/src/lib/contracts.ts. ----------------
# POST /api/assistant/query recibe {"question": str (1..2000), "lang"?: "es"|"ca"|"en"} y devuelve
# AssistantResponse. Todo número, KPI y tabla sale de un cálculo local; el LLM (opcional) solo puede
# elegir la herramienta (`routed_by`). Un valor de `ASSISTANT_ROUTE_IDS` es lo único navegable.

ASSISTANT_VERSION = 1
ASSISTANT_ROUTE_IDS = ("map",)
CLINICAL_ASSISTANT_ROUTE_IDS = ("patients", "variants", "cohort-paths", "clinical-anomalies")


@dataclass(frozen=True)
class AssistantToolCall:
    name: str
    params: dict[str, Any]


@dataclass(frozen=True)
class AssistantKpiBlock:
    type: Literal["kpi"]
    label: str
    value: str  # ya formateado por el cálculo local
    hint: str | None


@dataclass(frozen=True)
class AssistantTableColumn:
    key: str
    header: str


@dataclass(frozen=True)
class AssistantTableBlock:
    type: Literal["table"]
    caption: str
    columns: list[AssistantTableColumn]
    rows: list[dict[str, str]]
    truncated: bool  # hay más filas de las mostradas


@dataclass(frozen=True)
class AssistantAction:
    type: Literal["navigate"]
    route_id: str
    label: str
    nhc: str | None = None


@dataclass(frozen=True)
class AssistantError:
    code: Literal["tool_failed", "config"]
    message: str
    retryable: bool


@dataclass(frozen=True)
class AssistantResponse:
    version: int
    status: Literal["ok", "empty", "no_match", "error"]
    lang: Literal["es", "ca", "en"]  # idioma del texto (la voz debe coincidir)
    question: str
    answer: str  # texto de plantilla construido localmente, nunca generado por el LLM
    routed_by: Literal["rules", "llm"]  # quién eligió la herramienta (no quién calculó)
    provider: str | None  # p. ej. "gemini:gemini-3.5-flash-lite" si el LLM eligió la herramienta
    tool: AssistantToolCall | None
    blocks: list[AssistantKpiBlock | AssistantTableBlock]
    actions: list[AssistantAction]
    tts_text: str  # resumen corto para voz (sin tablas)
    mode: str
    source: str
    notice: str | None  # p. ej. "Gemini no respondió; se usó el enrutado local"
    error: AssistantError | None
    elapsed_ms: int
    # En Nodi solo habilita la interpretación opcional de un ejemplo sintético.
    remote_available: bool = False

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class AssistantContext:
    screen: str | None = None
    selected_nhc: str | None = None
    previous_nhc: str | None = None


@dataclass(frozen=True)
class AssistantStatus:
    provider: Literal["disabled", "gemini", "anthropic"]
    model: str | None
    remote_enabled: bool  # hay un proveedor remoto configurado y usable
    send_results: bool  # siempre False en esta versión: nunca se envían resultados al proveedor
    notice: str | None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


# --- Explorador de datasets (T-030). Espejo en web/src/lib/contracts.ts. ------------------------
# GET  /api/datasets                       -> DatasetList
# GET  /api/datasets/{id}                  -> DatasetInfo
# GET  /api/datasets/{id}/profile          -> DatasetProfile
# POST /api/datasets/{id}/rows             -> DatasetRows
# El navegador solo conoce ids opacos (`ds_` + 16 hex); las rutas se resuelven en el backend.
# Las celdas viajan ya serializadas a JSON: enteros fuera de ±2^53 y decimales como texto, NaN/Inf
# como texto, fechas ISO-8601, estructuras como JSON en texto y binarios como «<binario N bytes>».


@dataclass(frozen=True)
class DatasetSummary:
    id: str
    name: str  # ruta relativa a la carpeta de datos, nunca absoluta
    format: str
    bytes: int


@dataclass(frozen=True)
class DatasetList:
    mode: str
    synthetic: bool  # True en modo sample (fixtures sintéticos)
    datasets: list[DatasetSummary]
    truncated: bool  # había más ficheros de los que se listan

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class DatasetColumn:
    name: str
    type: str


@dataclass(frozen=True)
class DatasetInfo:
    id: str
    name: str
    format: str
    bytes: int
    data_mode: str
    synthetic: bool
    encoding: str | None  # None = UTF-8
    column_count: int
    columns: list[DatasetColumn]  # como máximo 200
    columns_truncated: bool
    row_count: int | None  # None = no calculado (fichero grande): el total llega con las filas
    row_count_exact: bool
    warnings: list[str]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ColumnProfile:
    name: str
    type: str
    nulls: int  # sobre las filas examinadas
    null_pct: float | None
    distinct_approx: int  # SIEMPRE aproximado (HyperLogLog)
    min: str | None  # solo columnas numéricas y temporales
    max: str | None


@dataclass(frozen=True)
class DatasetProfile:
    dataset_id: str
    scope: Literal["exact", "sample"]  # exact = todas las filas; sample = solo las primeras N
    rows_examined: int
    row_count: int | None  # solo si scope == "exact"
    columns: list[ColumnProfile]
    warnings: list[str]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class DatasetRows:
    dataset_id: str
    offset: int
    limit: int
    total: int  # filas que cumplen búsqueda y filtros (exacto), en TODO el dataset
    columns: list[DatasetColumn]
    rows: list[list[Any]]  # una lista por fila, en el orden de `columns`
    search: str | None
    sort: str | None
    sort_dir: Literal["asc", "desc"] | None
    stable_order: bool  # mismo orden entre páginas (desempate por posición en el fichero)
    truncated_cells: int  # celdas de texto recortadas a 2000 caracteres
    columns_truncated: bool

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


# --- Nodos geográficos universales (T-031). Espejo en web/src/lib/contracts.ts. -----------------
# GET  /api/datasets/{id}/geo/suggest      -> GeoSuggestion
# POST /api/datasets/{id}/geo/nodes        -> GeoNodes
# Un nodo es lo mínimo {id, title, lat, lng}; categoría, estado, descripción y propiedades son
# opcionales y la categoría es texto libre (sin lista cerrada). Solo WGS84 (grados): un CRS
# distinto se detecta y se avisa, nunca se convierte en silencio.


@dataclass(frozen=True)
class GeoSuggestion:
    """Columnas candidatas por nombre (heurística); el usuario siempre puede cambiarlas."""

    dataset_id: str
    lat: str | None
    lng: str | None
    title: str | None
    id: str | None
    category: str | None
    status: str | None
    description: str | None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class GeoNode:
    id: str  # estable entre peticiones: columna elegida, o `row-N` (N = posición en el fichero)
    row: int  # posición 1-based de la fila en el fichero (sin orden ni filtros)
    title: str
    lat: float
    lng: float
    category: str | None
    status: str | None
    description: str | None
    properties: dict[str, Any]  # celdas serializadas como en `DatasetRows`

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class GeoSkipped:
    """Filas descartadas, en el conjunto filtrado completo (no solo en las devueltas)."""

    missing: int  # lat o lng nulos o no numéricos
    non_finite: int  # NaN o infinito
    out_of_range: int  # lat fuera de ±90 o lng fuera de ±180


@dataclass(frozen=True)
class GeoNodes:
    dataset_id: str
    total_rows: int  # filas que cumplen búsqueda y filtros
    valid: int  # filas con coordenadas WGS84 válidas
    shown: int  # nodos devueltos (≤ limit)
    sampled: bool  # valid > limit: se devuelve una muestra determinista, repartida por el fichero
    skipped: GeoSkipped
    zero_zero: int  # nodos en (0, 0): válidos pero sospechosos
    duplicate_coordinates: int  # nodos que repiten las coordenadas de otro
    suspected_swapped: int  # filas inválidas que serían válidas con lat y lng intercambiadas
    bbox: list[float] | None  # [lng_min, lat_min, lng_max, lat_max] de TODOS los válidos
    warnings: list[str]
    properties_truncated: bool
    nodes: list[GeoNode]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


# --- Voz neuronal local opcional (Piper). Espejo en web/src/lib/contracts.ts. ------------------
# GET /api/tts/status; POST /api/tts {text, voice, speed} devuelve audio/wav (ver docs/TTS.md).
@dataclass(frozen=True)
class TtsVoice:
    id: str
    name: str
    lang: Literal["es", "ca"]
    installed: bool
    license: str  # licencia del dataset de la voz
    attribution: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class TtsStatusResult:
    available: bool
    reason: Literal["ok", "missing-package", "missing-voice"]
    engine: str
    voices: list[TtsVoice]
    detail: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


# --- Anomalías clínicas (VH-ANOM-02). Espejo en web/src/lib/contracts.ts. ---

ClinicalAnomalyReviewStatus = Literal["pending", "validated", "confirmed_anomaly", "needs_context"]
ClinicalAnomalyRuleStatus = Literal["validated", "requires_review", "needs_context", "restricted"]
ClinicalAnomalyPriority = Literal["high", "medium", "low"]


@dataclass(frozen=True)
class ClinicalAnomalyStatus:
    enabled: bool
    mode: Literal["synthetic_demo", "disabled"]
    synthetic: bool


@dataclass(frozen=True, kw_only=True)
class ClinicalAnomalyDemo:
    contract_version: Literal[1] = 1
    mode: Literal["synthetic_demo"] = "synthetic_demo"
    synthetic: Literal[True] = True


@dataclass(frozen=True)
class ClinicalAnomalyThresholds:
    min_n: int
    share_threshold: float


@dataclass(frozen=True)
class ClinicalAnomalySummary:
    combinations_analyzed: int
    alerts_generated: int
    affected_requests: int


@dataclass(frozen=True)
class ClinicalAnomalyAlert:
    alert_id: str
    alert_type: Literal["unusual_pattern", "quality_incident"]
    requester_service: str | None
    requested_prestation: str | None
    realizer_context: dict[str, int] | None
    affected_count: int
    count_suppressed: bool
    prestation_base: int | None
    service_share: float | None
    evidence_sufficient: bool
    priority: ClinicalAnomalyPriority
    reason: str
    review_status: ClinicalAnomalyReviewStatus


@dataclass(frozen=True)
class ClinicalAnomalyList(ClinicalAnomalyDemo):
    thresholds: ClinicalAnomalyThresholds
    summary: ClinicalAnomalySummary
    total: int
    offset: int
    limit: int
    alerts: list[ClinicalAnomalyAlert]


@dataclass(frozen=True)
class ClinicalAnomalyCombination:
    requester_service: str
    requested_prestation: str
    count: int
    joint_frequency: float
    prestation_base: int
    service_share_in_prestation: float
    evidence_sufficient: bool
    has_alert: bool
    realizer_context: dict[str, int] | None


@dataclass(frozen=True)
class ClinicalAnomalyCombinations(ClinicalAnomalyDemo):
    total: int
    offset: int
    limit: int
    combinations: list[ClinicalAnomalyCombination]


@dataclass(frozen=True)
class ClinicalAnomalyReviewInput:
    alert_id: str
    scope: Literal["alert_group"]
    status: ClinicalAnomalyReviewStatus
    reviewer: str
    note: str | None = None


@dataclass(frozen=True, kw_only=True)
class ClinicalAnomalyReviewEvent(ClinicalAnomalyDemo, ClinicalAnomalyReviewInput):
    event_id: str
    created_at: str
    previous_status: ClinicalAnomalyReviewStatus


@dataclass(frozen=True)
class ClinicalAnomalyReviews(ClinicalAnomalyDemo):
    events: list[ClinicalAnomalyReviewEvent]


@dataclass(frozen=True)
class ClinicalAnomalyRuleInput:
    requester_service: str
    requested_prestation: str
    status: ClinicalAnomalyRuleStatus
    reviewer: str
    reason: str
    constraints: list[str]


@dataclass(frozen=True, kw_only=True)
class ClinicalAnomalyRule(ClinicalAnomalyDemo, ClinicalAnomalyRuleInput):
    rule_id: str
    event_id: str
    created_at: str


@dataclass(frozen=True)
class ClinicalAnomalyRules(ClinicalAnomalyDemo):
    rules: list[ClinicalAnomalyRule]
