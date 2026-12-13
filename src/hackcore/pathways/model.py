"""Contrato ``tobe-proposal.v2``, construcción desde ``reference-graph.v1`` y validación.

Extiende ``tobe-proposal.v1`` (web/src/components/pathwayeditor) sin crear otro modelo clínico:
mismas actividades, transiciones, inicios y finales; añade tipo de nodo, nota, condición de
arista e intervalo *planificado* con unidad explícita. No contiene métricas observadas (AS-IS) ni
predicciones. Los códigos de error reutilizan el vocabulario de ``pathwayeditor/errors.ts``.
"""

from __future__ import annotations

import copy
import hashlib
import json
import math
import re
import unicodedata
from collections import defaultdict
from typing import Any

PROPOSAL_SCHEMA = "tobe-proposal.v2"
REFERENCE_CONTRACT = "reference-graph.v1"
ACTIVITY_KINDS = ("activity", "decision")
ACTIVITY_TYPES = ("visit", "test", "treatment", "surgical", "committee", "other")
UNITS = ("minutes", "hours", "days", "weeks")
_DAYS_PER_UNIT = {"minutes": 1 / 1440, "hours": 1 / 24, "days": 1.0, "weeks": 7.0}
LIMITS = {
    "activities": 200,
    "transitions": 1000,
    "label": 80,
    "id": 64,
    "note": 500,
    "condition": 200,
    "interval_max": 100_000,
}
ERROR_CODES = (
    "ambiguous_reconnection",
    "asis_unavailable",
    "cannot_reach_end",
    "cycle_component",
    "duplicate_activity",
    "duplicate_end",
    "duplicate_start",
    "duplicate_transition",
    "invalid_activity",
    "invalid_base",
    "invalid_condition",
    "invalid_id",
    "invalid_interval",
    "invalid_kind",
    "invalid_label",
    "invalid_note",
    "invalid_operation",
    "invalid_proposal",
    "invalid_shape",
    "invalid_transition",
    "invalid_unit",
    "missing_end",
    "missing_start",
    "reference_unavailable",
    "revision_conflict",
    "store_unavailable",
    "transition_limit",
    "activity_limit",
    "unknown_activity",
    "unknown_draft",
    "unknown_end",
    "unknown_endpoint",
    "unknown_start",
    "unknown_transition",
    "unknown_version",
    "unreachable_activity",
    "unsupported_schema",
    "version_not_valid",
)
_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$")


class PathwayError(ValueError):
    """Error con código estable (``ERROR_CODES``) y, si procede, los ids afectados."""

    def __init__(self, code: str, ids: list[str] | None = None):
        super().__init__(code)
        self.code = code
        self.ids = ids or []


# --------------------------------------------------------------------------- primitivas


def canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def fingerprint(value: Any) -> str:
    """SHA-256 del JSON canónico: identifica de forma estable una propuesta o referencia."""
    return hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()


def clone(proposal: dict[str, Any]) -> dict[str, Any]:
    return copy.deepcopy(proposal)


def _clean_text(value: Any, code: str, *, max_len: int, allow_empty: bool = False) -> str:
    if not isinstance(value, str):
        raise PathwayError(code)
    text = value.strip()
    if (not text and not allow_empty) or len(text) > max_len:
        raise PathwayError(code)
    if any(unicodedata.category(c).startswith("C") for c in text):  # control, formato, bidi
        raise PathwayError(code)
    return text


def check_id(value: Any) -> str:
    if not isinstance(value, str) or not _ID.match(value):
        raise PathwayError("invalid_id")
    return value


def check_label(value: Any) -> str:
    return _clean_text(value, "invalid_label", max_len=LIMITS["label"])


def check_note(value: Any) -> str | None:
    if value is None or value == "":
        return None
    return _clean_text(value, "invalid_note", max_len=LIMITS["note"])


def check_condition(value: Any) -> str | None:
    if value is None or value == "":
        return None
    return _clean_text(value, "invalid_condition", max_len=LIMITS["condition"])


