"""Exact transfer of an aggregate observed sequence into the persistent editor."""

from graphlib import CycleError, TopologicalSorter

from hackcore.pathways.model import (
    PROPOSAL_SCHEMA,
    fingerprint,
    interval_days,
    new_activity,
    new_transition,
    validate,
)


def observed_sequence(steps: list[str], source: str) -> dict:
    """Freeze the AS-IS topology without converting observations into planned intervals."""
    activities = [
        new_activity({"id": f"observed-{index}", "label": label})
        for index, label in enumerate(steps, start=1)
    ]
    ids = [activity["id"] for activity in activities]
    graph = {
        "schema": PROPOSAL_SCHEMA,
        "activities": activities,
        "transitions": [new_transition(a, b) for a, b in zip(ids, ids[1:], strict=False)],
        "starts": ids[:1],
        "ends": ids[-1:],
    }
    return {
        **graph,
        "base": {
            "kind": "observed-sequence.v1",
            "fingerprint": fingerprint(graph),
            "name": source[:80],
        },
    }


def simulate(proposal: dict) -> dict:
    """Compute planned arrival times under the explicit assumption of AND dependencies."""
    if not validate(proposal)["valid"]:
        return {"days": None, "reason": "invalid_proposal"}
    incoming: dict[str, list[tuple[str, float]]] = {
        activity["id"]: [] for activity in proposal["activities"]
    }
    for edge in proposal["transitions"]:
        if edge["condition"] is not None:
            return {"days": None, "reason": "conditional_transition"}
        lag = interval_days(edge["planned_interval"])
        if lag is None:
            return {"days": None, "reason": "missing_planned_interval"}
        incoming[edge["target"]].append((edge["source"], lag))
    roots = {node for node, edges in incoming.items() if not edges}
    if roots != set(proposal["starts"]):
        return {"days": None, "reason": "ambiguous_start"}
    try:
        order = list(
            TopologicalSorter(
                {node: [parent for parent, _ in edges] for node, edges in incoming.items()}
            ).static_order()
        )
    except CycleError:
        return {"days": None, "reason": "cycle"}
    arrivals: dict[str, float] = {}
    for node in order:
        arrivals[node] = max((arrivals[parent] + lag for parent, lag in incoming[node]), default=0)
    return {
        "days": max(arrivals[end] for end in proposal["ends"]),
        "arrival_days": arrivals,
        "reason": None,
    }
