import hashlib
import json
import subprocess
import sys
from pathlib import Path

import pytest

from hackcore import run_summary
from hackcore.config import ConfigError, DuckDBLimits
from hackcore.data import prepare
from hackcore.data.prepare import PrepareError, inspect_source, to_parquet
from hackcore.data.sources import connect, expand_source, reader_expr

FIXTURE = Path(__file__).parent / "fixtures" / "items.csv"
NO_LIMITS = DuckDBLimits()


@pytest.fixture(autouse=True)
def isolated_import_settings(monkeypatch):
    monkeypatch.delenv("HACK_DATA_ROOT", raising=False)
    monkeypatch.delenv("HACK_JSON_STAGE_MAX_BYTES", raising=False)


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def csv(tmp_path):
    target = tmp_path / "raw" / "items.csv"
    target.parent.mkdir()
    target.write_text(FIXTURE.read_text(encoding="utf-8"), encoding="utf-8")
    return target


def test_inspect_has_schema_and_no_private_sample_by_default(csv):
    info = inspect_source(csv, limits=NO_LIMITS)
    assert [c["name"] for c in info["schema"]] == ["id", "group", "value"]
    assert info["files"] == 1 and info["bytes"] > 0
    assert "sample" not in info and "rows" not in info
    full = inspect_source(csv, sample=2, count=True, limits=NO_LIMITS)
    assert full["rows"] == 5 and len(full["sample"]) == 2


def test_to_parquet_happy_path_keeps_raw_and_results(csv, tmp_path):
    before = sha(csv)
    out = tmp_path / "out" / "items.parquet"
    manifest = to_parquet(csv, out, hash_inputs=True, limits=NO_LIMITS, command=["test"])
    assert out.is_file() and not out.with_name(out.name + ".tmp").exists()
    assert manifest["rows_written"] == 5
    assert manifest["sources"][0]["sha256"] == before
    on_disk = json.loads(out.with_name(out.name + ".manifest.json").read_text(encoding="utf-8"))
    assert on_disk["schema"] == manifest["schema"]
    assert sha(csv) == before  # RAW intacto
    from_csv, from_parquet = run_summary(csv), run_summary(out)
    assert (from_csv.row_count, from_csv.groups) == (from_parquet.row_count, from_parquet.groups)


def test_tsv_parquet_round_trip_preserves_nulls_duplicates_and_provenance(tmp_path):
    raw = tmp_path / "items.tsv"
    raw.write_text("id\tvalue\n1\tA\n2\t\n1\tA\n", encoding="utf-8")
    digest = sha(raw)
    first = tmp_path / "first.parquet"
    second = tmp_path / "second.parquet"

    original = to_parquet(raw, first, hash_inputs=True, limits=NO_LIMITS, command=["test"])
    copied = to_parquet(first, second, hash_inputs=True, limits=NO_LIMITS, command=["test"])

    assert original["rows_written"] == copied["rows_written"] == 3
    assert original["schema"] == copied["schema"]
    assert original["sources"][0]["sha256"] == sha(raw) == digest
    assert copied["sources"][0]["sha256"] == sha(first)
    with connect(NO_LIMITS) as con:
        rows = con.execute("SELECT id, value FROM read_parquet(?) ORDER BY id", [str(second)])
        assert rows.fetchall() == [(1, "A"), (1, "A"), (2, None)]


def test_existing_output_is_refused_and_untouched(csv, tmp_path):
    out = tmp_path / "items.parquet"
    to_parquet(csv, out, limits=NO_LIMITS)
    digest = sha(out)
    with pytest.raises(PrepareError, match="ya existe"):
        to_parquet(csv, out, limits=NO_LIMITS)
    assert sha(out) == digest
    to_parquet(csv, out, overwrite=True, limits=NO_LIMITS)  # explícito: permitido


def test_output_cannot_be_an_input(tmp_path):
    parquet = tmp_path / "a.parquet"
    to_parquet(FIXTURE, parquet, limits=NO_LIMITS)
    digest = sha(parquet)
    with pytest.raises(PrepareError, match="RAW"):
        to_parquet(parquet, parquet, overwrite=True, limits=NO_LIMITS)
    assert sha(parquet) == digest


def test_bad_row_fails_without_partial_output(tmp_path):
    bad = tmp_path / "bad.csv"
    bad.write_text("id,value\n1,10\n2,20,extra,more\n3,30\n", encoding="utf-8")
    out = tmp_path / "bad.parquet"
    with pytest.raises(PrepareError, match="delimitador"):
        to_parquet(bad, out, limits=NO_LIMITS)
    assert not out.exists()
    assert not out.with_name(out.name + ".tmp").exists()
    assert not out.with_name(out.name + ".manifest.json").exists()