def check_kind(value: Any) -> str:
    if value not in ACTIVITY_KINDS:
        raise PathwayError("invalid_kind")
    return value


def check_activity_type(value: Any) -> str | None:
    if value is None:
        return None
    if value not in ACTIVITY_TYPES:
        raise PathwayError("invalid_activity")
    return value


def check_interval(value: Any) -> dict[str, Any] | None:
    """Intervalo planificado ``{value, unit}`` con unidad explícita; ``None`` lo elimina."""
    if value is None:
        return None
    if not isinstance(value, dict) or set(value) != {"value", "unit"}:
        raise PathwayError("invalid_interval")
    amount, unit = value["value"], value["unit"]
    if unit not in UNITS:
        raise PathwayError("invalid_unit")
    if isinstance(amount, bool) or not isinstance(amount, int | float):
        raise PathwayError("invalid_interval")
    if not math.isfinite(amount) or amount < 0 or amount > LIMITS["interval_max"]:
        raise PathwayError("invalid_interval")
    return {"value": amount, "unit": unit}


def interval_days(interval: dict[str, Any] | None) -> float | None:
    """Equivalente en días de un intervalo planificado (solo para mostrar o comparar)."""
    return None if interval is None else interval["value"] * _DAYS_PER_UNIT[interval["unit"]]


def new_activity(spec: dict[str, Any]) -> dict[str, Any]:
    extra = set(spec) - {"id", "label", "kind", "activity_type", "note"}
    if extra or "id" not in spec or "label" not in spec:
        raise PathwayError("invalid_activity")
    return {
        "id": check_id(spec["id"]),
        "label": check_label(spec["label"]),
        "kind": check_kind(spec.get("kind", "activity")),
        "activity_type": check_activity_type(spec.get("activity_type")),
        "note": check_note(spec.get("note")),
    }


def new_transition(
    source: str, target: str, condition: Any = None, planned_interval: Any = None
) -> dict[str, Any]:
    return {
        "source": check_id(source),
        "target": check_id(target),
        "condition": check_condition(condition),
        "planned_interval": check_interval(planned_interval),
    }


# --------------------------------------------------------------------------- referencia -> TO-BE

_KEPT_ROLES = {"activity": "activity", "decision": "decision", "decision_outcome": "decision",
               "entry_point": "activity"}  # fmt: skip


def _known_type(value: Any) -> str | None:
    return value if value in ACTIVITY_TYPES else None


def from_reference(graph: dict[str, Any], *, name: str = "") -> dict[str, Any]:
    """Borrador TO-BE inicial a partir de un ``reference-graph.v1`` (que no se modifica).

    Conserva actividades, decisiones y entradas con sus aristas; descarta lo decorativo, los hitos y
    los escenarios. Las etiquetas de arista pasan a ser condiciones. No se inventa ningún tiempo.
    """
    if not isinstance(graph, dict) or graph.get("contract") != REFERENCE_CONTRACT:
        raise PathwayError("unsupported_schema")
    nodes = [n for n in graph.get("nodes", []) if n.get("role") in _KEPT_ROLES]
    if len(nodes) > LIMITS["activities"]:
        raise PathwayError("activity_limit")
    ids: dict[str, str] = {}
    activities = []
    for index, node in enumerate(nodes, start=1):
        raw = str(node["id"])
        pid = raw if _ID.match(raw) else f"n{index}"
        while pid in ids.values():
            pid = f"{pid}-{index}"
        ids[raw] = pid
        label = re.sub(r"\s+", " ", (node.get("label") or "").strip())[: LIMITS["label"]] or pid
        label = "".join(c for c in label if not unicodedata.category(c).startswith("C")) or pid
        activities.append(
            {
                "id": pid,
                "label": label,
                "kind": _KEPT_ROLES[node["role"]],
                "activity_type": _known_type(node.get("activity_type")),
                "note": None,
            }
        )  # fmt: skip
    transitions, seen = [], set()
    for edge in graph.get("edges", []):
        a, b = ids.get(str(edge.get("source"))), ids.get(str(edge.get("target")))
        if a is None or b is None or a == b or (a, b) in seen:
            continue
        seen.add((a, b))
        label = (edge.get("label") or "").strip()
        try:
            condition = check_condition(label) if label else None
        except PathwayError:
            condition = None
        transitions.append(new_transition(a, b, condition))
    if len(transitions) > LIMITS["transitions"]:
        raise PathwayError("transition_limit")
    incoming = {t["target"] for t in transitions}
    outgoing = {t["source"] for t in transitions}
    entry = [ids[str(n["id"])] for n in nodes if n.get("role") == "entry_point"]
    proposal = {
        "schema": PROPOSAL_SCHEMA,
        "base": {"kind": REFERENCE_CONTRACT, "fingerprint": "", "name": name[:80]},
        "activities": activities,
        "transitions": transitions,
        "starts": entry or [a["id"] for a in activities if a["id"] not in incoming],
        "ends": [a["id"] for a in activities if a["id"] not in outgoing],
    }
    proposal["base"]["fingerprint"] = fingerprint(
        {k: v for k, v in proposal.items() if k != "base"}
    )
    return proposal


