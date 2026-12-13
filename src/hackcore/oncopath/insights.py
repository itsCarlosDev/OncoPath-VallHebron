"""Operational findings from the existing OncoPath DuckDB timing observations."""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from itertools import groupby
from typing import Any

from hackcore.patients.journeys import PatientsError
from hackcore.patients.stats import describe

MIN_PATIENTS = 20
Key = tuple[str, str, str | None, str | None]


@dataclass(frozen=True)
class Observation:
    patient: str
    key: Key
    segment: str
    hours: float | None
    repeated: bool = False
    pre_treatment: bool = False
    exclusion: str | None = None
    phase: str | None = None


def _summary(rows: list[Observation]) -> dict[str, Any]:
    values = sorted(row.hours for row in rows if row.hours is not None)
    d = describe(values)
    # Linear interpolation (same convention as quartiles).
    rank = (len(values) - 1) * 0.9
    i = int(rank)
    p90 = (
        values[i] + (values[min(i + 1, len(values) - 1)] - values[i]) * (rank - i)
        if values
        else None
    )
    return {
        "patients": len({row.patient for row in rows}),
        "valid_patients": len({row.patient for row in rows if row.hours is not None}),
        "observations": len(rows),
        "valid": len(values),
        "excluded": len(rows) - len(values),
        "excluded_by_reason": dict(Counter(row.exclusion for row in rows if row.exclusion)),
        "coverage": len(values) / len(rows) if rows else None,
        "median": d["median"],
        "iqr": d["q3"] - d["q1"] if values else None,
        "p90": p90,
    }


def _patient_medians(rows: list[Observation]) -> dict[str, float]:
    groups: dict[str, list[float]] = defaultdict(list)
    for row in rows:
        if row.hours is not None:
            groups[row.patient].append(row.hours)
    return {patient: describe(values)["median"] for patient, values in groups.items()}


def _group(rows: list[Observation]) -> dict[str, list[Observation]]:
    groups = defaultdict(list)
    for row in rows:
        groups[row.segment].append(row)
    return dict(groups)


def _historical(current: list[Observation], history: list[Observation]) -> dict | None:
    """Compare matched recorded diagnosis strata, excluding shared patients from history."""
    current_patients = {row.patient for row in current}
    past = _group([row for row in history if row.patient not in current_patients])
    now = _group(current)
    comparisons = []
    for segment, rows in now.items():
        if segment not in ("colon", "recte"):
            return None
        a = _patient_medians(rows)
        b = _patient_medians(past.get(segment, []))
        if min(len(a), len(b)) < MIN_PATIENTS:
            return None
        baseline = describe(list(b.values()))["median"]
        gap = describe(list(a.values()))["median"] - baseline
        comparisons.append((segment, rows, baseline, gap, len(b)))
    if not comparisons:
        return None
    affected = set()
    excess = 0.0
    for _, rows, baseline, _, _ in comparisons:
        for row in rows:
            if row.hours is not None and row.hours > baseline:
                affected.add(row.patient)
                excess += row.hours - baseline
    return {
        "segments": [
            {
                "segment": segment,
                "historical_median": baseline,
                "change_in_patient_median": gap,
                "historical_valid_patients": count,
            }
            for segment, _, baseline, gap, count in comparisons
        ],
        "patients_affected": len(affected) if len(affected) >= MIN_PATIENTS else None,
        "excess_hours": excess if len(affected) >= MIN_PATIENTS else None,
        "consistent_increase": all(gap > 0 for _, _, _, gap, _ in comparisons),
    }


def _finding(kind: str, rows: list[Observation], affected: int, **extra: Any) -> dict:
    phase_patients: dict[str, set[str]] = defaultdict(set)
    for row in rows:
        if row.phase and row.hours is not None:
            phase_patients[row.phase].add(row.patient)
    return {
        "kind": kind,
        "observed_phases": [
            {"phase": phase, "patients": len(patients)}
            for phase, patients in sorted(phase_patients.items())
            if len(patients) >= MIN_PATIENTS
        ],
        **_summary(rows),
        "affected": affected,
        "historical": None,
        "excess_hours": None,
        "associated_segments": [],
        **extra,
    }


