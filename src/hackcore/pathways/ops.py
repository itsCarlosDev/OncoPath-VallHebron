"""Operaciones puras sobre una propuesta ``tobe-proposal.v2``.

Cada operación recibe una propuesta, devuelve ``(propuesta_nueva, notas)`` y nunca muta la
entrada. Reglas de reconexión: solo se reconectan **secuencias lineales** (un predecesor y un
sucesor); si una operación afectase a una bifurcación o a una unión se rechaza con
``ambiguous_reconnection``. Al reconectar se descartan la condición y el intervalo planificado de
las aristas sustituidas (no se suman ni se inventan) y se avisa con ``edge_properties_cleared``.
"""

from __future__ import annotations

from typing import Any

from hackcore.pathways.model import (
    LIMITS,
    PathwayError,
    check_activity_type,
    check_condition,
    check_id,
    check_interval,
    check_kind,
    check_label,
    check_note,
    clone,
    new_activity,
    new_transition,
)

CLEARED = "edge_properties_cleared"


def _find(p: dict[str, Any], activity_id: str) -> dict[str, Any]:
    for a in p["activities"]:
        if a["id"] == activity_id:
            return a
    raise PathwayError("unknown_activity", [str(activity_id)])


def _edge(p: dict[str, Any], source: str, target: str) -> dict[str, Any] | None:
    for t in p["transitions"]:
        if t["source"] == source and t["target"] == target:
            return t
    return None


def _has_props(t: dict[str, Any]) -> bool:
    return t["condition"] is not None or t["planned_interval"] is not None


def _swap(lst: list[str], old: str, new: str) -> None:
    lst[:] = [new if i == old else i for i in lst]
    lst[:] = list(dict.fromkeys(lst))


def _ins(p: dict[str, Any], node: str) -> list[dict[str, Any]]:
    return [t for t in p["transitions"] if t["target"] == node]


def _outs(p: dict[str, Any], node: str) -> list[dict[str, Any]]:
    return [t for t in p["transitions"] if t["source"] == node]


def _loops(p: dict[str, Any], node: str) -> bool:
    return any(t["source"] == node == t["target"] for t in p["transitions"])


def _detach(p: dict[str, Any], node: str, notes: list[str]) -> None:
    """Quita las aristas de ``node`` reconectando su predecesor con su sucesor (solo lineal)."""
    ins = [t for t in _ins(p, node)]
    outs = [t for t in _outs(p, node)]
    if _loops(p, node) or len(ins) > 1 or len(outs) > 1:
        raise PathwayError("ambiguous_reconnection", [node])
    before = ins[0]["source"] if ins else None
    after = outs[0]["target"] if outs else None
    if before is not None and before == after:
        raise PathwayError("ambiguous_reconnection", [node, before])
    was_start, was_end = node in p["starts"], node in p["ends"]
    if any(_has_props(t) for t in ins + outs):
        notes.append(CLEARED)
    p["transitions"] = [t for t in p["transitions"] if node not in (t["source"], t["target"])]
    p["starts"] = [s for s in p["starts"] if s != node]
    p["ends"] = [e for e in p["ends"] if e != node]
    if before is not None and after is not None and _edge(p, before, after) is None:
        p["transitions"].append(new_transition(before, after))
    # El rol de inicio/final pasa al vecino solo si no queda con otras conexiones: un nodo con
    # otras entradas/salidas no se convierte en inicio/final (sería inventar un extremo).
    if was_start and after is not None and not _ins(p, after):
        p["starts"] = list(dict.fromkeys([*p["starts"], after]))
    if was_end and before is not None and not _outs(p, before):
        p["ends"] = list(dict.fromkeys([*p["ends"], before]))


