"""Variantes frecuentes de recorrido: secuencias completas de prestaciones y su frecuencia.

NO es el recorrido medio (``cohort.py``, que ordena pasos por su tiempo central): aquí se agrupan
los pacientes por la **secuencia completa** de prestaciones que han tenido, y se cuenta cuántos
siguen cada una.

Definiciones (todas salen del fichero; no se imputa nada):

- Denominador: pacientes del grupo elegido con al menos una prestación realizada, con fecha y
  etiqueta (no vacía). Se informan aparte los pacientes sin ninguna (``excluded``). El grupo es
  ``all`` o, con el diagnóstico de ``cohort.py``, ``colon`` / ``recte``.
- Paso = ``TIPUS_PRESTACIO`` (``level="type"``) o ``DESCR_PRESTACIO`` (``level="description"``).
- Orden de cada paciente: fecha/hora de realización y, a igualdad, orden de fila (estable). Las
  prestaciones simultáneas no tienen orden clínico establecido: se marcan (``with_simultaneous``).
- ``collapse=True`` (por defecto) funde repeticiones consecutivas del mismo paso en una sola
  aparición; con ``False`` se conserva cada prestación. Una repetición legítima nunca se elimina
  del fichero: solo se agrupa en la secuencia.
- Variante = secuencia completa. Orden: más pacientes primero; a igualdad, orden alfabético de la
  secuencia (determinista). Se devuelven las ``top`` primeras y la cobertura que suman.
- Tiempo entre prestaciones consecutivas (en días, con decimales): desde el primer momento de un
  paso hasta el primero del siguiente, entre los pacientes de la variante. Sin hora en el fichero
  el valor es un datetime a las 00:00, así que la precisión del intervalo es la del dato original.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from hackcore.patients import stats
from hackcore.patients.cohort import _GROUP_SQL, GROUP_LABELS
from hackcore.patients.journeys import PatientsError, Store, _store
from hackcore.patients.staging import JUNE_CUTOFF, MODALITIES, _before, filter_reason, selections

LEVELS = ("type", "description")
GROUPS = ("all", "colon", "recte")
MAX_TOP = 50
MAX_STEPS_SHOWN = 60
EXAMPLES = 3
DAY = 86_400.0


def _gap_stats(values: list[float]) -> dict[str, Any]:
    d = stats.describe(values)
    return {k: d[k] for k in ("n", "mean", "median", "q1", "q3", "min", "max")}


def frequent_variants(
    mode: str | None = None,
    *,
    level: str = "type",
    group: str = "all",
    top: int = 10,
    collapse: bool = True,
    cohort: str = "all",
    until_june: bool = False,
    modalities: tuple[str, ...] = (),
    store: Store | None = None,
) -> dict[str, Any]:
    if level not in LEVELS or group not in GROUPS or not 1 <= top <= MAX_TOP:
        raise PatientsError(422, "Parámetros no válidos para las variantes.")
    if (
        cohort not in ("all", "staging")
        or any(key not in MODALITIES for key in modalities)
        or (cohort != "staging" and (until_june or modalities))
    ):
        raise PatientsError(422, "Los filtros de estadiaje requieren la cohorte clínica.")
    modalities = tuple(sorted(set(modalities)))
    store = store if store is not None else _store(mode)
    key = ("variants", level, group, top, collapse, cohort, until_june, modalities)
    if key in store.cache:
        return store.cache[key]
    cur = store.cursor()
    members: dict[str, str] | None = None
    if group != "all":
        members = {r[0]: r[-1] for r in cur.execute(_GROUP_SQL).fetchall()}
    total_patients = cur.execute("SELECT count(*) FROM pat").fetchone()[0]
    column = "type" if level == "type" else "description"
    if cohort == "staging":
        rows = []
        for nhc, case in selections(store).items():
            if filter_reason(case, until_june, modalities):
                continue
            origin = case.day_zero
            labels, times, events = [], [], []
            for event in case.rows:
                label = event.activity_type if level == "type" else event.label
                if not label or not event.at:
                    continue
                labels.append(label)
                # Fecha local como día relativo. Conserva el orden observado sin inventar horas.
                times.append((event.at.date() - origin).days * DAY)
                events.append(event)
            rows.append((nhc, labels, times, events))
    else:
        rows = [
            (*row, None)
            for row in cur.execute(
                f"SELECT nhc, list({column} ORDER BY performed_at, seq), "
                "list(epoch(performed_at) ORDER BY performed_at, seq) "
                f"FROM act WHERE performed_at IS NOT NULL AND {column} IS NOT NULL "
                f"AND trim({column}) <> '' GROUP BY nhc"
            ).fetchall()
        ]
    groups: dict[tuple[str, ...], dict[str, Any]] = {}
    denominator = 0
    for nhc, labels, times, events in rows:
        if members is not None and members.get(nhc) != group:
            continue
        if not labels:
            continue
        denominator += 1
        steps: list[str] = []
        starts: list[float] = []
        simultaneous = False
        previous = None
        for i, (label, at) in enumerate(zip(labels, times, strict=True)):
            if collapse and steps and steps[-1] == label:
                continue
            if starts:
                if events is None:
                    simultaneous |= at == starts[-1]
                else:
                    simultaneous |= _before(previous, events[i]) is None
            steps.append(label)
            starts.append(float(at))
            if events is not None:
                previous = events[i]
        variant = groups.setdefault(
            tuple(steps),
            {"nhc": [], "gaps": defaultdict(list), "anchors": defaultdict(list), "simultaneous": 0},
        )
        variant["nhc"].append(nhc)
        variant["simultaneous"] += int(simultaneous)
        for i in range(len(steps) - 1):
            variant["gaps"][i].append((starts[i + 1] - starts[i]) / DAY)
        if events is not None:
            for i, start in enumerate(starts[:MAX_STEPS_SHOWN]):
                variant["anchors"][i].append(start / DAY)
    ranked = sorted(groups.items(), key=lambda kv: (-len(kv[1]["nhc"]), kv[0]))
    shown = ranked[:top]
    covered = sum(len(v["nhc"]) for _, v in shown)
    result = {
        "synthetic": store.synthetic,
        "source": store.label,
        "level": level,
        "group": {"key": group, "label": "Todos" if group == "all" else GROUP_LABELS[group]},
        "collapse_repeats": collapse,
        "denominator": {
            "patients": denominator,
            "definition": "pacientes del grupo con prestación realizada, con fecha y etiqueta",
            "patients_in_source": int(total_patients),
            "excluded": int(total_patients) - denominator if group == "all" else None,
        },
        "variants_total": len(groups),
        "coverage": {
            "patients": covered,
            "pct": covered / denominator if denominator else None,
            "shown": len(shown),
        },
        "variants": [
            {
                "rank": i,
                "steps": list(steps[:MAX_STEPS_SHOWN]),
                "n_steps": len(steps),
                "truncated": len(steps) > MAX_STEPS_SHOWN,
                "patients": len(v["nhc"]),
                "pct": len(v["nhc"]) / denominator if denominator else None,
                "with_simultaneous": v["simultaneous"],
                "gaps_days": [
                    _gap_stats(v["gaps"][j])
                    for j in range(min(len(steps) - 1, MAX_STEPS_SHOWN - 1))
                ],
                "examples": sorted(v["nhc"])[:EXAMPLES],
                **(
                    {
                        "days_from_treatment": [
                            _gap_stats(v["anchors"][j])
                            for j in range(min(len(steps), MAX_STEPS_SHOWN))
                        ]
                    }
                    if cohort == "staging"
                    else {}
                ),
            }
            for i, (steps, v) in enumerate(shown, start=1)
        ],
        "method": {
            "ordering": "más pacientes primero; a igualdad, orden alfabético de la secuencia",
            "gap": (
                "días de calendario entre pasos; día 0 en el primer tratamiento"
                if cohort == "staging"
                else "días entre el primer momento de cada paso y el del siguiente, por paciente"
            ),
            "ties": (
                "empates de hora o registros del mismo día con hora desconocida"
                if cohort == "staging"
                else "prestaciones simultáneas: sin orden clínico establecido; se cuentan"
            ),
            "not_mean_pathway": "No es el recorrido medio: agrupa por secuencia completa",
        },
        **(
            {
                "staging": {
                    "until": JUNE_CUTOFF.isoformat() if until_june else None,
                    "modalities": list(modalities),
                }
            }
            if cohort == "staging"
            else {}
        ),
    }
    store.cache[key] = result
    return result
