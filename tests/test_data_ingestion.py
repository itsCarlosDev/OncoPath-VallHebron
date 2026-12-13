"""VH-IMPORT-01: motor de reglas por color con fixtures sintéticos (sin datos reales)."""

from __future__ import annotations

import hashlib
from pathlib import Path
from types import SimpleNamespace

import pytest

from hackcore.data.ingestion import (
    DEFAULT_KEY_FIELDS,
    IngestionError,
    RuleStore,
    classify_row,
    confirm_import,
    derive_rules,
    import_csv,
    restage_import,
    write_views,
)
from hackcore.data.ingestion.excel import effective_rgb, family
from hackcore.data.ingestion.rules import row_key

FIX = Path(__file__).parent / "fixtures" / "ingestion"
FIRST, SECOND = FIX / "prestaciones_sintetico.csv", FIX / "prestaciones_segunda_carga.csv"
K = DEFAULT_KEY_FIELDS


def row(desc, ut="Gestora A", srv="Servei X"):
    return {K[0]: desc, K[1]: ut, K[2]: srv}


# Decisión sintética de "médicos": no es criterio clínico real.
MARKED = [
    (row("Colonoscopia"), "VERDE"),
    (row("Colonoscopia"), "VERDE"),
    (row("Taxi sanitari", "Gestora B", "Servei Y"), "ROJO"),
    (row("Analitica"), "VERDE"),
    (row("Analitica"), "ROJO"),
    (row("Visita"), "AMARILLO"),
    (row(""), "ROJO"),
]


@pytest.fixture
def store(tmp_path):
    return RuleStore(tmp_path / "rules.json")


@pytest.fixture
def seeded(store):
    store.add_version(derive_rules(MARKED), source_sha256="a" * 64, source_name="excel-sintetico")
    return store


def test_derive_rules_green_red_conflict_pending():
    rules = derive_rules(MARKED)
    by = {k: v for k, v in rules.items()}
    decisions = {tuple(__import__("json").loads(k))[0]: v["decision"] for k, v in by.items()}
    assert decisions == {
        "colonoscopia": "keep",
        "taxi sanitari": "exclude",
        "analitica": "review",
        "visita": "review",
    }
    reasons = {tuple(__import__("json").loads(k))[0]: v["reason"] for k, v in by.items()}
    assert reasons["analitica"] == "conflict_green_red"
    assert reasons["visita"] == "unconfirmed"


def test_unknown_colour_is_pending_not_kept():
    rules = derive_rules([(row("X"), "COLOR_DESCONOCIDO"), (row("Y"), "SIN_COLOR")])
    assert {r["decision"] for r in rules.values()} == {"review"}


def test_second_load_applies_saved_rules_and_normalizes(seeded):
    first, new1 = import_csv(seeded, FIRST)
    assert new1 and first.rule_version == 1
    # keep: 2 colonoscopias; exclude: taxi; review: 2 analitica (conflicto), nueva, sin clave
    assert first.counts == {"keep": 2, "exclude": 1, "review": 4}
    assert first.reasons["unknown_combination"] == 1
    assert first.reasons["missing_key"] == 1
    assert first.reasons["conflict_green_red"] == 2
    second, _ = import_csv(seeded, SECOND)
    # mayúsculas/espacios distintos -> misma regla
    assert second.counts == {"keep": 1, "exclude": 1, "review": 2}


def test_same_file_is_not_loaded_twice(seeded):
    a, new_a = import_csv(seeded, FIRST)
    b, new_b = import_csv(seeded, FIRST)
    assert new_a and not new_b and a == b
    assert len(seeded._read()["imports"]) == 1


def test_confirm_is_idempotent_and_rejects_stale_rules(seeded):
    rec, _ = import_csv(seeded, FIRST)
    new_rules = derive_rules([(row("Prestacio nova", "Gestora Z", "Servei W"), "VERDE")])
    seeded.add_version(new_rules, source_sha256="b" * 64, source_name="excel-2")
    with pytest.raises(IngestionError, match="desactualizadas"):
        confirm_import(seeded, rec.import_id)
    restaged = restage_import(seeded, rec.import_id, FIRST)
    assert restaged.rule_version == 2 and restaged.counts["keep"] == 3
    done = confirm_import(seeded, rec.import_id)
    assert done.status == "confirmed" and confirm_import(seeded, rec.import_id) == done
    with pytest.raises(IngestionError, match="inmutable"):
        restage_import(seeded, rec.import_id, FIRST)


