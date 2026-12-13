"""Clasificación de la evidencia de hospitalización (``hospitalization-classification.v1``).

Trabaja sobre los eventos de un ``JourneyIndex``. Describe lo registrado en el CMBD y en los
indicadores de prestaciones; no deduce ingresos, fechas ni estancias que no estén en la fuente,
y la ausencia de evidencia no significa que el paciente no haya estado ingresado.
Reglas en ``docs/tasks/VH-PATIENT-INGRESO-01.md``.
"""

from __future__ import annotations

import unicodedata
from collections import Counter
from collections.abc import Iterable
from typing import Any

from .engine import JourneyIndex

CONTRACT = "hospitalization-classification.v1"

# Tabla explícita y revisable; lo que no esté aquí es "unknown".
YES = frozenset({"1", "s", "si", "true", "yes"})
NO = frozenset({"0", "n", "no", "false"})
INDICATORS = ("ingressat", "uci")
SERVICE_STATUSES = ("inpatient", "outpatient", "ambiguous", "unknown")

# T_ACT ("tipus d'activitat") del CMBD-HA de CatSalut. No todo registro CMBD es un ingreso y un
# código que no esté aquí no se presume. No se asume qué edición usa el extracto.
CARE_SETTING_BY_T_ACT = {
    "11": "inpatient",  # hospitalización convencional
    "12": "home_hospitalization",  # hospitalización domiciliaria: no es estancia física
    "131": "ambulatory",  # cirugía mayor ambulatoria
    "132": "ambulatory",  # cirugía menor ambulatoria
}
# Códigos que solo se interpretan si quien llama declara la codificación 2016.
CARE_SETTING_BY_T_ACT_2016 = {
    "13": "ambulatory",  # atención ambulatoria
    "133": "ambulatory",  # hospital de día
    "134": "ambulatory",  # urgencias
}
T_ACT_CODINGS = (None, "2016", "2026")
HOSPITALIZATION_SETTINGS = frozenset({"inpatient", "home_hospitalization"})
# UCI no está aquí: aun verificada como dato de episodio, no situaría una prestación en el tiempo.
VERIFIABLE_INDICATORS = frozenset({"ingressat"})
PHYSICAL_STAY_BY_REASON = {
    "within_stay": True,
    "within_stay_inferred_link": True,
    "within_home_hospitalization": False,
}

LIMITATIONS = [
    "La semántica de INGRESSAT no está verificada: por defecto no afirma ningún estado.",
    "UCI no cambia ningún estado: no se asume que equivalga al Ingres_UCI oficial, de episodio.",
    "La hospitalización domiciliaria (T_ACT=12) no es una estancia física (physical_stay).",
    "Estar fuera de las estancias conocidas no demuestra que no hubiera ingreso (unknown).",
    "Una fila agrupada (N_REGISTROS) puede representar varias prestaciones.",
    "no_evidence no significa que el paciente no haya estado ingresado: la cobertura es parcial.",
    "No todo registro CMBD es un ingreso. La edición de T_ACT del extracto no está confirmada: "
    "13, 133 y 134 solo se leen con t_act_coding='2016'. C_INGRES y SER_ALTA no se interpretan.",
    "Las fechas CMBD son de día: en el día de ingreso o alta el orden no está establecido.",
    "El vínculo history_bridge es una inferencia sobre la identidad del paciente.",
    "No se filtra por estado de la prestación al leer INGRESSAT y UCI.",
]


def read_indicator(raw: str | None) -> str:
    """``yes``, ``no`` o ``unknown``."""
    decomposed = unicodedata.normalize("NFKD", raw or "")
    value = "".join(c for c in decomposed if not unicodedata.combining(c)).strip().casefold()
    if value in YES:
        return "yes"
    return "no" if value in NO else "unknown"


def _stay(admission: dict[str, Any], discharge: dict[str, Any]) -> tuple[int | None, list[str]]:
    flags = []
    for name, event in (("admission", admission), ("discharge", discharge)):
        if "invalid_date" in event["flags"]:
            flags.append(f"invalid_{name}_date")
        elif event["_start"] is None:
            flags.append(f"missing_{name}_date")
    if flags:
        return None, flags
    days = (discharge["_start"].date() - admission["_start"].date()).days
    if days < 0:
        return None, ["discharge_before_admission"]
    return days, []


def _position(service: dict[str, Any], admission: dict[str, Any], discharge: dict[str, Any]) -> str:
    """Posición de una prestación respecto a la ventana de un registro CMBD."""
    if service["_start"] is None:
        return "undated"
    start = admission["_start"].date() if admission["_start"] else None
    end = discharge["_start"].date() if discharge["_start"] else None
    if start and end and end < start:
        end = None  # un alta anterior al ingreso no cierra la estancia
    if start is None and end is None:
        return "undetermined"
    day = service["_start"].date()
    if day in (start, end):
        return "boundary_day"
    if start and day < start:
        return "before"
    if end and day > end:
        return "after"
    return "within" if start and end else "open_window"


