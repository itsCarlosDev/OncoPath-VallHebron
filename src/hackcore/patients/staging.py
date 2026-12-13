"""Selección de estadiaje sobre la tabla de actividades común del explorador."""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from itertools import pairwise
from pathlib import Path
from typing import Any

from hackcore.patient_journeys import compare_journey, load_reference
from hackcore.patients import comparison, stats
from hackcore.patients.journeys import PatientsError, Store, _store

IMAGE = ("tc", "rm_rect", "rm_hep", "pet", "eco_endoanal")
TREATMENT = ("cirugia", "qt", "rt", "stent")
MODALITIES = (*IMAGE, *TREATMENT)
AMBIGUOUS_IMAGE = "imagen_ambigua"
AMBIGUOUS_TREATMENT = "tratamiento_ambiguo"
JUNE_CUTOFF = date(2025, 6, 30)
LABELS = {
    "tc": "TC de estadiaje",
    "rm_rect": "RM rectal",
    "rm_hep": "RM hepática",
    "pet": "PET",
    "eco_endoanal": "Ecografía endoanal",
    "cirugia": "Cirugía",
    "qt": "Quimioterapia",
    "rt": "Radioterapia",
    "stent": "Prótesis / stent",
    AMBIGUOUS_IMAGE: "Imagen de modalidad ambigua",
    AMBIGUOUS_TREATMENT: "Tratamiento de modalidad ambigua",
}

# Patrones sobre el catálogo normalizado. Las guardas impiden usar visitas, planificación,
# colonoscopia virtual o procedimientos guiados por imagen como hitos terapéuticos.
IMAGING_TYPES = {"radiolog.", "med. nucl", "proves"}
SUPPORT = re.compile(
    r"\b(?:visita|consulta|planific\w*|simul\w*|valoraci\w*|"
    r"port.?a.?cath|reservori|anestesia|biops\w*|puncio\w*|guia[dt]\w*)\b"
)
NON_PERFORMED = re.compile(
    r"\b(?:anul\w*|cancel\w*|programad\w*|pendent\w*|"
    r"pendient\w*|sol.licitad\w*|solicitad\w*|no realitz\w*|"
    r"no realiz\w*)\b"
)
RULES = {
    "tc": r"^(?:tc|tac)\b(?!.*colonosc)(?=.*(?:torac|torax|abdom|pelv|rect|hepatic))",
    "rm_rect": r"^(?:rm|rmn|ressonancia magnetica|resonancia magnetica)\b.*\brect\w*",
    "rm_hep": r"^(?:rm|rmn|ressonancia magnetica|resonancia magnetica)\b.*"
    r"\b(?:hepatic\w*|fetge|higado|abdom\w*)",
    "pet": r"\bpet\b",
    "eco_endoanal": r"\b(?:eco\w*|ultraso\w*)\b.*\b(?:endoanal|endorectal)\b",
    "cirugia": r"\b(?:iq|ciru[gj]\w*|quirurg\w*|resecci\w*|colectom\w*|"
    r"hemicolectom\w*|proctectom\w*)\b",
    "qt": r"\b(?:quimioter\w*|quimio\w*)\b",
    "rt": r"\b(?:radioter\w*|irradiaci\w*|sessio\w*\s+(?:de\s+)?rt)\b",
    "stent": r"\b(?:stent|protesi\w*)\b.*\b(?:colon\w*|rect\w*|colorect\w*)\b",
}
_PATTERNS = {key: re.compile(value) for key, value in RULES.items()}
TREATMENT_TYPES = {
    "cirugia": {"proced iq"},
    "qt": {"tenoinv"},
    "rt": {"tenoinv"},
    "stent": {"protesis", "proced iq"},
}
YES = {"1", "s", "si", "true", "yes"}
NO = {"0", "n", "no", "false"}


def _normalized(value: str | None) -> str:
    decomposed = unicodedata.normalize("NFKD", value or "")
    return " ".join(
        "".join(c for c in decomposed if not unicodedata.combining(c)).casefold().split()
    )