def test_rule_versions_are_append_only_and_idempotent(seeded):
    v1 = seeded.latest()
    same, created = seeded.add_version(
        derive_rules(MARKED), source_sha256="c" * 64, source_name="mismo-contenido"
    )
    assert not created and same["version"] == 1
    changed = derive_rules([(row("Colonoscopia"), "ROJO")])
    v2, created = seeded.add_version(changed, source_sha256="d" * 64, source_name="e3")
    assert created and v2["version"] == 2 and v2["changed_rules"] == 1
    assert seeded.versions()[0] == v1  # la versión 1 no se altera
    assert len(v2["rules"]) == len(v1["rules"])  # hereda las anteriores


def test_views_preserve_original_and_trace_rules(seeded, tmp_path):
    before = hashlib.sha256(FIRST.read_bytes()).hexdigest()
    rec, _ = import_csv(seeded, FIRST)
    counts = write_views(seeded, rec.import_id, FIRST, tmp_path / "vistas")
    assert counts == {"keep": 2, "exclude": 1, "review": 4}
    pending = (tmp_path / "vistas" / "prestaciones_pendientes.csv").read_text(encoding="utf-8-sig")
    assert "QC_DECISION" in pending and "unknown_combination" in pending and "rv1:" in pending
    assert hashlib.sha256(FIRST.read_bytes()).hexdigest() == before
    with pytest.raises(IngestionError, match="nueva"):
        write_views(seeded, rec.import_id, FIRST, tmp_path / "vistas")


def test_wrong_file_for_import_is_rejected(seeded, tmp_path):
    rec, _ = import_csv(seeded, FIRST)
    with pytest.raises(IngestionError, match="sha256"):
        write_views(seeded, rec.import_id, SECOND, tmp_path / "v")


def test_no_rules_sends_everything_to_review(store):
    rec, _ = import_csv(store, FIRST)
    assert rec.rule_version is None and rec.counts == {"review": 7}


def test_missing_key_column_is_a_schema_error(store, tmp_path):
    bad = tmp_path / "bad.csv"
    bad.write_text("NHC;DESCR_PRESTACIO\nX;Y\n", encoding="utf-8")
    with pytest.raises(ValueError, match="faltan columnas"):
        import_csv(store, bad)


def test_store_must_live_outside_git(tmp_path):
    repo = Path(__file__).resolve().parents[1]
    with pytest.raises(IngestionError):
        RuleStore(repo / "rules.json")
    with pytest.raises(IngestionError):
        RuleStore("relative.json")


def test_classify_row_missing_key():
    assert classify_row({K[0]: ""}, {}, K)[:2] == ("review", "missing_key")


def test_colour_families_and_theme_tint():
    assert [family(c) for c in ("00B050", "FF0000", "FFFF00", None, "?", "808080")] == [
        "VERDE",
        "ROJO",
        "AMARILLO",
        "SIN_COLOR",
        "COLOR_DESCONOCIDO",
        "COLOR_DESCONOCIDO",
    ]
    rgb = SimpleNamespace(type="rgb", rgb="FF00B050", tint=0)
    theme = SimpleNamespace(type="theme", theme=0, tint=0)
    assert effective_rgb(rgb, [], []) == "00B050"
    assert effective_rgb(theme, ["FF0000"], []) == "FF0000"
    assert effective_rgb(SimpleNamespace(type="theme", theme=9, tint=0), [], []) == "?"


def _workbook(path, rows):
    openpyxl = pytest.importorskip("openpyxl")
    from openpyxl.styles import PatternFill

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["NHC", *K])
    for color, desc, ut, srv in rows:
        ws.append(["SYN", desc, ut, srv])
        if color:
            ws.cell(row=ws.max_row, column=2).fill = PatternFill("solid", fgColor=color)
    wb.save(path)


def test_real_xlsx_colours_feed_rules_and_second_load(tmp_path, store):
    from hackcore.data.ingestion.excel import read_marked_rows

    xlsx = tmp_path / "revisado.xlsx"
    _workbook(
        xlsx,
        [
            ("FF00B050", "Colonoscopia", "Gestora A", "Servei X"),
            ("FFFF0000", "Taxi sanitari", "Gestora B", "Servei Y"),
            ("FFFFFF00", "Visita", "Gestora A", "Servei X"),
            (None, "Sense color", "Gestora A", "Servei X"),
        ],
    )
    marked = list(read_marked_rows(xlsx))
    assert [state for _, state in marked] == ["VERDE", "ROJO", "AMARILLO", "SIN_COLOR"]
    before = hashlib.sha256(xlsx.read_bytes()).hexdigest()
    store.add_version(derive_rules(marked), source_sha256=before, source_name="revisado.xlsx")
    assert hashlib.sha256(xlsx.read_bytes()).hexdigest() == before  # original intacto
    first, _ = import_csv(store, FIRST)
    second, _ = import_csv(store, SECOND)
    assert first.counts["keep"] == 2 and first.counts["exclude"] == 1
    assert second.counts["keep"] == 1 and second.counts["exclude"] == 1


