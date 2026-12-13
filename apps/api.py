"""Adaptador HTTP fino sobre hackcore. Sin lógica de negocio aquí.

Arranque: uv run uvicorn apps.api:app --reload --port 8000  (o scripts/dev.py dev --profile web)
Requiere el extra `api`.
"""

import os
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path as FilePath
from typing import Annotated, Any, Literal

from fastapi import FastAPI, HTTPException, Path, Query
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StringConstraints
from starlette.exceptions import HTTPException as StarletteHTTPException

from apps.data_admin_api import router as data_admin_router
from apps.doctors_api import router as doctors_router
from apps.http_guards import (
    ANOMALY_PREFIX,
    DATASETS_PREFIX,
    LOCAL_HOSTS,
    MAX_ANOMALY_BODY_BYTES,
    MAX_DATASETS_BODY_BYTES,
    MAX_TTS_BODY_BYTES,
    TTS_PREFIX,
    AnomalyDemoMiddleware,
    BodyLimitMiddleware,
    anomaly_demo_enabled,
    anomaly_http_exception_handler,
    assistant_validation_handler,
)
from apps.oncopath_api import router as oncopath_router
from apps.pathway_explorer_api import router as pathway_explorer_router
from apps.pathways_api import router as pathways_router
from apps.patients_api import router as patients_router
from apps.stt_ws import router as stt_router
from apps.tts_api import router as tts_router
from hackcore import SummaryResult, pipeline, run_summary
from hackcore.ai.config import AssistantConfig, build_provider
from hackcore.assistant import MAX_QUESTION_CHARS, AssistantInputError, answer
from hackcore.clinical_anomalies import _normalize_value
from hackcore.clinical_anomaly_review import AnomalyReviewStore, UnknownDemoTarget
from hackcore.config import ConfigError
from hackcore.contracts import (
    AssistantContext,
    AssistantResponse,
    AssistantStatus,
    ClinicalAnomalyCombinations,
    ClinicalAnomalyList,
    ClinicalAnomalyPriority,
    ClinicalAnomalyReviewEvent,
    ClinicalAnomalyReviewInput,
    ClinicalAnomalyReviews,
    ClinicalAnomalyReviewStatus,
    ClinicalAnomalyRule,
    ClinicalAnomalyRuleInput,
    ClinicalAnomalyRules,
    ClinicalAnomalyRuleStatus,
    ClinicalAnomalyStatus,
)
from hackcore.data.catalog import DatasetError
from hackcore.data.explorer import RowFilter

app = FastAPI(title="hackcore API", version="0.1.0")

# En desarrollo el frontend usa el proxy de Vite; CORS solo para acceso directo local.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
    expose_headers=["X-Execution-Seconds"],
)

# Seguridad del servidor local (T-021): solo `Host` de loopback (anti DNS rebinding), cuerpos
# acotados y 422 sin eco.
app.add_middleware(BodyLimitMiddleware)
app.add_middleware(BodyLimitMiddleware, max_bytes=MAX_DATASETS_BODY_BYTES, prefix=DATASETS_PREFIX)
app.add_middleware(BodyLimitMiddleware, max_bytes=MAX_TTS_BODY_BYTES, prefix=TTS_PREFIX)
app.add_middleware(BodyLimitMiddleware, max_bytes=MAX_ANOMALY_BODY_BYTES, prefix=ANOMALY_PREFIX)
app.add_middleware(AnomalyDemoMiddleware)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=LOCAL_HOSTS)
app.add_exception_handler(RequestValidationError, assistant_validation_handler)
app.add_exception_handler(StarletteHTTPException, anomaly_http_exception_handler)

