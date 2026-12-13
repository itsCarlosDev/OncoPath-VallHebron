"""Índice de recorridos por paciente y consulta por código exacto."""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Iterable
from typing import Any

from .adapters import cmbd_events, prestacio_events
from .model import JOURNEY_CONTRACT, order_events, public_event

LIMITATIONS = [
    "El orden dentro de un grupo temporal con varios eventos no está establecido.",
    "Las fechas CMBD son de día; no se ordenan frente a eventos horarios del mismo día.",
    "DATA_HORA_PRESTACIO no distingue 'realizada' de 'registrada'; el campo se conserva tal cual.",
    "Los eventos repetidos se marcan, no se eliminan.",
    "Un paciente solo recibe CMBD si el vínculo es inequívoco (ver link_basis).",
]


def link_cmbd(
    cmbd_rows: list[tuple[int, dict[str, str]]], episode_patients: dict[str, set[str]]
) -> tuple[dict[int, dict[str, Any]], dict[str, int]]:
    """Vincula filas CMBD a pacientes de prestaciones.

    ``HISTORIA`` (CMBD) y ``NHC`` (prestaciones) son seudónimos distintos y no comparten
    valores, así que la única clave común es ``EPISODI``:

    1. ``episode_bridge``: el episodio existe en prestaciones con un único NHC y en CMBD
       con una única HISTORIA.
    2. ``history_bridge``: otra fila de la misma HISTORIA ya quedó vinculada por (1) a un
       único NHC; se hereda el vínculo. Es una inferencia sobre identidad de paciente.
    Todo lo demás queda sin vincular, con el motivo contado.
    """
    # Una HISTORIA o un EPISODI vacío no es una clave: nunca vincula (evita puentes falsos).
    usable = [
        (n, r)
        for n, r in cmbd_rows
        if (r.get("HISTORIA") or "").strip() and (r.get("EPISODI") or "").strip()
    ]
    episode_histories: dict[str, set[str]] = defaultdict(set)
    for _, row in usable:
        episode_histories[row["EPISODI"]].add(row["HISTORIA"])
    history_patients: dict[str, set[str]] = defaultdict(set)
    decisions: dict[int, dict[str, Any]] = {}
    reasons: Counter[str] = Counter()
    reasons["missing_key"] = len(cmbd_rows) - len(usable)
    for number, row in usable:
        patients = episode_patients.get(row["EPISODI"], set())
        if len(patients) == 1 and len(episode_histories[row["EPISODI"]]) == 1:
            (patient,) = patients
            decisions[number] = {"patient_key": patient, "basis": "episode_bridge"}
            history_patients[row["HISTORIA"]].add(patient)
    for number, row in usable:
        if number in decisions:
            continue
        owners = history_patients.get(row["HISTORIA"], set())
        if (
            len(episode_patients.get(row["EPISODI"], set())) > 1
            or len(episode_histories[row["EPISODI"]]) > 1
        ):
            reasons["ambiguous_episode"] += 1
        elif len(owners) == 1:
            (patient,) = owners
            decisions[number] = {"patient_key": patient, "basis": "history_bridge"}
        elif len(owners) > 1:
            reasons["ambiguous_history"] += 1
        else:
            reasons["no_key_in_common"] += 1
    return decisions, {k: v for k, v in reasons.items() if v}


