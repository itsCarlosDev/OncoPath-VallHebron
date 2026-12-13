"""Aggregate CCR timing indicators on the shared processed DuckDB store."""

from __future__ import annotations

import json
import math
import os
from datetime import date
from pathlib import Path
from typing import Any

from hackcore.pathways.model import PathwayError, from_reference
from hackcore.pathways.sources import reference_graph
from hackcore.patient_journeys.hospitalization import read_indicator
from hackcore.patients.cohort import _GROUP_SQL
from hackcore.patients.journeys import PatientsError, _store
from hackcore.patients.staging import (
    MODALITIES,
    NON_PERFORMED,
    _normalized,
    filter_reason,
    selections,
)

MIN_CELL = 5
THRESHOLDS_ENV = "HACK_ONCOPATH_THRESHOLDS"

# All dated activities take part in the patient window. Destination filters run afterwards.
_EVENTS = """
WITH population AS (
    SELECT nhc FROM ({group_sql}) WHERE (? = 'all' OR grp = ?)
      AND (? OR nhc IN (SELECT unnest(?::VARCHAR[])))
), timeline AS (
    SELECT a.*,
           lag(description) OVER chron AS previous_label,
           lag(performed_at) OVER chron AS previous_at,
           lag(performed_has_time) OVER chron AS previous_has_time,
           row_number() OVER (
                PARTITION BY a.nhc, a.description
                ORDER BY performed_at, ordered_at NULLS LAST, seq
           ) > 1 AS repeated
    FROM act a JOIN population USING (nhc)
    WHERE performed_at IS NOT NULL
      AND NOT list_contains(?::VARCHAR[], coalesce(status, ''))
    WINDOW chron AS (PARTITION BY a.nhc ORDER BY performed_at, ordered_at NULLS LAST, seq)
), selected AS (
    SELECT * FROM timeline WHERE (CAST(? AS DATE) IS NULL OR performed_at::DATE >= ?)
          AND (CAST(? AS DATE) IS NULL OR performed_at::DATE <= ?)
          AND (? OR list_contains(?::VARCHAR[], coalesce(ingressat, '')))
          AND (? OR list_contains(?::VARCHAR[], coalesce(uci, '')))
), metrics AS (
    SELECT nhc, 'wait' AS metric, description AS label, NULL::VARCHAR AS previous,
           service, repeated, seq, epoch(performed_at - ordered_at) / 3600 AS hours,
           performed_has_time AND CAST(ordered_at AS TIME) <> TIME '00:00:00' AS precise
    FROM selected WHERE description IS NOT NULL
    UNION ALL
    SELECT nhc, 'gap', description, previous_label, service, repeated, seq,
           epoch(performed_at - previous_at) / 3600,
           performed_has_time AND previous_has_time
    FROM selected WHERE description IS NOT NULL AND previous_label IS NOT NULL
)
"""

_AGGREGATE = """
, measures AS (
    SELECT m.*, CASE WHEN precise AND hours >= 0 THEN hours END AS valid_hours,
           t.max_hours, t.authority
    FROM metrics m LEFT JOIN authorized_thresholds t
      ON m.metric = t.metric AND m.label = t.label
      AND m.previous IS NOT DISTINCT FROM t.previous
      AND m.service IS NOT DISTINCT FROM t.service
)
SELECT metric, label, previous, service, count(DISTINCT nhc) AS patients,
       count(*) AS observations, count(valid_hours) AS valid,
       count(DISTINCT nhc) FILTER (WHERE valid_hours IS NOT NULL) AS valid_patients,
       count(*) FILTER (WHERE hours < 0) AS negative,
       count(*) FILTER (WHERE hours IS NULL) AS missing,
       count(*) FILTER (WHERE hours >= 0 AND NOT coalesce(precise, false)) AS imprecise,
       quantile_cont(valid_hours, .25) AS q1, median(valid_hours) AS median,
       quantile_cont(valid_hours, .75) AS q3, quantile_cont(valid_hours, .90) AS p90,
       count(DISTINCT nhc) FILTER (WHERE repeated) AS repeat_patients,
       max(max_hours) AS threshold_hours, max(authority) AS threshold_authority,
       count(*) FILTER (WHERE valid_hours > max_hours) AS prolonged_observations,
       count(DISTINCT nhc) FILTER (WHERE valid_hours > max_hours) AS prolonged_patients,
       sum(valid_hours - max_hours) FILTER (WHERE valid_hours > max_hours) AS excess_hours
FROM measures GROUP BY metric, label, previous, service
"""


