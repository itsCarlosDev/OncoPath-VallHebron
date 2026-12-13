"""VH-JOURNEY-02: lector único, ocho hallazgos de revisión y regresión de filas válidas."""

from __future__ import annotations

from pathlib import Path

import pytest

from hackcore.patient_journeys import build_index
from hackcore.patient_journeys.adapters import (
    prestacio_events,
    read_prestacions,
    signature,
)
from hackcore.patient_journeys.compare import compare_journey
from hackcore.patient_journeys.csv_reader import ReadReport, SchemaError, read_delimited
from hackcore.patient_journeys.engine import link_cmbd
from hackcore.patient_journeys.model import parse_time

HEADER = "NHC;EPISODI;NUM_PRESTACIO;DATA_HORA_PRESTACIO;DESCR_PRESTACIO;TIPUS_PRESTACIO"


def write(tmp_path: Path, *lines: str, name: str = "p.csv") -> Path:
    path = tmp_path / name
    with path.open("w", encoding="utf-8", newline="") as handle:
        handle.write("\n".join([HEADER, *lines]) + "\n")
    return path


def read(path: Path):
    report = ReadReport()
    rows = list(read_prestacions(path, report))
    return rows, report


# --- lector único --------------------------------------------------------------------------


def test_reader_keeps_valid_rows_around_a_bad_one(tmp_path):
    path = write(
        tmp_path,
        "A;E1;N1;2025-01-01 10:00:00;Visita;ADMINIST.",
        "B;E1;N2;2025-01-02 10:00:00;Visita;ADMINIST.;sobra",  # campo extra: rechazada
        "C;E1;N3;2025-01-03 10:00:00;Visita;ADMINIST.",
        "D;E1;N4;2025-01-04 10:00:00;Visita",  # corta: se conserva rellenada
        "F;E1;N5;2025-01-05 10:00:00;Visita;ADMINIST.",
    )
    rows, report = read(path)
    assert [r["NHC"] for _, r in rows] == ["A", "C", "D", "F"]
    assert report.rejected == [{"row": 2, "reason": "extra_fields", "fields": 7}]
    assert report.padded == [4] and rows[2][1]["TIPUS_PRESTACIO"] == ""
    assert report.accepted == 4


def test_short_row_never_swallows_the_next_valid_row(tmp_path):
    path = write(
        tmp_path,
        "A;E1;N1;2025-01-01 10:00:00;Visita",
        "B;E1;N2;2025-01-02 10:00:00;Visita;ADMINIST.",
    )
    rows, report = read(path)
    assert [r["NUM_PRESTACIO"] for _, r in rows] == ["N1", "N2"]
    assert report.repaired == [] and report.padded == [1]


def test_record_split_by_newline_is_repaired_without_losing_neighbours(tmp_path):
    path = write(
        tmp_path,
        "A;E1;N1;2025-01-01 10:00:00;Neoplas",
        "ia;ADMINIST.",
        "B;E1;N2;2025-01-02 10:00:00;Visita;ADMINIST.",
    )
    rows, report = read(path)
    assert [r["NUM_PRESTACIO"] for _, r in rows] == ["N1", "N2"]
    assert rows[0][1]["DESCR_PRESTACIO"] == "Neoplasia" and report.repaired == [1]


def test_quoted_newline_and_missing_columns(tmp_path):
    path = write(tmp_path, 'A;E1;N1;2025-01-01 10:00:00;"Visita\nlarga";ADMINIST.')
    rows, _ = read(path)
    assert rows[0][1]["DESCR_PRESTACIO"] == "Visita\nlarga"
    bad = tmp_path / "bad.csv"
    bad.write_text("NHC;EPISODI\nA;B\n", encoding="utf-8")
    with pytest.raises(SchemaError):
        list(read_delimited(bad, encoding="utf-8", required=["NUM_PRESTACIO"]))


def test_repeated_services_are_never_deduplicated(tmp_path):
    line = "A;E1;N1;2025-01-01 10:00:00;Visita;ADMINIST."
    rows, _ = read(write(tmp_path, line, line, line))
    assert len(rows) == 3


# --- ocho hallazgos --------------------------------------------------------------------------


def test_finding1_signature_tolerates_extra_fields():
    assert signature({"A": "1", "B": "2", "QC_X": "z", "NUM_PRESTACIO": "n"})
    assert signature({"A": "1", None: ["x"]}) == signature({"A": "1", None: ["x"]})


def test_finding2_impossible_date_does_not_abort_load(tmp_path):
    path = write(
        tmp_path,
        "A;E1;N1;2025-02-30 10:00:00;Visita;ADMINIST.",
        "A;E1;N2;2025-02-01 10:00:00;Visita;ADMINIST.",
    )
    index = build_index(read_prestacions(path))
    events = index.raw_events("A")
    assert len(events) == 2
    assert parse_time("2025-02-30")["precision"] == "missing"
    assert any("invalid_date" in e["flags"] for e in events)


