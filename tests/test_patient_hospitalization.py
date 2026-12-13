"""Clasificación de hospitalización con filas sintéticas (sin datos clínicos reales)."""

from __future__ import annotations

import json

import pytest

from hackcore.patient_journeys import build_index
from hackcore.patient_journeys.hospitalization import classify_patient, read_indicator


def service(number, patient="P1", episode="E1", day="2025-01-05", **extra):
    row = {
        "NHC": patient,
        "EPISODI": episode,
        "NUM_PRESTACIO": f"N{number}",
        "DATA_HORA_PRESTACIO": f"{day} 10:00:00.000" if day else "",
        **extra,
    }
    return number, row


def cmbd(
    number, history="H1", episode="E1", start="2025-01-02", end="2025-01-08", uci="N", **extra
):
    row = {
        "HISTORIA": history,
        "EPISODI": episode,
        "D_INGRES": f"{start} 00:00:00.000" if start else "",
        "D_ALTA": f"{end} 00:00:00.000" if end else "",
        "UCI": uci,
        "T_ACT": "11",
        **extra,
    }
    return number, row


def classify(services, records=(), code="P1"):
    return classify_patient(build_index(services, records), code)


def conflict_types(result):
    return [c["type"] for c in result["conflicts"]]


def test_episode_bridge_record_with_traceable_evidence():
    result = classify([service(1)], [cmbd(1, T_ACT="11", C_INGRES="Z9", SER_ALTA="S01")])
    assert result["status"] == "cmbd_record"
    (admission,) = result["admissions"]
    assert admission["link_basis"] == "episode_bridge"
    assert (admission["admission_date"], admission["discharge_date"]) == (
        "2025-01-02",
        "2025-01-08",
    )
    assert admission["length_of_stay_days"] == 6 and admission["stay_kind"] == "overnight"
    assert admission["source_codes"] == {"t_act": "11", "c_ingres": "Z9", "ser_alta": "S01"}
    assert admission["icu"] == {"value": "no", "raw": "N", "semantics_verified": False}
    assert admission["physical_stay"] is True
    assert admission["evidence_event_ids"] == ["cmbd:r1:D_INGRES", "cmbd:r1:D_ALTA"]
    assert admission["related_services"] == [
        {
            "event_id": "prestacions:N1:DATA_HORA_PRESTACIO",
            "same_episode": True,
            "position": "within",
        }
    ]
    assert result["conflicts"] == []


def test_history_bridge_records_keep_their_weaker_link_basis():
    result = classify(
        [service(1)], [cmbd(1), cmbd(2, episode="E9", start="2025-04-01", end="2025-04-02")]
    )
    assert result["status"] == "cmbd_record"
    assert [a["link_basis"] for a in result["admissions"]] == ["episode_bridge", "history_bridge"]
    assert result["summary"]["by_link_basis"] == {"episode_bridge": 1, "history_bridge": 1}


def test_ambiguous_or_unlinked_cmbd_never_attaches():
    services = [service(1), service(2, patient="P2")]  # E1 compartido por dos pacientes
    for code in ("P1", "P2"):
        result = classify(services, [cmbd(1), cmbd(2, history="H9", episode="E9")], code=code)
        assert result["status"] == "no_evidence" and result["admissions"] == []


def test_indicator_without_cmbd_is_flag_only_and_creates_no_stay():
    result = classify([service(1, INGRESSAT="Sí", DURACION_MIN="9000", N_REGISTROS="2")])
    assert result["status"] == "flag_only"
    assert result["admissions"] == []
    assert result["service_indicators"]["ingressat"]["positive_event_ids"] == [
        "prestacions:N1:DATA_HORA_PRESTACIO"
    ]


def test_positive_icu_indicator_alone_is_registered_evidence():
    result = classify([service(1, UCI="SI")])
    assert result["status"] == "flag_only" and result["admissions"] == []


