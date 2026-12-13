"""Vía de referencia SINTÉTICA mínima (Visita -> Prueba -> Resultado) para demos y tests."""

from __future__ import annotations

from typing import Any


def sample_reference() -> dict[str, Any]:
    """``reference-graph.v1`` sintético y lineal; no representa ninguna vía clínica real."""
    nodes = [
        {"id": "visita", "label": "Visita", "role": "activity", "activity_type": "visit"},
        {"id": "prueba", "label": "Prueba", "role": "activity", "activity_type": "test"},
        {"id": "resultado", "label": "Resultado", "role": "activity", "activity_type": "other"},
    ]
    edges = [
        {"id": "e1", "source": "visita", "target": "prueba", "label": None},
        {"id": "e2", "source": "prueba", "target": "resultado", "label": None},
    ]
    return {"contract": "reference-graph.v1", "scenarios": [], "nodes": nodes, "edges": edges}
