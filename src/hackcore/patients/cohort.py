"""Recorrido medio por localización del tumor: Colon frente a Recto.

Definiciones (todas salen del fichero; no se infiere nada clínico):

- Grupo de cada paciente, con los códigos CIE-10 de `DIAG_ONCOLOGIC_EPISODI` de todas sus
  prestaciones: **Colon** si solo tiene C18; **Recto** si tiene C19 (unión rectosigmoidea) o C20
  y ningún C18. Es la agrupación habitual de los registros de cáncer (SEER: "Rectum and
  Rectosigmoid Junction" = C19-C20). Los pacientes con C18 y C19/C20 a la vez ("mixtos") y los
  que no tienen ningún C18-C20 se excluyen y se cuentan.
- Día 0 = primera prestación realizada del paciente dentro del fichero. No es la fecha de
  diagnóstico: el fichero empieza el 01/01/2024 y muchos pacientes ya estaban en seguimiento.
- Cohortes (`cohort`):
  - `all`: todos los pacientes Colon y Recto.
  - `incident`: excluye a los que empiezan en los primeros `WASHOUT_DAYS` días del fichero.
  - `confirmed`: solo pacientes cuyo recorrido diagnóstico-terapéutico consta en el fichero, es
    decir, con al menos una prestación realizada de cada criterio de `START_CRITERIA`: primera
    visita médica, colonoscopia, algún TC y alguna de TENOINV / PROCED IQ / PRÒTESIS.
- Paso del recorrido = tipo de prestación (`TIPUS_PRESTACIO`), prestación concreta
  (`DESCR_PRESTACIO`) o hito de `MILESTONES` (los criterios anteriores). Para cada paciente se
  mide el tiempo desde el día 0 hasta la primera vez que aparece. El recorrido medio de cada
  grupo ordena los pasos por su tiempo central (mediana o media según la normalidad, ver
  `stats.py`). Además del recorrido de Colon y de Recto se describe el de ambos juntos
  (`total`), sin prueba estadística.

El tiempo hasta un paso solo cuenta a quien lo alcanza dentro del fichero (censura a la
derecha); por eso se publica siempre junto al porcentaje de pacientes que lo alcanza.
"""

from __future__ import annotations

import math
from collections import defaultdict
from datetime import timedelta
from typing import Any

import pyarrow as pa

from hackcore.patients import stats
from hackcore.patients.journeys import PatientsError, _store
from hackcore.patients.staging import (
    JUNE_CUTOFF,
    LABELS,
    MODALITIES,
    Selection,
    filter_reason,
    selections,
    staging_summary,
)

GROUPS = ("colon", "recte")
ALL = (*GROUPS, "total")  # `total` = Colon + Recto, solo descriptivo
GROUP_LABELS = {"colon": "Colon (C18)", "recte": "Recto (C19–C20)", "total": "Colon + Recto"}
COHORTS = ("all", "incident", "confirmed", "staging")
WASHOUT_DAYS = 60

# Criterios de «inicio confirmado aquí», con los valores literales del fichero.
FIRST_VISIT = ("Primera visita", "Primera visita telefònica", "Primera visita videoconsulta")
COLONOSCOPY = "Colonoscòpia"
TC_PREFIX = "TC "  # 36 prestaciones distintas: «TC d'abdomen amb contrast», «TC colonoscòpia»…
TREATMENT_TYPES = ("TENOINV", "PROCED IQ", "PRÒTESIS")
START_CRITERIA = [
    {"key": "first_visit", "label": "Primera visita médica", "values": list(FIRST_VISIT),
     "field": "DESCR_PRESTACIO"},
    {"key": "colonoscopy", "label": "Colonoscopia", "values": [COLONOSCOPY],
     "field": "DESCR_PRESTACIO"},
    {"key": "tc", "label": "Algún TC", "values": [TC_PREFIX + "…"], "field": "DESCR_PRESTACIO"},
    {"key": "treatment", "label": "TENOINV, PROCED IQ o PRÒTESIS", "values": list(TREATMENT_TYPES),
     "field": "TIPUS_PRESTACIO"},
]  # fmt: skip
MILESTONE_ALL_TREATMENT = "TENOINV / PROCED IQ / PRÒTESIS (cualquiera)"
MILESTONE_TC = "TC (cualquiera)"
MILESTONE_FIRST_VISIT = "Primera visita"
MIN_STEP_COVERAGE = 0.01  # tipo: aparece en ≥ 1 % de los pacientes de algún grupo
ACTIVITY_STEP_COVERAGE = 0.15  # prestación concreta: ≥ 15 % de algún grupo
MAX_ACTIVITY_STEPS = 16
TOP_TRANSITIONS = 10
DAY = 86_400.0