def _assert_no_output(out):
    assert not out.exists()
    assert not out.with_name(out.name + ".tmp").exists()
    assert not out.with_name(out.name + ".manifest.json").exists()
    assert not out.with_name(out.name + ".manifest.json.tmp").exists()


@pytest.mark.parametrize(
    "content",
    [
        "id,v\n1,2\n2,3,4,5\n",  # caso exacto: el sniffer saltaba lineas, daba column0..3
        "id,v\n1,2\n3,4\n5,6,7\n",  # ultima fila irregular: 0 filas en silencio
        "id,v\n" + "1,2\n" * 50 + "2,3,4,5\n" + "1,2\n" * 50,  # irregular en medio
    ],
)
def test_irregular_csv_fails_without_partial_output(tmp_path, content):
    bad = tmp_path / "irr.csv"
    bad.write_text(content, encoding="utf-8")
    out = tmp_path / "irr.parquet"
    with pytest.raises(PrepareError):
        to_parquet(bad, out, limits=NO_LIMITS)
    _assert_no_output(out)
    with pytest.raises(PrepareError):
        inspect_source(bad, limits=NO_LIMITS)


def test_late_decimal_is_not_rounded_by_type_inference(tmp_path):
    # Más filas que la muestra de inferencia de DuckDB (20.480): el decimal llega después.
    late = tmp_path / "late.csv"
    late.write_text("a,b\n" + "1,2\n" * 25000 + "3,4.5\n", encoding="utf-8")
    out = tmp_path / "late.parquet"
    manifest = to_parquet(late, out, limits=NO_LIMITS)
    assert manifest["rows_written"] == 25001
    assert dict((c["name"], c["type"]) for c in manifest["schema"])["b"] != "BIGINT"
    con = connect(NO_LIMITS)
    try:
        q = f"SELECT max(b) FROM read_parquet('{out.as_posix()}')"
        assert con.execute(q).fetchone()[0] == 4.5
    finally:
        con.close()


@pytest.mark.parametrize("suffix", [".jsonl", ".ndjson"])
def test_jsonl_late_decimal_is_not_truncated_by_type_inference(tmp_path, suffix):
    # Más líneas que la muestra de DuckDB (20.480): con ella `v` sería BIGINT y 4.5 pasaría a 4.
    late = tmp_path / f"late{suffix}"
    late.write_text('{"id":1,"v":1}\n' * 25000 + '{"id":2,"v":4.5}\n', encoding="utf-8")
    inspected = {c["name"]: c["type"] for c in inspect_source(late, limits=NO_LIMITS)["schema"]}
    assert inspected["v"] != "BIGINT"
    out = tmp_path / "late.parquet"
    manifest = to_parquet(late, out, limits=NO_LIMITS)
    assert manifest["rows_written"] == 25001
    assert dict((c["name"], c["type"]) for c in manifest["schema"])["v"] != "BIGINT"
    con = connect(NO_LIMITS)
    try:
        q = f"SELECT max(v) FROM read_parquet('{out.as_posix()}')"
        assert con.execute(q).fetchone()[0] == 4.5
    finally:
        con.close()


def test_late_quoted_field_keeps_exact_value(tmp_path):
    # El dialecto (comillas/escape) también se detecta sobre todo el fichero, no sobre la muestra.
    late = tmp_path / "quotes.csv"
    last = '25000,"say ""hi"""'
    late.write_text("id,t\n" + "0,abc\n" * 25000 + last + "\n", encoding="utf-8")
    out = tmp_path / "quotes.parquet"
    assert to_parquet(late, out, limits=NO_LIMITS)["rows_written"] == 25001
    con = connect(NO_LIMITS)
    try:
        q = f"SELECT t FROM read_parquet('{out.as_posix()}') WHERE id = 25000"
        assert con.execute(q).fetchone()[0] == 'say "hi"'
    finally:
        con.close()


def test_incompatible_csv_dialects_in_a_glob_fail(tmp_path):
    (tmp_path / "a.csv").write_text("a,b\n1,2\n", encoding="utf-8")
    (tmp_path / "b.csv").write_text("a;b\n1;2\n", encoding="utf-8")
    out = tmp_path / "d.parquet"
    with pytest.raises(PrepareError, match="Dialectos"):
        to_parquet(tmp_path / "*.csv", out, limits=NO_LIMITS)
    _assert_no_output(out)
    assert inspect_source(tmp_path / "*.csv", limits=NO_LIMITS)["problems"]


