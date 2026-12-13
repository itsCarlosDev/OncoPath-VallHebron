"""OncoPath navigation backed by the shared processed patient source."""

from __future__ import annotations

from collections import Counter
from typing import Any

from hackcore.oncopath.leader import ranked_leader
from hackcore.patients import variants as variant_engine
from hackcore.patients.journeys import PatientsError
from hackcore.patients.variants import frequent_variants

# Navigation taxonomy from the authorized synthetic functional reference. These
# are presentation categories only; source activity labels are never clinically
# reclassified and unknown labels remain visible under "other".
MACROS = (
    {
        "id": "M_PV",
        "label": "Primera visita",
        "subcategories": ["pv_cgc", "pv_onc", "pv_ort", "pv_cgh"],
    },
    {
        "id": "M_IMG",
        "label": "Estadiaje por imagen",
        "subcategories": ["tc", "rm_rect", "rm_hep", "pet"],
    },
    {"id": "M_DIAG", "label": "Diagnóstico / AP", "subcategories": ["colono", "ap", "mol"]},
    {"id": "M_URG", "label": "Urgencias", "subcategories": ["urg"]},
    {"id": "M_COM", "label": "Comité de tumores", "subcategories": ["com_pre", "com_post"]},
    {"id": "M_TRT", "label": "Tratamiento", "subcategories": ["cirugia", "qt", "rt", "stent"]},
)


def macro_catalog() -> dict[str, Any]:
    return {
        "macros": list(MACROS),
        "classification": "presentation taxonomy only; no source activity is clinically classified",
    }


def _long_intervals(variants: list[dict], denominator: int) -> list[dict]:
    findings = []
    for variant in variants:
        for index, gap in enumerate(variant["gaps_days"]):
            if gap["median"] is None:
                continue
            findings.append(
                {
                    "variant_rank": variant["rank"],
                    "from": variant["steps"][index],
                    "to": variant["steps"][index + 1],
                    "patients_measured": gap["n"],
                    "denominator": denominator,
                    "cohort_pct": gap["n"] / denominator if denominator else None,
                    "days": gap,
                }
            )
    return sorted(findings, key=lambda row: (-row["days"]["median"], -row["patients_measured"]))[:5]


def explore(
    mode: str | None = None,
    *,
    group: str = "all",
    level: str = "type",
    path: list[str] | None = None,
    top: int = 50,
    collapse: bool = True,
    cohort: str = "all",
    until_june: bool = False,
    modalities: tuple[str, ...] = (),
) -> dict[str, Any]:
    """Return observed variants and progressively narrowed next-step statistics."""
    if group not in ("all", "colon", "recte") or level not in ("type", "description"):
        raise PatientsError(422, "Filtros de OncoPath no válidos.")
    path = path or []
    store = variant_engine._store(mode)
    result = frequent_variants(
        mode,
        store=store,
        level=level,
        group=group,
        top=top,
        collapse=collapse,
        cohort=cohort,
        until_june=until_june,
        modalities=modalities,
    )
    # Aggregate API: the shared variants endpoint also carries example patient IDs.
    variants = [{k: v for k, v in row.items() if k != "examples"} for row in result["variants"]]
    most_frequent = ranked_leader(
        result,
        mode,
        level=level,
        cohort=cohort,
        collapse=collapse,
        store=store,
    )
    if path:
        variants = [v for v in variants if v["steps"][: len(path)] == path]
    selected_returned_patients = sum(v["patients"] for v in variants)
    next_counts: dict[str, int] = {}
    for variant in variants:
        if len(variant["steps"]) > len(path):
            step = variant["steps"][len(path)]
            next_counts[step] = next_counts.get(step, 0) + variant["patients"]
    endings = sum(v["patients"] for v in variants if v["n_steps"] == len(path))
    options = []
    continuation_times: dict[str, list[dict]] = {}
    if path:
        depth = len(path)
        for variant in variants:
            if len(variant["steps"]) > depth:
                gap = variant["gaps_days"][depth - 1]
                continuation_times.setdefault(variant["steps"][depth], []).append(
                    {
                        "variant_rank": variant["rank"],
                        "days": gap,
                    }
                )
    for label, n in sorted(next_counts.items(), key=lambda item: (-item[1], item[0])):
        # Do not infer clinical meaning from free-text prestation labels.
        options.append(
            {
                "label": label,
                "patients": n,
                "pct_of_returned_prefix": n / selected_returned_patients
                if selected_returned_patients
                else None,
                "subcategory": None,
                "times_by_variant": continuation_times.get(label, []),
            }
        )
    cohort_patients = result["denominator"]["patients"]
    returned_coverage = result["coverage"]
    prefix_complete = returned_coverage["patients"] == cohort_patients
    return {
        "synthetic": result["synthetic"],
        "source": result["source"],
        "group": result["group"],
        "level": level,
        "selected_path": path,
        "prefix": {
            "complete": prefix_complete,
            "patients": selected_returned_patients,
            "scope": "eligible_cohort" if prefix_complete else "displayed_variants",
        },
        "repeated_steps": [
            {
                "variant_rank": row["rank"],
                "patients": row["patients"],
                "labels": sorted(
                    label for label, count in Counter(row["steps"]).items() if count > 1
                ),
                "truncated": row["truncated"],
            }
            for row in variants
            if len(set(row["steps"])) < len(row["steps"])
        ],
        "collapse_repeats": collapse,
        "filters": {
            "cohort": cohort,
            "until_june": until_june,
            "modalities": sorted(set(modalities)),
        },
        "denominator": {
            "patients": selected_returned_patients if path else cohort_patients,
            "complete": not path or prefix_complete,
            "scope": (
                "all eligible patients in the cohort"
                if not path
                else "all eligible patients matching this prefix"
                if prefix_complete
                else "patients represented in displayed variants matching this prefix"
            ),
            "cohort_patients": cohort_patients,
            "patients_in_source": result["denominator"]["patients_in_source"],
            "excluded_in_group": result["denominator"]["excluded"],
        },
        "coverage": {
            "patients": selected_returned_patients,
            "pct_of_cohort": selected_returned_patients / cohort_patients
            if cohort_patients
            else None,
            "cohort_patients": cohort_patients,
            "complete_variant_coverage": returned_coverage["pct"],
            "variants_returned": len(variants),
            "variants_total": result["variants_total"],
        },
        "variants": variants,
        "most_frequent": most_frequent,
        "end_of_sequence": {
            "patients": endings,
            "pct": endings / selected_returned_patients if selected_returned_patients else None,
        },
        "next_steps": options,
        "long_intervals": {
            "items": _long_intervals(variants, cohort_patients),
            "rule": "Cinco mayores medianas por transición y variante mostrada. "
            "A igualdad, primero el mayor número de pacientes medidos.",
            "limitations": "Orden descriptivo de los intervalos observados. "
            "Requiere revisión para atribuir causas o valorar un retraso.",
        },
        "method": (
            "Complete prefix counts for the eligible cohort."
            if prefix_complete
            else "Partial prefix counts limited to patients represented in displayed variants."
        ),
        "classification_limit": (
            "Source labels remain unclassified. No stage, metastasis or resectability inference."
        ),
    }