def _attach_after(p: dict[str, Any], node: str, anchor: str, notes: list[str]) -> None:
    outs = _outs(p, anchor)
    if _loops(p, anchor) or len(outs) > 1:
        raise PathwayError("ambiguous_reconnection", [anchor])
    if outs:
        edge = outs[0]
        if _has_props(edge):
            notes.append(CLEARED)
        p["transitions"].remove(edge)
        p["transitions"] += [new_transition(anchor, node), new_transition(node, edge["target"])]
    else:
        p["transitions"].append(new_transition(anchor, node))
        if anchor in p["ends"]:
            _swap(p["ends"], anchor, node)


def _attach_before(p: dict[str, Any], node: str, anchor: str, notes: list[str]) -> None:
    ins = _ins(p, anchor)
    if _loops(p, anchor) or len(ins) > 1:
        raise PathwayError("ambiguous_reconnection", [anchor])
    if ins:
        edge = ins[0]
        if _has_props(edge):
            notes.append(CLEARED)
        p["transitions"].remove(edge)
        p["transitions"] += [new_transition(edge["source"], node), new_transition(node, anchor)]
    else:
        p["transitions"].append(new_transition(node, anchor))
        if anchor in p["starts"]:
            _swap(p["starts"], anchor, node)


def _anchor(op: dict[str, Any], *, required: bool) -> tuple[str, str] | None:
    after, before = op.get("after"), op.get("before")
    if (after is None) == (before is None):
        if required or after is not None:
            raise PathwayError("invalid_operation")
        return None
    return ("after", check_id(after)) if after is not None else ("before", check_id(before))


def _only(op: dict[str, Any], allowed: set[str]) -> None:
    if set(op) - allowed - {"op"}:
        raise PathwayError("invalid_operation")


# --------------------------------------------------------------------------- operaciones


