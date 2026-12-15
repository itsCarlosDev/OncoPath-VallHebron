"""Aislamiento del lanzador y servidor de un único puerto."""

from __future__ import annotations

import importlib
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


def test_imports_confirmed_before_start_are_ignored_without_writing(monkeypatch) -> None:
    from hackcore.data.ingestion import service

    state = {"active_import_id": "a", "imports": {}}
    old = type("Rec", (), {"confirmed_utc": "2026-01-01T00:00:00+00:00", "view_dir": "v"})
    monkeypatch.setattr(service, "_in_state", lambda *_: old)
    monkeypatch.setenv(service.SINCE_ENV, "2026-06-01T00:00:00.000001+00:00")
    assert service._active(state) == (None, None)
    assert state == {"active_import_id": "a", "imports": {}}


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


def test_neural_voices_are_downloaded_with_their_pinned_hashes(monkeypatch) -> None:
    from hackcore.stt import model_store
    from hackcore.tts import voices

    seen = []
    monkeypatch.setattr(model_store, "ensure_model", lambda spec, root: seen.append((spec, root)))
    monkeypatch.setenv("HACK_TTS_DIR", "heredada")
    start.install_neural_voices()
    expected = [(f.name, f.sha256, f.size) for v in voices.VOICES for f in v.files]
    assert [(s.name, s.sha256, s.size) for s, _ in seen] == expected
    assert {root for _, root in seen} == {voices.cache_root()}


def test_explorer_is_only_served_from_the_template_or_an_explicit_local_file(
    monkeypatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("HACK_PATHWAY_EXPLORER_HTML", "inherited")
    missing = tmp_path / "no-template.html"
    monkeypatch.setattr(start, "EXPLORER_TEMPLATE", missing)
    assert "HACK_PATHWAY_EXPLORER_HTML" not in start.environment(tmp_path, fixtures=False)

    missing.write_text("<!doctype html>", encoding="utf-8")
    env = start.environment(tmp_path, fixtures=False)
    assert env["HACK_PATHWAY_EXPLORER_HTML"] == str(missing)

    local = tmp_path / "local.html"
    env = start.environment(tmp_path, fixtures=False, explorer=local)
    assert env["HACK_PATHWAY_EXPLORER_HTML"] == str(local)


def test_local_explorer_must_be_an_html_file_outside_the_repository(tmp_path: Path) -> None:
    import pytest

    page = tmp_path / "explorer.html"
    page.write_text("<!doctype html>", encoding="utf-8")
    assert start.local_explorer(str(page)) == page.resolve()
    (tmp_path / "x.txt").write_text("x", encoding="utf-8")
    with pytest.raises(SystemExit):
        start.local_explorer(str(tmp_path / "x.txt"))
    with pytest.raises(SystemExit):
        start.local_explorer(str(start.ROOT / "README.md"))
    inside = start.ROOT / "docs" / "ASSETS.md"
    with pytest.raises(SystemExit):
        start.local_explorer(str(inside))