app.include_router(stt_router)
app.include_router(tts_router)
app.include_router(patients_router)
app.include_router(oncopath_router)
app.include_router(data_admin_router)
app.include_router(doctors_router)
app.include_router(pathways_router)
app.include_router(pathway_explorer_router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/summary", response_model=SummaryResult)
def summary(mode: str | None = None) -> SummaryResult:
    try:
        return run_summary(mode=mode)
    except ConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class AssistantViewContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    screen: (
        Literal["oncopath", "patients", "variants", "cohort-paths", "clinical-anomalies"] | None
    ) = None
    selected_nhc: Annotated[str, Field(pattern=r"^[0-9A-Fa-f]{1,128}$")] | None = None
    previous_nhc: Annotated[str, Field(pattern=r"^[0-9A-Fa-f]{1,128}$")] | None = None


class AssistantQuery(BaseModel):
    """Entrada del asistente. `lang` solo orienta a la interfaz (voz); no cambia el cálculo."""

    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=MAX_QUESTION_CHARS)
    lang: Literal["es", "ca", "en"] | None = None
    # Autoriza exclusivamente el envío de un ejemplo sintético predefinido.
    allow_remote: StrictBool = False
    context: AssistantViewContext | None = None


@app.post("/api/assistant/query", response_model=AssistantResponse)
def assistant_query(body: AssistantQuery) -> dict[str, Any]:
    config = AssistantConfig.from_env()
    try:
        result = answer(
            body.question,
            provider=build_provider(config),
            lang=body.lang,
            allow_remote=body.allow_remote,
            clinical=True,
            anomaly_demo=anomaly_demo_enabled(),
            context=AssistantContext(**body.context.model_dump()) if body.context else None,
        )
    except AssistantInputError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return result.to_dict()


@app.get("/api/assistant/status")
def assistant_status() -> dict[str, Any]:
    """Estado del proveedor opcional. Nunca incluye la clave."""
    config = AssistantConfig.from_env()
    return AssistantStatus(
        provider=config.provider,
        model=config.model if config.remote_enabled else None,
        remote_enabled=config.remote_enabled,
        send_results=False,
        notice=config.notice,
    ).to_dict()


# --- Explorador de datasets (T-030) -------------------------------------------------------------
# El navegador envía solo ids opacos (`ds_` + 16 hex) y nombres de columna que el backend contrasta
# con el esquema real; nunca rutas ni SQL. Detalle de la seguridad: src/hackcore/data/explorer.py.

DatasetId = Annotated[str, Path(pattern=r"^ds_[0-9a-f]{16}$")]
Encoding = Literal["utf-8", "latin-1", "utf-16"]


def _dataset_call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs).to_dict()
    except ConfigError as exc:
        # Sin rutas del equipo en la respuesta (el mensaje original incluye la carpeta configurada).
        missing = "no existe" in str(exc)
        detail = "HACK_DATA_ROOT no existe o no es una carpeta." if missing else str(exc)
        raise HTTPException(status_code=400, detail=detail) from exc
    except DatasetError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc


class RowFilterBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    column: str = Field(min_length=1, max_length=256)
    op: Literal["eq", "neq", "contains", "gt", "gte", "lt", "lte", "is_null", "not_null"]
    value: str | None = Field(default=None, max_length=500)


class RowsQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    offset: StrictInt = Field(default=0, ge=0, le=10_000_000)
    limit: StrictInt = Field(default=50, ge=1, le=200)
    search: str | None = Field(default=None, max_length=200)
    sort: str | None = Field(default=None, min_length=1, max_length=256)
    sort_dir: Literal["asc", "desc"] | None = None
    filters: list[RowFilterBody] = Field(default_factory=list, max_length=8)
    encoding: Encoding | None = None


@app.get("/api/datasets")
def datasets(mode: str | None = None) -> dict[str, Any]:
    return _dataset_call(pipeline.list_datasets, mode)


@app.get("/api/datasets/{dataset_id}")
def dataset_info(
    dataset_id: DatasetId, mode: str | None = None, encoding: Encoding | None = None
) -> dict[str, Any]:
    return _dataset_call(pipeline.dataset_info, dataset_id, mode, encoding)