def insert_activity(p: dict[str, Any], op: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    _only(op, {"activity", "after", "before"})
    spec = op.get("activity")
    if not isinstance(spec, dict):
        raise PathwayError("invalid_activity")
    activity = new_activity(spec)
    if len(p["activities"]) >= LIMITS["activities"]:
        raise PathwayError("activity_limit")
    if any(a["id"] == activity["id"] for a in p["activities"]):
        raise PathwayError("duplicate_activity", [activity["id"]])
    anchor = _anchor(op, required=False)
    if anchor:
        _find(p, anchor[1])
    out, notes = clone(p), []
    out["activities"].append(activity)
    if anchor is None:
        pass  # queda aislada: la validación avisará hasta que se conecte
    elif anchor[0] == "after":
        _attach_after(out, activity["id"], anchor[1], notes)
    else:
        _attach_before(out, activity["id"], anchor[1], notes)
    if len(out["transitions"]) > LIMITS["transitions"]:
        raise PathwayError("transition_limit")
    return out, sorted(set(notes))


def remove_activity(p: dict[str, Any], op: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    _only(op, {"id", "reconnect"})
    node = check_id(op.get("id"))
    _find(p, node)
    mode = op.get("reconnect", "linear")
    if mode not in ("linear", "none"):
        raise PathwayError("invalid_operation")
    out, notes = clone(p), []
    if mode == "linear":
        _detach(out, node, notes)
    else:  # explícito: se quitan sus aristas sin reconectar
        out["transitions"] = [
            t for t in out["transitions"] if node not in (t["source"], t["target"])
        ]
        out["starts"] = [s for s in out["starts"] if s != node]
        out["ends"] = [e for e in out["ends"] if e != node]
    out["activities"] = [a for a in out["activities"] if a["id"] != node]
    return out, sorted(set(notes))


def move_activity(p: dict[str, Any], op: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Reordena de verdad: cambia las aristas (y los inicios/finales), no solo la posición."""
    _only(op, {"id", "after", "before"})
    node = check_id(op.get("id"))
    _find(p, node)
    anchor = _anchor(op, required=True)
    assert anchor is not None
    if anchor[1] == node:
        raise PathwayError("invalid_operation", [node])
    _find(p, anchor[1])
    out, notes = clone(p), []
    _detach(out, node, notes)
    (_attach_after if anchor[0] == "after" else _attach_before)(out, node, anchor[1], notes)
    return out, sorted(set(notes))


def update_activity(p: dict[str, Any], op: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    _only(op, {"id", "changes"})
    node = check_id(op.get("id"))
    changes = op.get("changes")
    if (
        not isinstance(changes, dict)
        or not changes
        or set(changes) - {"label", "kind", "activity_type", "note"}
    ):
        raise PathwayError("invalid_operation")
    _find(p, node)
    out = clone(p)
    target = _find(out, node)
    if "label" in changes:
        target["label"] = check_label(changes["label"])
    if "kind" in changes:
        target["kind"] = check_kind(changes["kind"])
    if "activity_type" in changes:
        target["activity_type"] = check_activity_type(changes["activity_type"])
    if "note" in changes:
        target["note"] = check_note(changes["note"])
    return out, []


def add_transition(p: dict[str, Any], op: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    _only(op, {"source", "target", "condition", "planned_interval"})
    t = new_transition(
        op.get("source"), op.get("target"), op.get("condition"), op.get("planned_interval")
    )
    _find(p, t["source"])
    _find(p, t["target"])
    if _edge(p, t["source"], t["target"]) is not None:
        raise PathwayError("duplicate_transition", [t["source"], t["target"]])
    if len(p["transitions"]) >= LIMITS["transitions"]:
        raise PathwayError("transition_limit")
    out = clone(p)
    out["transitions"].append(t)
    return out, []


def remove_transition(p: dict[str, Any], op: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    _only(op, {"source", "target"})
    source, target = check_id(op.get("source")), check_id(op.get("target"))
    edge = _edge(p, source, target)
    if edge is None:
        raise PathwayError("unknown_transition", [source, target])
    out = clone(p)
    out["transitions"] = [
        t for t in out["transitions"] if not (t["source"] == source and t["target"] == target)
    ]
    return out, []


def set_transition(p: dict[str, Any], op: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Edita condición e intervalo planificado (``{value, unit}``; ``null`` lo elimina)."""
    _only(op, {"source", "target", "changes"})
    source, target = check_id(op.get("source")), check_id(op.get("target"))
    changes = op.get("changes")
    if (
        not isinstance(changes, dict)
        or not changes
        or set(changes) - {"condition", "planned_interval"}
    ):
        raise PathwayError("invalid_operation")
    if _edge(p, source, target) is None:
        raise PathwayError("unknown_transition", [source, target])
    out = clone(p)
    edge = _edge(out, source, target)
    assert edge is not None
    if "condition" in changes:
        edge["condition"] = check_condition(changes["condition"])
    if "planned_interval" in changes:
        edge["planned_interval"] = check_interval(changes["planned_interval"])
    return out, []


def _set_list(key: str):
    def apply(p: dict[str, Any], op: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
        _only(op, {"ids"})
        ids = op.get("ids")
        if not isinstance(ids, list) or len(set(map(str, ids))) != len(ids):
            raise PathwayError("invalid_operation")
        for i in ids:
            _find(p, check_id(i))
        out = clone(p)
        out[key] = list(ids)
        return out, []

    return apply


OPERATIONS = {
    "insert_activity": insert_activity,
    "remove_activity": remove_activity,
    "move_activity": move_activity,
    "update_activity": update_activity,
    "add_transition": add_transition,
    "remove_transition": remove_transition,
    "set_transition": set_transition,
    "set_starts": _set_list("starts"),
    "set_ends": _set_list("ends"),
}


def apply_operation(p: dict[str, Any], op: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Aplica una operación nombrada. La propuesta de entrada no se modifica."""
    if not isinstance(op, dict) or op.get("op") not in OPERATIONS:
        raise PathwayError("invalid_operation")
    return OPERATIONS[op["op"]](p, op)
