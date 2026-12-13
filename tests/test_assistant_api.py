"""Endpoints del asistente. Sin red real: urlopen queda bloqueado en todos los tests."""

import pytest

pytest.importorskip("fastapi", reason="extra 'api' no instalado")

from fastapi.testclient import TestClient  # noqa: E402

from apps.api import app  # noqa: E402

client = TestClient(app)
URL = "/api/assistant/query"


@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch):
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setattr("hackcore.ai.config.load_dotenv", lambda *a, **k: None)
    for name in (
        "AI_PROVIDER", "ANTHROPIC_API_KEY", "AI_MODEL", "GEMINI_API_KEY",
        "AI_SEND_RESULTS", "AI_MAX_REMOTE_CALLS", "AI_TIMEOUT_S", "HACK_MODE", "HACK_DATA_ROOT",
    ):  # fmt: skip
        monkeypatch.delenv(name, raising=False)

    def no_network(*a, **k):
        raise AssertionError("el test intentó abrir una conexión real")

    monkeypatch.setattr("urllib.request.urlopen", no_network)


def test_query_works_without_any_key_and_has_the_full_contract():
    response = client.post(URL, json={"question": "resumen", "lang": "es"})
    assert response.status_code == 200
    body = response.json()
    elapsed = body.pop("elapsed_ms")
    assert isinstance(elapsed, int) and elapsed >= 0
    assert body["version"] == 1 and body["status"] == "ok" and body["question"] == "resumen"
    assert body["routed_by"] == "rules" and body["provider"] is None and body["notice"] is None
    assert body["tool"] == {"name": "dataset_summary", "params": {}}
    assert (body["mode"], body["source"], body["error"], body["actions"]) == (
        "sample",
        "items.csv",
        None,
        [],
    )
    assert [b["label"] for b in body["blocks"] if b["type"] == "kpi"] == [
        "Filas", "Grupos", "Total acumulado"
    ]  # fmt: skip
    assert set(body) == {
        "version", "status", "lang", "question", "answer", "routed_by", "provider", "tool",
        "blocks", "actions", "tts_text", "mode", "source", "notice", "error", "remote_available",
    }  # fmt: skip


def test_language_is_applied_to_the_answer_and_reported():
    body = client.post(URL, json={"question": "resum", "lang": "ca"}).json()
    assert body["lang"] == "ca" and "té 5 files en 3 grups" in body["answer"]
    body = client.post(URL, json={"question": "summary"}).json()
    assert body["lang"] == "es"  # sin `lang` (p. ej. detección automática del dictado) = español


def test_map_action_over_http():
    body = client.post(URL, json={"question": "abre el mapa"}).json()
    assert body["actions"] == [
        {"type": "navigate", "route_id": "map", "label": "Ver en mapa", "nhc": None}
    ]


def test_no_match_is_200_not_an_error():
    response = client.post(URL, json={"question": "¿cuál es la capital de Francia?"})
    assert response.status_code == 200 and response.json()["status"] == "no_match"


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"question": ""},
        {"question": "   "},
        {"question": "a" * 2001},
        {"question": 5},
        {"question": "ok", "lang": "fr"},
    ],
)
def test_invalid_input_is_422(payload):
    assert client.post(URL, json=payload).status_code == 422


def test_non_json_content_type_is_rejected():
    response = client.post(
        URL, content='{"question":"resumen"}', headers={"content-type": "text/plain"}
    )
    assert response.status_code == 422


def test_get_is_not_allowed():
    assert client.get(URL).status_code == 405


def test_cors_preflight_allows_post_from_the_dev_origin_only():
    headers = {
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
    }
    ok = client.options(URL, headers={**headers, "Origin": "http://localhost:5173"})
    assert ok.status_code == 200 and "POST" in ok.headers["access-control-allow-methods"]
    bad = client.options(URL, headers={**headers, "Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in bad.headers


def test_status_default_and_never_leaks_the_key(monkeypatch):
    assert client.get("/api/assistant/status").json() == {
        "provider": "disabled", "model": None, "remote_enabled": False, "send_results": False,
        "notice": None,
    }  # fmt: skip
    monkeypatch.setenv("AI_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "TOP-SECRET-KEY")
    monkeypatch.setenv("AI_SEND_RESULTS", "true")
    response = client.get("/api/assistant/status")
    body = response.json()
    assert body["remote_enabled"] and body["model"] == "claude-sonnet-5-5"
    assert body["send_results"] is False and "AI_SEND_RESULTS" in body["notice"]
    assert "TOP-SECRET-KEY" not in response.text


def test_allow_remote_is_strict_and_old_clients_still_work():
    for bad in ("true", "yes", 1, 0, [], {}, None):
        response = client.post(URL, json={"question": "resumen", "allow_remote": bad})
        assert response.status_code == 422, bad
    assert client.post(URL, json={"question": "resumen"}).status_code == 200  # sin el campo
    assert client.post(URL, json={"question": "resumen", "lang": "ca"}).status_code == 200


def test_allow_remote_without_a_configured_provider_changes_nothing(monkeypatch):
    monkeypatch.setattr(
        "hackcore.ai.anthropic.AnthropicProvider.__init__",
        lambda *a, **k: pytest.fail("no debe construirse"),
    )
    body = client.post(URL, json={"question": "¿qué tal vamos?", "allow_remote": True}).json()
    assert body["status"] == "no_match" and body["remote_available"] is False


def test_config_error_is_a_typed_200_not_a_500(monkeypatch):
    monkeypatch.setenv("HACK_MODE", "full")
    body = client.post(URL, json={"question": "resumen"}).json()
    assert body["status"] == "error" and body["error"]["code"] == "config"
