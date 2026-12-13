"""HTTP adapter for the OncoPath pathway explorer."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query

from hackcore.oncopath import explore, macro_catalog
from hackcore.oncopath.bottlenecks import analyze
from hackcore.oncopath.clinical_summary import summary
from hackcore.oncopath.insights import report
from hackcore.patients.journeys import PatientsError

router = APIRouter(prefix="/api/oncopath", tags=["oncopath"])
Mode = Annotated[Literal["sample", "full"] | None, Query()]


def _call(fn, *args, **kwargs) -> Any:
    try:
        return fn(*args, **kwargs)
    except PatientsError as exc:
        raise HTTPException(exc.status, detail=exc.message) from exc


@router.get("/catalog")
def catalog() -> dict[str, Any]:
    return macro_catalog()


@router.get("/explore")
def pathway(
    mode: Mode = None,
    group: Literal["all", "colon", "recte"] = "all",
    level: Literal["type", "description"] = "type",
    path: Annotated[list[str] | None, Query(max_length=20)] = None,
    top: Annotated[int, Query(ge=1, le=50)] = 50,
    collapse: bool = True,
    cohort: Literal["all", "staging"] = "all",
    until_june: bool = False,
    modality: Annotated[list[str] | None, Query(max_length=16)] = None,
) -> dict[str, Any]:
    return _call(
        explore,
        mode,
        group=group,
        level=level,
        path=path,
        top=top,
        collapse=collapse,
        cohort=cohort,
        until_june=until_june,
        modalities=tuple(modality or ()),
    )


Care = Literal["all", "yes", "no", "unknown"]


@router.get("/bottlenecks")
def bottlenecks(
    mode: Mode = None,
    group: Literal["all", "colon", "recte"] = "all",
    modality: Annotated[list[str] | None, Query(max_length=16)] = None,
    staging: bool = False,
    until_june: bool = False,
    admission: Care = "all",
    icu: Care = "all",
    start: date | None = None,
    end: date | None = None,
    top: Annotated[int, Query(ge=1, le=100)] = 20,
) -> dict[str, Any]:
    return _call(
        analyze,
        mode,
        group=group,
        modalities=tuple(modality or ()),
        staging=staging,
        until_june=until_june,
        admission=admission,
        icu=icu,
        start=start,
        end=end,
        top=top,
    )


@router.get("/insights")
def insights(
    staging: bool = False,
    until_june: bool = False,
    modality: Annotated[list[str] | None, Query(max_length=16)] = None,
    start: date | None = None,
    end: date | None = None,
    mode: Mode = None,
    group: Literal["all", "colon", "recte"] = "all",
) -> dict[str, Any]:
    return _call(
        report,
        mode,
        start=start,
        end=end,
        group=group,
        staging=staging,
        until_june=until_june,
        modalities=tuple(modality or ()),
    )


@router.get("/clinical-summary")
def clinical_summary(
    mode: Mode = None,
    until_june: bool = False,
    modality: Annotated[list[str] | None, Query(max_length=16)] = None,
) -> dict[str, Any]:
    return _call(summary, mode, until_june=until_june, modalities=tuple(modality or ()))