_GROUP_SQL = """
SELECT nhc, first_at, last_at, n_activities, n_episodes, n_types, duration_days,
       CASE WHEN h18 AND hr THEN 'mixto' WHEN h18 THEN 'colon' WHEN hr THEN 'recte'
            ELSE 'otro' END AS grp
FROM (
  SELECT *,
    list_has_any(list_transform(diag_codes, x -> split_part(x, '.', 1)), ['C18']) AS h18,
    list_has_any(list_transform(diag_codes, x -> split_part(x, '.', 1)), ['C19', 'C20']) AS hr
  FROM pat
)
"""


def _finite(value: Any) -> Any:
    """JSON sin NaN ni infinitos."""
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {k: _finite(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_finite(v) for v in value]
    return value


def _central(test: dict[str, Any]) -> str:
    return "mean" if test.get("parametric") else "median"


def _by_group() -> dict[str, list[float]]:
    return {g: [] for g in ALL}


def _add(target: dict[str, list[float]], grp: str, value: float) -> None:
    if grp in GROUPS:
        target[grp].append(value)
    target["total"].append(value)


def _summary_metrics(cur, cohort: dict[str, str], activity="act") -> list[dict[str, Any]]:
    timestamp = "performed_at" if activity == "act" else "CAST(performed_at AS DATE)"
    people = (
        "pat"
        if activity == "act"
        else f"""(
      SELECT nhc, count(*) AS n_activities, count(DISTINCT episode) AS n_episodes,
             count(DISTINCT type) AS n_types,
             (epoch(max({timestamp})) - epoch(min({timestamp}))) / 86400.0 AS duration_days
      FROM {activity} GROUP BY nhc
    )"""
    )
    rows = cur.execute(
        f"""
        SELECT p.nhc, p.n_activities, p.n_episodes, p.n_types, p.duration_days,
               d.days_with_activity, d.median_gap
        FROM {people} p JOIN (
          SELECT nhc, count(DISTINCT CAST(performed_at AS DATE)) AS days_with_activity,
                 median(gap) / 86400.0 AS median_gap
          FROM (
            SELECT nhc, performed_at,
                   epoch({timestamp}) - epoch(lag({timestamp}) OVER
                     (PARTITION BY nhc ORDER BY performed_at, seq)) AS gap
            FROM {activity} WHERE performed_at IS NOT NULL
          ) GROUP BY nhc
        ) d USING (nhc)
        ORDER BY p.nhc
        """
    ).fetchall()
    metrics = [
        ("n_activities", "Prestaciones por paciente", "prestaciones", 1),
        ("duration_days", "Duración del recorrido observado", "días", 4),
        ("days_with_activity", "Días con alguna prestación", "días", 5),
        ("n_episodes", "Episodios por paciente", "episodios", 2),
        ("n_types", "Tipos de prestación distintos", "tipos", 3),
        ("median_gap", "Intervalo mediano entre prestaciones", "días", 6),
        ("rate_30d", "Prestaciones por cada 30 días de recorrido", "prestaciones/30 d", None),
    ]
    values = {m[0]: _by_group() for m in metrics}
    for r in rows:
        grp = cohort.get(r[0])
        if grp is None:
            continue
        for key, _, _, idx in metrics:
            if idx is not None and r[idx] is not None:
                _add(values[key], grp, float(r[idx]))
        if r[4] is not None and r[4] >= 30:  # tasa solo con ≥ 30 días observados
            _add(values["rate_30d"], grp, float(r[1]) / float(r[4]) * 30.0)
    out = []
    for key, label, unit, _ in metrics:
        v = values[key]
        test = stats.compare(v["colon"], v["recte"])
        out.append(
            {
                "key": key,
                "label": label,
                "unit": unit,
                "central": _central(test),
                **{g: stats.describe(v[g]) for g in ALL},
                "test": test,
            }
        )
    stats.holm([m["test"] for m in out])
    return out


def _milestone_sql() -> tuple[str, list[Any]]:
    """Hitos de la vía: criterios de inicio y cada tipo de tratamiento, con valores literales."""
    marks = ", ".join("?" for _ in FIRST_VISIT)
    types = ", ".join("?" for _ in TREATMENT_TYPES)
    sql = f"""
        SELECT nhc, step, min(performed_at), count(*) FROM (
          SELECT nhc, performed_at, ? AS step FROM act WHERE description IN ({marks})
          UNION ALL SELECT nhc, performed_at, description FROM act WHERE description = ?
          UNION ALL SELECT nhc, performed_at, ? FROM act WHERE starts_with(description, ?)
          UNION ALL SELECT nhc, performed_at, type FROM act WHERE type IN ({types})
          UNION ALL SELECT nhc, performed_at, ? FROM act WHERE type IN ({types})
        ) WHERE performed_at IS NOT NULL GROUP BY 1, 2 ORDER BY 1, 2
    """
    params = [
        MILESTONE_FIRST_VISIT, *FIRST_VISIT, COLONOSCOPY, MILESTONE_TC, TC_PREFIX,
        *TREATMENT_TYPES, MILESTONE_ALL_TREATMENT, *TREATMENT_TYPES,
    ]  # fmt: skip
    return sql, params


def _steps(cur, level: str, cohort: dict[str, str], first: dict[str, Any], sizes, staged=None):
    if staged is not None:
        rows = _staging_steps(staged, level)
    elif level == "milestone":
        sql, params = _milestone_sql()
        rows = cur.execute(sql, params).fetchall()
    else:
        column = "type" if level == "type" else "description"
        rows = cur.execute(
            f"SELECT nhc, {column}, min(performed_at), count(*) FROM act "
            f"WHERE performed_at IS NOT NULL AND {column} IS NOT NULL GROUP BY 1, 2 ORDER BY 1, 2"
        ).fetchall()
    times: dict[str, dict[str, list[float]]] = defaultdict(_by_group)
    counts: dict[str, dict[str, list[float]]] = defaultdict(_by_group)
    for nhc, step, at, n in rows:
        grp = cohort.get(nhc)
        if grp is None:
            continue
        day = (
            (at.date() - first[nhc].date()).days
            if staged is not None
            else ((at - first[nhc]).total_seconds() / DAY)
        )
        _add(times[step], grp, day)
        _add(counts[step], grp, float(n))

    def coverage(step: str) -> float:
        return max(
            len(times[step][g]) / sizes[g] if sizes[g] else 0.0
            for g in (ALL if staged is not None else GROUPS)
        )

    threshold = {"type": MIN_STEP_COVERAGE, "activity": ACTIVITY_STEP_COVERAGE}.get(level, 0.0)
    chosen = sorted(
        (s for s in times if coverage(s) >= threshold), key=lambda s: (-coverage(s), s)
    )
    if level == "activity":
        chosen = chosen[:MAX_ACTIVITY_STEPS]
    steps = []
    for step in chosen:
        t, c = times[step], counts[step]
        test = stats.compare(t["colon"], t["recte"])
        reach = stats.compare_proportions(
            len(t["colon"]), sizes["colon"], len(t["recte"]), sizes["recte"]
        )
        item: dict[str, Any] = {
            "step": step,
            "central": _central(test),
            "time_test": test,
            "reach_test": reach,
        }
        for g in ALL:
            item[g] = {
                "reached": len(t[g]),
                "pct": len(t[g]) / sizes[g] if sizes[g] else None,
                "time": stats.describe(t[g]),
                "occurrences": stats.describe(c[g]),
            }
        steps.append(item)
    stats.holm([s["time_test"] for s in steps])
    stats.holm([s["reach_test"] for s in steps])
    return {"steps": steps, "candidates": len(times), "threshold": threshold}


def _staging_steps(staged: dict[str, Selection], level: str):
    for nhc, case in sorted(staged.items()):
        modalities = defaultdict(list)
        if level == "milestone":
            yield nhc, "Inicio de estadiaje", case.start.at, 1
            yield nhc, "Fin de estadiaje", case.end.at, 1
            yield nhc, "Primer tratamiento", case.first_treatment.at, 1
            for event in [*case.images, *case.treatments]:
                modalities[LABELS[event.kind]].append(event.at)
        else:
            for event in case.rows:
                label = event.activity_type if level == "type" else event.label
                if label and event.at:
                    modalities[label].append(event.at)
        for label, times in modalities.items():
            yield nhc, label, min(times), len(times)


def _ranked(agg: dict[str, dict[Any, Any]], sizes, limit: int, row) -> dict[str, list[Any]]:
    return {
        g: [row(k, v, sizes[g]) for k, v in sorted(agg[g].items(), key=_rank_key)[:limit]]
        for g in ALL
    }


def _rank_key(kv: tuple[Any, Any]) -> tuple[Any, ...]:
    k, v = kv
    return (-(v[0] if isinstance(v, list) else v), str(k))


def _transitions(
    cur, cohort: dict[str, str], sizes, activity="act"
) -> dict[str, list[dict[str, Any]]]:
    rows = cur.execute(
        f"""
        SELECT nhc, prev, type, count(*) FROM (
          SELECT nhc, type, lag(type) OVER (PARTITION BY nhc ORDER BY performed_at, seq) AS prev
          FROM {activity} WHERE performed_at IS NOT NULL AND type IS NOT NULL
        ) WHERE prev IS NOT NULL AND prev <> type GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
        """
    ).fetchall()
    agg: dict[str, dict[tuple[str, str], list[int]]] = {g: defaultdict(lambda: [0, 0]) for g in ALL}
    for nhc, prev, nxt, n in rows:
        grp = cohort.get(nhc)
        if grp is not None:
            for g in (grp, "total") if grp in GROUPS else ("total",):
                agg[g][(prev, nxt)][0] += 1
                agg[g][(prev, nxt)][1] += int(n)
    return _ranked(
        agg,
        sizes,
        TOP_TRANSITIONS,
        lambda k, v, size: {
            "from": k[0],
            "to": k[1],
            "patients": v[0],
            "pct": v[0] / size if size else None,
            "count": v[1],
        },
    )


def _first_steps(
    cur, cohort: dict[str, str], sizes, activity="act"
) -> dict[str, list[dict[str, Any]]]:
    rows = cur.execute(
        f"SELECT nhc, arg_min(type, (performed_at, seq)) FROM {activity} "
        "WHERE performed_at IS NOT NULL GROUP BY nhc ORDER BY nhc"
    ).fetchall()
    agg: dict[str, dict[str, int]] = {g: defaultdict(int) for g in ALL}
    for nhc, t in rows:
        grp = cohort.get(nhc)
        if grp is not None:
            if grp in GROUPS:
                agg[grp][t or "Sin tipo"] += 1
            agg["total"][t or "Sin tipo"] += 1
    return _ranked(
        agg,
        sizes,
        6,
        lambda k, v, size: {"value": k, "patients": v, "pct": v / size if size else None},
    )


def _criteria(cur) -> dict[str, dict[str, bool]]:
    """Por paciente, qué criterios de inicio confirmado cumple (con prestación realizada)."""
    marks = ", ".join("?" for _ in FIRST_VISIT)
    types = ", ".join("?" for _ in TREATMENT_TYPES)
    rows = cur.execute(
        f"""
        SELECT nhc,
               bool_or(description IN ({marks})),
               bool_or(description = ?),
               bool_or(starts_with(description, ?)),
               bool_or(type IN ({types}))
        FROM act WHERE performed_at IS NOT NULL GROUP BY nhc
        """,
        [*FIRST_VISIT, COLONOSCOPY, TC_PREFIX, *TREATMENT_TYPES],
    ).fetchall()
    keys = [c["key"] for c in START_CRITERIA]
    return {r[0]: {k: bool(v) for k, v in zip(keys, r[1:], strict=True)} for r in rows}


def cohort_pathways(
    cohort: str = "all",
    mode: str | None = None,
    incident: bool | None = None,
    *,
    until_june: bool = False,
    modalities: tuple[str, ...] = (),
) -> dict[str, Any]:
    if incident:  # compatibilidad con la versión anterior del endpoint
        cohort = "incident"
    if cohort not in COHORTS:
        raise ValueError(f"cohort debe ser uno de {COHORTS}")
    if any(key not in MODALITIES for key in modalities) or (
        cohort != "staging" and (until_june or modalities)
    ):
        raise PatientsError(422, "Los filtros de estadiaje requieren la cohorte clínica.")
    modalities = tuple(sorted(set(modalities)))
    store = _store(mode)
    key = ("cohort_pathways", cohort, until_june, modalities)
    if key in store.cache:
        return store.cache[key]
    cur = store.cursor()
    start, end = cur.execute("SELECT min(performed_at), max(performed_at) FROM act").fetchone()
    cutoff = start + timedelta(days=WASHOUT_DAYS) if start and cohort == "incident" else None
    is_staging = cohort == "staging"
    criteria = {} if is_staging else _criteria(cur)
    candidates = selections(store) if is_staging else {}
    staged: dict[str, Selection] = {}
    population = []
    excluded = {"mixto": 0, "otro": 0, "inicio_no_observado": 0, "inicio_no_confirmado": 0}
    funnel = {g: {c["key"]: 0 for c in START_CRITERIA} | {"all": 0, "base": 0} for g in ALL}
    members: dict[str, str] = {}
    first: dict[str, Any] = {}
    for nhc, first_at, *_rest, grp in cur.execute(_GROUP_SQL + "ORDER BY nhc").fetchall():
        if is_staging:
            case = candidates.get(nhc)
            population.append(case)
            reason = filter_reason(case, until_june, modalities)
            if reason:
                excluded[reason] = excluded.get(reason, 0) + 1
                continue
            staged[nhc] = case
            members[nhc] = grp
            first[nhc] = case.first_treatment.at
            continue
        if grp in excluded:
            excluded[grp] += 1
            continue
        if first_at is None:
            continue
        met = criteria.get(nhc, {})
        for g in (grp, "total"):
            funnel[g]["base"] += 1
            for c in START_CRITERIA:
                funnel[g][c["key"]] += int(met.get(c["key"], False))
            funnel[g]["all"] += int(bool(met) and all(met.values()))
        if cutoff is not None and first_at < cutoff:
            excluded["inicio_no_observado"] += 1
            continue
        if cohort == "confirmed" and not (met and all(met.values())):
            excluded["inicio_no_confirmado"] += 1
            continue
        members[nhc] = grp
        first[nhc] = first_at
    sizes = {g: sum(1 for v in members.values() if v == g) for g in GROUPS}
    sizes["total"] = len(members)
    analysis = {}
    activity = "act"
    if is_staging:
        # Reuse variant grouping and denominator for the variability indicator shown here.
        from hackcore.patients.variants import frequent_variants

        variations = frequent_variants(
            mode, cohort="staging", until_june=until_june, modalities=modalities, top=1, store=store
        )
        analysis = {
            **staging_summary(store, staged, population),
            "until": JUNE_CUTOFF.isoformat() if until_june else None,
            "modalities": list(modalities),
            "unclassified_site": sizes["total"] - sizes["colon"] - sizes["recte"],
            "variability": {
                "distinct_variants": variations["variants_total"],
                "top_variant_pct": variations["coverage"]["pct"],
            },
        }
        rows = pa.array([row.row for case in staged.values() for row in case.rows], type=pa.int64())
        cur.register("staging_rows", pa.table({"seq": rows}))
        activity = "(SELECT a.* FROM act a JOIN staging_rows s USING (seq))"
    result = _finite(
        {
            "synthetic": store.synthetic,
            "source": store.label,
            # Calidad de la fuente común (p. ej. filas excluidas por QC_DECISION).
            "quality": dict(store.quality),
            "cohort": cohort,
            "incident": cohort == "incident",
            "groups": [{"key": g, "label": GROUP_LABELS[g], "patients": sizes[g]} for g in GROUPS],
            "total": {
                "key": "total",
                "label": "Cohorte clínica" if is_staging else GROUP_LABELS["total"],
                "patients": sizes["total"],
            },
            "excluded": excluded,
            "criteria": {"items": START_CRITERIA, "funnel": funnel},
            "window": {
                "start": start.isoformat() if start else None,
                "end": end.isoformat() if end else None,
                "cutoff": cutoff.isoformat() if cutoff else None,
                "washout_days": WASHOUT_DAYS,
            },
            "method": {
                "normality": "D'Agostino-Pearson K² por grupo (α = 0,05; n ≥ 20)",
                "parametric": "Media ± DE, t de Welch, IC 95 % de la diferencia, d de Cohen",
                "nonparametric": "Mediana [Q1–Q3], U de Mann-Whitney, IC 95 % bootstrap de la "
                "diferencia de medianas, correlación biserial de rangos",
                "proportions": "χ² con corrección de Yates (Fisher exacta si esperado < 5); "
                "IC 95 % de la diferencia por Newcombe (Wilson)",
                "multiplicity": "Holm dentro de cada familia de pruebas",
                "alpha": stats.ALPHA,
                "bootstrap": {"reps": stats.BOOTSTRAP_REPS, "seed": stats.BOOTSTRAP_SEED},
            },
            "summary": _summary_metrics(cur, members, activity),
            "levels": {
                level: _steps(cur, level, members, first, sizes, staged if is_staging else None)
                for level in ("milestone", "type", "activity")
            },
            "transitions": _transitions(cur, members, sizes, activity),
            "first_steps": _first_steps(cur, members, sizes, activity),
            **({"staging": analysis} if is_staging else {}),
        }
    )
    if is_staging:
        cur.unregister("staging_rows")
    store.cache[key] = result
    return result


__all__ = ["ALL", "COHORTS", "GROUPS", "START_CRITERIA", "cohort_pathways"]
