"""Adaptador HTTP fino de la administración de datos (importación, reglas por color y cargas).

Solo local: exige ``HACK_INGESTION_DIR``. Cuerpos binarios acotados; sin multipart. Toda la lógica
está en ``hackcore.data.ingestion.service``. Las respuestas solo llevan agregados y etiquetas de
prestación, nunca identificadores de paciente.
"""

from __future__ import annotations

import csv
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from hackcore.data.ingestion import IngestionError
from hackcore.data.ingestion import service as svc

router = APIRouter(prefix="/api/admin/ingestion", tags=["data-admin"])
Sha = Annotated[str, Path(pattern=r"^[0-9a-f]{16,64}$")]


def _call(fn, *args, **kwargs) -> Any:
    try:
        return fn(*args, **kwargs)
    except svc.IngestionUnavailable as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except csv.Error as exc:
        raise HTTPException(status_code=422, detail="CSV no válido.") from exc
    except (IngestionError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


async def _body(request: Request) -> bytes:
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > svc.MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Fichero demasiado grande.")
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > svc.MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Fichero demasiado grande.")
    return bytes(data)


class _Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: Annotated[str, Field(min_length=2, max_length=2000)]
    decision: Literal["keep", "exclude", "review"]


class _Note(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: Annotated[str, Field(max_length=300)] = ""


class _Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    preview_token: Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]


@router.get("/status")
def status() -> dict[str, Any]:
    try:
        svc.work_dir()
    except svc.IngestionUnavailable:
        return {"configured": False, "imports": [], "rules": None}
    return {
        "configured": True,
        "imports": _call(svc.list_imports),
        "rules": _call(svc.rules_overview, None, 1)["latest"],
        "active_view": svc.active_view() is not None,
    }


@router.post("/excel")
async def upload_excel(
    request: Request,
    name: Annotated[str, Query(max_length=200)] = "decisiones.xlsx",
    sheet: Annotated[str | None, Query(max_length=100)] = None,
) -> dict[str, Any]:
    return _call(svc.stage_excel, await _body(request), name, sheet)


@router.get("/excel/{sha}")
def excel_preview(
    sha: Sha,
    search: Annotated[str | None, Query(max_length=100)] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
) -> dict[str, Any]:
    return _call(svc.preview, sha, search, limit)


@router.put("/excel/{sha}/decision")
def edit_decision(sha: Sha, body: _Decision) -> dict[str, Any]:
    return _call(svc.set_decision, sha, body.key, body.decision)


@router.post("/excel/{sha}/confirm")
def confirm_excel(sha: Sha, body: _Note) -> dict[str, Any]:
    return _call(svc.confirm_excel, sha, body.note)


@router.get("/rules")
def rules(
    search: Annotated[str | None, Query(max_length=100)] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
) -> dict[str, Any]:
    return _call(svc.rules_overview, search, limit)


@router.post("/csv")
async def upload_csv(
    request: Request,
    name: Annotated[str, Query(max_length=200)] = "prestaciones.csv",
    mode: Literal["replace", "append", "correct"] = "replace",
) -> dict[str, Any]:
    return await run_in_threadpool(_call, svc.stage_csv, await _body(request), name, mode)


@router.get("/imports")
def imports() -> list[dict[str, Any]]:
    return _call(svc.list_imports)


@router.post("/imports/{import_id}/restage")
def restage(import_id: Sha) -> dict[str, Any]:
    return _call(svc.restage, import_id)


@router.post("/imports/{import_id}/confirm")
def confirm_csv(import_id: Sha, body: _Confirmation) -> dict[str, Any]:
    return _call(svc.confirm_csv, import_id, body.preview_token)