# --------------------------------------------------------------------------- validación


def _issue(code: str, ids: list[str] | None = None) -> dict[str, Any]:
    return {"code": code, "ids": sorted(set(ids or []))}


def structure_errors(proposal: Any) -> list[dict[str, Any]]:
    """Errores de forma (bloqueantes): esquema, ids, duplicados, extremos y propiedades."""
    if not isinstance(proposal, dict):
        return [_issue("invalid_proposal")]
    if proposal.get("schema") != PROPOSAL_SCHEMA:
        return [_issue("unsupported_schema")]
    base = proposal.get("base")
    if not isinstance(base, dict) or not isinstance(base.get("fingerprint"), str):
        return [_issue("invalid_base")]
    acts, trans = proposal.get("activities"), proposal.get("transitions")
    starts, ends = proposal.get("starts"), proposal.get("ends")
    if not all(isinstance(x, list) for x in (acts, trans, starts, ends)):
        return [_issue("invalid_shape")]
    errors: list[dict[str, Any]] = []
    if len(acts) > LIMITS["activities"]:
        errors.append(_issue("activity_limit"))
    if len(trans) > LIMITS["transitions"]:
        errors.append(_issue("transition_limit"))
    ids: list[str] = []
    for a in acts:
        try:
            ids.append(new_activity(a)["id"] if isinstance(a, dict) else check_id(None))
        except PathwayError as exc:
            errors.append(_issue(exc.code, [str(a.get("id")) if isinstance(a, dict) else ""]))
    known = set(ids)
    errors += [_issue("duplicate_activity", [i]) for i in {i for i in ids if ids.count(i) > 1}]
    pairs = []
    for t in trans:
        try:
            if not isinstance(t, dict) or set(t) != {
                "source",
                "target",
                "condition",
                "planned_interval",
            }:
                raise PathwayError("invalid_transition")
            new_transition(t["source"], t["target"], t["condition"], t["planned_interval"])
            if t["source"] not in known or t["target"] not in known:
                errors.append(_issue("unknown_endpoint", [t["source"], t["target"]]))
            pairs.append((t["source"], t["target"]))
        except PathwayError as exc:
            errors.append(_issue(exc.code))
    errors += [
        _issue("duplicate_transition", list(p)) for p in {p for p in pairs if pairs.count(p) > 1}
    ]
    for lst, dup, unk in ((starts, "duplicate_start", "unknown_start"),
                                (ends, "duplicate_end", "unknown_end")):  # fmt: skip
        if len(set(map(str, lst))) != len(lst):
            errors.append(_issue(dup))
        errors += [_issue(unk, [str(i)]) for i in lst if not isinstance(i, str) or i not in known]
    return errors