def _care_setting(raw: str | None, coding: str | None) -> tuple[str, str | None]:
    """``(care_setting, aviso)`` de un valor de T_ACT bajo la codificación declarada."""
    code = (raw or "").strip()
    if code in CARE_SETTING_BY_T_ACT:
        return CARE_SETTING_BY_T_ACT[code], None
    if code not in CARE_SETTING_BY_T_ACT_2016:
        return "unrecognized", None
    if coding == "2016":
        return CARE_SETTING_BY_T_ACT_2016[code], None
    return "unrecognized", "t_act_not_in_coding" if coding else "t_act_requires_coding"


def _admission(
    admission: dict[str, Any],
    discharge: dict[str, Any],
    services: list[dict[str, Any]],
    coding: str | None,
) -> dict[str, Any]:
    days, flags = _stay(admission, discharge)
    attributes = admission["attributes"]
    related = []
    for service in services:
        same_episode = (
            admission["episode_key"] is not None
            and service["episode_key"] == admission["episode_key"]
        )
        position = _position(service, admission, discharge)
        if same_episode or position in ("within", "boundary_day", "open_window"):
            related.append(
                {
                    "event_id": service["event_id"],
                    "same_episode": same_episode,
                    "position": position,
                }
            )
    t_act = attributes.get("t_act")
    care_setting, warning = _care_setting(t_act, coding)
    if warning:
        flags.append(warning)
    # Solo una estancia física tiene duración de estancia; las fechas no la crean.
    if care_setting == "ambulatory":
        stay_kind = "not_a_stay"
    elif care_setting == "home_hospitalization":
        stay_kind = "home_hospitalization"
    elif care_setting != "inpatient" or days is None:
        stay_kind = "unknown"
    else:
        stay_kind = "overnight" if days else "same_day"
    return {
        "episode_key": admission["episode_key"],
        "link_basis": admission["link_basis"],
        "activity_type": {"raw": t_act, "care_setting": care_setting},
        "admission_date": admission["time"]["value"],
        "discharge_date": discharge["time"]["value"],
        "length_of_stay_days": days,
        "stay_kind": stay_kind,
        "physical_stay": {"inpatient": True, "home_hospitalization": False}.get(care_setting),
        "icu": {
            "value": read_indicator(attributes.get("uci")),
            "raw": attributes.get("uci"),
            "semantics_verified": False,
        },
        "source_codes": {k: attributes.get(k) for k in ("t_act", "c_ingres", "ser_alta")},
        "evidence_event_ids": [admission["event_id"], discharge["event_id"]],
        "related_services": sorted(related, key=lambda r: r["event_id"]),
        "flags": flags,
    }


def _indicator(services: list[dict[str, Any]], name: str) -> dict[str, Any]:
    counts: Counter[str] = Counter()
    positive, unrecognized = [], set()
    for service in services:
        raw = service["attributes"].get(name)
        value = read_indicator(raw)
        counts[value] += 1
        if value == "yes":
            positive.append(service["event_id"])
        elif value == "unknown" and raw is not None:
            unrecognized.add(raw)
    return {
        "yes": counts["yes"],
        "no": counts["no"],
        "unknown": counts["unknown"],
        "positive_event_ids": sorted(positive),
        "unrecognized_values": sorted(unrecognized),
    }


