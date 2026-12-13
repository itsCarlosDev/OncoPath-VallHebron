"""Comparación recorrido observado vs grafo de referencia (``journey-comparison.v1``).

Descriptiva y conservadora. No infiere diagnóstico, decisión médica ni escenario: el
escenario solo se aplica si la persona lo aporta explícitamente. Sin escenario, solo se
evalúan como "no registradas" las actividades del tronco común; las específicas de un
escenario quedan como información insuficiente.
"""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Any

COMPARISON_CONTRACT = "journey-comparison.v1"
# Mínimo de conceptos distintos observados para concluir "no registrada": con menos evidencia
# no se distingue una actividad ausente de un paciente con datos escasos.
MIN_OBSERVED_CONCEPTS = 2
STATUSES = (
    "observed_activity",
    "unrecorded_activity",
    "additional_activity",
    "possible_deviation",
    "insufficient_information",
)

# concepto -> (regex etiqueta del grafo, regex descripción observada, categorías observadas)
CONCEPTS: dict[str, tuple[re.Pattern[str], re.Pattern[str], tuple[str, ...]]] = {
    "colonoscopy": (
        re.compile(r"colonosc", re.I),
        re.compile(r"^colonosc", re.I),
        ("diagnostic_test",),
    ),
    "ct": (re.compile(r"\b(tac|tc)\b", re.I), re.compile(r"^tc (?!colonosc)", re.I), ("imaging",)),
    "mri": (re.compile(r"\brmn\b", re.I), re.compile(r"^rm\b|^estudi de rmn", re.I), ("imaging",)),
    "pet": (re.compile(r"\bpet\b", re.I), re.compile(r"\bpet\b", re.I), ("imaging",)),
    "pathology": (
        re.compile(r"anatomia pat", re.I),
        re.compile(r"anatomia patol|biòpsia|citologia", re.I),
        ("pathology",),
    ),
    "molecular": (
        re.compile(r"molec|biomarcador|\bmsi\b", re.I),
        re.compile(r"mutacions|microsat", re.I),
        ("pathology",),
    ),
    "chemotherapy": (
        re.compile(r"^(quimioter[aà]pia|tractament quimioter)", re.I),
        re.compile(r"^quimioter", re.I),
        ("chemotherapy",),
    ),
    "committee": (re.compile(r"comit", re.I), re.compile(r"comit[eé]", re.I), ("committee",)),
    "first_visit": (
        re.compile(r"^1a ?v\b|^1av\b", re.I),
        re.compile(r"^primera visita(?! d'infermeria)", re.I),
        ("visit",),
    ),
    "followup_visit": (
        re.compile(r"^vs\b", re.I),
        re.compile(r"^visita successiva(?! d'infermeria)", re.I),
        ("visit",),
    ),
    "surgery": (
        re.compile(r"^(iq|proc[eé]s quir)", re.I),
        re.compile(r"^(iq\b|proc[eé]s quir)", re.I),
        ("surgical_procedure",),
    ),
}


def observed_concept(event: dict[str, Any]) -> str | None:
    if event["kind"] != "service":
        return None
    label = event.get("label") or ""
    for concept, (_, obs, cats) in CONCEPTS.items():
        if event["category"] in cats and obs.search(label):
            return concept
    return None


def graph_concept(node: dict[str, Any]) -> str | None:
    if node["role"] != "activity":
        return None
    for concept, (graph, _, _) in CONCEPTS.items():
        if graph.search(node.get("label") or ""):
            return concept
    return None


def _downstream_activities(graph: dict[str, Any], start: str) -> set[str]:
    nodes = {n["id"]: n for n in graph["nodes"]}
    out: dict[str, list[str]] = defaultdict(list)
    for e in graph["edges"]:
        out[e["source"]].append(e["target"])
    found, seen, stack = set(), set(), list(out[start])
    while stack:
        cur = stack.pop()
        if cur in seen or cur not in nodes:
            continue
        seen.add(cur)
        if nodes[cur]["role"] == "activity":
            found.add(cur)  # se detiene en la siguiente actividad
        elif nodes[cur]["role"] not in ("scenario", "scenario_ref"):
            stack.extend(out[cur])
    return found


