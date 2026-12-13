"""AS-IS observado, de solo lectura, sobre la vía de referencia y la fuente común de datos.

Reutiliza el motor de recorridos y el comparador (no hay otro modelo): para cada actividad de la
referencia cuenta cuántos pacientes tienen una prestación observada que le corresponde. Los
recuentos por debajo de ``MIN_CELL`` se suprimen. No escribe nada ni toca los registros.
"""

from __future__ import annotations

from typing import Any

from hackcore.patient_journeys import compare_journey
from hackcore.patients import comparison as cmp
from hackcore.patients.journeys import resolve_source

MIN_CELL = 5


def observed_asis(graph: dict[str, Any], mode: str | None = None) -> dict[str, Any]:
    source = resolve_source(mode)
    index = cmp._cached(cmp._INDEXES, source.label, source.path, cmp._build)
    observed: dict[str, int] = {}
    compared = 0
    keys = index.patient_keys()
    for key in keys:
        result = compare_journey(graph, index.raw_events(key), patient_key=key)
        if result["comparison_status"] != "compared":
            continue
        compared += 1
        for activity in result["activities"]:
            if activity["status"] == "observed_activity":
                observed[activity["node_id"]] = observed.get(activity["node_id"], 0) + 1

    def cell(n: int) -> int | None:
        return n if n >= MIN_CELL else None

    return {
        "schema": "asis-observed.v1",
        "synthetic": source.synthetic,
        "source": source.label,
        "patients_total": len(keys),
        "patients_compared": compared,
        "min_cell": MIN_CELL,
        "nodes": [
            {
                "node_id": n["id"],
                "label": n.get("label"),
                "patients_observed": cell(observed.get(n["id"], 0)),
            }
            for n in graph["nodes"]
            if n["role"] == "activity"
        ],
        "note": "Observado, solo lectura. Sin recuento (null) = menos de "
        f"{MIN_CELL} pacientes o sin correspondencia; no implica ausencia clínica.",
    }