@pytest.mark.parametrize("extra", [{}, {"INGRESSAT": "NO"}, {"INGRESSAT": "?"}, {"UCI": "NO"}])
def test_absence_of_evidence_is_not_a_negative(extra):
    result = classify([service(1, **extra)])
    assert result["status"] == "no_evidence"
    assert any("no significa" in text for text in result["limitations"])


def test_unknown_patient():
    assert classify([service(1)], code="p1") == {
        "contract": "hospitalization-classification.v1",
        "patient_key": "p1",
        "found": False,
    }


def test_negative_indicator_conflicts_only_strictly_inside_the_stay():
    services = [
        service(1, day="2025-01-02", INGRESSAT="NO"),
        service(2, day="2025-01-05", INGRESSAT="NO"),
        service(3, day="2025-02-01", INGRESSAT="NO", episode="E2"),
    ]
    result = classify(services, [cmbd(1)])
    assert result["status"] == "cmbd_record"
    assert result["conflicts"] == [
        {
            "type": "ingressat_negative_within_stay",
            "event_id": "prestacions:N2:DATA_HORA_PRESTACIO",
            "admission_event_ids": ["cmbd:r1:D_INGRES"],
        }
    ]


def test_icu_discrepancy_is_reported_without_changing_the_status():
    result = classify([service(1, UCI="SI")], [cmbd(1, uci="N")])
    assert result["indicator_discrepancies"] == [
        {
            "type": "uci_positive_vs_cmbd_negative",
            "event_id": "prestacions:N1:DATA_HORA_PRESTACIO",
            "admission_event_ids": ["cmbd:r1:D_INGRES"],
            "semantics_verified": False,
        }
    ]
    assert result["conflicts"] == []
    (item,) = result["services"]
    assert (item["status"], item["reason"]) == ("inpatient", "within_stay")
    assert result["service_indicators"]["uci"]["yes"] == 1
    for services, record in (
        # CMBD positivo con prestación negativa es compatible: no siempre se está en UCI.
        (service(1, UCI="NO"), cmbd(1, uci="S")),
        # Antes o después de las fechas no se compara.
        (service(1, UCI="SI", day="2025-03-01"), cmbd(1)),
        # Un registro UCI desconocido no permite afirmar discrepancia.
        (service(1, UCI="SI"), cmbd(1, uci="X")),
    ):
        assert classify([services], [record])["indicator_discrepancies"] == []


@pytest.mark.parametrize(
    ("start", "end", "days", "kind", "flags"),
    [
        ("2025-01-02", "2025-01-02", 0, "same_day", []),
        ("2025-01-02", "2025-01-03", 1, "overnight", []),
        ("2025-01-02", "", None, "unknown", ["missing_discharge_date"]),
        ("2025-02-30", "2025-03-02", None, "unknown", ["invalid_admission_date"]),
        ("2025-01-08", "2025-01-02", None, "unknown", ["discharge_before_admission"]),
    ],
)
def test_stay_comes_only_from_valid_cmbd_dates(start, end, days, kind, flags):
    result = classify([service(1)], [cmbd(1, start=start, end=end)])
    assert result["status"] == "cmbd_record"
    (admission,) = result["admissions"]
    assert admission["length_of_stay_days"] == days
    assert admission["stay_kind"] == kind
    assert admission["flags"] == flags


@pytest.mark.parametrize(
    ("day", "position"),
    [
        ("2025-01-01", "before"),
        ("2025-01-02", "boundary_day"),
        ("2025-01-05", "within"),
        ("2025-01-08", "boundary_day"),
        ("2025-01-09", "after"),
        ("", "undated"),
    ],
)
def test_service_position_relative_to_stay(day, position):
    result = classify([service(1, day=day)], [cmbd(1)])
    assert result["admissions"][0]["related_services"][0]["position"] == position