def _detect(key: Key, rows: list[Observation], history: list[Observation]) -> list[dict]:
    summary = _summary(rows)
    if summary["valid_patients"] < MIN_PATIENTS or summary["coverage"] < 0.5:
        return []
    patient = _patient_medians(rows)
    typical_hours = describe(list(patient.values()))["median"]
    total = sum(row.hours for row in rows if row.hours is not None)
    findings = []
    matched = _historical(rows, history)
    if typical_hours > 0:
        findings.append(
            _finding(
                "load",
                rows,
                sum(h > 0 for h in patient.values()),
                observed_hours=total,
                historical=matched,
                historically_observed=bool(
                    matched and all(part["historical_median"] > 0 for part in matched["segments"])
                ),
            )
        )
    if (
        matched
        and matched["consistent_increase"]
        and (matched["patients_affected"] or 0) >= MIN_PATIENTS
    ):
        findings.append(
            _finding(
                "deterioration",
                rows,
                matched["patients_affected"],
                historical=matched,
                excess_hours=matched["excess_hours"],
            )
        )
    before = [row for row in rows if row.pre_treatment and row.hours is not None]
    before_patients = len({row.patient for row in before})
    if key[0] == "wait" and before_patients >= MIN_PATIENTS:
        findings.append(
            _finding(
                "pre_treatment",
                rows,
                before_patients,
                observed_hours=sum(row.hours for row in before),
                minimum_share_of_observed_hours=sum(row.hours for row in before) / total
                if total
                else None,
            )
        )
    segments = _group(rows)
    colon, recte = [_patient_medians(segments.get(s, [])) for s in ("colon", "recte")]
    if min(len(colon), len(recte)) >= MIN_PATIENTS:
        a, b = (describe(list(records.values()))["median"] for records in (colon, recte))
        if a != b:
            findings.append(
                _finding(
                    "association",
                    rows,
                    len(colon if a > b else recte),
                    associated_segments=[
                        {"segment": "colon", "median": a, "patients": len(colon)},
                        {"segment": "recte", "median": b, "patients": len(recte)},
                    ],
                )
            )
    repeated = len({row.patient for row in rows if row.repeated and row.hours is not None})
    if repeated >= MIN_PATIENTS or (summary["iqr"] or 0) > 0:
        findings.append(
            _finding("pattern", rows, repeated or len(patient), repeated_patients=repeated)
        )
    return findings


def _key_dict(key: Key) -> dict[str, str | None]:
    metric, label, previous, service = key
    return {"metric": metric, "label": label, "previous": previous, "service": service}


def detect(current: list[Observation], history: list[Observation], top: int = 4) -> dict:
    previous = {
        key: list(rows)
        for key, rows in groupby(sorted(history, key=_sort_key), key=lambda row: row.key)
    }
    results = []
    sensitivity_scores = {}
    for key, group in groupby(sorted(current, key=_sort_key), key=lambda row: row.key):
        rows = list(group)
        medians = _patient_medians(rows)
        if len(medians) < MIN_PATIENTS:
            continue
        contribution: dict[str, float] = defaultdict(float)
        for row in rows:
            if row.hours is not None:
                contribution[row.patient] += row.hours
        dominant = max(medians, key=lambda p: (contribution[p], p))
        reduced = [row for row in rows if row.patient != dominant]
        reduced_medians = list(_patient_medians(reduced).values())
        reduced_typical = describe(reduced_medians)["median"] or 0
        sensitivity = {
            f["kind"]: f["affected"] * reduced_typical * f["coverage"]
            for f in _detect(key, reduced, previous.get(key, []))
        }
        sensitivity_scores[key] = max(sensitivity.values(), default=0)
        typical = describe(list(medians.values()))["median"]
        for item in _detect(key, rows, previous.get(key, [])):
            stable = item["kind"] in sensitivity
            results.append(
                {
                    **_key_dict(key),
                    **item,
                    "stable_without_highest_patient": stable,
                    # Typical patient burden tempers the effect of extreme individual observations.
                    "priority": item["affected"]
                    * typical
                    * item["coverage"]
                    * (1.0 if stable else 0.5),
                }
            )
    order = {"deterioration": 0, "pre_treatment": 1, "association": 2, "pattern": 3, "load": 4}
    results.sort(key=lambda row: (-row["priority"], row["label"], order[row["kind"]]))
    # The panel highlights at most one finding for the same observed indicator and activity.
    unique = {}
    for row in results:
        key = tuple(row[k] for k in ("metric", "label", "previous", "service"))
        if key not in unique:
            unique[key] = {**row, "other_findings": []}
        else:
            unique[key]["other_findings"].append(
                {
                    field: row[field]
                    for field in (
                        "kind",
                        "affected",
                        "historical",
                        "excess_hours",
                        "associated_segments",
                        "stable_without_highest_patient",
                    )
                }
            )
    sensitivity_top = {
        key
        for key, value in sorted(
            sensitivity_scores.items(),
            key=lambda item: (-item[1], tuple(part or "" for part in item[0])),
        )[:top]
        if value > 0
    }
    for key, row in list(unique.items())[:top]:
        row["remains_in_top_after_sensitivity"] = key in sensitivity_top
    return {"findings": list(unique.values())[:top], "findings_evaluated": len(results)}


