"""Contrato QC_DECISION / QC_RULE_ID / QC_REASON: ingestión -> motor de recorridos (sintético)."""

from __future__ import annotations

from pathlib import Path

from hackcore.data.ingestion import RuleStore, derive_rules, import_csv, write_views
from hackcore.patient_journeys import build_index
from hackcore.patient_journeys.adapters import read_prestacions

SRC = Path(__file__).parent / "fixtures" / "patient_journeys" / "prestacions.csv"
KEYS = ("DESCR_PRESTACIO", "DESCR_UT_GESTORA", "DESCR_SERVEI_SOLICITANT")


def marked_from(color_for_label):
    rows = [r for _, r in read_prestacions(SRC)]
    return [(r, color_for_label(r["DESCR_PRESTACIO"])) for r in rows]


def test_decisions_flow_into_journeys_without_losing_rows(tmp_path):
    store = RuleStore(tmp_path / "rules.json")

    def color(label):  # decisión sintética de prueba, sin valor clínico
        low = label.lower()
        return (
            "ROJO"
            if low.startswith("primera visita")
            else "VERDE"
            if "colon" in low
            else "AMARILLO"
        )

    store.add_version(derive_rules(marked_from(color)), source_sha256="s" * 64, source_name="x")
    record, _ = import_csv(store, SRC)
    out = tmp_path / "vistas"
    counts = write_views(store, record.import_id, SRC, out)
    assert (
        sum(counts.values())
        == record.counts["keep"] + record.counts["exclude"] + record.counts["review"]
    )

    full = out / "prestaciones_clasificadas.csv"
    everything = build_index(read_prestacions(full))
    analytic = build_index(read_prestacions(full), exclude_decisions=("exclude",))
    total = len(list(read_prestacions(SRC)))
    assert everything.coverage()["prestacions_rows"] == total  # no se pierde ninguna fila
    stats = analytic.coverage()
    assert stats["prestacions_rows_excluded_by_decision"] == counts["exclude"] > 0
    assert stats["prestacions_rows"] == total - counts["exclude"]

    cleaning = [
        e["cleaning"]
        for pk in analytic.patient_keys()
        for e in analytic.raw_events(pk)
        if e["kind"] == "service"
    ]
    assert {c["decision"] for c in cleaning} <= {"keep", "review"}
    assert all(
        c["rule_id"].startswith("rv1:") and c["reason"] and c["source_record"] for c in cleaning
    )
    assert {c["service_usable"] for c in cleaning} <= {"yes", "unverified"}