@dataclass(frozen=True)
class Activity:
    row: int
    episode: str | None
    at: datetime | None
    has_time: bool
    kind: str | None
    catalog_ambiguous: bool
    record: str | None
    code: str | None
    label: str | None
    activity_type: str | None
    ingressat: str | None
    uci: str | None

    def public(self, day_zero: date | None) -> dict[str, Any]:
        observed = self.at.date() if self.at else None
        return {
            "row": self.row,
            "episode": self.episode,
            "activity_id": self.record,
            "code": self.code,
            "label": self.label,
            "modality": self.kind,
            "performed_at": (
                (self.at.isoformat() if self.has_time else observed.isoformat())
                if observed
                else None
            ),
            "day": (observed - day_zero).days if observed and day_zero else None,
        }


@dataclass
class Selection:
    rows: list[Activity]
    images: list[Activity]
    treatments: list[Activity]
    first_treatment: Activity | None
    start: Activity | None
    end: Activity | None
    flags: set[str]
    excluded: str | None

    @property
    def modalities(self) -> frozenset[str]:
        return frozenset(
            row.kind for row in [*self.images, *self.treatments] if row.kind in MODALITIES
        )

    @property
    def day_zero(self) -> date | None:
        return self.first_treatment.at.date() if self.first_treatment else None


def _classify(activity_type: str | None, label: str | None) -> tuple[str | None, bool]:
    kind, text = _normalized(activity_type), _normalized(label)
    if SUPPORT.search(text):
        return None, False
    if kind in IMAGING_TYPES:
        images = [key for key in IMAGE if _PATTERNS[key].search(text)]
        if "pet" in images:  # Una denominación PET-TC es una prestación PET.
            return "pet", False
        if len(images) > 1:
            return AMBIGUOUS_IMAGE, True
        return (images[0], False) if images else (None, False)
    treatments = [
        key for key in TREATMENT if kind in TREATMENT_TYPES[key] and _PATTERNS[key].search(text)
    ]
    if "stent" in treatments:  # La colocación de prótesis tiene modalidad propia.
        return "stent", False
    if len(treatments) > 1:
        return AMBIGUOUS_TREATMENT, True
    return (treatments[0], False) if treatments else (None, False)


def _before(image: Activity, treatment: Activity) -> bool | None:
    if image.at.date() != treatment.at.date():
        return image.at.date() < treatment.at.date()
    if not (image.has_time and treatment.has_time) or image.at == treatment.at:
        return None
    return image.at < treatment.at


def _selection(rows: list[Activity]) -> Selection:
    image = [r for r in rows if r.kind in (*IMAGE, AMBIGUOUS_IMAGE)]
    treatment = [r for r in rows if r.kind in (*TREATMENT, AMBIGUOUS_TREATMENT)]
    dated_treatment = [r for r in treatment if r.at is not None]
    flags: set[str] = set()
    if any(r.catalog_ambiguous for r in rows):
        flags.add("catalogo_ambiguo")
    if any(r.at is None for r in image):
        flags.add("imagen_sin_fecha")
    if any(r.at is None for r in treatment):
        flags.add("tratamiento_sin_fecha")
    first = dated_treatment[0] if dated_treatment else None
    if first is None:
        return Selection(
            rows,
            [],
            dated_treatment,
            first,
            None,
            None,
            flags,
            "tratamiento_sin_fecha" if treatment else "sin_tratamiento",
        )
    # Un tratamiento sin hora en el primer día impide ordenar su inicio dentro del día.
    first_day = [r for r in dated_treatment if r.at.date() == first.at.date()]
    first = first_day[0]
    same_first = [r for r in first_day if _before(r, first) is None]
    if len(same_first) > 1:
        flags.add("primer_tratamiento_ambiguo")
    pre = []
    for row in image:
        if row.at is None:
            continue
        order = _before(row, first)
        if order is None:
            flags.add("imagen_y_tratamiento_sin_orden")
        elif order:
            pre.append(row)
        else:
            flags.add("imagen_posterior_al_tratamiento")
    start, end = (pre[0], pre[-1]) if pre else (None, None)
    for boundary in (start, end):
        if boundary and sum(_before(r, boundary) is None for r in pre) > 1:
            flags.add("limite_de_imagen_ambiguo")
    linked = [*pre, *same_first]
    if any(r.episode is None for r in linked):
        flags.add("episodio_no_registrado")
    if len({r.episode for r in linked if r.episode}) > 1:
        flags.add("varios_episodios")
    excluded = None
    if len(treatment) != len(dated_treatment):
        excluded = "tratamiento_sin_fecha"
    elif not pre:
        excluded = "sin_imagen_pretratamiento" if image else "sin_imagen_de_estadiaje"
    return Selection(rows, pre, dated_treatment, first, start, end, flags, excluded)