def _sort_key(row: Observation) -> tuple[str, ...]:
    return tuple(part or "" for part in row.key)


def report(
    mode: str | None = None,
    *,
    start: date | None = None,
    end: date | None = None,
    group: str = "all",
    top: int = 4,
    staging: bool = False,
    until_june: bool = False,
    modalities: tuple[str, ...] = (),
) -> dict:
    if (
        ((start is None) != (end is None) or (start and end and start > end))
        or not 1 <= top <= 4
        or group not in ("all", "colon", "recte")
    ):
        raise PatientsError(422, "Periodo o cohorte de hallazgos no válido.")
    try:
        from hackcore.oncopath.insights_source import (
            latest_activity,
            load_periods,
            valid_modalities,
        )
    except ModuleNotFoundError as exc:
        if exc.name not in (
            "hackcore.oncopath.bottlenecks",
            "hackcore.patients.staging",
            "hackcore.patient_journeys.hospitalization",
        ):
            raise
        raise PatientsError(
            503, "Pendiente integrar el motor clínico de cuellos de botella."
        ) from exc
    if not valid_modalities(modalities):
        raise PatientsError(422, "Modalidad de estadiaje no válida.")
    if end is None:
        end = latest_activity(mode) or date.today()
        start = end - timedelta(days=89)
    assert start is not None
    try:
        history_end = start - timedelta(days=1)
        history_start = start - (end - start + timedelta(days=1))
    except OverflowError as exc:
        raise PatientsError(422, "No se puede construir el periodo histórico solicitado.") from exc
    source, current, history, quality = load_periods(
        mode,
        group,
        start,
        end,
        history_start,
        history_end,
        staging=staging,
        until_june=until_june,
        modalities=modalities,
    )
    return {
        **detect(current, history, top),
        "source": source,
        "filters": {
            "group": group,
            "staging": bool(staging or until_june or modalities),
            "until_june": until_june,
            "modalities": sorted(set(modalities)),
        },
        "quality": quality,
        "window": [start.isoformat(), end.isoformat()],
        "historical_window": [history_start.isoformat(), history_end.isoformat()],
        "minimum_valid_patients": MIN_PATIENTS,
        "method": {
            "history": "Ventana anterior de igual duración, sin pacientes compartidos "
            "en cada grupo. Comparación por localización; sin ajuste por otros factores.",
            "priority": "Alcance por mediana y cobertura. Se reduce si el detector deja de "
            "activarse al quitar al paciente de mayor carga acumulada.",
            "limits": "La carga observada y el exceso histórico no son ahorros. "
            "Los indicadores pueden solaparse y no se suman. Las asociaciones no "
            "prueban causas. Revisar contexto clínico y calidad con el servicio.",
        },
    }
