"""Read timing rows from the bottleneck engine in the consolidated candidate."""

from __future__ import annotations

from datetime import date

from hackcore.oncopath.bottlenecks import _EVENTS, _GROUP_SQL, NON_PERFORMED, _normalized
from hackcore.oncopath.insights import Observation
from hackcore.patients.journeys import _store
from hackcore.patients.staging import MODALITIES, TREATMENT, _before, filter_reason, selections

# Exclude gap interpretations for patients whose complete dated chronology cannot
# be linked to a single known episode. The shared sequence is still used unchanged.
_QUERY = """
, safe_episodes AS (
    SELECT nhc FROM timeline GROUP BY nhc
    HAVING count(DISTINCT episode) = 1 AND count(episode) = count(*)
), time_ties AS (
    SELECT nhc, performed_at FROM timeline
    GROUP BY nhc, performed_at HAVING count(*) > 1
), ambiguous_edges AS (
    SELECT DISTINCT s.nhc, s.description, s.previous_label, s.service,
           epoch(s.performed_at - s.previous_at) / 3600 AS hours
    FROM selected s
    WHERE EXISTS (
        SELECT 1 FROM time_ties t WHERE t.nhc = s.nhc
          AND t.performed_at IN (s.performed_at, s.previous_at)
    )
)
SELECT m.nhc, m.metric, m.label, m.previous, m.service, g.grp, m.repeated, m.seq,
       CASE WHEN m.precise AND isfinite(m.hours) AND m.hours >= 0
                  AND (m.metric = 'wait' OR (m.hours > 0 AND e.nhc IS NOT NULL AND a.nhc IS NULL))
            THEN m.hours END AS valid_hours,
       CASE WHEN m.hours IS NULL THEN 'missing'
            WHEN NOT isfinite(m.hours) OR m.hours < 0 THEN 'invalid'
            WHEN NOT coalesce(m.precise, false) THEN 'precision'
            WHEN m.metric = 'gap' AND e.nhc IS NULL THEN 'episode'
            WHEN m.metric = 'gap' AND (m.hours = 0 OR a.nhc IS NOT NULL) THEN 'simultaneous'
       END AS excluded
FROM metrics m JOIN ({group_sql}) g ON g.nhc = m.nhc
LEFT JOIN safe_episodes e ON e.nhc = m.nhc
LEFT JOIN ambiguous_edges a ON m.metric = 'gap' AND a.nhc = m.nhc
  AND a.description = m.label AND a.previous_label = m.previous
  AND a.service IS NOT DISTINCT FROM m.service AND a.hours = m.hours
"""


def valid_modalities(modalities: tuple[str, ...]) -> bool:
    return not (set(modalities) - set(MODALITIES))


def latest_activity(mode: str | None) -> date | None:
    with _store(mode).cursor() as cur:
        return cur.execute("SELECT max(performed_at::DATE) FROM act").fetchone()[0]


def load_periods(
    mode: str | None,
    group: str,
    start: date,
    end: date,
    past_start: date,
    past_end: date,
    *,
    staging: bool = False,
    until_june: bool = False,
    modalities: tuple[str, ...] = (),
) -> tuple:
    store = _store(mode)
    # Only periods ending strictly before a recorded first treatment qualify.
    staged = selections(store)
    staging_only = bool(staging or until_june or modalities)
    eligible = {
        patient
        for patient, case in staged.items()
        if not filter_reason(case, until_june, modalities)
    }
    phases = {}
    for patient in eligible:
        case = staged[patient]
        phases.update(
            {row.row: "staging" for row in case.images if row.at and not row.catalog_ambiguous}
        )
        for row in case.rows:
            if row.at is None:
                continue
            if row.kind in TREATMENT:
                phases[row.row] = "treatment"
            elif row.row not in phases and _before(case.first_treatment, row) is True:
                phases[row.row] = "after_first_treatment"
    query = _EVENTS.format(group_sql=_GROUP_SQL) + _QUERY.format(group_sql=_GROUP_SQL)
    output = []
    quality = {}
    with store.cursor() as cur:
        blocked = [
            raw
            for (raw,) in cur.execute("SELECT DISTINCT status FROM act").fetchall()
            if NON_PERFORMED.search(_normalized(raw))
        ]
        for name, first, last in (("current", start, end), ("historical", past_start, past_end)):
            before_treatment = {
                patient
                for patient, case in staged.items()
                if patient in eligible and case.day_zero > last
            }
            params = [
                group,
                group,
                not staging_only,
                sorted(eligible) if staging_only else [],
                blocked,
                first,
                first,
                last,
                last,
                True,
                [],
                True,
                [],
            ]
            rows = []
            excluded = {}
            result = cur.execute(query, params)
            while batch := result.fetchmany(4096):
                for (
                    patient,
                    metric,
                    label,
                    previous,
                    service,
                    segment,
                    repeated,
                    seq,
                    hours,
                    why,
                ) in batch:
                    if why:
                        excluded[why] = excluded.get(why, 0) + 1
                    rows.append(
                        Observation(
                            patient,
                            (metric, label, previous, service),
                            segment,
                            hours,
                            repeated,
                            patient in before_treatment,
                            why,
                            phases.get(seq),
                        )
                    )
            output.append(rows)
            quality[name] = {
                "observations": len(rows),
                "patients": len({row.patient for row in rows}),
                "excluded_by_reason": excluded,
            }
    return store.label, *output, quality