def test_multiple_and_repeated_records_are_kept():
    services = [service(1), service(2, episode="E2", day="2025-05-02")]
    second = cmbd(2, episode="E2", start="2025-05-01", end="2025-05-03", uci="S")
    result = classify(services, [second, cmbd(1)])
    assert [a["episode_key"] for a in result["admissions"]] == ["E1", "E2"]
    assert [len(a["related_services"]) for a in result["admissions"]] == [1, 1]

    repeated = classify([service(1)], [cmbd(1), cmbd(2)])
    assert repeated["summary"]["n_cmbd_records"] == 2
    assert all(a["flags"] == ["possible_duplicate_record"] for a in repeated["admissions"])


def test_indicator_table_and_unrecognized_values():
    assert [read_indicator(v) for v in ("1", " s ", "SÍ", "true")] == ["yes"] * 4
    assert [read_indicator(v) for v in ("0", "N", "No", "false")] == ["no"] * 4
    assert [read_indicator(v) for v in (None, "", "2", "SI/NO")] == ["unknown"] * 4
    result = classify([service(1, INGRESSAT="PARCIAL"), service(2, INGRESSAT="")])
    indicator = result["service_indicators"]["ingressat"]
    assert indicator["unknown"] == 2 and indicator["unrecognized_values"] == ["PARCIAL"]


def test_output_is_deterministic_json():
    services = [service(1, UCI="SI"), service(2, INGRESSAT="NO")]
    records = [cmbd(1), cmbd(2, episode="E9", start="2025-04-01", end="2025-04-02")]
    first = json.dumps(classify(services, records), sort_keys=True)
    assert first == json.dumps(classify(services, records), sort_keys=True)


def only_service(services, records=(), **options):
    result = classify_patient(build_index(services, records), "P1", **options)
    (item,) = [s for s in result["services"] if s["record_key"] == "N1"]
    return item["status"], item["reason"]


def test_before_during_after_and_boundary_days():
    days = ["2025-01-01", "2025-01-02", "2025-01-05", "2025-01-08", "2025-01-09"]
    services = [service(n, episode="E0", day=day) for n, day in enumerate(days, start=1)]
    # La fila puente: comparte episodio con el CMBD y cae dentro de la estancia.
    services.append(service(6, episode="E1", day="2025-01-04"))
    result = classify(services, [cmbd(1)])
    assert [(s["record_key"], s["status"], s["reason"]) for s in result["services"]] == [
        ("N1", "unknown", "outside_known_stays"),
        ("N2", "ambiguous", "boundary_day"),
        ("N6", "inpatient", "within_stay"),
        ("N3", "inpatient", "within_stay"),
        ("N4", "ambiguous", "boundary_day"),
        ("N5", "unknown", "outside_known_stays"),
    ]
    assert result["summary"]["by_service_status"] == {
        "inpatient": 2,
        "outpatient": 0,
        "ambiguous": 2,
        "unknown": 2,
    }


def test_each_service_carries_identifier_evidence_and_related_stay():
    result = classify([service(1, INGRESSAT="SI")], [cmbd(1)])
    assert result["services"] == [
        {
            "event_id": "prestacions:N1:DATA_HORA_PRESTACIO",
            "record_key": "N1",
            "episode_key": "E1",
            "performed_at": "2025-01-05T10:00:00.000",
            "status": "inpatient",
            "reason": "within_stay",
            "physical_stay": True,
            "evidence": [
                {
                    "source": "cmbd",
                    "event_id": "cmbd:r1:D_INGRES",
                    "link_basis": "episode_bridge",
                    "care_setting": "inpatient",
                    "physical_stay": True,
                    "same_episode": True,
                    "position": "within",
                },
                {
                    "source": "INGRESSAT",
                    "raw": "SI",
                    "value": "yes",
                    "semantics_verified": False,
                },
            ],
            "related_hospitalizations": [
                {
                    "admission_event_id": "cmbd:r1:D_INGRES",
                    "episode_key": "E1",
                    "physical_stay": True,
                }
            ],
        }
    ]


def test_date_only_service_on_boundary_is_ambiguous():
    row = service(1)[1] | {"DATA_HORA_PRESTACIO": "2025-01-08"}
    assert only_service([(1, row)], [cmbd(1)]) == ("ambiguous", "boundary_day")


