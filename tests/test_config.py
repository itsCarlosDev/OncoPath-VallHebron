"""Configuración desde archivos sintéticos: sin leer el .env personal."""

import os

import pytest

from hackcore import config


@pytest.mark.parametrize("encoding", ["utf-8", "utf-8-sig"])
@pytest.mark.parametrize("newline", ["\n", "\r\n"])
def test_dotenv_first_variable_selects_full_mode(tmp_path, monkeypatch, encoding, newline):
    monkeypatch.setattr(config, "REPO_ROOT", tmp_path)
    for key in ("HACK_MODE", "HACK_DATA_ROOT", "\ufeffHACK_MODE"):
        monkeypatch.delenv(key, raising=False)
    # Track variables added by load_dotenv so this test cannot contaminate later tests.
    monkeypatch.setattr(config.os, "environ", dict(os.environ))
    data = tmp_path / "datos sintéticos"
    data.mkdir()
    (tmp_path / ".env").write_bytes(
        f'HACK_MODE=full{newline}HACK_DATA_ROOT="{data.name}"{newline}'.encode(encoding)
    )

    settings = config.Settings.from_env()

    assert settings.mode == "full"
    assert settings.data_dir == data
    assert "\ufeffHACK_MODE" not in os.environ


@pytest.mark.parametrize("encoding", ["utf-8", "utf-8-sig"])
def test_dotenv_preserves_environment_and_supports_comments(tmp_path, monkeypatch, encoding):
    monkeypatch.setattr(config.os, "environ", {"HACK_MODE": "sample"})
    path = tmp_path / "synthetic.env"
    path.write_bytes(
        '# Configuración\n\nHACK_MODE=full\nHACK_DATA_ROOT="datos àrea"\n'.encode(encoding)
    )

    config.load_dotenv(path)

    assert os.environ == {"HACK_MODE": "sample", "HACK_DATA_ROOT": "datos àrea"}


def test_dotenv_missing_file_keeps_environment(tmp_path, monkeypatch):
    monkeypatch.setattr(config.os, "environ", {"HACK_MODE": "sample"})
    config.load_dotenv(tmp_path / "absent.env")
    assert os.environ == {"HACK_MODE": "sample"}