class JourneyIndex:
    def __init__(self, expected_patients: int | None = None) -> None:
        self.expected_patients = expected_patients
        self._events: dict[str, list[dict[str, Any]]] = defaultdict(list)
        self._stats: dict[str, Any] = {}

    # --- construcción -------------------------------------------------------------
    def add_events(self, events: Iterable[dict[str, Any]]) -> None:
        for event in events:
            if event["patient_key"] is not None:
                self._events[event["patient_key"]].append(event)

    def mark_repeats(self) -> None:
        """Marca (sin borrar) eventos repetidos de un mismo paciente."""
        for events in self._events.values():
            identical: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
            weak: dict[tuple[str, str | None, str | None], list[dict[str, Any]]] = defaultdict(list)
            for e in events:
                if e["kind"] != "service":
                    continue
                identical[(e["episode_key"] or "", e.get("_sig", ""))].append(e)
                weak[(e["episode_key"] or "", e["label"], e["time"]["value"])].append(e)
            for group in identical.values():
                if len(group) > 1:
                    for e in group:
                        e["flags"].append("repeat_identical_except_record_id")
            for group in weak.values():
                if len(group) > 1 and group[0]["time"]["value"] is not None:
                    for e in group:
                        e["flags"].append("same_label_same_instant")

    # --- consulta -----------------------------------------------------------------
    def patient_keys(self) -> list[str]:
        return sorted(self._events)

    def journey(self, code: str) -> dict[str, Any]:
        """Recorrido del paciente con código *exacto*; ``found=False`` si no existe."""
        events = self._events.get(code)
        if not events:
            return {"contract": JOURNEY_CONTRACT, "patient_key": code, "found": False}
        timeline, undated = order_events(events)
        episodes = self._episodes(events)
        by_kind = Counter(e["kind"] for e in events)
        by_dataset = Counter(e["source"]["dataset"] for e in events)
        flags = Counter(f for e in events for f in e["flags"])
        return {
            "contract": JOURNEY_CONTRACT,
            "patient_key": code,
            "found": True,
            "summary": {
                "n_events": len(events),
                "n_episodes": len([e for e in episodes if e["episode_key"] is not None]),
                "n_time_groups": len(timeline),
                "n_undated": len(undated),
                "by_kind": dict(sorted(by_kind.items())),
                "by_dataset": dict(sorted(by_dataset.items())),
            },
            "episodes": episodes,
            "timeline": timeline,
            "undated": undated,
            "quality": {"flags": dict(sorted(flags.items()))},
            "limitations": LIMITATIONS,
        }

    @staticmethod
    def _episodes(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
        grouped: dict[str | None, list[dict[str, Any]]] = defaultdict(list)
        for e in events:
            grouped[e["episode_key"]].append(e)
        out = []
        for key, items in grouped.items():
            dated = [e for e in items if e["_start"] is not None]
            first = min(dated, key=lambda e: e["_start"]) if dated else None
            last = max(dated, key=lambda e: e["_end"]) if dated else None
            out.append(
                {
                    "episode_key": key,
                    "n_events": len(items),
                    "datasets": sorted({e["source"]["dataset"] for e in items}),
                    "first": first["time"]["value"] if first else None,
                    "last": last["time"]["value"] if last else None,
                    "_sort": first["_start"].isoformat() if first else "~",
                }
            )
        out.sort(key=lambda e: (e["_sort"], e["episode_key"] or ""))
        return [{k: v for k, v in e.items() if k != "_sort"} for e in out]

    def raw_events(self, code: str) -> list[dict[str, Any]]:
        """Eventos con sus campos internos (para comparar con el grafo)."""
        return self._events.get(code, [])

    def coverage(self) -> dict[str, Any]:
        stats = dict(self._stats)
        patients = len(self._events)
        stats["patients_with_events"] = patients
        stats["expected_patients"] = self.expected_patients
        if self.expected_patients:
            stats["expected_coverage"] = round(patients / self.expected_patients, 6)
        stats["patients_with_cmbd"] = sum(
            1 for evs in self._events.values() if any(e["source"]["dataset"] == "cmbd" for e in evs)
        )
        return stats


def build_index(
    prestacion_rows: Iterable[tuple[int, dict[str, str]]],
    cmbd_rows: Iterable[tuple[int, dict[str, str]]] = (),
    *,
    expected_patients: int | None = None,
    exclude_decisions: Iterable[str] = (),
) -> JourneyIndex:
    """Construye el índice con filas crudas o salida del motor de limpieza (columnas QC_*).

    ``exclude_decisions`` (p. ej. ``("exclude",)``) omite del índice las filas cuya
    ``QC_DECISION`` esté en ese conjunto (vista analítica); por defecto no se filtra nada y las
    omitidas se cuentan en ``prestacions_rows_excluded_by_decision``.
    """
    index = JourneyIndex(expected_patients)
    excluded = frozenset(exclude_decisions)
    skipped = 0

    def visible(rows: Iterable[tuple[int, dict[str, str]]]):
        nonlocal skipped
        for number, row in rows:
            if excluded and row.get("QC_DECISION") in excluded:
                skipped += 1
                continue
            yield number, row

    episode_patients: dict[str, set[str]] = defaultdict(set)
    prest_events = []
    n_prest = 0
    for event in prestacio_events(visible(prestacion_rows)):
        prest_events.append(event)
        if event["kind"] == "service":
            n_prest += 1
            if event["patient_key"] and event["episode_key"]:
                episode_patients[event["episode_key"]].add(event["patient_key"])
    index.add_events(prest_events)

    cmbd_list = list(cmbd_rows)
    decisions, reasons = link_cmbd(cmbd_list, episode_patients)
    cmbd_ev = list(cmbd_events(cmbd_list, decisions))
    index.add_events(cmbd_ev)
    index.mark_repeats()

    all_events = prest_events + cmbd_ev
    index._stats = {
        "prestacions_rows": n_prest,
        "prestacions_rows_excluded_by_decision": skipped,
        "events_total": len(all_events),
        "events_by_kind": dict(sorted(Counter(e["kind"] for e in all_events).items())),
        "events_missing_date": sum(1 for e in all_events if e["time"]["precision"] == "missing"),
        "events_without_patient": sum(1 for e in all_events if e["patient_key"] is None),
        "events_without_patient_by_cause": {
            "prestacions_without_nhc": sum(1 for e in prest_events if e["patient_key"] is None),
            "cmbd_unlinked": sum(1 for e in cmbd_ev if e["patient_key"] is None),
        },
        "cmbd_rows": len(cmbd_list),
        "cmbd_rows_linked": len(decisions),
        "cmbd_linked_by_basis": dict(Counter(d["basis"] for d in decisions.values())),
        "cmbd_rows_unlinked": len(cmbd_list) - len(decisions),
        "cmbd_unlinked_reasons": reasons,
    }
    return index


__all__ = ["JourneyIndex", "build_index", "link_cmbd", "public_event"]