def selections(store: Store) -> dict[str, Selection]:
    """Calcula una vez por versión de la fuente los hitos y su evidencia por paciente."""
    key = ("staging_selection",)
    if key in store.cache:
        return store.cache[key]
    rows: dict[str, list[Activity]] = defaultdict(list)
    with store.cursor() as cur:
        result = cur.execute("""
            SELECT nhc, seq, episode, performed_at, performed_has_time, type, description,
                   code, activity_id, status, ingressat, uci
            FROM act ORDER BY nhc, performed_at NULLS LAST, seq
        """).fetchall()
    for nhc, seq, episode, at, has_time, kind, label, code, record, state, admitted, icu in result:
        if NON_PERFORMED.search(_normalized(state)):
            continue
        modality, ambiguous = _classify(kind, label)
        rows[nhc].append(
            Activity(
                seq,
                episode,
                at,
                has_time,
                modality,
                ambiguous,
                record,
                code,
                label,
                kind,
                admitted,
                icu,
            )
        )
    selected = {nhc: _selection(acts) for nhc, acts in rows.items()}
    store.cache[key] = selected
    return selected


def filter_reason(
    case: Selection | None, until_june: bool, modalities: tuple[str, ...]
) -> str | None:
    if case is None:
        return "sin_prestacion_observada"
    if case.excluded:
        return case.excluded
    if until_june and case.end.at.date() > JUNE_CUTOFF:
        return "estadiaje_despues_de_junio"
    if not set(modalities) <= case.modalities:
        return "fuera_del_subgrupo"
    return None


def staging_trace(nhc: str, mode: str | None = None) -> dict[str, Any]:
    store = _store(mode)
    case = selections(store).get(nhc.upper())
    if not case:
        raise PatientsError(404, "No hay prestaciones observadas para ese paciente.")
    zero = case.day_zero if "tratamiento_sin_fecha" not in case.flags else None
    return {
        "source": store.label,
        "synthetic": store.synthetic,
        "eligible": not case.excluded,
        "excluded": case.excluded,
        "day_zero": zero.isoformat() if zero else None,
        "start": case.start.public(zero) if case.start else None,
        "end": case.end.public(zero) if case.end else None,
        "first_treatment": case.first_treatment.public(zero) if case.first_treatment else None,
        "flags": sorted(case.flags),
        "events": [row.public(zero) for row in case.rows if row.kind or row.catalog_ambiguous],
    }


def _evidence(cases: list[Selection], attr: str) -> dict[str, int]:
    counts: Counter[str] = Counter()
    for case in cases:
        values = {_normalized(getattr(row, attr)) for row in case.rows}
        if values & YES:
            counts["positive"] += 1
        elif values & NO:
            counts["negative_only"] += 1
        else:
            counts["unknown"] += 1
    return {key: counts[key] for key in ("positive", "negative_only", "unknown")}


def _reference(store: Store, patients: list[str]) -> dict[str, Any]:
    if not patients:
        return {"available": False, "reason": "sin_pacientes"}
    try:
        path = comparison._graph_path(store.synthetic)
        graph = comparison._cached(comparison._GRAPHS, store.label, path, load_reference)
        index = comparison._cached(
            comparison._INDEXES, store.label, Path(store.key[0]), comparison._build
        )
    except PatientsError:
        return {"available": False, "reason": "referencia_no_disponible"}
    counts: Counter[str] = Counter()
    nodes = {node["id"]: node["label"] for node in graph["nodes"]}
    by_pair: dict[tuple[str, str], set[str]] = defaultdict(set)
    for nhc in patients:
        events = [
            event
            for event in index.raw_events(nhc)
            if not NON_PERFORMED.search(_normalized(event.get("status")))
        ]
        result = compare_journey(graph, events, patient_key=nhc)
        counts["compared"] += int(result["comparison_status"] == "compared")
        deviations = result["counts"]["possible_deviation"]
        counts["patients_with_deviation"] += int(deviations > 0)
        counts["deviations"] += deviations
        for item in result["possible_deviations"]:
            pair = nodes[item["expected_before"]], nodes[item["expected_after"]]
            by_pair[pair].add(nhc)
    return {
        "available": True,
        "patients": len(patients),
        "pairs": [
            {"before": before, "after": after, "patients": len(affected)}
            for (before, after), affected in sorted(
                by_pair.items(), key=lambda item: (-len(item[1]), item[0])
            )[:15]
        ],
        **{key: counts[key] for key in ("compared", "patients_with_deviation", "deviations")},
    }