def test_header_only_csv_converts_zero_rows(tmp_path):
    empty = tmp_path / "empty.csv"
    empty.write_text("id,group,value\n", encoding="utf-8")
    manifest = to_parquet(empty, tmp_path / "empty.parquet", limits=NO_LIMITS)
    assert manifest["rows_written"] == 0


def test_zero_byte_file_is_actionable(tmp_path):
    empty = tmp_path / "zero.csv"
    empty.write_bytes(b"")
    with pytest.raises(PrepareError):
        to_parquet(empty, tmp_path / "zero.parquet", limits=NO_LIMITS)


def test_path_with_spaces_and_apostrophe(tmp_path):
    odd = tmp_path / "o'dd dir"
    odd.mkdir()
    src = odd / "items.csv"
    src.write_text(FIXTURE.read_text(encoding="utf-8"), encoding="utf-8")
    out = odd / "o'ut.parquet"
    assert to_parquet(src, out, limits=NO_LIMITS)["rows_written"] == 5


def test_glob_without_matches_is_actionable(tmp_path):
    with pytest.raises(ConfigError, match="Ningún fichero"):
        to_parquet(tmp_path / "nada" / "*.csv", tmp_path / "x.parquet", limits=NO_LIMITS)


def test_glob_in_directory_converts_all_files(tmp_path):
    for name in ("a", "b"):
        d = tmp_path / name
        d.mkdir()
        (d / "items.csv").write_text(FIXTURE.read_text(encoding="utf-8"), encoding="utf-8")
    manifest = to_parquet(tmp_path / "*" / "items.csv", tmp_path / "all.parquet", limits=NO_LIMITS)
    assert manifest["rows_written"] == 10 and len(manifest["sources"]) == 2


def test_glob_processes_exactly_the_listed_files_and_hidden_are_excluded(tmp_path):
    # Política: `*` no casa ficheros ocultos (como glob de Python); DuckDB lee solo la lista
    # explícita, así que manifiesto, hash, esquema y lectura describen los mismos ficheros.
    (tmp_path / "a.csv").write_text("id,v\n1,2\n", encoding="utf-8")
    (tmp_path / ".b.csv").write_text("id,v\n9,9\n8,8\n", encoding="utf-8")
    manifest = to_parquet(
        tmp_path / "*.csv", tmp_path / "o.parquet", hash_inputs=True, limits=NO_LIMITS
    )
    assert [Path(s["path"]).name for s in manifest["sources"]] == ["a.csv"]
    assert manifest["rows_written"] == 1
    con = connect(NO_LIMITS)
    try:
        read = con.execute(f"SELECT id FROM read_parquet('{(tmp_path / 'o.parquet').as_posix()}')")
        assert read.fetchall() == [(1,)]
    finally:
        con.close()
    assert inspect_source(tmp_path / "*.csv", count=True, limits=NO_LIMITS)["rows"] == 1
    # un patrón que empieza por punto sí incluye el oculto, y de nuevo coincide con lo leído
    hidden = to_parquet(tmp_path / ".*.csv", tmp_path / "h.parquet", limits=NO_LIMITS)
    assert [Path(s["path"]).name for s in hidden["sources"]] == [".b.csv"]
    assert hidden["rows_written"] == 2


def test_overwrite_failure_never_leaves_stale_manifest(csv, tmp_path, monkeypatch):
    out = tmp_path / "items.parquet"
    manifest_path = out.with_name(out.name + ".manifest.json")
    to_parquet(csv, out, limits=NO_LIMITS)
    old_parquet, old_manifest = sha(out), manifest_path.read_text(encoding="utf-8")
    csv.write_text(csv.read_text(encoding="utf-8") + "6,x,60\n", encoding="utf-8")
    real_write = Path.write_text

    def failing_write(self, *args, **kwargs):
        if self.name.endswith(".manifest.json.tmp"):
            raise OSError("disco lleno")
        return real_write(self, *args, **kwargs)

    monkeypatch.setattr(Path, "write_text", failing_write)
    with pytest.raises(OSError, match="disco lleno"):
        to_parquet(csv, out, overwrite=True, limits=NO_LIMITS)
    monkeypatch.undo()
    # el fallo ocurre antes de tocar nada: el par antiguo sigue siendo coherente
    assert sha(out) == old_parquet and manifest_path.read_text(encoding="utf-8") == old_manifest
    assert not out.with_name(out.name + ".tmp").exists()

    # y si el reemplazo se interrumpe tras retirar el manifiesto, no queda uno obsoleto
    real_replace = Path.replace

    def failing_replace(self, target):
        if self.name == out.name + ".tmp":
            raise OSError("interrumpido")
        return real_replace(self, target)

    monkeypatch.setattr(Path, "replace", failing_replace)
    with pytest.raises(OSError, match="interrumpido"):
        to_parquet(csv, out, overwrite=True, limits=NO_LIMITS)
    monkeypatch.undo()
    assert not manifest_path.exists()


