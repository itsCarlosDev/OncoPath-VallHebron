"""Comparación del recorrido de un paciente con la vía clínica de referencia.

Fachada sobre ``hackcore.patient_journeys`` (mismo lector, mismos eventos, mismo comparador):
no es un segundo motor. El grafo de referencia es local y opcional: en modo ``sample`` se usa el
fixture sintético; si no, ``HACK_REFERENCE_GRAPH`` (ruta absoluta a un .xml/PDF local).
"""

from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import Any

from hackcore import config
from hackcore.patient_journeys import (
    JourneyIndex,
    SchemaError,
    build_index,
    compare_journey,
    load_reference,
    read_prestacions,
)
from hackcore.patients.journeys import (
    NHC_RE,
    PatientsError,
    _file_key,
    resolve_source,
)

GRAPH_ENV = "HACK_REFERENCE_GRAPH"
SAMPLE_GRAPH = config.SAMPLE_DIR / "patient_journeys" / "reference_graph.xml"

_LOCK = threading.Lock()
_INDEXES: dict[str, tuple[tuple, JourneyIndex]] = {}
_GRAPHS: dict[str, tuple[tuple, dict[str, Any]]] = {}


def clear_cache() -> None:
    with _LOCK:
        _INDEXES.clear()
        _GRAPHS.clear()


def _graph_path(synthetic: bool) -> Path:
    if synthetic:
        return SAMPLE_GRAPH
    raw = (os.environ.get(GRAPH_ENV) or "").strip()
    path = Path(raw).expanduser() if raw else None
    if path is None or not path.is_absolute() or not path.is_file():
        raise PatientsError(404, f"No hay un grafo de referencia local configurado ({GRAPH_ENV}).")
    return path


def _cached(cache: dict, label: str, path: Path, build):
    key = _file_key(path)
    with _LOCK:
        hit = cache.get(label)
        if hit is not None and hit[0] == key:
            return hit[1]
    try:
        value = build(path)
    except SchemaError as exc:
        raise PatientsError(422, str(exc)) from exc
    except (OSError, ValueError, RuntimeError) as exc:
        raise PatientsError(422, "No se pudo leer el fichero o el grafo de referencia.") from exc
    with _LOCK:
        cache[label] = (key, value)
    return value


def _build(path: Path) -> JourneyIndex:
    # Misma fuente que el explorador y respetando QC_DECISION: lo excluido no entra.
    return build_index(read_prestacions(path), exclude_decisions=("exclude",))


def patient_comparison(
    nhc: str, mode: str | None = None, scenario: int | None = None
) -> dict[str, Any]:
    code = (nhc or "").strip().upper()
    if not NHC_RE.match(code):
        raise PatientsError(422, "Código de paciente no válido.")
    if scenario is not None and scenario not in (1, 2, 3, 4):
        raise PatientsError(422, "Escenario no válido.")
    source = resolve_source(mode)
    index = _cached(
        _INDEXES,
        source.label,
        source.path,
        lambda p: build_index(read_prestacions(p), exclude_decisions=("exclude",)),
    )
    graph = _cached(
        _GRAPHS, source.label, _graph_path(source.synthetic), lambda p: load_reference(p)
    )
    events = index.raw_events(code)
    if not events:
        raise PatientsError(404, "No hay ningún paciente con ese código.")
    return {
        "synthetic": source.synthetic,
        "source": source.label,
        "nhc": code,
        "comparison": compare_journey(graph, events, patient_key=code, scenario=scenario),
        "graph": _public_graph(graph),
        "timeline": [_timeline_item(e) for e in _ordered(events)],
    }


def _public_graph(graph: dict[str, Any]) -> dict[str, Any]:
    """Estructura mínima para dibujar la vía; sin geometría (la fase solo viene de las aristas)."""
    return {
        "scenarios": graph["scenarios"],
        "nodes": [
            {k: n.get(k) for k in ("id", "label", "role", "activity_type", "phase", "scenarios")}
            for n in graph["nodes"]
            if n["role"] not in ("decorative",)
        ],
        "edges": [
            {"id": e["id"], "source": e["source"], "target": e["target"], "label": e.get("label")}
            for e in graph["edges"]
        ],
    }


def _ordered(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    dated = [e for e in events if e["kind"] == "service" and e["_start"] is not None]
    return sorted(dated, key=lambda e: (e["_start"], e["event_id"]))


def _timeline_item(event: dict[str, Any]) -> dict[str, Any]:
    return {
        "event_id": event["event_id"],
        "time": event["time"]["value"],
        "label": event["label"],
        "category": event["category"],
        "decision": event["cleaning"].get("decision"),
    }