@pytest.mark.parametrize("day", ["2025-01-01", "2025-02-01"])
def test_same_episode_outside_the_dates_is_ambiguous(day):
    status = only_service([service(1, day=day)], [cmbd(1)])
    assert status == ("ambiguous", "episode_outside_window")


@pytest.mark.parametrize(
    ("start", "end", "reason"),
    [
        ("2025-02-30", "2025-03-02", "open_stay"),
        ("2025-01-08", "2025-01-02", "episode_outside_window"),
        ("", "", "stay_dates_unusable"),
    ],
)
def test_unusable_stay_dates_never_decide(start, end, reason):
    status = only_service([service(1)], [cmbd(1, start=start, end=end)])
    assert status == ("ambiguous", reason)


def other_episode(day, **record):
    """Prestación N1 de otro episodio; N2 es la fila puente que vincula el CMBD."""
    services = [service(1, episode="E0", day=day), service(2, day="2024-12-01")]
    return only_service(services, [cmbd(1, **record)])


@pytest.mark.parametrize(
    "end",
    ["", "2025-02-30", "2024-12-31"],  # sin alta, alta inválida, alta anterior al ingreso
)
def test_open_stay_makes_later_services_ambiguous(end):
    assert other_episode("2025-01-01", end=end)[1] != "open_stay"
    assert other_episode("2025-01-02", end=end) == ("ambiguous", "boundary_day")
    assert other_episode("2025-03-01", end=end) == ("ambiguous", "open_stay")


def test_missing_admission_date_leaves_the_earlier_side_open():
    assert other_episode("2025-01-05", start="") == ("ambiguous", "open_stay")
    assert other_episode("2025-02-01", start="") == ("unknown", "outside_known_stays")


def test_open_stay_is_not_overridden_by_a_verified_indicator():
    services = [service(1, episode="E0", day="2025-03-01", INGRESSAT="NO"), service(2)]
    status = only_service(services, [cmbd(1, end="")], verified_indicators={"ingressat"})
    assert status == ("ambiguous", "open_stay")


def test_valid_stay_overlapping_an_open_one_is_ambiguous():
    records = [cmbd(1), cmbd(2, episode="E9", start="2025-01-03", end="")]
    assert only_service([service(1)], records) == ("ambiguous", "open_stay")


@pytest.mark.parametrize(
    ("t_act", "setting", "expected"),
    [
        ("11  ", "inpatient", ("inpatient", "within_stay")),
        ("12", "home_hospitalization", ("inpatient", "within_home_hospitalization")),
        ("13", "ambulatory", ("outpatient", "ambulatory_contact")),
        ("131", "ambulatory", ("outpatient", "ambulatory_contact")),
        ("132", "ambulatory", ("outpatient", "ambulatory_contact")),
        ("133", "ambulatory", ("outpatient", "ambulatory_contact")),
        ("134", "ambulatory", ("outpatient", "ambulatory_contact")),
        ("", "unrecognized", ("ambiguous", "activity_type_unrecognized")),
        ("2122", "unrecognized", ("ambiguous", "activity_type_unrecognized")),
    ],
)
def test_only_hospitalization_activity_types_count_as_stays(t_act, setting, expected):
    index = build_index([service(1)], [cmbd(1, T_ACT=t_act)])
    result = classify_patient(index, "P1", t_act_coding="2016")
    assert result["admissions"][0]["activity_type"]["care_setting"] == setting
    assert result["summary"]["by_activity_type"] == {setting: 1}
    stay_kind, physical = {
        "inpatient": ("overnight", True),
        "home_hospitalization": ("home_hospitalization", False),
        "ambulatory": ("not_a_stay", None),
        "unrecognized": ("unknown", None),
    }[setting]
    assert result["admissions"][0]["stay_kind"] == stay_kind
    assert result["admissions"][0]["physical_stay"] is physical
    assert result["services"][0]["physical_stay"] is physical
    assert result["summary"]["by_stay_kind"] == {stay_kind: 1}
    (item,) = result["services"]
    assert (item["status"], item["reason"]) == expected
    hospital = setting in ("inpatient", "home_hospitalization")
    assert bool(item["related_hospitalizations"]) is hospital


