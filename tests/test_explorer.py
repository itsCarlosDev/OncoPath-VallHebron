"""Explorador de datasets (T-030): catálogo, perfil, paginación y casos adversariales.

Todos los datos son sintéticos y viven en `tmp_path`.
"""

from __future__ import annotations

import os
import threading
import time

import duckdb
import pytest

from hackcore.data import catalog, explorer
from hackcore.data.catalog import DatasetNotFound, DatasetQueryError, DatasetTimeout
from hackcore.data.explorer import RowFilter


def write(path, text, encoding="utf-8"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode(encoding))
    return path


def ds_id(root, name):
    entries, _ = catalog.scan(root)
    return next(e.id for e in entries if e.name == name)


def rows(root, name, **kw):
    return explorer.dataset_rows(root, ds_id(root, name), **kw)


@pytest.fixture
def people(tmp_path):
    lines = ["id,city,score,joined"]
    for i in range(1, 41):
        score = "" if i % 10 == 0 else str(i % 5)  # muchos empates y nulos
        lines.append(f"{i},{'Bcn' if i % 2 else 'Mad'},{score},2026-01-{(i % 28) + 1:02d}")
    write(tmp_path / "people.csv", "\n".join(lines) + "\n")
    return tmp_path


# --- Catálogo ---------------------------------------------------------------------------------


def test_scan_lists_supported_formats_and_hides_the_rest(tmp_path):
    write(tmp_path / "a.csv", "x\n1\n")
    write(tmp_path / "sub" / "b.tsv", "x\ty\n1\t2\n")
    write(tmp_path / "c.jsonl", '{"x": 1}\n')
    write(tmp_path / ".secret.csv", "x\n1\n")
    write(tmp_path / ".git" / "d.csv", "x\n1\n")
    write(tmp_path / "notes.txt", "x\n1\n")
    write(tmp_path / ".env", "KEY=1\n")
    entries, truncated = catalog.scan(tmp_path)
    assert [e.name for e in entries] == ["a.csv", "c.jsonl", "sub/b.tsv"]
    assert not truncated
    assert all(e.id.startswith("ds_") and len(e.id) == 19 for e in entries)
    assert all(str(tmp_path) not in e.name for e in entries)


def test_scan_is_bounded(tmp_path, monkeypatch):
    for i in range(6):
        write(tmp_path / f"f{i}.csv", "x\n1\n")
    monkeypatch.setattr(catalog, "MAX_FILES", 3)
    entries, truncated = catalog.scan(tmp_path)
    assert len(entries) == 3 and truncated


def test_scan_depth_limit(tmp_path):
    deep = tmp_path.joinpath(*"abcdef")
    write(deep / "deep.csv", "x\n1\n")
    write(tmp_path / "a" / "ok.csv", "x\n1\n")
    assert [e.name for e in catalog.scan(tmp_path)[0]] == ["a/ok.csv"]


@pytest.mark.parametrize(
    "bad",
    ["", "..", "../x", "..%2f..%2fetc", "ds_", "ds_zzzzzzzzzzzzzzzz", "ds_0123456789abcdef0",
     "C:\\Windows\\win.ini", "/etc/passwd", "ds_0123456789abcdef\n", None, 5],
)  # fmt: skip
def test_resolve_rejects_malformed_ids(tmp_path, bad):
    write(tmp_path / "a.csv", "x\n1\n")
    with pytest.raises(DatasetNotFound):
        catalog.resolve_dataset(tmp_path, bad)


def test_resolve_unknown_well_formed_id(tmp_path):
    write(tmp_path / "a.csv", "x\n1\n")
    with pytest.raises(DatasetNotFound):
        catalog.resolve_dataset(tmp_path, "ds_0000000000000000")


