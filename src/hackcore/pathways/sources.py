"""Orígenes de la vía de referencia: grafo sintético lineal, o el grafo local de referencia."""

from __future__ import annotations

from typing import Any

from hackcore.pathways.model import PathwayError
from hackcore.pathways.sample import sample_reference

SOURCES = ("sample-linear", "reference")


def reference_available(mode: str | None = None) -> bool:
    """¿Se puede leer ahora la vía de referencia local? No dice nada del almacén de borradores."""
    try:
        reference_graph("reference", mode)
    except Exception:  # sonda: cualquier fallo es «no disponible» y no bloquea el editor
        return False
    return True


def reference_graph(source: str, mode: str | None = None) -> dict[str, Any]:
    """``reference-graph.v1`` de solo lectura; ``reference`` es el grafo del comparador."""
    if source == "sample-linear":
        return sample_reference()
    if source != "reference":
        raise PathwayError("invalid_operation")
    from hackcore.patient_journeys import load_reference
    from hackcore.patients import comparison as cmp
    from hackcore.patients.journeys import PatientsError, resolve_source

    try:
        path = cmp._graph_path(resolve_source(mode).synthetic)
        return cmp._cached(cmp._GRAPHS, "pathways", path, load_reference)
    except (PatientsError, SyntaxError, KeyError) as exc:  # SyntaxError: XML mal formado
        raise PathwayError("reference_unavailable") from exc