def _thresholds() -> list[tuple]:
    path = os.environ.get(THRESHOLDS_ENV)
    if not path:
        return []
    try:
        with Path(path).open(encoding="utf-8") as stream:
            items = json.loads(stream.read(200_001))
        if not isinstance(items, list) or len(items) > 1000:
            raise ValueError
        rows: dict[tuple, tuple] = {}
        for item in items:
            key = (item["metric"], item["label"], item.get("previous"), item.get("service"))
            hours, authority = item["max_hours"], item["authority"]
            metric, label, previous, service = key
            if (
                metric not in ("wait", "gap")
                or not isinstance(label, str)
                or not label.strip()
                or (metric == "gap") != bool(previous)
                or any(
                    value is not None and not isinstance(value, str)
                    for value in (previous, service)
                )
                or type(hours) not in (int, float)
                or not math.isfinite(hours)
                or hours < 0
                or not isinstance(authority, str)
                or not authority.strip()
                or key in rows
            ):
                raise ValueError
            rows[key] = (*key, hours, authority)
        return list(rows.values())
    except (OSError, KeyError, TypeError, ValueError) as exc:
        raise PatientsError(422, "Configuración local de umbrales no válida.") from exc


def _reference_edges(mode: str | None) -> set[tuple[str, str]] | None:
    try:
        reference = from_reference(reference_graph("reference", mode))
    except PathwayError:
        return None
    labels = {activity["id"]: activity["label"] for activity in reference["activities"]}
    if not labels or len(set(labels.values())) != len(labels):
        return None
    return {(labels[edge["source"]], labels[edge["target"]]) for edge in reference["transitions"]}