def _scc_nodes(ids: list[str], out: dict[str, list[str]]) -> list[list[str]]:
    """Componentes fuertemente conexos con más de un nodo o con autobucle (Tarjan iterativo)."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    on: set[str] = set()
    stack: list[str] = []
    comps: list[list[str]] = []
    counter = 0
    for root in ids:
        if root in index:
            continue
        work = [(root, iter(out[root]))]
        index[root] = low[root] = counter
        counter += 1
        stack.append(root)
        on.add(root)
        while work:
            node, it = work[-1]
            advanced = False
            for nxt in it:
                if nxt not in index:
                    index[nxt] = low[nxt] = counter
                    counter += 1
                    stack.append(nxt)
                    on.add(nxt)
                    work.append((nxt, iter(out[nxt])))
                    advanced = True
                    break
                if nxt in on:
                    low[node] = min(low[node], index[nxt])
            if advanced:
                continue
            work.pop()
            if work:
                parent = work[-1][0]
                low[parent] = min(low[parent], low[node])
            if low[node] == index[node]:
                comp = []
                while True:
                    w = stack.pop()
                    on.discard(w)
                    comp.append(w)
                    if w == node:
                        break
                if len(comp) > 1 or node in out[node]:
                    comps.append(sorted(comp))
    return comps


def validate(proposal: Any) -> dict[str, Any]:
    """Informe ``{errors, warnings, info, valid}``: integridad y conectividad. No modifica nada."""
    errors = structure_errors(proposal)
    report: dict[str, Any] = {"errors": errors, "warnings": [], "info": []}
    fatal = ("invalid_proposal", "unsupported_schema", "invalid_base", "invalid_shape")
    if errors and any(e["code"] in fatal
                      for e in errors):  # fmt: skip
        report["valid"] = False
        return report
    ids = [
        a["id"]
        for a in proposal["activities"]
        if isinstance(a, dict) and isinstance(a.get("id"), str)
    ]
    known = set(ids)
    out: dict[str, list[str]] = {i: [] for i in ids}
    inc: dict[str, list[str]] = {i: [] for i in ids}
    for t in proposal["transitions"]:
        if (
            isinstance(t, dict)
            and isinstance(t.get("source"), str)
            and isinstance(t.get("target"), str)
            and t["source"] in known
            and t["target"] in known
        ):
            out[t["source"]].append(t["target"])
            inc[t["target"]].append(t["source"])
    starts = [s for s in proposal["starts"] if isinstance(s, str) and s in known]
    ends = [e for e in proposal["ends"] if isinstance(e, str) and e in known]
    if not proposal["starts"]:
        errors.append(_issue("missing_start"))
    if not proposal["ends"]:
        errors.append(_issue("missing_end"))

    def reach(seeds: list[str], graph: dict[str, list[str]]) -> set[str]:
        seen, todo = set(seeds), list(seeds)
        while todo:
            for nxt in graph[todo.pop()]:
                if nxt not in seen:
                    seen.add(nxt)
                    todo.append(nxt)
        return seen

    if starts:
        unreachable = known - reach(starts, out)
        if unreachable:
            errors.append(_issue("unreachable_activity", sorted(unreachable)))
    if ends:
        stuck = known - reach(ends, inc)
        if stuck:
            errors.append(_issue("cannot_reach_end", sorted(stuck)))
    for comp in _scc_nodes(ids, out):
        report["info"].append(_issue("cycle_component", comp))
    report["valid"] = not errors
    return report


def linear_order(proposal: dict[str, Any]) -> list[str]:
    """Orden de lectura: profundidad desde los inicios (determinista) y, al final, el resto.

    Es solo una vista del recorrido; en una bifurcación no establece precedencia entre ramas.
    """
    out: dict[str, list[str]] = defaultdict(list)
    for t in proposal["transitions"]:
        out[t["source"]].append(t["target"])
    order: list[str] = []
    seen: set[str] = set()

    def visit(root: str) -> None:
        stack = [root]
        while stack:
            node = stack.pop()
            if node in seen:
                continue
            seen.add(node)
            order.append(node)
            stack.extend(reversed(out[node]))

    for s in proposal["starts"]:
        visit(s)
    for a in proposal["activities"]:
        visit(a["id"])
    return order
