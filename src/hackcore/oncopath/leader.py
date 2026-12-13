"""Complete the one ranked winning sequence without re-ranking the cohort."""

from __future__ import annotations

from itertools import groupby
from typing import Any

from hackcore.pathways.model import LIMITS
from hackcore.patients.journeys import Store, _store


def ranked_leader(
    ranked: dict,
    mode: str | None,
    *,
    level: str,
    cohort: str = "all",
    collapse: bool = True,
    store: Store | None = None,
) -> dict[str, Any] | None:
    if not ranked["variants"]:
        return None
    winner = ranked["variants"][0]
    public = {key: winner[key] for key in ("steps", "patients", "pct", "truncated", "n_steps")}
    if not public["truncated"] or winner["n_steps"] > LIMITS["activities"]:
        return public
    if not winner.get("examples"):
        return public

    store = store if store is not None else _store(mode)
    example = winner["examples"][0]
    if cohort == "staging":
        from hackcore.patients.staging import selections

        case = selections(store).get(example)
        if case is None:
            return public
        labels = [
            row.activity_type if level == "type" else row.label for row in case.rows if row.at
        ]
        steps = [label for label in labels if label]
    else:
        column = "type" if level == "type" else "description"
        with store.cursor() as cursor:
            steps = [
                row[0]
                for row in cursor.execute(
                    f"SELECT {column} FROM act WHERE nhc = ? AND performed_at IS NOT NULL "
                    f"AND {column} IS NOT NULL AND trim({column}) <> '' "
                    "ORDER BY performed_at, seq",
                    [example],
                ).fetchall()
            ]
    if collapse:
        steps = [step for step, _ in groupby(steps)]
    # A mismatched snapshot, ordering or filter must never become an editable proposal.
    if len(steps) == winner["n_steps"] and steps[: len(winner["steps"])] == winner["steps"]:
        return {**public, "steps": steps, "truncated": False}
    return public
