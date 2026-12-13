"""Auditoría del pipeline de importación: colores, excepciones, duplicados y trazabilidad."""

from __future__ import annotations

import csv
import hashlib
from pathlib import Path

import pytest

from hackcore.data.ingestion import (
    DEFAULT_KEY_FIELDS,
    RuleStore,
    confirm_import,
    derive_rules,
    import_csv,
    restage_import,
    write_views,
)
from hackcore.data.ingestion.rules import row_key

K = DEFAULT_KEY_FIELDS
HEAD = ["NHC", "NUM_PRESTACIO", *K]
GREEN, RED, YELLOW = "VERDE", "ROJO", "AMARILLO"


def row(desc, ut="Gestora A", srv="Servei X"):
    return {K[0]: desc, K[1]: ut, K[2]: srv}


def write_csv(path: Path, rows: list[list[str]]) -> Path:
    with path.open("w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(HEAD)
        w.writerows(rows)
    return path


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_view(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as fh:
        return list(csv.DictReader(fh, delimiter=";"))


@pytest.fixture
def store(tmp_path):
    return RuleStore(tmp_path / "rules.json")


def test_red_chemotherapy_requires_specific_review():
    chemo = "Quimioteràpia 3h"
    red_only = derive_rules([(row(chemo), RED), (row("Visita"), GREEN)])
    key = row_key(row(chemo), K)
    assert red_only[key]["decision"] == "review" and red_only[key]["reason"] == "chemotherapy_red"
    mixed = derive_rules([(row(chemo), RED), (row(chemo), GREEN)])
    assert mixed[key]["decision"] == "review" and mixed[key]["reason"] == "conflict_green_red"
    unclear = derive_rules([(row(chemo), YELLOW)])
    assert (
        unclear[key]["decision"] == "review"
    )  # amarillo = pendiente, nunca conservar ni excluir solos


def test_a_manual_exception_for_chemotherapy_is_a_new_rule_version_that_is_traceable(
    store, tmp_path
):
    chemo = row("Quimioteràpia 3h")
    store.add_version(derive_rules([(chemo, RED)]), source_sha256="a" * 64, source_name="excel-1")
    override = {
        row_key(chemo, K): {"decision": "keep", "reason": "manual_review", "votes": {"keep": 0}}
    }
    v2, created = store.add_version(
        override, source_sha256="b" * 64, source_name="excel-2", note="revisión"
    )
    assert created and v2["version"] == 2 and v2["changed_rules"] == 1
    assert store.versions()[0]["rules"][row_key(chemo, K)]["decision"] == "review"  # v1 intacta
    src = write_csv(tmp_path / "p.csv", [["P1", "N1", *chemo.values()]])
    rec, _ = import_csv(store, src)
    out = write_views(store, rec.import_id, src, tmp_path / "views")
    assert out == {"keep": 1, "exclude": 0, "review": 0}
    view = read_view(tmp_path / "views" / "prestaciones_clasificadas.csv")
    assert view[0]["QC_DECISION"] == "keep" and view[0]["QC_REASON"] == "manual_review"
    assert view[0]["QC_RULE_ID"].startswith("rv2:")


def test_legitimately_repeated_services_are_never_deduplicated(store, tmp_path):
    store.add_version(
        derive_rules([(row("Visita"), GREEN)]), source_sha256="a" * 64, source_name="x"
    )
    same = ["P1", "N1", *row("Visita").values()]
    src = write_csv(tmp_path / "p.csv", [same, same, ["P1", "N2", *row("Visita").values()]])
    rec, _ = import_csv(store, src)
    assert rec.counts == {"keep": 3}  # mismas filas repetidas y mismo NHC: 3 eventos legítimos
    write_views(store, rec.import_id, src, tmp_path / "v")
    view = read_view(tmp_path / "v" / "prestaciones_clasificadas.csv")
    assert len(view) == 3 and [r["QC_SOURCE_RECORD"] for r in view] == ["1", "2", "3"]


def test_a_corrected_file_is_a_new_import_not_a_duplicate_and_the_first_is_preserved(
    store, tmp_path
):
    store.add_version(
        derive_rules([(row("Visita"), GREEN), (row("Taxi"), RED)]),
        source_sha256="a" * 64,
        source_name="x",
    )
    first = write_csv(
        tmp_path / "v1.csv",
        [["P1", "N1", *row("Visita").values()], ["P2", "N2", *row("Taxi").values()]],
    )
    corrected = write_csv(
        tmp_path / "v2.csv",
        [
            ["P1", "N1", *row("Visita").values()],
            ["P2", "N2", *row("Taxi").values()],
            ["P3", "N3", *row("Visita").values()],
        ],
    )
    before = (sha(first), sha(corrected))
    a, new_a = import_csv(store, first)
    b, new_b = import_csv(store, corrected)
    assert (
        new_a and new_b and a.import_id != b.import_id
    )  # fichero corregido => importación distinta
    assert import_csv(store, corrected)[1] is False  # pero el mismo fichero no se repite
    confirm_import(store, a.import_id)
    confirm_import(store, b.import_id)
    assert [r.status for r in store.list_imports()] == ["confirmed", "confirmed"]
    views_a = write_views(store, a.import_id, first, tmp_path / "va")
    views_b = write_views(store, b.import_id, corrected, tmp_path / "vb")
    assert sum(views_a.values()) == 2 and sum(views_b.values()) == 3  # sin pérdida de filas
    assert (sha(first), sha(corrected)) == before  # los originales no cambian


def test_unknown_and_keyless_rows_are_kept_as_review_not_dropped(store, tmp_path):
    store.add_version(
        derive_rules([(row("Visita"), GREEN)]), source_sha256="a" * 64, source_name="x"
    )
    src = write_csv(
        tmp_path / "p.csv",
        [
            ["P1", "N1", *row("Visita").values()],
            ["P2", "N2", *row("Nueva").values()],
            ["P3", "N3", "", "", ""],
        ],
    )
    rec, _ = import_csv(store, src)
    assert rec.counts == {"keep": 1, "review": 2}
    assert rec.reasons == {"unanimous_green": 1, "unknown_combination": 1, "missing_key": 1}
    out = write_views(store, rec.import_id, src, tmp_path / "v")
    assert (
        sum(out.values()) == 3 == len(read_view(tmp_path / "v" / "prestaciones_clasificadas.csv"))
    )


def test_new_rules_require_restaging_and_confirmed_imports_stay_immutable(store, tmp_path):
    store.add_version(
        derive_rules([(row("Visita"), GREEN)]), source_sha256="a" * 64, source_name="x"
    )
    src = write_csv(
        tmp_path / "p.csv",
        [["P1", "N1", *row("Visita").values()], ["P2", "N2", *row("Nueva").values()]],
    )
    rec, _ = import_csv(store, src)
    store.add_version(derive_rules([(row("Nueva"), RED)]), source_sha256="b" * 64, source_name="y")
    with pytest.raises(ValueError, match="desactualizadas"):
        confirm_import(store, rec.import_id)
    assert restage_import(store, rec.import_id, src).counts == {"keep": 1, "exclude": 1}
    confirm_import(store, rec.import_id)
    with pytest.raises(ValueError, match="inmutable"):
        restage_import(store, rec.import_id, src)


def test_short_and_split_rows_are_kept_by_the_single_reader_during_import(store, tmp_path):
    store.add_version(
        derive_rules([(row("Visita"), GREEN)]), source_sha256="a" * 64, source_name="x"
    )
    path = tmp_path / "p.csv"
    path.write_text(
        "\n".join(
            [
                ";".join(HEAD),
                "P1;N1;Visita;Gestora A;Servei X",
                "P2;N2;Visita;Gestora A",  # fila corta: se conserva rellenada
                "P3;N3;Visita;Gestora A;Servei X",
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    rec, _ = import_csv(store, path)
    assert sum(rec.counts.values()) == 3