@app.get("/api/datasets/{dataset_id}/profile")
def dataset_profile(
    dataset_id: DatasetId, mode: str | None = None, encoding: Encoding | None = None
) -> dict[str, Any]:
    return _dataset_call(pipeline.dataset_profile, dataset_id, mode, encoding)


@app.post("/api/datasets/{dataset_id}/rows")
def dataset_rows(dataset_id: DatasetId, body: RowsQuery, mode: str | None = None) -> dict[str, Any]:
    return _dataset_call(
        pipeline.dataset_rows,
        dataset_id,
        mode,
        offset=body.offset,
        limit=body.limit,
        search=body.search,
        sort=body.sort,
        sort_dir=body.sort_dir,
        filters=[RowFilter(f.column, f.op, f.value) for f in body.filters],
        encoding=body.encoding,
    )


# --- Nodos geográficos universales (T-031) ------------------------------------------------------
# Mismo catálogo, mismos ids opacos y mismos límites que el explorador; las columnas se contrastan
# con el esquema real en el backend.

ColumnName = Annotated[str, Field(min_length=1, max_length=256)]


class GeoNodesQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lat: ColumnName
    lng: ColumnName
    title: ColumnName | None = None
    id_column: ColumnName | None = None
    category: ColumnName | None = None
    status: ColumnName | None = None
    description: ColumnName | None = None
    properties: list[ColumnName] = Field(default_factory=list, max_length=20)
    search: str | None = Field(default=None, max_length=200)
    filters: list[RowFilterBody] = Field(default_factory=list, max_length=8)
    limit: StrictInt = Field(default=5_000, ge=1, le=10_000)
    encoding: Encoding | None = None


@app.get("/api/datasets/{dataset_id}/geo/suggest")
def dataset_geo_suggest(
    dataset_id: DatasetId, mode: str | None = None, encoding: Encoding | None = None
) -> dict[str, Any]:
    return _dataset_call(pipeline.geo_suggest, dataset_id, mode, encoding)


@app.post("/api/datasets/{dataset_id}/geo/nodes")
def dataset_geo_nodes(
    dataset_id: DatasetId, body: GeoNodesQuery, mode: str | None = None
) -> dict[str, Any]:
    return _dataset_call(
        pipeline.geo_nodes,
        dataset_id,
        mode,
        **{
            **body.model_dump(exclude={"filters"}),
            "filters": [RowFilter(f.column, f.op, f.value) for f in body.filters],
        },
    )


# --- Anomalías clínicas (VH-ANOM-02) ----------------------------------------------------------

_DemoLabel = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)]
_Reviewer = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
_DemoReason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
_AlertId = Annotated[str, Field(pattern=r"^sha256:[0-9a-f]{64}$")]


class _AnomalyQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    service: _DemoLabel | None = None
    prestation: _DemoLabel | None = None
    offset: int = Field(default=0, ge=0, le=100_000)
    limit: int = Field(default=50, ge=1, le=100)

    def matches(self, service: str | None, prestation: str | None) -> bool:
        return (
            self.service is None or _normalize_value(self.service) == _normalize_value(service)
        ) and (
            self.prestation is None
            or _normalize_value(self.prestation) == _normalize_value(prestation)
        )


class _AlertQuery(_AnomalyQuery):
    priority: ClinicalAnomalyPriority | None = None
    status: ClinicalAnomalyReviewStatus | None = None


class _CombinationQuery(_AnomalyQuery):
    evidence_sufficient: Literal["true", "false"] | None = None


class _ReviewQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    alert_id: _AlertId


class _ReviewBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    alert_id: _AlertId
    scope: Literal["alert_group"]
    status: ClinicalAnomalyReviewStatus
    reviewer: _Reviewer
    note: str | None = Field(default=None, max_length=500)


class _RuleBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    requester_service: _DemoLabel
    requested_prestation: _DemoLabel
    status: ClinicalAnomalyRuleStatus
    reviewer: _Reviewer
    reason: _DemoReason
    constraints: list[_DemoLabel] = Field(max_length=8)


