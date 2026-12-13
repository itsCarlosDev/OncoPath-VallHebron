"""Adaptador HTTP fino del editor de vías clínicas TO-BE (borradores, operaciones y versiones).

Toda la lógica vive en ``hackcore.pathways``. La referencia original y el AS-IS son de solo lectura.
Los borradores se guardan fuera de Git (``HACK_PATHWAYS_DIR``).
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Path, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator

from hackcore.pathways import (
    PathwayError,
    fingerprint,
    from_reference,
    linear_order,
    store,
    validate,
)
from hackcore.pathways.asis import observed_asis
from hackcore.pathways.explorer_page import configured_path
from hackcore.pathways.observed import observed_sequence, simulate
from hackcore.pathways.sources import SOURCES, reference_available, reference_graph

router = APIRouter(prefix="/api/pathways", tags=["pathways"])
DraftId = Annotated[str, Path(pattern=r"^d-[0-9a-f]{12}$")]
Source = Annotated[Literal["sample-linear", "reference"], Query()]
Mode = Annotated[Literal["sample", "full"] | None, Query()]
_STATUS = {
    "unknown_draft": 404,
    "unknown_version": 404,
    "store_unavailable": 404,
    "reference_unavailable": 404,
    "revision_conflict": 409,
}


def _call(fn, *args, **kwargs) -> Any:
    try:
        return fn(*args, **kwargs)
    except PathwayError as exc:
        raise HTTPException(
            status_code=_STATUS.get(exc.code, 422), detail={"code": exc.code, "ids": exc.ids}
        ) from exc


def _view(d: dict[str, Any], notes: list[str] | None = None) -> dict[str, Any]:
    return {
        "draft": store.summary(d),
        "base": d["base"]["proposal"],
        "working": d["working"],
        "validation": validate(d["working"]),
        "order": linear_order(d["working"]),
        "versions": [
            {k: v[k] for k in ("version", "saved_utc", "note", "fingerprint")}
            for v in d["versions"]
        ],
        "notes": notes or [],
    }


class _Create(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: Literal["sample-linear", "reference"] = "sample-linear"
    name: Annotated[str, Field(max_length=80)] = ""
    mode: Literal["sample", "full"] | None = None


class _Operation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operation: dict[str, Any]
    expected_revision: Annotated[int, Field(ge=0)]

    @field_validator("operation")
    @classmethod
    def _small(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(str(value)) > 20_000:
            raise ValueError("operación demasiado grande")
        return value


class _Observed(BaseModel):
    model_config = ConfigDict(extra="forbid")
    steps: Annotated[
        list[Annotated[str, Field(min_length=1, max_length=80)]],
        Field(min_length=1, max_length=200),
    ]
    source: Annotated[str, Field(min_length=1, max_length=200)]


class _Save(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: Annotated[str, Field(max_length=300)] = ""
    expected_revision: Annotated[int, Field(ge=0)]


class _Restore(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Annotated[int, Field(ge=1, le=1000)]
    expected_revision: Annotated[int, Field(ge=0)]


@router.get("/status")
def status() -> dict[str, Any]:
    """Dos capacidades independientes: guardar borradores y leer la referencia local."""
    return {
        "configured": store.configured(),
        "sources": list(SOURCES),
        "reference_available": reference_available(),
        "explorer_configured": configured_path() is not None,
    }


@router.get("/reference")
def reference(source: Source = "sample-linear", mode: Mode = None) -> dict[str, Any]:
    """Referencia original (solo lectura) en forma de propuesta v2, con su huella."""
    proposal = from_reference(_call(reference_graph, source, mode), name=source)
    return {"source": source, "proposal": proposal, "fingerprint": fingerprint(proposal)}


@router.get("/asis")
def asis(source: Source = "reference", mode: Mode = None) -> dict[str, Any]:
    """AS-IS observado (solo lectura) sobre la fuente común; recuentos < 5 suprimidos."""
    graph = _call(reference_graph, source, mode)
    try:
        return observed_asis(graph, mode)
    except Exception as exc:  # fuente sin datos o ilegible: no se inventa nada
        raise HTTPException(
            status_code=404, detail={"code": "asis_unavailable", "ids": []}
        ) from exc


@router.post("/compare-observed")
def compare_observed(
    body: _Observed, source: Source = "reference", mode: Mode = None
) -> dict[str, Any]:
    proposal = from_reference(_call(reference_graph, source, mode), name=source)
    labels = {node["id"]: node["label"] for node in proposal["activities"]}
    observed = set(body.steps)
    reference_labels = set(labels.values())
    reference_edges = {
        (labels[edge["source"]], labels[edge["target"]])
        for edge in proposal["transitions"]
    }
    return {
        "reference": proposal,
        "matched": sorted(observed & reference_labels),
        "observed_only": sorted(observed - reference_labels),
        "reference_only": sorted(reference_labels - observed),
        "observed_transitions": [
            {"from": a, "to": b, "in_reference": (a, b) in reference_edges}
            for a, b in zip(body.steps, body.steps[1:], strict=False)
        ],
        "method": (
            "Coincidencia por etiqueta exacta. Cada transición se comprueba en el orden observado. "
            "Una coincidencia de aristas no acredita un recorrido completo ni adhesión clínica."
        ),
    }


@router.post("/drafts", status_code=201)
def create_draft(body: _Create) -> dict[str, Any]:
    proposal = from_reference(_call(reference_graph, body.source, body.mode), name=body.source)
    return _view(_call(store.create_draft, proposal, body.name or f"Borrador · {body.source}"))


@router.get("/drafts")
def drafts() -> list[dict[str, Any]]:
    return _call(store.list_drafts)


@router.post("/drafts/from-observed", status_code=201)
def create_observed_draft(body: _Observed) -> dict[str, Any]:
    proposal = _call(observed_sequence, body.steps, body.source)
    return _view(_call(store.create_draft, proposal, "Vía observada · OncoPath"))


@router.get("/drafts/{draft_id}")
def draft(draft_id: DraftId) -> dict[str, Any]:
    return _view(_call(store.load_draft, draft_id))


@router.get("/drafts/{draft_id}/simulation")
def simulation(draft_id: DraftId) -> dict[str, Any]:
    data = _call(store.load_draft, draft_id)
    return {
        "revision": data["revision"],
        "baseline": simulate(data["base"]["proposal"]),
        "proposal": simulate(data["working"]),
        "assumptions": (
            "Los inicios ocurren en el día 0. Cada prestación espera todas sus dependencias. "
            "Solo se usan intervalos planificados. No se modelan recursos ni duraciones propias."
        ),
    }


@router.post("/drafts/{draft_id}/operations")
def operation(draft_id: DraftId, body: _Operation) -> dict[str, Any]:
    d, notes = _call(store.apply, draft_id, body.operation, body.expected_revision)
    return _view(d, notes)


@router.post("/drafts/{draft_id}/versions", status_code=201)
def save_version(draft_id: DraftId, body: _Save) -> dict[str, Any]:
    version = _call(store.save_version, draft_id, body.note, body.expected_revision)
    return {k: version[k] for k in ("version", "saved_utc", "note", "fingerprint")}


@router.get("/drafts/{draft_id}/versions/{number}")
def get_version(draft_id: DraftId, number: Annotated[int, Path(ge=1, le=1000)]) -> dict[str, Any]:
    return _call(store.get_version, draft_id, number)


@router.post("/drafts/{draft_id}/restore")
def restore(draft_id: DraftId, body: _Restore) -> dict[str, Any]:
    return _view(_call(store.restore_version, draft_id, body.version, body.expected_revision))