@pytest.mark.parametrize("coding", [None, "2016", "2026"])
@pytest.mark.parametrize(
    ("t_act", "setting"),
    [
        ("11", "inpatient"),
        ("12", "home_hospitalization"),
        ("131", "ambulatory"),
        ("132", "ambulatory"),
        ("13", None),
        ("133", None),
        ("134", None),
        ("", "unrecognized"),
        ("2122", "unrecognized"),
    ],
)
def test_activity_type_depends_on_the_declared_coding(t_act, setting, coding):
    """``setting`` None marca los códigos que solo existen en la codificación 2016."""
    index = build_index([service(1)], [cmbd(1, T_ACT=t_act)])
    result = classify_patient(index, "P1", t_act_coding=coding)
    (admission,) = result["admissions"]
    flags = []
    if setting is None:
        setting = "ambulatory" if coding == "2016" else "unrecognized"
        if coding != "2016":
            flags = ["t_act_not_in_coding" if coding else "t_act_requires_coding"]
    assert result["t_act_coding"] == coding
    assert admission["activity_type"] == {"raw": t_act or None, "care_setting": setting}
    assert admission["flags"] == flags


def test_no_coding_is_assumed_by_default():
    records = [cmbd(1, start="2025-01-05", end="2025-01-05", T_ACT="133")]
    index = build_index([service(1)], records)
    for options, expected in (
        ({}, ("ambiguous", "boundary_day")),
        ({"t_act_coding": "2026"}, ("ambiguous", "boundary_day")),
        ({"t_act_coding": "2016"}, ("outpatient", "ambulatory_contact")),
    ):
        (item,) = classify_patient(index, "P1", **options)["services"]
        assert (item["status"], item["reason"]) == expected
    with pytest.raises(ValueError):
        classify_patient(index, "P1", t_act_coding="2025")


def test_home_hospitalization_is_not_a_physical_stay():
    negative = [service(1, INGRESSAT="NO")]
    home = classify(negative, [cmbd(1, T_ACT="12")])
    assert home["conflicts"] == []
    assert home["services"][0]["status"] == "inpatient"
    assert home["services"][0]["physical_stay"] is False
    assert home["services"][0]["related_hospitalizations"][0]["physical_stay"] is False
    assert conflict_types(classify(negative, [cmbd(1)])) == ["ingressat_negative_within_stay"]
    # Mismas fechas como convencional y domiciliaria: no se elige una.
    both = [cmbd(1), cmbd(2, T_ACT="12")]
    assert only_service([service(1)], both) == ("ambiguous", "overlapping_stays")
    mixed = classify([service(1)], both)["admissions"]
    assert [a["physical_stay"] for a in mixed] == [True, False]
    assert [a["flags"] for a in mixed] == [[], []]  # distinta modalidad: no es duplicado
    # Sin T_ACT en ambas, dos filas iguales siguen avisando.
    blank = classify([service(1)], [cmbd(1, T_ACT=""), cmbd(2, T_ACT="")])["admissions"]
    assert [a["flags"] for a in blank] == [["possible_duplicate_record"]] * 2


def test_icu_is_not_a_verifiable_indicator():
    with pytest.raises(ValueError):
        classify_patient(build_index([service(1)]), "P1", verified_indicators={"uci"})


def test_ambulatory_contact_needs_same_episode_and_its_dates():
    day = {"start": "2025-01-05", "end": "2025-01-05", "T_ACT": "131"}
    assert only_service([service(1)], [cmbd(1, **day)]) == ("outpatient", "ambulatory_contact")
    assert only_service([service(1, day="2025-01-06")], [cmbd(1, **day)]) == (
        "unknown",
        "outside_known_stays",
    )
    assert other_episode("2025-01-05", **day) == ("unknown", "outside_known_stays")
    assert only_service([service(1, INGRESSAT="SI")], [cmbd(1, **day)]) == (
        "ambiguous",
        "indicator_contradicts_ambulatory",
    )


