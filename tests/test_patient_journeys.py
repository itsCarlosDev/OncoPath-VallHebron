"""Pruebas del motor de recorridos con fixtures sintéticos (sin datos clínicos reales)."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from hackcore.patient_journeys import (
    SchemaError,
    build_index,
    compare_journey,
    parse_drawio,
    read_cmbd,
    read_prestacions,
)
from hackcore.patient_journeys.adapters import read_delimited

FIX = Path(__file__).parent / "fixtures" / "patient_journeys"
ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def index():
    return build_index(
        read_prestacions(FIX / "prestacions.csv"), read_cmbd(FIX / "cmbd.csv"), expected_patients=6
    )


@pytest.fixture(scope="module")
def graph():
    return parse_drawio((FIX / "reference_graph.xml").read_text(encoding="utf-8"))


def events_of(journey):
    return [e for g in journey["timeline"] for e in g["events"]] + journey["undated"]


def test_exact_lookup_found_and_missing(index):
    assert index.journey("SYN-P001")["found"] is True
    for code in ("SYN-P999", "syn-p001", " SYN-P001", "SYN-P00"):
        assert index.journey(code) == {
            "contract": "patient-journey.v1",
            "patient_key": code,
            "found": False,
        }


def test_counts_and_coverage(index):
    cov = index.coverage()
    assert cov["patients_with_events"] == 6 and cov["expected_coverage"] == 1.0
    assert cov["prestacions_rows"] == 20
    assert cov["events_by_kind"] == {"admission": 5, "discharge": 5, "request": 3, "service": 20}
    assert cov["events_missing_date"] == 2
    assert cov["cmbd_rows"] == 5 and cov["cmbd_rows_linked"] == 2


def test_multiple_episodes_and_chronology(index):
    j = index.journey("SYN-P001")
    assert [e["episode_key"] for e in j["episodes"]] == ["EP-A", "EP-B"]
    starts = [g["start"] for g in j["timeline"]]
    assert starts == sorted(starts)
    assert j["summary"]["by_kind"] == {"request": 3, "service": 10}


def test_simultaneous_events_are_grouped_not_ordered(index):
    j = index.journey("SYN-P001")
    group = next(g for g in j["timeline"] if g["start"] == "2025-01-15T11:00:00.000")
    assert (
        group["order_basis"] == "simultaneous" and group["order_within_group"] == "not_established"
    )
    assert {e["source"]["record_key"] for e in group["events"]} == {"N003", "N004"}


def test_repeated_tests_kept_and_flagged(index):
    j = index.journey("SYN-P001")
    repeats = [
        e
        for e in events_of(j)
        if e["source"]["record_key"] in ("N005", "N006") and e["kind"] == "service"
    ]
    assert len(repeats) == 2
    assert all("repeat_identical_except_record_id" in e["flags"] for e in repeats)
    # N003 y N004 comparten instante pero no etiqueta: no son repetición.
    n3 = next(e for e in events_of(j) if e["source"]["record_key"] == "N003")
    assert "repeat_identical_except_record_id" not in n3["flags"]


def test_request_vs_service_and_traceability(index):
    j = index.journey("SYN-P001")
    ev = events_of(j)
    req = next(e for e in ev if e["event_id"] == "prestacions:N001:DATA_HORA_ORDRE_CLINICA")
    svc = next(e for e in ev if e["event_id"] == "prestacions:N001:DATA_HORA_PRESTACIO")
    assert req["kind"] == "request" and svc["kind"] == "service"
    assert req["related_event_id"] == svc["event_id"]
    assert svc["source"] == {
        "dataset": "prestacions",
        "record_key": "N001",
        "row_number": 1,
        "field": "DATA_HORA_PRESTACIO",
    }
    assert svc["category"] == "visit"
    late = next(e for e in ev if e["event_id"] == "prestacions:N007:DATA_HORA_ORDRE_CLINICA")
    assert "request_after_service" in late["flags"]
    assert all(not k.startswith("_") for e in ev for k in e)


def test_incomplete_and_date_only_dates(index):
    j = index.journey("SYN-P003")
    assert j["summary"]["n_undated"] == 2
    bad = next(e for e in j["undated"] if e["source"]["record_key"] == "N015")
    assert "invalid_date" in bad["flags"] and bad["time"] == {"value": None, "precision": "missing"}
    (group,) = j[
        "timeline"
    ]  # la visita de solo fecha y el TC horario comparten día: sin orden inventado
    assert (
        group["order_basis"] == "date_resolution"
        and group["order_within_group"] == "not_established"
    )
    assert {e["time"]["precision"] for e in group["events"]} == {"date", "datetime"}


def test_incomplete_journey(index):
    j = index.journey("SYN-P002")
    assert j["summary"]["n_events"] == 1 and j["summary"]["n_episodes"] == 1


def test_cmbd_links_by_episode_and_history_only_when_unambiguous(index):
    j = index.journey("SYN-P004")
    adm = [e for e in events_of(j) if e["kind"] == "admission"]
    assert {e["link_basis"] for e in adm} == {"episode_bridge", "history_bridge"}
    assert all(
        e["time"]["precision"] == "date" for e in events_of(j) if e["source"]["dataset"] == "cmbd"
    )
    same_day = next(e for e in adm if e["episode_key"] == "EP-X")
    assert same_day["time"]["value"] == "2025-09-01"
    assert index.journey("SYN-P005")["summary"]["by_dataset"] == {
        "prestacions": 1
    }  # EP-AMB ambiguo
    reasons = index.coverage()["cmbd_unlinked_reasons"]
    assert reasons == {"no_key_in_common": 1, "ambiguous_episode": 2}


def test_dataset_keys_do_not_collide(index):
    # HISTORIA (CMBD) y NHC (prestaciones) son espacios distintos: un código CMBD no es un paciente.
    assert index.journey("H-A")["found"] is False


def test_schema_error_on_missing_columns(tmp_path):
    bad = tmp_path / "bad.csv"
    bad.write_text("A;B\n1;2\n", encoding="utf-8")
    with pytest.raises(SchemaError):
        list(read_delimited(bad, encoding="utf-8", required=("NHC",)))


def test_cleaned_input_adapter_uses_normalized_time_and_keeps_qc(tmp_path):
    src = (FIX / "prestacions.csv").read_text(encoding="utf-8").splitlines()
    head = src[0] + ";QC_SOURCE_RECORD;QC_DECISION;QC_FECHA_HORA_NORMALIZADA"
    row = src[1] + ";900;review;2025-01-10 10:05:00"
    path = tmp_path / "cleaned.csv"
    path.write_text("﻿" + head + "\n" + row + "\n", encoding="utf-8")
    j = build_index(read_prestacions(path)).journey("SYN-P001")
    svc = next(e for g in j["timeline"] for e in g["events"] if e["kind"] == "service")
    assert svc["time"]["value"] == "2025-01-10T10:05:00.000"
    assert svc["cleaning"]["source_record"] == "900" and svc["cleaning"]["decision"] == "review"


def test_reference_graph_classification(graph):
    roles = {n["id"]: n["role"] for n in graph["nodes"]}
    assert roles["title"] == "decorative" and roles["logo"] == "decorative"
    assert roles["entry"] == "entry_point" and roles["dec"] == "decision"
    assert roles["yes"] == "decision_outcome" and roles["ms"] == "milestone"
    assert roles["sc1"] == "scenario" and roles["sc3ref"] == "scenario_ref" and "lbl" not in roles
    types = {n["id"]: n.get("activity_type") for n in graph["nodes"] if n["role"] == "activity"}
    assert types["visit1"] == "visit" and types["col"] == "test" and types["chemo"] == "treatment"
    assert graph["scenarios"] == [1, 3]
    by_id = {n["id"]: n for n in graph["nodes"]}
    assert by_id["col"]["parallel_group"] == by_id["cea"]["parallel_group"] == "visit1"
    assert by_id["chemo"]["scenarios"] == [1] and by_id["col"]["scenarios"] == []
    assert by_id["col"]["phase"] == "pre_scenario" and by_id["chemo"]["phase"] == "scenario"
    assert by_id["orphan"]["phase"] == "undetermined" and by_id["orphan"]["connected"] is False
    assert next(e for e in graph["edges"] if e["id"] == "e9")["label"] == "Escenari 3"


def statuses(comparison):
    return {a["node_id"]: a["status"] for a in comparison["activities"]}


def test_comparison_without_scenario_is_conservative(index, graph):
    c = compare_journey(graph, index.raw_events("SYN-P001"), patient_key="SYN-P001")
    s = statuses(c)
    assert s["visit1"] == s["col"] == s["tac"] == "observed_activity"
    assert s["cea"] == "insufficient_information"  # sin regla de correspondencia
    assert s["chemo"] == "observed_activity"
    assert s["pet"] == "insufficient_information"  # escenario no establecido
    assert c["scenario"] == {"value": None, "source": "not_established"}
    labels = {a["label"] for a in c["additional_activities"]}
    assert "HE (HEMATOXILINA-EOSINA)" in labels and "Sedació Endovenosa" in labels


def test_single_observed_concept_is_not_enough_to_conclude_absence(index, graph):
    # SYN-P002 solo tiene una visita: con un único concepto observado no se concluye
    # "no registrada" (hallazgo de revisión VH-JOURNEY-01); queda información insuficiente.
    c = compare_journey(graph, index.raw_events("SYN-P002"), patient_key="SYN-P002")
    s = statuses(c)
    assert s["visit1"] == "observed_activity"
    assert s["col"] == s["tac"] == "insufficient_information"
    assert c["comparison_status"] == "insufficient_information"
    assert not any(a["status"] == "unrecorded_activity" for a in c["activities"])


def test_possible_deviation_only_with_unambiguous_order(index, graph):
    c = compare_journey(
        graph, index.raw_events("SYN-P006"), patient_key="SYN-P006"
    )  # TC antes que colonoscopia
    dev = c["possible_deviations"]
    assert (
        len(dev) == 1 and dev[0]["expected_before"] == "col" and dev[0]["expected_after"] == "tac"
    )
    ok = compare_journey(graph, index.raw_events("SYN-P001"), patient_key="SYN-P001")
    assert ok["possible_deviations"] == []


def test_undetermined_position_is_never_reported_as_unrecorded(index, graph):
    c = compare_journey(graph, index.raw_events("SYN-P002"), patient_key="SYN-P002", scenario=1)
    orphan = next(a for a in c["activities"] if a["node_id"] == "orphan")
    assert orphan["status"] == "insufficient_information"


def test_no_comparison_without_any_match(index, graph):
    c = compare_journey(graph, [], patient_key="SYN-X")
    assert c["comparison_status"] == "insufficient_information"


def run_cli(*args):
    return subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "patient_journey.py"), *args],
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
