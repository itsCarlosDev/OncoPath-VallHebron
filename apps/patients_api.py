"""Adaptador HTTP del explorador de pacientes y del recorrido asistencial (reto 1).

Fino a propósito: valida la entrada y delega en `hackcore.patients`. El navegador nunca envía
rutas ni SQL; los valores de filtro se pasan como parámetros a DuckDB.
"""

from __future__ import annotations

from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Path, Query

from hackcore.patients import (
    MAX_LIMIT,
    SORT_KEYS,
    PatientFilters,
    PatientsError,
    cohort_facets,
    list_patients,
    patient_comparison,
    patient_journey,
)
from hackcore.patients.cohort import cohort_pathways
from hackcore.patients.staging import staging_trace
from hackcore.patients.variants import frequent_variants

router = APIRouter(prefix="/api/patients", tags=["patients"])

Mode = Annotated[Literal["sample", "full"] | None, Query()]
Text = Annotated[str | None, Query(max_length=200)]
Modality = Literal["tc", "rm_rect", "rm_hep", "pet", "eco_endoanal", "cirugia", "qt", "rt", "stent"]
Modalities = Annotated[list[Modality] | None, Query(max_length=9)]


def _call(fn, *args, **kwargs) -> dict[str, Any]:
    try:
        return fn(*args, **kwargs)
    except PatientsError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc


@router.get("/facets")
def facets(mode: Mode = None) -> dict[str, Any]:
    """Totales de la cohorte y valores reales disponibles para los filtros."""
    return _call(cohort_facets, mode)


@router.get("")
def patients(
    mode: Mode = None,
    search: Annotated[str | None, Query(max_length=140)] = None,
    activity_type: Text = None,
    service: Text = None,
    diagnosis: Annotated[str | None, Query(max_length=12)] = None,
    date_from: date | None = None,
    date_to: date | None = None,
    min_activities: Annotated[int | None, Query(ge=1, le=100_000)] = None,
    sort: Annotated[str | None, Query(pattern="^(" + "|".join(SORT_KEYS) + ")$")] = None,
    sort_dir: Literal["asc", "desc"] = "asc",
    offset: Annotated[int, Query(ge=0, le=10_000_000)] = 0,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = 50,
) -> dict[str, Any]:
    filters = PatientFilters(
        search=search or None,
        activity_type=activity_type or None,
        service=service or None,
        diagnosis=diagnosis or None,
        date_from=date_from,
        date_to=date_to,
        min_activities=min_activities,
    )
    return _call(
        list_patients, filters, offset=offset, limit=limit, sort=sort, sort_dir=sort_dir, mode=mode
    )


@router.get("/variants")
def variants(
    mode: Mode = None,
    level: Literal["type", "description"] = "type",
    group: Literal["all", "colon", "recte"] = "all",
    top: Annotated[int, Query(ge=1, le=50)] = 10,
    collapse: bool = True,
    cohort: Literal["all", "staging"] = "all",
    until_june: bool = False,
    modality: Modalities = None,
) -> dict[str, Any]:
    """Variantes frecuentes (secuencias completas) con frecuencia, porcentaje, denominador y días.

    No es el recorrido medio. Usa la misma fuente que el explorador (vista procesada, sin las filas
    excluidas por `QC_DECISION`).
    """
    return _call(
        frequent_variants,
        mode,
        level=level,
        group=group,
        top=top,
        collapse=collapse,
        cohort=cohort,
        until_june=until_june,
        modalities=tuple(modality or ()),
    )


@router.get("/cohort/pathways")
def cohort(
    mode: Mode = None,
    cohort: Literal["all", "incident", "confirmed", "staging"] = "all",
    incident: bool = False,
    until_june: bool = False,
    modality: Modalities = None,
) -> dict[str, Any]:
    """Recorrido medio Colon (C18) frente a Recto (C19-C20) con la estadística de cada métrica.

    Usa la misma fuente que el explorador (incluida la vista procesada, sin las filas excluidas por
    `QC_DECISION`). `cohort=confirmed`: solo pacientes con primera visita, colonoscopia, algún TC y
    alguna prestación TENOINV / PROCED IQ / PRÒTESIS. `incident=true` equivale a `cohort=incident`.
    """
    return _call(
        cohort_pathways,
        cohort=cohort,
        mode=mode,
        incident=incident,
        until_june=until_june,
        modalities=tuple(modality or ()),
    )


@router.get("/{nhc}/staging")
def staging(
    nhc: Annotated[str, Path(pattern=r"^[0-9A-Fa-f]{1,128}$")],
    mode: Mode = None,
) -> dict[str, Any]:
    """Evidencia y ambigüedad de los hitos del paciente, con episodio y fila originales."""
    return _call(staging_trace, nhc, mode)


@router.get("/{nhc}")
def journey(
    nhc: Annotated[str, Path(pattern=r"^[0-9A-Fa-f]{1,128}$")], mode: Mode = None
) -> dict[str, Any]:
    """Recorrido cronológico de un paciente con el intervalo entre actividades consecutivas."""
    return _call(patient_journey, nhc, mode)


@router.get("/{nhc}/comparison")
def comparison(
    nhc: Annotated[str, Path(pattern=r"^[0-9A-Fa-f]{1,128}$")],
    mode: Mode = None,
    scenario: Annotated[int | None, Query(ge=1, le=4)] = None,
) -> dict[str, Any]:
    """Comparación conservadora con la vía de referencia; el escenario solo lo aporta la persona."""
    return _call(patient_comparison, nhc, mode, scenario)