def test_output_pointing_to_a_directory_is_actionable(csv, tmp_path):
    target = tmp_path / "dir.parquet"
    target.mkdir()
    with pytest.raises(PrepareError, match="directorio"):
        to_parquet(csv, target, overwrite=True, limits=NO_LIMITS)


def test_schema_drift_between_files_fails(tmp_path):
    (tmp_path / "a.csv").write_text("id,group,value\nA,x,1\n", encoding="utf-8")
    (tmp_path / "b.csv").write_text("id,group\nB,y\n", encoding="utf-8")
    out = tmp_path / "drift.parquet"
    with pytest.raises(PrepareError, match="Esquemas distintos"):
        to_parquet(tmp_path / "*.csv", out, limits=NO_LIMITS)
    assert not out.exists()
    assert inspect_source(tmp_path / "*.csv", limits=NO_LIMITS)["problems"]


def test_jsonl_converts(tmp_path):
    jl = tmp_path / "x.jsonl"
    jl.write_text('{"id": 1, "v": "a"}\n{"id": 2, "v": "b"}\n', encoding="utf-8")
    assert to_parquet(jl, tmp_path / "x.parquet", limits=NO_LIMITS)["rows_written"] == 2
    with pytest.raises(PrepareError, match=r"\.parquet"):
        to_parquet(jl, tmp_path / "y.txt", limits=NO_LIMITS)


def test_json_array_inspection_and_conversion(tmp_path):
    raw = tmp_path / "raw.json"
    raw.write_text(
        '[{"key":"001","ok":true,"extra":null},'
        '{"extra":null,"key":"001","ok":true},'
        '{"key":"","ok":false,"extra":null}]',
        encoding="utf-8",
    )
    report = inspect_source(raw, count=True, limits=NO_LIMITS)
    assert report["format"] == "json"
    assert report["rows"] == 3
    assert "sample" not in report
    assert report["schema"] == [
        {"name": "key", "type": "VARCHAR"},
        {"name": "ok", "type": "BOOLEAN"},
        {"name": "extra", "type": "VARCHAR"},
    ]
    assert inspect_source(raw, sample=1, limits=NO_LIMITS)["sample"] == [
        {"key": "001", "ok": True, "extra": None}
    ]

    out = tmp_path / "converted.parquet"
    manifest = to_parquet(raw, out, hash_inputs=True, limits=NO_LIMITS)
    assert manifest["rows_written"] == 3
    assert manifest["schema"] == report["schema"]
    assert manifest["sources"] == [
        {
            "path": raw.as_posix(),
            "bytes": raw.stat().st_size,
            "sha256": hashlib.sha256(raw.read_bytes()).hexdigest(),
        }
    ]
    assert json.loads(out.with_suffix(".parquet.manifest.json").read_text("utf-8")) == manifest
    with connect(NO_LIMITS) as con:
        assert con.execute("SELECT * FROM read_parquet(?) ORDER BY key", [str(out)]).fetchall() == [
            ("", False, None),
            ("001", True, None),
            ("001", True, None),
        ]


def test_json_array_late_decimals_across_glob_are_exact(tmp_path):
    from decimal import Decimal

    (tmp_path / "a.json").write_text("[" + ",".join(['{"v": 1}'] * 20500) + "]", encoding="utf-8")
    (tmp_path / "b.json").write_text(
        '[{"v": 0.1234567890123456789012345678901234567}, {"v": -1e-25}]',
        encoding="utf-8",
    )
    glob = tmp_path / "*.json"
    out = tmp_path / "result.parquet"
    report = inspect_source(glob, count=True, limits=NO_LIMITS)
    assert report["schema"] == [{"name": "v", "type": "DECIMAL(38,37)"}]
    assert report["rows"] == to_parquet(glob, out, limits=NO_LIMITS)["rows_written"] == 20502
    with connect(NO_LIMITS) as con:
        assert con.execute(
            "SELECT v FROM read_parquet(?) WHERE v < 1 ORDER BY v", [str(out)]
        ).fetchall() == [
            (Decimal("-1e-25"),),
            (Decimal("0.1234567890123456789012345678901234567"),),
        ]