def compare_journey(
    graph: dict[str, Any],
    events: list[dict[str, Any]],
    *,
    patient_key: str,
    scenario: int | None = None,
) -> dict[str, Any]:
    """``events`` son los eventos internos (con ``_start``) de un paciente."""
    matched: dict[str, list[dict[str, Any]]] = defaultdict(list)
    additional: dict[tuple[str, str], list[str]] = defaultdict(list)
    for e in events:
        if e["kind"] != "service":
            continue
        concept = observed_concept(e)
        if concept:
            matched[concept].append(e)
        else:
            additional[(e["category"], e.get("label") or "")].append(e["event_id"])

    activities = [n for n in graph["nodes"] if n["role"] == "activity"]
    # Un evento solo corresponde a un nodo: si varios nodos comparten concepto se reparten por
    # orden cronológico (primer evento -> primer nodo por id); nunca se comparten.
    node_events: dict[str, list[dict[str, Any]]] = {}
    shared: dict[str, list[str]] = defaultdict(list)
    for node in activities:
        concept = graph_concept(node)
        if concept:
            shared[concept].append(node["id"])
    for concept, node_ids in shared.items():
        ordered = sorted(
            matched.get(concept, []),
            key=lambda e: (e["_start"] is None, e["_start"] or 0, e["event_id"]),
        )
        if len(node_ids) == 1:
            node_events[node_ids[0]] = ordered
            continue
        for index, node_id in enumerate(sorted(node_ids)):
            node_events[node_id] = ordered[index : index + 1]
        for extra in ordered[len(node_ids) :]:
            additional[(extra["category"], extra.get("label") or "")].append(extra["event_id"])
    eligible = len(matched) >= MIN_OBSERVED_CONCEPTS
    results, node_status = [], {}
    for node in activities:
        concept = graph_concept(node)
        mine = node_events.get(node["id"], [])
        scen = node.get("scenarios", [])
        phase = node.get("phase", "undetermined")
        if phase == "pre_scenario" or (
            phase == "scenario" and len(scen) >= len(graph["scenarios"])
        ):
            applicable, why = True, None
        elif phase == "scenario":
            applicable = scenario is not None and scenario in scen
            why = "scenario_not_established" if scenario is None else "other_scenario"
        else:  # posición no determinable por la estructura del grafo (p. ej. nodo sin conectar)
            applicable, why = False, "position_in_graph_undetermined"
        if concept is None:
            status, reason = "insufficient_information", "no_matching_rule"
        elif mine:
            status, reason = "observed_activity", None
        elif not applicable:
            status, reason = "insufficient_information", why
        elif len(shared[concept]) > 1 and matched.get(concept):
            status, reason = "insufficient_information", "shared_concept_ambiguous"
        elif not eligible:
            status, reason = "insufficient_information", "insufficient_observed_evidence"
        else:
            status, reason = "unrecorded_activity", None
        node_status[node["id"]] = status
        results.append(
            {
                "node_id": node["id"],
                "label": node["label"],
                "activity_type": node.get("activity_type"),
                "concept": concept,
                "phase": phase,
                "scenarios": scen,
                "status": status,
                "reason": reason,
                "event_ids": sorted(e["event_id"] for e in mine),
            }
        )

    # Precedencia: solo entre actividades consecutivas del grafo, ambas observadas con fecha.
    deviations = []
    by_id = {r["node_id"]: r for r in results}
    for r in results:
        if r["status"] != "observed_activity":
            continue
        a_dated = [e for e in node_events.get(r["node_id"], []) if e["_start"] is not None]
        for nxt in sorted(_downstream_activities(graph, r["node_id"])):
            t = by_id.get(nxt)
            if not t or t["status"] != "observed_activity" or t["concept"] == r["concept"]:
                continue
            b_dated = [e for e in node_events.get(nxt, []) if e["_start"] is not None]
            if not a_dated or not b_dated:
                continue
            a_first = min(a_dated, key=lambda e: e["_start"])
            b_first = min(b_dated, key=lambda e: e["_start"])
            # Orden inequívoco: B terminó antes de que A empezara; si se solapan, no hay desviación.
            if b_first["_end"] < a_first["_start"]:
                deviations.append(
                    {
                        "status": "possible_deviation",
                        "kind": "precedence_inverted",
                        "expected_before": r["node_id"],
                        "expected_after": nxt,
                        "event_ids": [a_first["event_id"], b_first["event_id"]],
                    }
                )

    counts = {s: 0 for s in STATUSES}
    for r in results:
        counts[r["status"]] += 1
    counts["possible_deviation"] = len(deviations)
    counts["additional_activity"] = sum(len(v) for v in additional.values())
    return {
        "contract": COMPARISON_CONTRACT,
        "patient_key": patient_key,
        "scenario": {
            "value": scenario,
            "source": "user_supplied" if scenario is not None else "not_established",
        },
        "comparison_status": "compared" if eligible else "insufficient_information",
        "counts": counts,
        "activities": results,
        "possible_deviations": deviations,
        "additional_activities": [
            {
                "status": "additional_activity",
                "category": c,
                "label": text,
                "n_events": len(ids),
                "event_ids": sorted(ids),
            }
            for (c, text), ids in sorted(additional.items())
        ],
        "limitations": [
            "Correspondencia por reglas de texto revisables; no es validación clínica.",
            "Sin escenario aportado, solo se evalúa el tronco común del grafo.",
            "Una desviación es una posible discrepancia de orden, no un juicio clínico.",
        ],
    }
