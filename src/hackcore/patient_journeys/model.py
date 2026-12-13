"""Modelo común de evento asistencial (``journey-event.v1``) y ordenación honesta.

Un evento es un ``dict`` JSON-serializable. Aquí solo hay construcción de eventos,
tiempo con precisión explícita y agrupación temporal; no hay limpieza de datos.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import Any

EVENT_CONTRACT = "journey-event.v1"
JOURNEY_CONTRACT = "patient-journey.v1"

KINDS = ("request", "service", "admission", "discharge")
PRECISIONS = ("datetime", "date", "missing")

_TS = re.compile(r"^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}:\d{2})(\.\d+)?)?$")


def parse_time(raw: str | None, *, day_level: bool = False) -> dict[str, Any]:
    """Devuelve ``{value, precision, start, end}``; ``start``/``end`` delimitan lo que se sabe.

    Con ``day_level`` la hora se descarta (p. ej. CMBD, cuyas fechas llegan a medianoche).
    Un valor no interpretable es ``missing``: nunca se inventa una fecha.
    """
    text = (raw or "").strip()
    match = _TS.match(text)
    if not match:
        return {
            "value": None,
            "precision": "missing",
            "start": None,
            "end": None,
            "invalid": bool(text),
        }
    day, clock, frac = match.groups()
    try:
        datetime.fromisoformat(f"{day}T{clock or '00:00:00'}{frac or ''}")
    except ValueError:  # fecha u hora imposible (p. ej. 2025-02-30): no aborta la carga
        return {"value": None, "precision": "missing", "start": None, "end": None, "invalid": True}
    if clock is None or day_level:
        start = datetime.fromisoformat(day)
        return {
            "value": day,
            "precision": "date",
            "start": start,
            "end": start + timedelta(days=1) - timedelta(microseconds=1),
            "invalid": False,
        }
    start = datetime.fromisoformat(f"{day}T{clock}{frac or ''}")
    return {
        "value": start.isoformat(timespec="milliseconds"),
        "precision": "datetime",
        "start": start,
        "end": start,
        "invalid": False,
    }


def make_event(
    *,
    dataset: str,
    record_key: str,
    row_number: int,
    field: str,
    kind: str,
    time: dict[str, Any],
    patient_key: str | None,
    episode_key: str | None,
    label: str | None,
    category: str,
    status: str | None = None,
    link_basis: str = "direct",
    attributes: dict[str, Any] | None = None,
    cleaning: dict[str, Any] | None = None,
    related: str | None = None,
    flags: list[str] | None = None,
) -> dict[str, Any]:
    if kind not in KINDS:
        raise ValueError(f"kind desconocido: {kind}")
    flags = list(flags or [])
    if time.get("invalid"):
        flags.append("invalid_date")
    return {
        "contract": EVENT_CONTRACT,
        "event_id": f"{dataset}:{record_key}:{field}",
        "patient_key": patient_key,
        "episode_key": episode_key,
        "kind": kind,
        "category": category,
        "label": label,
        "status": status,
        "time": {"value": time["value"], "precision": time["precision"]},
        "source": {
            "dataset": dataset,
            "record_key": record_key,
            "row_number": row_number,
            "field": field,
        },
        "link_basis": link_basis,
        "related_event_id": related,
        "attributes": attributes or {},
        "cleaning": cleaning or {},
        "flags": flags,
        # Intervalo interno para ordenar; se retira antes de publicar.
        "_start": time["start"],
        "_end": time["end"],
    }


def public_event(event: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in event.items() if not k.startswith("_")}


def order_events(events: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Ordena sin inventar orden.

    Devuelve ``(timeline, undated)``. ``timeline`` son grupos temporales ordenados: dos
    eventos están en el mismo grupo si sus intervalos conocidos se solapan (misma marca
    exacta, o un evento con solo fecha y otro del mismo día). El orden *entre* grupos es
    cierto; el orden *dentro* de un grupo con más de un evento no está establecido.
    """
    dated = [e for e in events if e["_start"] is not None]
    undated = sorted(
        (public_event(e) for e in events if e["_start"] is None), key=lambda e: e["event_id"]
    )
    dated.sort(key=lambda e: (e["_start"], e["_end"], e["event_id"]))
    groups: list[list[dict[str, Any]]] = []
    group_end = None
    for event in dated:
        if groups and event["_start"] <= group_end:
            groups[-1].append(event)
            group_end = max(group_end, event["_end"])
        else:
            groups.append([event])
            group_end = event["_end"]
    timeline = []
    for index, members in enumerate(groups, start=1):
        if len(members) == 1:
            basis = "single"
        elif any(m["time"]["precision"] == "date" for m in members):
            basis = "date_resolution"
        else:
            basis = "simultaneous"
        timeline.append(
            {
                "group": index,
                "order_basis": basis,
                "order_within_group": "established" if len(members) == 1 else "not_established",
                "start": members[0]["time"]["value"],
                "events": [public_event(m) for m in members],
            }
        )
    return timeline, undated