@pytest.mark.parametrize(
    ("content", "message"),
    [
        ("[ \n ]", "vacío"),
        ("42", "array de registros en la raíz"),
        ('{"a":[{"v":1}],"b":[{"v":2}]}', "Extrae explícitamente"),
        ('[{"v":"SYNTHETIC-ROW-SECRET"', "malformado"),
        ('[{"v":1},]', "malformado"),
        ('[{"v":1}] { }', "malformado"),
        ('[{"v":1}, 2]', "objeto plano"),
        ('[{"v":1},{"other":2}]', "campos distintos"),
        ('[{"v":1},{"v":"2"}]', "Tipos incompatibles"),
        ('[{"v":[1,2]}]', "valores planos"),
        ('[{"v":NaN}]', "finitos"),
        ('[{"v":1,"v":2}]', "claves repetidas"),
        (r'[{"\ud800":1}]', "Unicode válidos"),
        ('[{"v":1e-39}]', "Precisión JSON"),
    ],
)
def test_invalid_json_fails_without_disclosure_or_partial_artifacts(tmp_path, content, message):
    raw = tmp_path / "SYNTHETIC-PATH-SECRET.json"
    raw.write_text(content, encoding="utf-8")
    out = tmp_path / "result.parquet"
    for operation in (
        lambda: inspect_source(raw, limits=NO_LIMITS),
        lambda: to_parquet(raw, out, limits=NO_LIMITS),
    ):
        with pytest.raises(PrepareError, match=message) as error:
            operation()
        assert "SECRET" not in str(error.value)
    _assert_no_output(out)


def test_json_cannot_be_replaced_by_its_own_manifest(tmp_path):
    out = tmp_path / "result.parquet"
    raw = out.with_suffix(".parquet.manifest.json")
    raw.write_text('[{"v":1}]', encoding="utf-8")
    with pytest.raises(PrepareError, match="manifiesto coincide"):
        to_parquet(raw, out, overwrite=True, limits=NO_LIMITS)
    assert raw.read_text("utf-8") == '[{"v":1}]'
    assert not out.exists()


def _clean_env(monkeypatch):
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    for var in ("MEMORY_LIMIT", "THREADS", "TEMP_DIRECTORY"):
        monkeypatch.delenv(f"HACK_DUCKDB_{var}", raising=False)


@pytest.fixture
def json_stage(tmp_path, monkeypatch):
    staging = tmp_path / "staging"
    staging.mkdir()
    write_sizes = []
    create = prepare.NamedTemporaryFile

    def staged_file(**kwargs):
        handle = create(dir=staging, **kwargs)
        write = handle.write

        def tracked_write(data):
            write_sizes.append(len(data))
            return write(data)

        handle.write = tracked_write
        return handle

    monkeypatch.setattr(prepare, "NamedTemporaryFile", staged_file)
    yield write_sizes
    assert list(staging.iterdir()) == []


@pytest.mark.parametrize("spare_bytes", [0, 1])
def test_json_staging_at_or_below_budget(tmp_path, monkeypatch, json_stage, spare_bytes):
    raw = tmp_path / "raw.json"
    raw.write_text('[{"label":"é"}]', encoding="utf-8")
    line_size = len('{"c0": "é"}\n'.encode())
    monkeypatch.setenv("HACK_JSON_STAGE_MAX_BYTES", str(line_size + spare_bytes))
    assert inspect_source(raw, count=True, limits=NO_LIMITS)["rows"] == 1
    assert to_parquet(raw, tmp_path / "out.parquet", limits=NO_LIMITS)["rows_written"] == 1
    assert json_stage == [line_size, line_size]


def test_json_staging_budget_is_aggregate_and_stops_before_write(tmp_path, monkeypatch, json_stage):
    (tmp_path / "a.json").write_text('[{"x":"private"}]', encoding="utf-8")
    # The next row exceeds the budget before the parser advances to malformed trailing data.
    (tmp_path / "b.json").write_text('[{"x":"second"},broken]', encoding="utf-8")
    line_size = len(b'{"c0": "private"}\n')
    monkeypatch.setenv("HACK_JSON_STAGE_MAX_BYTES", str(line_size))
    with pytest.raises(PrepareError, match="HACK_JSON_STAGE_MAX_BYTES") as err:
        to_parquet(tmp_path / "*.json", tmp_path / "out.parquet", limits=NO_LIMITS)
    assert json_stage == [line_size]
    assert "private" not in str(err.value) and str(tmp_path) not in str(err.value)
    assert not list(tmp_path.glob("out.parquet*"))


