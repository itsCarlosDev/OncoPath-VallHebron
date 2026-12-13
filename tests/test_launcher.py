"""Aislamiento del lanzador y servidor de un único puerto."""

from __future__ import annotations

import importlib
import json
from pathlib import Path

from fastapi.testclient import TestClient

import start


def test_environment_drops_inherited_data_and_provider_settings(
    monkeypatch, tmp_path: Path
) -> None:
    for name in (
        "HACK_PATIENTS_SOURCE",
        "HACK_DATA_ROOT",
        "HACK_PATHWAY_EXPLORER_HTML",
        "GEMINI_API_KEY",
        "AI_PROVIDER",
    ):
        monkeypatch.setenv(name, "inherited")
    env = start.environment(tmp_path, fixtures=False)
    assert "inherited" not in env.values()
    assert env["HACK_MODE"] == "sample"
    assert env["ONCOPATH_NO_DOTENV"] == env["ONCOPATH_DEMO_COHORT"] == "1"


def test_dotenv_opt_out(monkeypatch, tmp_path: Path) -> None:
    from hackcore import config

    dotenv = tmp_path / ".env"
    dotenv.write_text("HACK_PATIENTS_SOURCE=private.csv\n", encoding="utf-8")
    monkeypatch.delenv("HACK_PATIENTS_SOURCE", raising=False)
    monkeypatch.setenv("ONCOPATH_NO_DOTENV", "1")
    config.load_dotenv(dotenv)
    assert "HACK_PATIENTS_SOURCE" not in __import__("os").environ


def test_confirmed_import_is_parked_and_can_be_recovered(tmp_path: Path) -> None:
    state = {"schema": 1, "rule_versions": [{"v": 1}], "imports": {}, "active_import_id": "a"}
    rules = tmp_path / "rules.json"
    rules.write_text(json.dumps(state), "utf-8")
    start.switch_import(tmp_path, keep=False)
    start.switch_import(tmp_path, keep=False)
    parked = {**state, "active_import_id": None, "parked_import_id": "a"}
    assert json.loads(rules.read_text("utf-8")) == parked
    start.switch_import(tmp_path, keep=True)
    assert json.loads(rules.read_text("utf-8")) == {**state, "parked_import_id": None}


def test_every_demo_assignment_can_open_the_patient(monkeypatch) -> None:
    from hackcore.doctors import assignments

    monkeypatch.setenv("ONCOPATH_DEMO_COHORT", "1")
    try:
        module = importlib.reload(assignments)
        assert {a.doctor_id for a in module._SYNTHETIC} == {"demo-doctor-01"}
        assert len(module._SYNTHETIC) == 12
    finally:
        monkeypatch.delenv("ONCOPATH_DEMO_COHORT")
        importlib.reload(assignments)


def test_spa_fallback_never_shadows_api_or_escapes_dist(monkeypatch) -> None:
    dist = Path(__file__).resolve().parents[1] / "web" / "dist"
    if not (dist / "index.html").is_file():
        import pytest

        pytest.skip("frontend sin compilar")
    monkeypatch.setenv("ONCOPATH_SERVE_WEB", "1")
    import apps.api

    module = importlib.reload(apps.api)
    try:
        client = TestClient(module.app, base_url="http://127.0.0.1")
        assert client.get("/pacientes").headers["content-type"].startswith("text/html")
        assert client.get("/api/no-existe").status_code == 404
        assert client.get("/assets/no-existe.js").status_code == 404
        assert "uv_build" not in client.get("/%2e%2e/%2e%2e/pyproject.toml").text
    finally:
        monkeypatch.delenv("ONCOPATH_SERVE_WEB")
        importlib.reload(apps.api)


def test_dictation_accepts_the_origin_served_by_the_launcher(monkeypatch) -> None:
    from apps import stt_ws

    monkeypatch.setenv(stt_ws.EXTRA_ORIGINS_ENV, start.own_origins(54321))
    accepted = stt_ws._extra_origins()
    assert accepted == {"http://127.0.0.1:54321", "http://localhost:54321"}