def analyze(
    mode: str | None = None,
    *,
    group: str = "all",
    modalities: tuple[str, ...] = (),
    staging: bool = False,
    until_june: bool = False,
    admission: str = "all",
    icu: str = "all",
    start: date | None = None,
    end: date | None = None,
    top: int = 20,
) -> dict[str, Any]:
    if (
        group not in ("all", "colon", "recte")
        or set(modalities) - set(MODALITIES)
        or any(value not in ("all", "yes", "no", "unknown") for value in (admission, icu))
        or (start and end and start > end)
        or not 1 <= top <= 100
    ):
        raise PatientsError(422, "Filtros de cuellos de botella no válidos.")
    store = _store(mode)
    staging_only = bool(staging or modalities or until_june)
    eligible = (
        [
            nhc
            for nhc, case in selections(store).items()
            if not filter_reason(case, until_june, modalities)
        ]
        if staging_only
        else []
    )
    thresholds = _thresholds()
    reference = _reference_edges(mode)
    with store.cursor() as cur:
        nonperformed = [
            raw
            for (raw,) in cur.execute("SELECT DISTINCT status FROM act").fetchall()
            if NON_PERFORMED.search(_normalized(raw))
        ]
        params: list[Any] = [
            group,
            group,
            not staging_only,
            eligible,
            nonperformed,
            start,
            start,
            end,
            end,
        ]
        for column, status in (("ingressat", admission), ("uci", icu)):
            values = (
                []
                if status == "all"
                else [
                    raw
                    for (raw,) in cur.execute(f"SELECT DISTINCT {column} FROM act").fetchall()
                    if read_indicator(raw) == status
                ]
            )
            values = [value or "" for value in values]
            # NULL participates in the unknown segment; a parameter controls inclusion.
            if status == "unknown":
                values.append("")
            params.extend([status == "all", values])
        sql = _EVENTS.format(group_sql=_GROUP_SQL)
        cur.execute("""
            CREATE TEMP TABLE authorized_thresholds (
                metric VARCHAR, label VARCHAR, previous VARCHAR, service VARCHAR,
                max_hours DOUBLE, authority VARCHAR
            )
        """)
        if thresholds:
            cur.executemany(
                "INSERT INTO authorized_thresholds VALUES (?, ?, ?, ?, ?, ?)", thresholds
            )
        result = cur.execute(sql + _AGGREGATE, params)
        keys = [column[0] for column in result.description]
        records = [dict(zip(keys, row, strict=True)) for row in result.fetchall()]
        cohort = cur.execute(
            sql + "SELECT count(*) AS activities, count(DISTINCT nhc) AS patients FROM selected",
            params,
        ).fetchone()
        undated = cur.execute(
            sql + "SELECT count(*) FROM act JOIN population USING (nhc) WHERE performed_at IS NULL",
            params,
        ).fetchone()[0]

    known_reference_labels = {label for edge in reference for label in edge} if reference else set()
    rankings: dict[str, list] = {}
    totals: dict[str, int] = {}
    min_cell = 1 if store.synthetic else MIN_CELL
    for metric in ("wait", "gap"):
        visible = []
        for row in records:
            if row["metric"] != metric or row["patients"] < min_cell:
                continue
            if 0 < row["valid_patients"] < min_cell:
                continue
            row["coverage"] = row["valid"] / row["observations"]
            row["iqr"] = row["q3"] - row["q1"] if row["q3"] is not None else None
            pair = (row["previous"], row["label"])
            row["reference_deviation"] = (
                pair not in reference
                if reference is not None and metric == "gap" and set(pair) <= known_reference_labels
                else None
            )
            if 0 < row["repeat_patients"] < min_cell:
                row["repeat_patients"] = None
            if row["threshold_hours"] is None or 0 < row["prolonged_patients"] < min_cell:
                for field in ("prolonged_patients", "prolonged_observations", "excess_hours"):
                    row[field] = None
            elif row["prolonged_observations"] == 0:
                row["excess_hours"] = 0.0
            visible.append(row)
        visible.sort(
            key=lambda row: (
                row["median"] is None,
                -(row["p90"] or 0),
                -row["patients"],
                row["label"],
                row["previous"] or "",
                row["service"] or "",
            )
        )
        totals[metric] = len(visible)
        rankings[metric] = visible[:top]
    return {
        "source": store.label,
        "synthetic": store.synthetic,
        "minimum_cell": min_cell,
        "cohort": {
            "activities": cohort[0] if cohort[1] >= min_cell else None,
            "patients": cohort[1] if cohort[1] >= min_cell else None,
            "undated_before_period_and_care_filters": undated if cohort[1] >= min_cell else None,
        },
        "rankings": rankings,
        "rows_available": totals,
        "reference_available": reference is not None,
        "authorized_thresholds": bool(thresholds),
        "method": {
            "wait": "Horas entre orden clínica y prestación realizada.",
            "gap": "Horas entre prestaciones consecutivas con fecha del mismo paciente.",
            "precision": "Se excluyen negativos, horas ausentes y órdenes a medianoche "
            "sin precisión confirmada. Una fecha inválida se contabiliza como ausente.",
            "segment": "Se excluyen estados explícitos de no realización. Filtros de periodo, "
            "ingreso y UCI se aplican a la prestación de destino. Ingreso y UCI "
            "son indicadores documentados en la prestación.",
            "ranking": "Orden por P90 de las observaciones válidas. Grupos sin medida al final.",
            "reference": "Comparación estructural por pares de etiquetas exactas y únicas.",
        },
    }