@pytest.mark.parametrize("value", ["0", "-1", "", "1.5"])
def test_json_staging_rejects_invalid_budget(tmp_path, monkeypatch, json_stage, value):
    raw = tmp_path / "raw.json"
    raw.write_text('[{"x":1}]')
    monkeypatch.setenv("HACK_JSON_STAGE_MAX_BYTES", value)
    with pytest.raises(ConfigError, match="entero positivo"):
        inspect_source(raw, limits=NO_LIMITS)
    assert json_stage == []


@pytest.mark.parametrize("error", [RuntimeError, KeyboardInterrupt, PrepareError])
@pytest.mark.parametrize("convert", [False, True])
def test_json_staging_cleanup_on_unwind(tmp_path, monkeypatch, json_stage, error, convert):
    raw = tmp_path / "raw.json"
    raw.write_text('[{"x":1},broken]')
    records = prepare._json_records
    if error is not PrepareError:

        def interrupted(file):
            yield next(records(file))
            raise error("interrumpido")

        monkeypatch.setattr(prepare, "_json_records", interrupted)
    with pytest.raises(error):
        if convert:
            to_parquet(raw, tmp_path / "out.parquet", limits=NO_LIMITS)
        else:
            inspect_source(raw, limits=NO_LIMITS)
    assert len(json_stage) == 1
    assert not list(tmp_path.glob("out.parquet*"))


def test_json_cancellation_after_copy_removes_unpublished_output(tmp_path, monkeypatch, json_stage):
    raw = tmp_path / "raw.json"
    raw.write_text('[{"x":1}]')
    out = tmp_path / "out.parquet"

    def stop_after_copy(_):
        assert out.with_suffix(".parquet.tmp").is_file()
        raise KeyboardInterrupt

    monkeypatch.setattr(prepare, "_sha256", stop_after_copy)
    with pytest.raises(KeyboardInterrupt):
        to_parquet(raw, out, hash_inputs=True, limits=NO_LIMITS)
    assert not list(tmp_path.glob("out.parquet*"))


def test_authorized_input_root_and_relative_cli_paths(tmp_path, monkeypatch):
    root = tmp_path / "authorized[1]"
    root.mkdir()
    outside = tmp_path / "outside.csv"
    inside = root / "inside.csv"
    for file in (inside, outside):
        file.write_text("x\n1\n")
    monkeypatch.chdir(tmp_path)
    assert expand_source(Path("outside.csv")) == [outside]
    monkeypatch.setattr("hackcore.config.REPO_ROOT", tmp_path)
    monkeypatch.setenv("HACK_DATA_ROOT", root.name)
    for source in (
        outside,
        tmp_path / "*.csv",
        root / "../outside.csv",
        root / "../authorized[1]/*.csv",
    ):
        with pytest.raises(ConfigError, match="HACK_DATA_ROOT") as err:
            inspect_source(source, limits=NO_LIMITS)
        assert str(tmp_path) not in str(err.value)
    nested = root / "nested"
    nested.mkdir()
    (nested / "inside.csv").write_text("x\n1\n")
    (nested / ".hidden.csv").write_text("x\n2\n")
    relative_glob = Path(root.name) / "**/*.csv"
    report = inspect_source(relative_glob, count=True, limits=NO_LIMITS)
    assert report["files"] == report["rows"] == 2
    assert (
        to_parquet(inside, tmp_path / "derived/data.parquet", limits=NO_LIMITS)["rows_written"] == 1
    )


def test_glob_respects_literal_brackets_in_duckdb(tmp_path, monkeypatch):
    monkeypatch.setenv("HACK_DATA_ROOT", str(tmp_path))
    source = tmp_path / "row[1].csv"
    source.write_text("id\n13\n")
    (tmp_path / "row1.csv").write_text("id\n14\n")
    assert inspect_source(source, sample=1, limits=NO_LIMITS)["sample"] == [{"id": 13}]