def test_xlsx_conditional_formatting_is_rejected(tmp_path):
    openpyxl = pytest.importorskip("openpyxl")
    from openpyxl.formatting.rule import CellIsRule
    from openpyxl.styles import PatternFill

    from hackcore.data.ingestion.excel import read_marked_rows

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["NHC", *K])
    ws.append(["SYN", "Colonoscopia", "G", "S"])
    ws.conditional_formatting.add(
        "B2:B2",
        CellIsRule(operator="equal", formula=['"x"'], fill=PatternFill("solid", fgColor="FF0000")),
    )
    path = tmp_path / "cond.xlsx"
    wb.save(path)
    with pytest.raises(IngestionError, match="condicional"):
        list(read_marked_rows(path))


def test_sap_codes_do_not_split_combinations():
    assert row_key(row("Colonoscopia VHUC7300"), K) == row_key(row("Colonoscopia"), K)
    assert row_key(row("12345"), K) is None  # solo un identificador: no es una prestación


def test_red_chemotherapy_and_manual_decisions_are_reviewable(store):
    treatment = row("Sessió de quimioteràpia")
    rules = derive_rules([(treatment, "ROJO")])
    key = row_key(treatment, K)
    assert rules[key]["reason"] == "chemotherapy_red"
    legacy = {key: {"decision": "exclude", "reason": "unanimous_red"}}
    assert classify_row(treatment, legacy, K)[:2] == ("review", "chemotherapy_red")
    manual = {key: {"decision": "keep", "reason": "manual_review"}}
    store.add_version(manual, source_sha256="a" * 64, source_name="manual")
    version, created = store.add_version(rules, source_sha256="b" * 64, source_name="nuevo")
    assert not created and version["rules"] == manual


def test_store_serializes_threads(store):
    from concurrent.futures import ThreadPoolExecutor

    def add(index):
        return store.add_version(
            derive_rules([(row(f"Prestación {index}"), "VERDE")]),
            source_sha256=f"{index:064x}",
            source_name=f"test-{index}",
        )

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(add, range(8)))
    assert all(created for _, created in results)
    assert len(store.versions()) == 8
    assert len(store.latest()["rules"]) == 8


def test_replaying_confirmed_excel_cannot_revert_newer_manual_decision(store):
    key = row_key(row("Colonoscopia"), K)
    first = {key: {"decision": "exclude", "reason": "manual_review"}}
    second = {key: {"decision": "keep", "reason": "manual_review"}}
    a, _ = store.add_version(first, source_sha256="a" * 64, source_name="primero")
    b, _ = store.add_version(second, source_sha256="b" * 64, source_name="segundo")
    replay, created = store.add_version(first, source_sha256="a" * 64, source_name="primero")
    assert not created and replay == a and store.latest() == b
    third = {key: {"decision": "review", "reason": "manual_review"}}
    edited, created = store.add_version(third, source_sha256="a" * 64, source_name="primero")
    assert created and edited["version"] == 3 and store.latest()["rules"] == third


def test_editing_old_draft_only_applies_changed_rules(store):
    first = row_key(row("Colonoscopia"), K)
    second = row_key(row("Visita"), K)
    keep = {"decision": "keep", "reason": "manual_review"}
    exclude = {"decision": "exclude", "reason": "manual_review"}
    a = {first: exclude, second: keep}
    a_args = {"source_sha256": "a" * 64, "source_name": "primero"}
    store.add_version(a, **a_args, draft=("A", 1))
    store.add_version({first: keep}, source_sha256="b" * 64, source_name="segundo", draft=("B", 1))
    version, created = store.add_version({**a, second: exclude}, **a_args, draft=("A", 2))
    assert created and version["rules"] == {first: keep, second: exclude}
    store.add_version(a, **a_args, draft=("A", 1))
    assert store.latest() == version
    version, created = store.add_version(a, **a_args, draft=("A", 3))
    assert created and version["rules"] == {first: keep, second: keep}