def _conflicts(
    admissions: list[dict[str, Any]], services: list[dict[str, Any]]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """``(conflictos, discrepancias)``; solo los conflictos afectan al estado."""
    links: dict[str, list[tuple[dict[str, Any], dict[str, Any]]]] = {}
    for admission in admissions:
        for related in admission["related_services"]:
            links.setdefault(related["event_id"], []).append((admission, related))
    conflicts, discrepancies = [], []

    def entry(kind: str, event_id: str, involved: list[dict[str, Any]]) -> dict[str, Any]:
        return {
            "type": kind,
            "event_id": event_id,
            "admission_event_ids": [a["evidence_event_ids"][0] for a in involved],
        }

    for service in services:
        event_id = service["event_id"]
        # Solo una hospitalización puede contradecir a un indicador.
        linked = [
            (a, r)
            for a, r in links.get(event_id, [])
            if a["activity_type"]["care_setting"] in HOSPITALIZATION_SETTINGS
        ]
        if read_indicator(service["attributes"].get("ingressat")) == "no":
            # Solo la estancia física: en domicilio un negativo no es contradictorio.
            inside = [a for a, r in linked if a["physical_stay"] and r["position"] == "within"]
            if inside:
                conflicts.append(entry("ingressat_negative_within_stay", event_id, inside))
        if read_indicator(service["attributes"].get("uci")) == "yes":
            covering = [
                a
                for a, r in linked
                if r["same_episode"] and r["position"] not in ("before", "after")
            ]
            if covering and all(a["icu"]["value"] == "no" for a in covering):
                discrepancies.append(
                    entry("uci_positive_vs_cmbd_negative", event_id, covering)
                    | {"semantics_verified": False}
                )

    def order(c: dict[str, Any]) -> tuple[str, str]:
        return c["type"], c["event_id"]

    return sorted(conflicts, key=order), sorted(discrepancies, key=order)


def _decide(
    service: dict[str, Any],
    linked: list[tuple[dict[str, Any], dict[str, Any]]],
    conflict: str | None,
    verified: frozenset[str],
    has_records: bool,
) -> tuple[str, str]:
    """``(status, reason)``; gana la primera regla que se cumple."""
    if service["_start"] is None:
        return "unknown", "undated_service"
    if conflict:
        return "ambiguous", conflict
    values = {n: read_indicator(service["attributes"].get(n)) for n in INDICATORS}
    # Registros que son, o podrían ser, una hospitalización (todo salvo lo ambulatorio).
    possible = [(a, r) for a, r in linked if a["activity_type"]["care_setting"] != "ambulatory"]
    positions = {r["position"] for _, r in possible}
    within = [a for a, r in possible if r["position"] == "within"]
    if within:
        stays = [
            a for a in within if a["activity_type"]["care_setting"] in HOSPITALIZATION_SETTINGS
        ]
        if not stays:
            if any(values[n] == "yes" for n in verified):
                return "inpatient", "verified_indicator_positive"
            return "ambiguous", "activity_type_unrecognized"
        # Una fila repetida idéntica no cuenta como una segunda estancia.
        distinct = {
            (a["episode_key"], a["admission_date"], a["discharge_date"], a["physical_stay"])
            for a in stays
        }
        if len(distinct) > 1:
            return "ambiguous", "overlapping_stays"
        if "open_window" in positions:
            return "ambiguous", "open_stay"
        if all(a["activity_type"]["care_setting"] == "home_hospitalization" for a in stays):
            return "inpatient", "within_home_hospitalization"
        if any(a["link_basis"] == "episode_bridge" for a in stays):
            return "inpatient", "within_stay"
        return "inpatient", "within_stay_inferred_link"
    if "boundary_day" in positions:
        return "ambiguous", "boundary_day"
    if "open_window" in positions:
        return "ambiguous", "open_stay"
    if positions & {"before", "after"}:
        return "ambiguous", "episode_outside_window"
    if "undetermined" in positions:
        return "ambiguous", "stay_dates_unusable"

    # Contacto ambulatorio registrado para este episodio y en estas fechas.
    if any(
        a["activity_type"]["care_setting"] == "ambulatory"
        and a["length_of_stay_days"] is not None
        and r["same_episode"]
        and r["position"] in ("within", "boundary_day")
        for a, r in linked
    ):
        if values["ingressat"] == "yes":
            return "ambiguous", "indicator_contradicts_ambulatory"
        return "outpatient", "ambulatory_contact"

    # Sin hospitalización relacionada: solo un indicador verificado puede decidir.
    if any(values[n] == "yes" for n in verified):
        return "inpatient", "verified_indicator_positive"
    if "ingressat" in verified and values["ingressat"] == "no":
        return "outpatient", "verified_indicator_negative"
    if "yes" in values.values():
        return "unknown", "indicator_semantics_unverified"
    return "unknown", "outside_known_stays" if has_records else "no_cmbd_records"


def _classify_services(
    services: list[dict[str, Any]],
    admissions: list[dict[str, Any]],
    conflicts: list[dict[str, Any]],
    verified: frozenset[str],
) -> list[dict[str, Any]]:
    links: dict[str, list[tuple[dict[str, Any], dict[str, Any]]]] = {}
    for admission in admissions:
        for related in admission["related_services"]:
            links.setdefault(related["event_id"], []).append((admission, related))
    conflict_by_service = {c["event_id"]: c["type"] for c in conflicts}
    classified = []
    for service in services:
        event_id = service["event_id"]
        linked = links.get(event_id, [])
        status, reason = _decide(
            service, linked, conflict_by_service.get(event_id), verified, bool(admissions)
        )
        evidence: list[dict[str, Any]] = [
            {
                "source": "cmbd",
                "event_id": admission["evidence_event_ids"][0],
                "link_basis": admission["link_basis"],
                "care_setting": admission["activity_type"]["care_setting"],
                "physical_stay": admission["physical_stay"],
                "same_episode": related["same_episode"],
                "position": related["position"],
            }
            for admission, related in linked
        ]
        for name in INDICATORS:
            if name in service["attributes"]:
                raw = service["attributes"][name]
                evidence.append(
                    {
                        "source": name.upper(),
                        "raw": raw,
                        "value": read_indicator(raw),
                        "semantics_verified": name in verified,
                    }
                )
        classified.append(
            {
                "event_id": event_id,
                "record_key": service["source"]["record_key"],
                "episode_key": service["episode_key"],
                "performed_at": service["time"]["value"],
                "status": status,
                "reason": reason,
                "physical_stay": PHYSICAL_STAY_BY_REASON.get(reason),
                "evidence": evidence,
                "related_hospitalizations": [
                    {
                        "admission_event_id": admission["evidence_event_ids"][0],
                        "episode_key": admission["episode_key"],
                        "physical_stay": admission["physical_stay"],
                    }
                    for admission, _ in linked
                    if admission["activity_type"]["care_setting"] in HOSPITALIZATION_SETTINGS
                ],
            }
        )
    return sorted(classified, key=lambda s: (s["performed_at"] or "~", s["event_id"]))


def classify_patient(
    index: JourneyIndex,
    code: str,
    *,
    verified_indicators: Iterable[str] = (),
    t_act_coding: str | None = None,
) -> dict[str, Any]:
    """Evidencia de hospitalización del paciente con código *exacto*.

    ``verified_indicators`` declara qué indicadores tienen semántica confirmada por el
    propietario de los datos; solo se admite ``"ingressat"`` y hoy no está verificado.
    ``t_act_coding`` (``"2016"``, ``"2026"`` o ``None`` si no se sabe) es la codificación de
    T_ACT del extracto.
    """
    verified = frozenset(verified_indicators)
    if unsupported := verified - VERIFIABLE_INDICATORS:
        raise ValueError(f"indicadores no admitidos: {sorted(unsupported)}")
    if t_act_coding not in T_ACT_CODINGS:
        raise ValueError(f"codificación T_ACT desconocida: {t_act_coding!r}")
    events = index.raw_events(code)
    if not events:
        return {"contract": CONTRACT, "patient_key": code, "found": False}
    services = [e for e in events if e["kind"] == "service"]
    discharges = {e["related_event_id"]: e for e in events if e["kind"] == "discharge"}
    admissions = [
        _admission(e, discharges[e["event_id"]], services, t_act_coding)
        for e in events
        if e["kind"] == "admission"
    ]
    admissions.sort(key=lambda a: (a["admission_date"] or "~", a["evidence_event_ids"][0]))

    # Dos filas con el mismo episodio, fechas y T_ACT se conservan, pero se avisa.
    def key(a: dict[str, Any]) -> tuple[Any, ...]:
        return a["episode_key"], a["admission_date"], a["discharge_date"], a["activity_type"]["raw"]

    repeats = Counter(key(a) for a in admissions)
    for admission in admissions:
        if repeats[key(admission)] > 1 and None not in key(admission)[1:3]:
            admission["flags"].append("possible_duplicate_record")

    ingressat = _indicator(services, "ingressat")
    uci = _indicator(services, "uci")
    bases = Counter(a["link_basis"] for a in admissions)
    if admissions:
        status = "cmbd_record"
    else:
        status = "flag_only" if ingressat["yes"] or uci["yes"] else "no_evidence"
    conflicts, discrepancies = _conflicts(admissions, services)
    classified = _classify_services(services, admissions, conflicts, verified)
    by_status = Counter(s["status"] for s in classified)
    return {
        "contract": CONTRACT,
        "patient_key": code,
        "found": True,
        "status": status,
        "summary": {
            "n_cmbd_records": len(admissions),
            "by_link_basis": dict(sorted(bases.items())),
            "by_stay_kind": dict(sorted(Counter(a["stay_kind"] for a in admissions).items())),
            "by_activity_type": dict(
                sorted(Counter(a["activity_type"]["care_setting"] for a in admissions).items())
            ),
            "by_service_status": {s: by_status[s] for s in SERVICE_STATUSES},
        },
        "verified_indicators": sorted(verified),
        "t_act_coding": t_act_coding,
        "services": classified,
        "admissions": admissions,
        "service_indicators": {"ingressat": ingressat, "uci": uci},
        "conflicts": conflicts,
        "indicator_discrepancies": discrepancies,
        "limitations": list(LIMITATIONS),
    }


__all__ = ["CONTRACT", "classify_patient", "read_indicator"]