@pytest.mark.parametrize("kind", ["symlink", "junction"])
def test_local_import_rejects_linked_sources_globs_and_outputs(tmp_path, monkeypatch, kind):
    root = tmp_path / "authorized"
    root.mkdir()
    target = tmp_path / "outside"
    target.mkdir()
    (target / "other.csv").write_text("x\n2\n")
    own = root / "own.csv"
    own.write_text("x\n1\n")
    link = root / "linked"
    if kind == "junction":
        if sys.platform != "win32":
            pytest.skip("las junctions son de Windows")
        result = subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(link), str(target)], capture_output=True
        )
        if result.returncode:
            pytest.skip("no se pudo crear una junction sin elevación")
        assert link.is_junction()
    else:
        try:
            link.symlink_to(target, target_is_directory=True)
        except (OSError, NotImplementedError):
            pytest.skip("sin privilegios para crear enlaces simbólicos")
        assert link.is_symlink()

    monkeypatch.setenv("HACK_DATA_ROOT", str(root))
    for source in (link / "other.csv", link / "*.csv", root / "*/other.csv", root / "**/*.csv"):
        with pytest.raises(ConfigError, match="enlace simbólico, junction"):
            inspect_source(source, limits=NO_LIMITS)
    with pytest.raises(ConfigError, match="enlace simbólico, junction"):
        to_parquet(own, link / "derived.parquet", limits=NO_LIMITS)
    assert [file.name for file in target.iterdir()] == ["other.csv"]
    monkeypatch.setenv("HACK_DATA_ROOT", str(link))
    with pytest.raises(ConfigError, match="enlace simbólico, junction"):
        inspect_source(link / "other.csv", limits=NO_LIMITS)


def test_duckdb_limits_default_is_unchanged(monkeypatch):
    _clean_env(monkeypatch)
    assert DuckDBLimits.from_env().as_config() == {}


def test_default_connection_disables_implicit_extensions(monkeypatch):
    _clean_env(monkeypatch)
    with connect() as con:
        settings = con.execute(
            "SELECT current_setting('autoinstall_known_extensions'), "
            "current_setting('autoload_known_extensions')"
        ).fetchone()
    assert settings == (False, False)


@pytest.mark.parametrize("entrypoint", [inspect_source, reader_expr])
@pytest.mark.parametrize("suffix", [".parquet", ".json"])
def test_remote_source_is_rejected_without_echoing_credentials(entrypoint, suffix, monkeypatch):
    def unexpected_stat(*args, **kwargs):
        pytest.fail("Remote URI reached the filesystem check")

    monkeypatch.setattr(Path, "is_file", unexpected_stat)
    uri = Path(f"s3://synthetic-token@example.invalid/items{suffix}")
    with pytest.raises(ConfigError, match=r"fichero (JSON )?local") as error:
        entrypoint(uri)
    assert "synthetic-token" not in str(error.value)


def test_duckdb_limits_are_applied(monkeypatch, tmp_path):
    _clean_env(monkeypatch)
    monkeypatch.setenv("HACK_DUCKDB_MEMORY_LIMIT", "512MB")
    monkeypatch.setenv("HACK_DUCKDB_THREADS", "2")
    monkeypatch.setenv("HACK_DUCKDB_TEMP_DIRECTORY", str(tmp_path / "spill"))
    con = connect()
    try:
        assert con.execute("SELECT current_setting('threads')").fetchone()[0] == 2
        assert "MiB" in str(con.execute("SELECT current_setting('memory_limit')").fetchone()[0])
    finally:
        con.close()


@pytest.mark.parametrize(
    ("var", "value"),
    [
        ("MEMORY_LIMIT", "4"),
        ("MEMORY_LIMIT", "'; DROP TABLE x"),
        ("THREADS", "0"),
        ("THREADS", "-1"),
        ("THREADS", "many"),
    ],
)
def test_invalid_duckdb_limits_are_rejected(monkeypatch, var, value):
    _clean_env(monkeypatch)
    monkeypatch.setenv(f"HACK_DUCKDB_{var}", value)
    with pytest.raises(ConfigError, match=f"HACK_DUCKDB_{var}"):
        DuckDBLimits.from_env()


def _geo_csv(tmp_path):
    path = tmp_path / "pts.csv"
    path.write_text(
        "id,lat,lon\n"
        "1,41.50,2.10\n"  # válido
        "2,41.60,2.20\n"  # válido
        "3,,2.20\n"  # nulo
        "4,0,0\n"  # (0, 0)
        "5,95.0,2.0\n"  # lat fuera de rango y lon plausible: invertido sospechoso
        "6,41.5,200.0\n"  # lon fuera de rango
        "7,abc,2.0\n",  # no numérico
        encoding="utf-8",
    )
    return path


