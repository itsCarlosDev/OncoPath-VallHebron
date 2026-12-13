from pathlib import Path

import pytest

from hackcore import run_summary
from hackcore.config import ConfigError, Settings

FIXTURE = Path(__file__).parent / "fixtures" / "items.csv"


def test_summary_happy_path():
    result = run_summary(mode="sample")
    assert result.mode == "sample"
    assert result.row_count == 5
    by_group = {g.group: g for g in result.groups}
    assert by_group["north"].count == 2
    assert by_group["north"].total == 77.0
    assert by_group["south"].mean == 15.0
    assert result.to_dict()["groups"][0]["group"] == "center"


def test_explicit_source_in_path_with_apostrophe_and_spaces(tmp_path):
    odd = tmp_path / "o'dd dir"
    odd.mkdir()
    target = odd / "items.csv"
    target.write_text(FIXTURE.read_text(encoding="utf-8"), encoding="utf-8")
    assert run_summary(target).row_count == 5


def test_missing_source_is_actionable():
    with pytest.raises(ConfigError, match="No se encuentra"):
        run_summary("no_existe.csv")


def test_unsupported_format(tmp_path):
    bad = tmp_path / "x.xyz"
    bad.write_text("a", encoding="utf-8")
    with pytest.raises(ValueError, match="no soportado"):
        run_summary(bad)


def test_full_mode_requires_data_root(monkeypatch):
    monkeypatch.delenv("HACK_DATA_ROOT", raising=False)
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    with pytest.raises(ConfigError, match="HACK_DATA_ROOT"):
        Settings.from_env("full")


def test_full_mode_same_code_other_dir(monkeypatch, tmp_path):
    (tmp_path / "items.csv").write_text(FIXTURE.read_text(encoding="utf-8"), encoding="utf-8")
    monkeypatch.setenv("HACK_DATA_ROOT", str(tmp_path))
    result = run_summary(mode="full")
    assert (result.mode, result.row_count) == ("full", 5)


def test_invalid_mode():
    with pytest.raises(ConfigError, match="no válido"):
        Settings.from_env("huge")


@pytest.mark.parametrize("cwd_is_repo", [True, False])
def test_relative_data_root_resolves_once_against_repo_root(monkeypatch, tmp_path, cwd_is_repo):
    """Regresión: una HACK_DATA_ROOT relativa se duplicaba (data/data/items.csv)."""
    monkeypatch.setattr("hackcore.config.REPO_ROOT", tmp_path)
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    (tmp_path / "bigdata").mkdir()
    (tmp_path / "bigdata" / "items.csv").write_text(
        FIXTURE.read_text(encoding="utf-8"), encoding="utf-8"
    )
    monkeypatch.setenv("HACK_DATA_ROOT", "bigdata")
    monkeypatch.chdir(tmp_path if cwd_is_repo else tmp_path.parent)  # el cwd no debe influir
    settings = Settings.from_env("full")
    assert settings.data_dir == tmp_path / "bigdata"
    assert run_summary(mode="full").row_count == 5


def test_glob_in_directory_and_no_match(tmp_path):
    for name in ("a", "b"):
        (tmp_path / name).mkdir()
        (tmp_path / name / "items.csv").write_text(
            FIXTURE.read_text(encoding="utf-8"), encoding="utf-8"
        )
    assert run_summary(tmp_path / "*" / "items.csv").row_count == 10
    with pytest.raises(ConfigError, match="Ningún fichero"):
        run_summary(tmp_path / "*" / "nada.csv")


def test_raw_csv_late_decimal_is_not_rounded_in_summary(tmp_path):
    # Más filas que la muestra de DuckDB (20.480): con ella `value` sería BIGINT y 4.5 pasaría a 5.
    late = tmp_path / "items.csv"
    late.write_text("id,group,value\n" + "1,a,2\n" * 25000 + "2,a,4.5\n", encoding="utf-8")
    result = run_summary(late, mode="sample")
    assert result.row_count == 25001
    assert result.groups[0].total == 50004.5


@pytest.mark.parametrize("suffix", [".jsonl", ".ndjson"])
def test_raw_jsonl_late_decimal_is_not_truncated_in_summary(tmp_path, suffix):
    # Misma muestra de DuckDB (20.480): con ella `value` sería BIGINT y 4.5 pasaría a 4.
    late = tmp_path / f"items{suffix}"
    lines = ['{"group":"a","value":2}'] * 25000 + ['{"group":"a","value":4.5}']
    late.write_text("\n".join(lines) + "\n", encoding="utf-8")
    result = run_summary(late, mode="sample")
    assert result.row_count == 25001
    assert result.groups[0].total == 50004.5


def test_jsonl_glob_infers_types_across_more_than_32_files(tmp_path):
    # DuckDB solo muestrea 32 ficheros de un glob JSON por defecto: el decimal del 33.º se truncaba.
    for i in range(33):
        value = 4.5 if i == 32 else 2
        record = '{"group":"a","value":' + str(value) + '}'
        (tmp_path / f"part{i:02d}.jsonl").write_text(record + "\n", encoding="utf-8")
    result = run_summary(tmp_path / "*.jsonl", mode="sample")
    assert result.row_count == 33
    assert result.groups[0].total == 68.5