def _transition_label(row: Activity) -> str:
    if row.kind in MODALITIES:
        return row.kind
    return LABELS.get(row.kind, row.activity_type or "Sin tipo")


def staging_summary(
    store: Store, chosen: dict[str, Selection], population: list[Selection | None]
) -> dict[str, Any]:
    cases = list(chosen.values())
    waits = []
    lengths = []
    transitions: dict[tuple[str, str], dict[str, list[int]]] = defaultdict(
        lambda: defaultdict(list)
    )
    repeats: dict[tuple[str, str], list[int]] = defaultdict(list)
    combinations: Counter[tuple[str, ...]] = Counter()
    flags: Counter[str] = Counter()
    incomplete = 0
    endings: Counter[str] = Counter()
    for case in population:
        flags.update(case.flags if case else ())
        issue = (
            case is None
            or bool(case.excluded)
            or bool(
                case.flags
                & {
                    "catalogo_ambiguo",
                    "imagen_sin_fecha",
                    "episodio_no_registrado",
                    "imagen_y_tratamiento_sin_orden",
                    "primer_tratamiento_ambiguo",
                    "limite_de_imagen_ambiguo",
                }
            )
        )
        incomplete += int(issue)
        if case and case.excluded:
            endings[case.excluded] += 1
    for nhc, case in chosen.items():
        start, end, treatment = case.start.at.date(), case.end.at.date(), case.day_zero
        waits.append((treatment - end).days)
        lengths.append((end - start).days)
        combinations[tuple(key for key in MODALITIES if key in case.modalities)] += 1
        tests = Counter(
            (r.kind, r.code or _normalized(r.label)) for r in case.images if r.kind in IMAGE
        )
        for key, count in tests.items():
            if count > 1:
                repeats[key].append(count)
        # Pares de prestaciones observadas dentro del intervalo, incluyendo las intermedias.
        window = [
            row
            for row in case.rows
            if row.at
            and (row is case.start or _before(case.start, row))
            and (row is case.first_treatment or _before(row, case.first_treatment))
        ]
        for first, second in pairwise(window):
            if _before(first, second):
                transitions[(_transition_label(first), _transition_label(second))][nhc].append(
                    (second.at.date() - first.at.date()).days
                )
    distribution = stats.describe(waits)
    q3 = distribution["q3"]
    bottlenecks = []
    for (a, b), affected in transitions.items():
        gaps = [gap for values in affected.values() for gap in values]
        bottlenecks.append(
            {
                "from": a,
                "to": b,
                "patients": len(affected),
                "occurrences": len(gaps),
                "days": stats.describe(gaps),
            }
        )
    bottlenecks.sort(
        key=lambda r: (-r["patients"], -r["days"]["median"], -r["occurrences"], r["from"], r["to"])
    )
    repeated = [
        {
            "modality": key[0],
            "catalog": key[1],
            "patients": len(values),
            "repeated_rows": sum(value - 1 for value in values),
        }
        for key, values in sorted(repeats.items(), key=lambda item: (-len(item[1]), item[0]))[:15]
    ]
    return {
        "patients": len(cases),
        "population": len(population),
        "incomplete": incomplete,
        "incomplete_reasons": dict(endings),
        "flags": dict(flags),
        "staging_days": stats.describe(lengths),
        "wait_days": distribution,
        "upper_tail": {
            "above_q3": sum(wait > q3 for wait in waits) if q3 is not None else 0,
            "total": len(waits),
        },
        "bottlenecks": bottlenecks[:15],
        "repeats": repeated,
        "combinations": [
            {"modalities": list(keys), "patients": n}
            for keys, n in sorted(combinations.items(), key=lambda i: (-i[1], i[0]))
        ],
        "reference": _reference(store, list(chosen)),
        "ingressat": _evidence(cases, "ingressat"),
        "uci": _evidence(cases, "uci"),
        "catalog": [
            {
                "key": key,
                "label": LABELS[key],
                "pattern": RULES[key],
                "types": sorted(IMAGING_TYPES if key in IMAGE else TREATMENT_TYPES[key]),
            }
            for key in MODALITIES
        ],
    }