@contextmanager
def _anomaly_store() -> Iterator[AnomalyReviewStore]:
    try:
        yield AnomalyReviewStore(os.environ.get("ANOMALY_REVIEW_STORE", ""))
    except UnknownDemoTarget as exc:
        raise HTTPException(status_code=404, detail="Recurso no disponible.") from exc
    except (OSError, ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=500, detail="Almacén de revisión no disponible.") from exc


@app.get(ANOMALY_PREFIX + "/status")
def clinical_anomaly_status() -> ClinicalAnomalyStatus:
    enabled = anomaly_demo_enabled()
    return ClinicalAnomalyStatus(enabled, "synthetic_demo" if enabled else "disabled", enabled)


@app.get(ANOMALY_PREFIX)
def clinical_anomalies(query: Annotated[_AlertQuery, Query()]) -> ClinicalAnomalyList:
    with _anomaly_store() as store:
        thresholds, summary, alerts = store.list_alerts()
    filtered = [
        alert
        for alert in alerts
        if query.matches(alert.requester_service, alert.requested_prestation)
        and (query.priority is None or query.priority == alert.priority)
        and (query.status is None or query.status == alert.review_status)
    ]
    return ClinicalAnomalyList(
        thresholds=thresholds,
        summary=summary,
        total=len(filtered),
        offset=query.offset,
        limit=query.limit,
        alerts=filtered[query.offset : query.offset + query.limit],
    )


@app.get(ANOMALY_PREFIX + "/combinations")
def clinical_combinations(
    query: Annotated[_CombinationQuery, Query()],
) -> ClinicalAnomalyCombinations:
    with _anomaly_store() as store:
        combinations = store.list_combinations()
    filtered = [
        c
        for c in combinations
        if query.matches(c.requester_service, c.requested_prestation)
        and (
            query.evidence_sufficient is None
            or c.evidence_sufficient == (query.evidence_sufficient == "true")
        )
    ]
    return ClinicalAnomalyCombinations(
        total=len(filtered),
        offset=query.offset,
        limit=query.limit,
        combinations=filtered[query.offset : query.offset + query.limit],
    )


@app.get(ANOMALY_PREFIX + "/reviews")
def clinical_anomaly_reviews(query: Annotated[_ReviewQuery, Query()]) -> ClinicalAnomalyReviews:
    with _anomaly_store() as store:
        return ClinicalAnomalyReviews(events=store.review_history(query.alert_id))


@app.post(ANOMALY_PREFIX + "/reviews")
def clinical_anomaly_review(body: _ReviewBody) -> ClinicalAnomalyReviewEvent:
    with _anomaly_store() as store:
        return store.review(ClinicalAnomalyReviewInput(**body.model_dump()))


@app.get(ANOMALY_PREFIX + "/rules")
def clinical_anomaly_rules() -> ClinicalAnomalyRules:
    with _anomaly_store() as store:
        return ClinicalAnomalyRules(rules=store.list_rules())


@app.post(ANOMALY_PREFIX + "/rules")
def clinical_anomaly_rule(body: _RuleBody) -> ClinicalAnomalyRule:
    with _anomaly_store() as store:
        return store.set_rule(ClinicalAnomalyRuleInput(**body.model_dump()))


# Frontend compilado servido por el mismo proceso (solo si lo pide el lanzador); la API nunca devuelve index.html.
_DIST = FilePath(__file__).resolve().parents[1] / "web" / "dist"

if os.environ.get("ONCOPATH_SERVE_WEB") == "1" and (_DIST / "index.html").is_file():

    @app.get("/{path:path}", include_in_schema=False)
    def frontend(path: str) -> FileResponse:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status_code=404, detail="No encontrado")
        target = (_DIST / path).resolve()
        if target.is_relative_to(_DIST) and target.is_file():
            return FileResponse(target)
        local = ("assets/", "models/", "nody/", "branding/")
        if path.startswith(local):
            raise HTTPException(status_code=404, detail="Recurso local no disponible")
        return FileResponse(_DIST / "index.html")