def test_finding3_blank_historia_makes_no_false_cmbd_link():
    cmbd = [
        (1, {"HISTORIA": "", "EPISODI": "E1", "D_INGRES": "", "D_ALTA": ""}),
        (2, {"HISTORIA": "", "EPISODI": "E2", "D_INGRES": "", "D_ALTA": ""}),
    ]
    decisions, reasons = link_cmbd(cmbd, {"E1": {"P1"}, "E2": {"P2"}})
    assert decisions == {} and reasons == {"missing_key": 2}


def test_finding7_events_without_patient_are_split_by_cause(tmp_path):
    path = write(tmp_path, ";E1;N1;2025-01-01 10:00:00;Visita;ADMINIST.")
    cmbd = [(1, {"HISTORIA": "H", "EPISODI": "X", "D_INGRES": "2025-01-01", "D_ALTA": ""})]
    index = build_index(read_prestacions(path), cmbd)
    stats = index.coverage()
    assert stats["events_without_patient_by_cause"] == {
        "prestacions_without_nhc": 1,
        "cmbd_unlinked": 2,
    }
    assert stats["events_without_patient"] == 3


def test_finding8_repeated_num_prestacio_does_not_collide(tmp_path):
    path = write(
        tmp_path,
        "A;E1;N1;2025-01-01 10:00:00;Visita;ADMINIST.",
        "A;E1;N1;2025-01-02 10:00:00;Visita;ADMINIST.",
    )
    events = [e for e in prestacio_events(read_prestacions(path)) if e["kind"] == "service"]
    ids = [e["event_id"] for e in events]
    assert len(ids) == len(set(ids)) == 2
    assert "duplicate_record_id" in events[1]["flags"] and events[0]["event_id"].endswith(
        "N1:DATA_HORA_PRESTACIO"
    )


# --- comparador (hallazgos 4, 5, 6) ---------------------------------------------------------


def node(node_id, label):
    return {
        "id": node_id,
        "role": "activity",
        "label": label,
        "scenarios": [],
        "phase": "pre_scenario",
        "activity_type": "test",
    }


def graph_of(*nodes):
    return {"nodes": list(nodes), "edges": [], "scenarios": []}


def events_for(tmp_path, *lines):
    return build_index(read_prestacions(write(tmp_path, *lines))).raw_events("A")


def statuses(comparison):
    return {a["node_id"]: a["status"] for a in comparison["activities"]}


def test_finding4_surgery_regex_is_not_any_text(tmp_path):
    events = events_for(
        tmp_path,
        "A;E1;N1;2025-01-01 10:00:00;Qualsevol cosa;PROCED IQ",
        "A;E1;N2;2025-01-02 10:00:00;Colonoscopia;PROVES",
    )
    g = graph_of(node("cir", "IQ colectomia"), node("col", "Colonoscopia"))
    c = compare_journey(g, events, patient_key="A")
    assert statuses(c)["cir"] != "observed_activity"
    assert any(a["label"] == "Qualsevol cosa" for a in c["additional_activities"])


def test_finding5_nodes_with_the_same_concept_do_not_share_events(tmp_path):
    events = events_for(
        tmp_path,
        "A;E1;N1;2025-01-01 10:00:00;Primera visita;ADMINIST.",
        "A;E1;N2;2025-01-02 10:00:00;Colonoscopia;PROVES",
    )
    g = graph_of(node("v1", "1a V"), node("v2", "1aV"), node("col", "Colonoscopia"))
    c = compare_journey(g, events, patient_key="A")
    s = statuses(c)
    observed = [n for n in ("v1", "v2") if s[n] == "observed_activity"]
    assert len(observed) == 1  # un evento, un nodo
    other = ({"v1", "v2"} - set(observed)).pop()
    assert s[other] == "insufficient_information"
    ids = [e for a in c["activities"] for e in a["event_ids"]]
    assert len(ids) == len(set(ids))


def test_finding6_one_matched_event_does_not_conclude_unrecorded(tmp_path):
    events = events_for(tmp_path, "A;E1;N1;2025-01-01 10:00:00;Colonoscopia;PROVES")
    g = graph_of(node("col", "Colonoscopia"), node("pet", "PET"), node("tac", "TAC"))
    c = compare_journey(g, events, patient_key="A")
    assert "unrecorded_activity" not in statuses(c).values()
    assert c["comparison_status"] == "insufficient_information"
    (tmp_path / "x").mkdir()
    two = events_for(
        tmp_path / "x",
        "A;E1;N1;2025-01-01 10:00:00;Colonoscopia;PROVES",
        "A;E1;N2;2025-01-02 10:00:00;PET cos;MED. NUCL",
    )
    c2 = compare_journey(g, two, patient_key="A")
    assert statuses(c2)["tac"] == "unrecorded_activity"