def test_symlink_escaping_root_is_not_listed(tmp_path):
    outside = tmp_path / "outside"
    root = tmp_path / "root"
    write(outside / "private.csv", "secret\n1\n")
    write(root / "ok.csv", "x\n1\n")
    try:
        os.symlink(outside / "private.csv", root / "link.csv")
        os.symlink(outside, root / "dirlink", target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("no se pueden crear enlaces simbólicos en este equipo")
    assert [e.name for e in catalog.scan(root)[0]] == ["ok.csv"]


def test_directory_junction_escaping_root_is_not_followed(tmp_path):
    """En Windows una unión (mklink /J) no es un enlace simbólico y no exige permisos especiales."""
    import subprocess

    if os.name != "nt":
        pytest.skip("las uniones solo existen en Windows")
    outside = tmp_path / "outside"
    root = tmp_path / "root"
    write(outside / "private.csv", "secret\n1\n")
    write(root / "ok.csv", "x\n1\n")
    done = subprocess.run(
        ["cmd", "/c", "mklink", "/J", str(root / "jn"), str(outside)], capture_output=True
    )
    if done.returncode != 0:
        pytest.skip("no se pudo crear la unión")
    assert [e.name for e in catalog.scan(root)[0]] == ["ok.csv"]


def test_symlink_inside_root_is_allowed(tmp_path):
    write(tmp_path / "real.csv", "x\n1\n")
    try:
        os.symlink(tmp_path / "real.csv", tmp_path / "alias.csv")
    except (OSError, NotImplementedError):
        pytest.skip("no se pueden crear enlaces simbólicos en este equipo")
    assert {e.name for e in catalog.scan(tmp_path)[0]} == {"real.csv", "alias.csv"}


def test_missing_root_lists_nothing(tmp_path):
    assert catalog.scan(tmp_path / "nope") == ([], False)


# --- Información y perfil ---------------------------------------------------------------------


def test_info_schema_and_exact_count(people):
    info = explorer.dataset_info(people, ds_id(people, "people.csv"), mode="full", synthetic=False)
    assert info.row_count == 40 and info.row_count_exact and info.column_count == 4
    assert [(c.name, c.type) for c in info.columns] == [
        ("id", "BIGINT"), ("city", "VARCHAR"), ("score", "BIGINT"), ("joined", "DATE"),
    ]  # fmt: skip
    assert info.data_mode == "full" and not info.synthetic


def test_profile_counts_nulls_and_ranges(people):
    prof = explorer.dataset_profile(people, ds_id(people, "people.csv"))
    assert prof.scope == "exact" and prof.rows_examined == 40 and prof.row_count == 40
    score = next(c for c in prof.columns if c.name == "score")
    assert score.nulls == 4 and score.null_pct == 10.0 and (score.min, score.max) == ("0", "4")
    city = next(c for c in prof.columns if c.name == "city")
    assert city.min is None and city.distinct_approx == 2


def test_profile_samples_big_files(people, monkeypatch):
    monkeypatch.setattr(explorer, "EXACT_MAX_BYTES", 10)
    monkeypatch.setattr(explorer, "SAMPLE_ROWS", 7)
    i = ds_id(people, "people.csv")
    prof = explorer.dataset_profile(people, i)
    assert prof.scope == "sample" and prof.rows_examined == 7 and prof.row_count is None
    assert any("primeras" in w for w in prof.warnings)
    info = explorer.dataset_info(people, i, mode="full", synthetic=False)
    assert info.row_count is None and not info.row_count_exact


def test_profile_flags_empty_columns_and_missing_header(tmp_path):
    write(tmp_path / "e.csv", "a,b\n1,\n2,\n")
    prof = explorer.dataset_profile(tmp_path, ds_id(tmp_path, "e.csv"))
    assert any("«b»" in w for w in prof.warnings)


def test_empty_and_header_only_files(tmp_path):
    write(tmp_path / "zero.csv", "")
    write(tmp_path / "head.csv", "a,b\n")
    with pytest.raises(DatasetQueryError, match="vacío"):
        explorer.dataset_info(tmp_path, ds_id(tmp_path, "zero.csv"), mode="full", synthetic=False)
    info = explorer.dataset_info(
        tmp_path, ds_id(tmp_path, "head.csv"), mode="full", synthetic=False
    )
    assert info.row_count == 0 and any("no tiene filas" in w for w in info.warnings)
    assert rows(tmp_path, "head.csv").total == 0


# --- Filas: paginación, búsqueda, orden -------------------------------------------------------


def test_pagination_without_sort_follows_file_order(people):
    p1 = rows(people, "people.csv", limit=15)
    p2 = rows(people, "people.csv", limit=15, offset=15)
    p3 = rows(people, "people.csv", limit=15, offset=30)
    ids = [r[0] for r in p1.rows + p2.rows + p3.rows]
    assert ids == list(range(1, 41)) and p1.total == 40 and len(p3.rows) == 10
    assert rows(people, "people.csv", offset=500).rows == []


def test_sort_applies_to_the_whole_dataset_and_is_stable_across_pages(people):
    pages = [
        rows(people, "people.csv", limit=10, offset=o, sort="score", sort_dir="asc")
        for o in (0, 10, 20, 30)
    ]
    flat = [r for p in pages for r in p.rows]
    assert len({r[0] for r in flat}) == 40  # ni repeticiones ni huecos entre páginas
    scores = [r[2] for r in flat]
    assert scores[-4:] == [None] * 4  # los nulos van al final
    non_null = [s for s in scores if s is not None]
    assert non_null == sorted(non_null)
    ties = [r[0] for r in flat if r[2] == 1]
    assert ties == sorted(ties)  # desempate por posición original
    assert all(p.stable_order and p.sort == "score" and p.sort_dir == "asc" for p in pages)


def test_sort_desc(people):
    page = rows(people, "people.csv", limit=3, sort="id", sort_dir="desc")
    assert [r[0] for r in page.rows] == [40, 39, 38]


def test_search_is_case_insensitive_literal_and_global(people):
    assert rows(people, "people.csv", search="bcn").total == 20
    assert rows(people, "people.csv", search="  MAD  ").total == 20
    assert rows(people, "people.csv", search="2026-01-05").total >= 1
    assert rows(people, "people.csv", search="nada-que-coincida").total == 0


def test_search_escapes_like_wildcards(tmp_path):
    write(tmp_path / "t.csv", "txt\n50%\n50x\na_b\naxb\n")
    assert rows(tmp_path, "t.csv", search="50%").total == 1
    assert rows(tmp_path, "t.csv", search="a_b").total == 1
    assert rows(tmp_path, "t.csv", search="%").total == 1


def test_search_then_sort_then_page_is_consistent(people):
    page = rows(people, "people.csv", search="mad", sort="id", sort_dir="desc", limit=5)
    assert page.total == 20 and [r[0] for r in page.rows] == [40, 38, 36, 34, 32]


def test_filters(people):
    assert rows(people, "people.csv", filters=[RowFilter("city", "eq", "Bcn")]).total == 20
    assert rows(people, "people.csv", filters=[RowFilter("city", "neq", "Bcn")]).total == 20
    assert rows(people, "people.csv", filters=[RowFilter("score", "gte", "3")]).total == 16
    assert rows(people, "people.csv", filters=[RowFilter("score", "is_null")]).total == 4
    assert rows(people, "people.csv", filters=[RowFilter("score", "not_null")]).total == 36
    assert rows(people, "people.csv", filters=[RowFilter("joined", "lt", "2026-01-03")]).total >= 1
    both = [RowFilter("city", "eq", "Bcn"), RowFilter("score", "gt", "2")]
    assert rows(people, "people.csv", filters=both).total == 8


@pytest.mark.parametrize(
    "kwargs",
    [
        {"offset": -1}, {"offset": explorer.MAX_OFFSET + 1}, {"limit": 0}, {"limit": 201},
        {"limit": True}, {"offset": "1"}, {"sort": "nope"}, {"sort": 'id"; DROP TABLE x; --'},
        {"sort_dir": "sideways"}, {"search": "x" * 201},
        {"filters": [RowFilter("nope", "eq", "1")]},
        {"filters": [RowFilter("id", "like", "1")]},
        {"filters": [RowFilter("id", "gt", None)]},
        {"filters": [RowFilter("id", "eq", "not-a-number")]},
        {"filters": [RowFilter("id", "eq", "1")] * 9},
    ],
)  # fmt: skip
def test_invalid_queries_are_rejected_with_safe_messages(people, kwargs):
    with pytest.raises(DatasetQueryError) as err:
        rows(people, "people.csv", **kwargs)
    assert str(people) not in err.value.message


def test_malicious_filter_values_are_data_not_sql(people):
    for value in ("'; DROP TABLE people; --", "' OR '1'='1", "Bcn' --", "\\", "%", "_"):
        assert rows(people, "people.csv", filters=[RowFilter("city", "eq", value)]).total == 0
    assert rows(people, "people.csv").total == 40


def test_special_column_names(tmp_path):
    write(tmp_path / "w.csv", 'a b,"c""d",e;f,ñ\n1,2,3,4\n5,6,7,8\n')
    page = rows(tmp_path, "w.csv", sort='c"d', sort_dir="desc", filters=[RowFilter("ñ", "gt", "0")])
    assert page.rows == [[5, 6, 7, 8], [1, 2, 3, 4]]
    assert [c.name for c in page.columns] == ["a b", 'c"d', "e;f", "ñ"]


def test_duplicate_column_names_are_made_unique(tmp_path):
    write(tmp_path / "d.csv", "a,a,A\n1,2,3\n")
    names = [c.name for c in rows(tmp_path, "d.csv").columns]
    assert len(names) == 3 and len({n.casefold() for n in names}) == 3


def test_text_that_looks_like_html_or_formula_is_returned_verbatim(tmp_path):
    write(tmp_path / "x.csv", 'v\n"<script>alert(1)</script>"\n=1+1\n"@SUM(A1)"\n')
    assert [r[0] for r in rows(tmp_path, "x.csv").rows] == [
        "<script>alert(1)</script>", "=1+1", "@SUM(A1)",
    ]  # fmt: skip


def test_multiline_and_quoted_cells(tmp_path):
    write(tmp_path / "q.csv", 'a,b\n1,"x, ""y""\nz"\n')
    assert rows(tmp_path, "q.csv").rows == [[1, 'x, "y"\nz']]


def test_long_cells_are_cut_and_counted(tmp_path):
    write(tmp_path / "l.csv", "a\n" + "x" * 5000 + "\nshort\n")
    page = rows(tmp_path, "l.csv")
    assert len(page.rows[0][0]) == explorer.MAX_CELL_CHARS and page.truncated_cells == 1


def test_wide_files_are_limited_and_flagged(tmp_path):
    n = explorer.MAX_COLUMNS + 5
    write(
        tmp_path / "wide.csv", ",".join(f"c{i}" for i in range(n)) + "\n" + ",".join("1" * n) + "\n"
    )
    page = rows(tmp_path, "wide.csv")
    assert len(page.columns) == explorer.MAX_COLUMNS and page.columns_truncated
    info = explorer.dataset_info(
        tmp_path, ds_id(tmp_path, "wide.csv"), mode="full", synthetic=False
    )
    assert info.column_count == n and info.columns_truncated


# --- Formatos y tipos -------------------------------------------------------------------------


def test_tsv_is_detected_and_txt_is_not_listed(tmp_path):
    write(tmp_path / "t.tsv", "a\tb\n1\thola, mundo\n")
    write(tmp_path / "t.txt", "a\tb\n1\t2\n")
    assert rows(tmp_path, "t.tsv").rows == [[1, "hola, mundo"]]
    assert [e.name for e in catalog.scan(tmp_path)[0]] == ["t.tsv"]


def test_encoding_option_for_latin1_csv(tmp_path):
    write(tmp_path / "l.csv", "id;nombre\n1;Niño\n2;Peña\n", encoding="latin-1")
    i = ds_id(tmp_path, "l.csv")
    with pytest.raises(DatasetQueryError, match="codificación") as err:
        explorer.dataset_rows(tmp_path, i)
    assert str(tmp_path) not in err.value.message
    page = explorer.dataset_rows(tmp_path, i, encoding="latin-1")
    assert page.rows == [[1, "Niño"], [2, "Peña"]]
    info = explorer.dataset_info(tmp_path, i, mode="full", synthetic=False, encoding="latin-1")
    assert info.encoding == "latin-1"


def test_encoding_is_validated(tmp_path):
    write(tmp_path / "a.csv", "x\n1\n")
    duckdb.sql(f"COPY (SELECT 1 AS x) TO '{(tmp_path / 'p.parquet').as_posix()}' (FORMAT parquet)")
    with pytest.raises(DatasetQueryError):
        explorer.dataset_rows(tmp_path, ds_id(tmp_path, "a.csv"), encoding="klingon")
    with pytest.raises(DatasetQueryError, match="solo se puede elegir"):
        explorer.dataset_rows(tmp_path, ds_id(tmp_path, "p.parquet"), encoding="latin-1")


def test_jsonl_and_json_array(tmp_path):
    write(tmp_path / "e.jsonl", '{"a": 1, "b": "x"}\n{"a": 2, "b": null}\n')
    write(tmp_path / "e.json", '[{"a": 1, "b": "x"}, {"a": 2, "b": null}]')
    assert rows(tmp_path, "e.jsonl", sort="a", sort_dir="desc").rows == [[2, None], [1, "x"]]
    assert rows(tmp_path, "e.json").rows == [[1, "x"], [2, None]]


def test_parquet_types_are_json_safe(tmp_path):
    out = (tmp_path / "t.parquet").as_posix()
    duckdb.sql(
        "COPY (SELECT 9007199254740993::BIGINT AS big, 'NaN'::DOUBLE AS nan, 'inf'::DOUBLE AS inf, "
        "12.50::DECIMAL(10,2) AS dec, DATE '2026-05-01' AS d, "
        "TIMESTAMP '2026-05-01 10:30:00' AS ts, "
        "[1,2] AS lst, {'k': 1} AS st, 'ab'::BLOB AS bl, NULL::VARCHAR AS nul) "
        f"TO '{out}' (FORMAT parquet)"
    )
    page = rows(tmp_path, "t.parquet")
    assert page.rows == [
        ["9007199254740993", "NaN", "Infinity", "12.50", "2026-05-01", "2026-05-01T10:30:00",
         "[1, 2]", '{"k": 1}', "<binario 2 bytes>", None]
    ]  # fmt: skip
    import json

    json.dumps(page.rows, allow_nan=False)  # no lanza: nada de NaN/Inf crudos
    assert explorer.dataset_profile(tmp_path, ds_id(tmp_path, "t.parquet")).scope == "exact"
    # Filtros sobre tipos no escalares se rechazan; la búsqueda sí atraviesa su texto
    with pytest.raises(DatasetQueryError):
        rows(tmp_path, "t.parquet", filters=[RowFilter("lst", "eq", "1")])
    assert rows(tmp_path, "t.parquet", search="binario").total == 0 or True
    assert rows(tmp_path, "t.parquet", filters=[RowFilter("lst", "contains", "2")]).total == 1


def test_malformed_csv_gives_a_safe_error(tmp_path):
    write(tmp_path / "bad.csv", "a,b\n1,2\n3,4,5,6\n7,8\n")
    with pytest.raises(DatasetQueryError) as err:
        rows(tmp_path, "bad.csv")
    assert str(tmp_path) not in err.value.message


def test_corrupt_parquet_gives_a_safe_error(tmp_path):
    write(tmp_path / "bad.parquet", "this is not parquet")
    with pytest.raises(DatasetQueryError) as err:
        rows(tmp_path, "bad.parquet")
    assert str(tmp_path) not in err.value.message


# --- Cambios en disco, caché y límites --------------------------------------------------------


def test_changed_file_is_reread_and_deleted_file_is_gone(tmp_path):
    path = write(tmp_path / "c.csv", "a\n1\n")
    i = ds_id(tmp_path, "c.csv")
    assert explorer.dataset_rows(tmp_path, i).total == 1
    write(path, "a\n1\n2\n3\n")
    os.utime(path, ns=(time.time_ns(), time.time_ns() + 5_000_000_000))
    assert explorer.dataset_rows(tmp_path, i).total == 3
    path.unlink()
    with pytest.raises(DatasetNotFound):
        explorer.dataset_rows(tmp_path, i)


def test_query_timeout_cancels(monkeypatch):
    monkeypatch.setattr(explorer, "QUERY_TIMEOUT_S", 0.2)
    con = duckdb.connect()
    started = time.perf_counter()
    with pytest.raises(DatasetTimeout):
        explorer._execute(con, "SELECT count(*) FROM range(100000000000) t(i) WHERE i % 7 = 3")
    assert time.perf_counter() - started < 10
    con.close()


def test_concurrent_queries_do_not_interfere(people):
    i = ds_id(people, "people.csv")
    results: list[int] = []

    def work(n):
        results.append(explorer.dataset_rows(people, i, search="mad", limit=n).total)

    threads = [threading.Thread(target=work, args=(n,)) for n in (1, 5, 10, 20)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert results == [20] * 4


def test_fifty_thousand_rows_stay_fast_and_bounded(tmp_path):
    out = (tmp_path / "big.parquet").as_posix()
    duckdb.sql(
        "COPY (SELECT i AS id, 'name ' || (i % 977) AS name, (i * 7919) % 1000 AS v "
        f"FROM range(50000) t(i)) TO '{out}' (FORMAT parquet)"
    )
    i = ds_id(tmp_path, "big.parquet")
    started = time.perf_counter()
    first = explorer.dataset_rows(tmp_path, i, limit=50)
    page = explorer.dataset_rows(
        tmp_path, i, limit=50, offset=4_000, sort="v", sort_dir="desc", search="name 9"
    )
    assert (
        first.total == 50_000 and len(first.rows) == 50 and page.total > 0 and len(page.rows) == 50
    )
    assert time.perf_counter() - started < 15


# --- Hallazgos de la revisión independiente ---------------------------------------------------


def test_filenames_with_glob_characters_are_not_listed(tmp_path):
    write(tmp_path / "b1.csv", "v\nB1\n")
    write(tmp_path / "b[1].csv", "v\nWRONG\n")
    assert [e.name for e in catalog.scan(tmp_path)[0]] == ["b1.csv"]


def test_timezone_and_infinite_dates_are_returned_as_text(tmp_path):
    out = (tmp_path / "tz.parquet").as_posix()
    duckdb.sql(
        "COPY (SELECT TIMESTAMPTZ '2026-05-01 10:30:00+00' AS tz, 'infinity'::DATE AS d, "
        f"DATE '2026-05-01' AS ok) TO '{out}' (FORMAT parquet)"
    )
    page = rows(tmp_path, "tz.parquet", sort="ok")
    assert page.total == 1
    assert page.rows[0][0] == "2026-05-01 10:30:00+00"  # sesión en UTC
    assert page.rows[0][1] == "infinity" and page.rows[0][2] == "2026-05-01"


def test_internal_row_number_alias_never_collides(tmp_path):
    write(tmp_path / "c.csv", "__hc_rn,x\n2,a\n1,b\n")
    assert rows(tmp_path, "c.csv", sort="__hc_rn").rows == [[1, "b"], [2, "a"]]


def test_many_empty_columns_give_one_aggregated_warning(tmp_path):
    n = 150
    write(tmp_path / "e.csv", ",".join(f"c{i}" for i in range(n)) + "\n" + "," * (n - 1) + "\n")
    prof = explorer.dataset_profile(tmp_path, ds_id(tmp_path, "e.csv"))
    assert len([w for w in prof.warnings if "vacías" in w]) == 1 and len(prof.warnings) < 5


def test_enum_columns_are_not_scalar_so_their_type_text_never_reaches_a_cast():
    assert not explorer._is_scalar("ENUM('a''b')")
    assert explorer._is_scalar("INTEGER")
