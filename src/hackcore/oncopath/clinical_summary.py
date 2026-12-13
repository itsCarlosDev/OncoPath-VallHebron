"""Clinical summary of documented staging milestones for OncoPath."""

from __future__ import annotations

from typing import Any

from hackcore.oncopath.leader import ranked_leader
from hackcore.patients.journeys import PatientsError, _store
from hackcore.patients.stats import describe
from hackcore.patients.variants import frequent_variants

# Labels describe the prototype sections, not classification or benchmark rules.
SCENARIOS = (
    ("colon_resectable", "Colon resecable"),
    ("rectal_resectable", "Recto resecable"),
    ("metastatic_potentially_resectable", "Metastásico potencialmente resecable"),
    ("metastatic_unresectable", "Metastásico irresecable"),
    ("emergency", "Vía de urgencias"),
)


def _row(key: str, label: str, *, patients: int | None, denominator: int) -> dict:
    return {
        "id": key,
        "label": label,
        "patients": patients,
        "pct": patients / denominator if patients is not None and denominator else None,
        "most_frequent": None,
        "start_to_treatment": None,
        "end_to_treatment": None,
        "guide": None,
        "deviation_days": None,
        "evaluability": "observed" if patients is not None else "not_evaluable",
        "can_overlap": key == "emergency",
    }


def summary(
    mode: str | None = None,
    *,
    until_june: bool = False,
    modalities: tuple[str, ...] = (),
) -> dict[str, Any]:
    try:
        from hackcore.patients.staging import MODALITIES, filter_reason, selections
    except ModuleNotFoundError as exc:
        if exc.name != "hackcore.patients.staging":
            raise
        raise PatientsError(503, "Pendiente incorporar el motor de estadiaje.") from exc

    if set(modalities) - set(MODALITIES):
        raise PatientsError(422, "Modalidad de estadiaje no válida.")
    store = _store(mode)
    cases = [
        case
        for case in selections(store).values()
        if not filter_reason(case, until_june, modalities)
    ]
    ranked = frequent_variants(
        mode,
        level="description",
        top=1,
        cohort="staging",
        until_june=until_june,
        modalities=modalities,
        store=store,
    )
    denominator = ranked["denominator"]["patients"]
    if len(cases) != denominator:
        raise PatientsError(422, "La población de estadiaje y la de variantes no son comparables.")
    baseline = {
        "most_frequent": ranked_leader(
            ranked, mode, level="description", cohort="staging", store=store
        ),
        "start_to_treatment": describe(
            [(case.day_zero - case.start.at.date()).days for case in cases]
        ),
        "end_to_treatment": describe([(case.day_zero - case.end.at.date()).days for case in cases]),
    }
    global_row = (
        _row("all", "Global · estadiaje elegible", patients=denominator, denominator=denominator)
        | baseline
    )
    unknown = (
        _row("unknown", "Estado clínico desconocido", patients=denominator, denominator=denominator)
        | baseline
    )
    return {
        "synthetic": store.synthetic,
        "source": store.label,
        "denominator": denominator,
        "filters": {"until_june": until_june, "modalities": sorted(set(modalities))},
        "rows": [
            global_row,
            *[_row(key, label, patients=None, denominator=denominator) for key, label in SCENARIOS],
            unknown,
        ],
        "guide_status": "not_configured",
        "definitions": {
            "start": "Primera imagen de estadiaje reconocida antes del primer tratamiento.",
            "end": "Última imagen de estadiaje reconocida antes del primer tratamiento.",
            "unit": "Días de calendario hasta el primer tratamiento documentado.",
            "classification": "No hay un clasificador autorizado para estos escenarios. "
            "Urgencias puede solaparse con otros estados.",
            "guide": "La maqueta sintética no acredita objetivos clínicos. "
            "Sin objetivo validado para el mismo hito, no se calcula desviación.",
        },
    }
