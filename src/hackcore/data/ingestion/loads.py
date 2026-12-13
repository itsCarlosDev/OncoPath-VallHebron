"""Previsualización de versiones CSV sin inferir identidad a partir de fechas o etiquetas."""

from __future__ import annotations

import csv
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from hackcore.patient_journeys.adapters import GROUPING_COLUMNS

from .rules import QC_COLUMNS, SOURCE_COLUMN, IngestionError, csv_columns, read_rows

MODES = ("replace", "append", "correct")
REQUIRED = ("NHC", "EPISODI", "DATA_HORA_PRESTACIO", "TIPUS_PRESTACIO", "DESCR_PRESTACIO")
GENERATED = {*QC_COLUMNS, SOURCE_COLUMN}


def columns(path: Path) -> list[str]:
    with path.open(encoding="utf-8-sig", newline="") as fh:
        return csv_columns(csv.reader(fh, delimiter=";", strict=True))


def identity(row: dict[str, str], grouped: bool) -> tuple[str, ...] | None:
    number = row.get("NUM_PRESTACIO", "").strip()
    if not number:
        return None
    if not grouped:
        return (number,)
    members = {part.strip() for part in row.get("NUM_PRESTACIO_UNIFICADAS", "").split("|")}
    members.discard("")
    members.add(number)
    return tuple(sorted(members))


def plan(incoming: Path, base: Path | None, mode: str) -> tuple[dict[str, Any], set[int], set[int]]:
    names = set(columns(incoming))
    if GENERATED & names:
        raise IngestionError(
            "Sube el CSV original, sin las columnas QC generadas por el importador."
        )
    if names & GROUPING_COLUMNS and not GROUPING_COLUMNS <= names:
        raise IngestionError("La carga agrupada debe incluir N_REGISTROS y DURACION_MIN.")
    grouped = GROUPING_COLUMNS <= names
    required = REQUIRED if grouped else (*REQUIRED, "NUM_PRESTACIO")
    fields = sorted(names)
    base_names = set(columns(base)) - GENERATED if base else set()
    compatible = base is not None and base_names == names
    errors = []
    if mode != "replace" and not compatible:
        errors.append(
            "Para complementar o corregir se requiere una fuente activa con las mismas columnas. "
            "Las cargas crudas y agrupadas requieren reemplazo."
        )

    originals = defaultdict(list)
    members_at: dict[str, set[int]] = defaultdict(set)
    existing = 0
    if base:
        for number, row in read_rows(base, REQUIRED, strict=True):
            existing += 1
            key = identity(row, grouped)
            if compatible and key is not None:
                originals[key].append((number, tuple(row[field] for field in fields)))
                if grouped:
                    for member in key:
                        members_at[member].add(number)

    overlaps = Counter()
    incoming_ids = Counter()
    incoming_values: dict[tuple[str, ...], tuple[str, ...]] = {}
    incoming_members: dict[str, tuple[str, ...]] = {}
    selected, removed = set(), set()
    details = []
    counts = Counter(new=0, overlaps=0, conflicts=0, internal_conflicts=0, unidentified=0)
    for number, row in read_rows(incoming, required, strict=True):
        key = identity(row, grouped)
        if key is None:
            counts["unidentified"] += 1
        else:
            incoming_ids[key] += 1
        values = tuple(row[field] for field in fields)
        if key is not None:
            if incoming_values.setdefault(key, values) != values:
                counts["internal_conflicts"] += 1
            elif grouped and any(incoming_members.get(member, key) != key for member in key):
                counts["internal_conflicts"] += 1
            if grouped:
                for member in key:
                    incoming_members.setdefault(member, key)
        prior = originals.get(key, [])
        if grouped and key is not None:
            shared = set().union(*(members_at.get(member, ()) for member in key))
            partial = shared.difference(old_number for old_number, _ in prior)
            if partial:
                counts["conflicts"] += 1
                if len(details) < 30:
                    details.append(
                        {
                            "row": number,
                            "active_rows": len(shared),
                            "changed_columns": ["NUM_PRESTACIO_UNIFICADAS"],
                        }
                    )
                if mode == "correct":
                    errors.append("Hay grupos que comparten solo parte de sus prestaciones.")
                selected.add(number)
                continue
        exact = sum(values == old for _, old in prior)
        if exact:
            if overlaps[(key, values)] < exact:
                counts["overlaps"] += 1
                overlaps[(key, values)] += 1
                if mode != "replace":
                    continue
            else:
                # Matching occurrences already exist. Any additional occurrence is retained.
                counts["new"] += 1
        elif prior:
            counts["conflicts"] += 1
            if len(details) < 30:
                changed = [
                    field
                    for index, field in enumerate(fields)
                    if any(values[index] != old[index] for _, old in prior)
                ]
                details.append(
                    {"row": number, "active_rows": len(prior), "changed_columns": changed}
                )
            if mode == "correct" and len(prior) == 1 and incoming_ids[key] == 1:
                removed.add(prior[0][0])
            elif mode == "correct":
                errors.append("Hay correcciones con más de una coincidencia.")
        else:
            counts["new"] += 1
        selected.add(number)

    if mode == "append" and counts["conflicts"]:
        errors.append("Revisa los conflictos mediante el modo de corrección.")
    if mode != "replace" and counts["internal_conflicts"]:
        errors.append("El CSV contiene identificadores con valores o agrupaciones incompatibles.")
    if mode == "correct" and (
        counts["new"]
        or counts["conflicts"] != len(removed)
        or any(incoming_ids[key] > 1 for key in originals)
    ):
        errors.append(
            "La corrección requiere una correspondencia inequívoca y solo filas existentes."
        )
    if not selected and mode != "replace":
        errors.append("La carga no aporta filas nuevas ni correcciones.")
    if not selected and mode == "replace":
        errors.append("El CSV no contiene registros.")
    preview = {
        **counts,
        "grouped": grouped,
        "previous_rows": existing,
        "result_rows": len(selected)
        if mode == "replace"
        else existing - len(removed) + len(selected),
        "errors": list(dict.fromkeys(errors)),
        "conflict_rows": details,
    }
    return preview, selected, removed