def test_inspect_geo_reports_coordinate_problems(tmp_path):
    info = inspect_source(_geo_csv(tmp_path), lat="lat", lon="lon", limits=NO_LIMITS)
    geo = info["geo"]
    assert geo["rows"] == 7
    assert (geo["nulos"], geo["no_numericos"], geo["cero_cero"]) == (1, 1, 1)
    assert geo["fuera_de_rango"] == 2 and geo["invertidos_sospechosos"] == 1
    assert geo["bbox_valido"]["lat"] == [0.0, 41.6]  # el (0, 0) es válido en rango, solo sospechoso
    assert any("(0, 0)" in p for p in info["problems"])


def test_inspect_geo_clean_data_has_no_problems(csv, tmp_path):
    clean = tmp_path / "clean.csv"
    clean.write_text("lat,lon\n41.5,2.1\n41.6,2.2\n", encoding="utf-8")
    info = inspect_source(clean, lat="lat", lon="lon", limits=NO_LIMITS)
    assert info["problems"] == []
    assert "geo" not in inspect_source(clean, limits=NO_LIMITS)


def test_inspect_geo_requires_both_and_existing_columns(tmp_path):
    path = _geo_csv(tmp_path)
    with pytest.raises(PrepareError, match="juntos"):
        inspect_source(path, lat="lat", limits=NO_LIMITS)
    with pytest.raises(PrepareError, match="inexistentes"):
        inspect_source(path, lat="lat", lon="longitude", limits=NO_LIMITS)
    # el nombre de columna se cita: una inyección no se interpreta como SQL
    with pytest.raises(PrepareError, match="inexistentes"):
        inspect_source(path, lat="lat", lon='lon" FROM x; --', limits=NO_LIMITS)


def _points_csv(tmp_path, n=2000):
    path = tmp_path / "events.csv"
    lines = ["id,lat,lon"]
    for i in range(n):
        # puntos repartidos por tres focos, en orden "mezclado" respecto a las celdas
        lat = 41.30 + 0.15 * ((i * 7919) % 1000) / 1000
        lon = 2.05 + 0.15 * ((i * 104729) % 1000) / 1000
        lines.append(f"{i},{lat:.6f},{lon:.6f}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def test_geo_sort_keeps_rows_and_orders_by_cell(tmp_path):
    import duckdb

    src = _points_csv(tmp_path)
    plain, sorted_ = tmp_path / "plain.parquet", tmp_path / "sorted.parquet"
    to_parquet(src, plain, limits=NO_LIMITS)
    manifest = to_parquet(src, sorted_, limits=NO_LIMITS, geo_sort=("lat", "lon", 0.01))
    assert manifest["rows_written"] == 2000
    assert manifest["geo_sort"] == {"lat": "lat", "lon": "lon", "cell_deg": 0.01}
    con = duckdb.connect()
    bbox = "WHERE lat BETWEEN 41.35 AND 41.38 AND lon BETWEEN 2.10 AND 2.13"
    one = con.execute(
        f"SELECT count(*), sum(id) FROM read_parquet('{plain.as_posix()}') {bbox}"
    ).fetchone()
    two = con.execute(
        f"SELECT count(*), sum(id) FROM read_parquet('{sorted_.as_posix()}') {bbox}"
    ).fetchone()
    assert one == two and one[0] > 0  # mismo resultado, otro orden físico
    cells = con.execute(
        "SELECT floor(lat/0.01)::INT, floor(lon/0.01)::INT "
        f"FROM read_parquet('{sorted_.as_posix()}')"
    ).fetchall()
    assert cells == sorted(cells)
    assert "geo_sort" not in to_parquet(src, tmp_path / "p2.parquet", limits=NO_LIMITS)


def test_geo_sort_rejects_bad_columns_and_cell_size(tmp_path):
    src = _points_csv(tmp_path, n=10)
    out = tmp_path / "x.parquet"
    with pytest.raises(PrepareError, match="inexistentes"):
        to_parquet(src, out, limits=NO_LIMITS, geo_sort=("lat", "longitude", 0.01))
    with pytest.raises(PrepareError, match="> 0"):
        to_parquet(src, out, limits=NO_LIMITS, geo_sort=("lat", "lon", 0))
    with pytest.raises(PrepareError, match="inexistentes"):
        to_parquet(src, out, limits=NO_LIMITS, geo_sort=("lat", 'lon" FROM x; --', 0.01))
    assert not out.exists() and not out.with_name(out.name + ".tmp").exists()