def test_ambulatory_record_inside_a_stay_does_not_undo_it():
    records = [cmbd(1), cmbd(2, start="2025-01-05", end="2025-01-05", T_ACT="131")]
    assert only_service([service(1)], records) == ("inpatient", "within_stay")


def test_ambulatory_records_never_conflict_with_indicators():
    result = classify([service(1, INGRESSAT="NO", UCI="SI")], [cmbd(1, T_ACT="131")])
    assert result["conflicts"] == []


def test_undated_service_is_unknown():
    assert only_service([service(1, day="")], [cmbd(1)]) == ("unknown", "undated_service")


def test_multiple_and_overlapping_stays():
    services = [service(1), service(2, episode="E2", day="2025-05-02")]
    later = cmbd(2, episode="E2", start="2025-05-01", end="2025-05-03")
    result = classify(services, [cmbd(1), later])
    assert [s["status"] for s in result["services"]] == ["inpatient", "inpatient"]
    assert [s["related_hospitalizations"][0]["episode_key"] for s in result["services"]] == [
        "E1",
        "E2",
    ]
    overlap = cmbd(2, episode="E9", start="2025-01-03", end="2025-01-07")
    assert only_service([service(1)], [cmbd(1), overlap]) == ("ambiguous", "overlapping_stays")
    assert only_service([service(1)], [cmbd(1), cmbd(2)]) == ("inpatient", "within_stay")


def test_inferred_link_is_visible_in_the_reason():
    services = [service(1, episode="E0", day="2025-04-02"), service(2)]
    records = [cmbd(1), cmbd(2, episode="E9", start="2025-04-01", end="2025-04-03")]
    assert only_service(services, records) == ("inpatient", "within_stay_inferred_link")


@pytest.mark.parametrize(
    ("extra", "reason"),
    [
        ({"INGRESSAT": "NO"}, "ingressat_negative_within_stay"),
    ],
)
def test_conflicting_sources_make_the_service_ambiguous(extra, reason):
    assert only_service([service(1, **extra)], [cmbd(1)]) == ("ambiguous", reason)


@pytest.mark.parametrize("extra", [{}, {"INGRESSAT": "NO"}, {"INGRESSAT": "SI"}, {"UCI": "SI"}])
def test_patient_without_cmbd_is_unknown_by_default(extra):
    result = classify([service(1, **extra), service(2, day="2025-03-01", **extra)])
    assert [s["status"] for s in result["services"]] == ["unknown", "unknown"]
    assert all(s["related_hospitalizations"] == [] for s in result["services"])


@pytest.mark.parametrize(
    ("extra", "expected"),
    [
        ({"INGRESSAT": "NO"}, ("outpatient", "verified_indicator_negative")),
        ({"INGRESSAT": "SI"}, ("inpatient", "verified_indicator_positive")),
        ({"INGRESSAT": "?"}, ("unknown", "no_cmbd_records")),
        ({}, ("unknown", "no_cmbd_records")),
        # UCI no cambia el resultado de un INGRESSAT verificado.
        ({"INGRESSAT": "NO", "UCI": "SI"}, ("outpatient", "verified_indicator_negative")),
        ({"UCI": "SI"}, ("unknown", "indicator_semantics_unverified")),
    ],
)
def test_verified_indicator_can_decide_without_cmbd(extra, expected):
    assert only_service([service(1, **extra)], verified_indicators={"ingressat"}) == expected


def test_verified_indicator_does_not_override_cmbd_imprecision():
    services = [service(1, day="2025-01-02", INGRESSAT="NO")]
    status = only_service(services, [cmbd(1)], verified_indicators={"ingressat"})
    assert status == ("ambiguous", "boundary_day")


def test_unknown_indicator_name_is_rejected():
    with pytest.raises(ValueError):
        classify_patient(build_index([service(1)]), "P1", verified_indicators={"INGRESSAT"})
