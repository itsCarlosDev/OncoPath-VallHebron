"""Canal local /api/stt/ws y /api/stt/status con motor simulado (sin Whisper ni modelos)."""

from __future__ import annotations

import json

import numpy as np
import pytest

pytest.importorskip("fastapi", reason="extra 'api' no instalado")

from fastapi.testclient import TestClient  # noqa: E402
from starlette.websockets import WebSocketDisconnect  # noqa: E402
from test_stt_session import SAMPLE_RATE, FakeEngine, silence, speech  # noqa: E402

import apps.stt_ws as stt_ws  # noqa: E402
from apps.api import app  # noqa: E402
from hackcore.contracts import SttStatusResult  # noqa: E402
from hackcore.stt import EngineError  # noqa: E402

LOCAL = TestClient(app, client=("127.0.0.1", 50000))
ORIGIN = {"origin": "http://localhost:5173"}
AVAILABLE = SttStatusResult(True, "ok", "fake", "fake.bin", "ok")


@pytest.fixture
def fake_engine(monkeypatch):
    engine = FakeEngine()
    released = []
    monkeypatch.setattr(stt_ws, "engine_status", lambda: AVAILABLE)
    monkeypatch.setattr(stt_ws, "acquire_engine", lambda: engine)
    monkeypatch.setattr(stt_ws, "release_engine", lambda: released.append(1))
    engine.released = released
    return engine


def send_audio(ws, audio: np.ndarray, chunk_s: float = 0.1) -> None:
    step = int(chunk_s * SAMPLE_RATE)
    for i in range(0, audio.size, step):
        ws.send_bytes(audio[i : i + step].astype("<i2").tobytes())


def drain(ws) -> list[dict]:
    messages = []
    while True:
        try:
            messages.append(json.loads(ws.receive_text()))
        except WebSocketDisconnect:
            return messages


def test_status_without_whisper_installed_explains_what_is_missing(monkeypatch):
    monkeypatch.setattr("hackcore.stt.engine.importlib.util.find_spec", lambda name: None)
    body = LOCAL.get("/api/stt/status").json()
    assert body["available"] is False
    assert body["reason"] == "missing-package"
    assert "start.py --with-voice-model" in body["detail"]
    assert set(body) == {"available", "reason", "engine", "model", "detail"}


def test_status_without_model_never_leaks_the_path(monkeypatch, tmp_path):
    monkeypatch.setattr("hackcore.stt.engine.importlib.util.find_spec", lambda name: object())
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_WHISPER_MODEL", str(tmp_path / "secreto" / "ggml-base.bin"))
    body = LOCAL.get("/api/stt/status").json()
    assert body["reason"] == "missing-model"
    assert body["model"] == "ggml-base.bin"
    assert "secreto" not in json.dumps(body)


def test_ws_reports_unavailable_engine_and_closes(monkeypatch):
    monkeypatch.setattr(stt_ws, "engine_status", lambda: SttStatusResult(
        False, "missing-package", "whisper.cpp", None, "Falta el paquete"))  # fmt: skip
    with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "language": "es"})
        messages = drain(ws)
    assert messages == [
        {
            "type": "status",
            "state": "unavailable",
            "reason": "missing-package",
            "detail": "Falta el paquete",
        }
    ]


def test_ws_streams_partials_then_final_and_releases_the_engine(fake_engine):
    with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "language": "ca"})
        send_audio(ws, np.concatenate([silence(1), speech(3), silence(1.5)]))
        ws.send_json({"type": "stop"})
        messages = drain(ws)
    states = [m["state"] for m in messages if m["type"] == "status"]
    assert states[:2] == ["preparing", "ready"]
    finals = [m for m in messages if m["type"] == "final"]
    partials = [m for m in messages if m["type"] == "partial"]
    assert len(finals) == 1 and finals[0]["text"].startswith("hablo")
    assert partials, "debe haber texto provisional antes del final"
    assert {p["seq"] for p in partials} == {finals[0]["seq"]}
    assert set(finals[0]) == {"type", "kind", "seq", "text", "start_s", "end_s", "decode_ms"}
    assert {c["language"] for c in fake_engine.calls} == {"ca"}
    assert fake_engine.released == [1]  # recursos liberados al parar


def test_ws_stop_flushes_the_utterance_in_progress(fake_engine):
    with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "language": "es"})
        send_audio(ws, speech(2.0))  # sin silencio final: solo `stop` cierra la frase
        ws.send_json({"type": "stop"})
        messages = drain(ws)
    assert [m["type"] for m in messages if m["type"] == "final"] == ["final"]


def test_ws_silence_produces_no_text(fake_engine):
    with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "language": "es"})
        send_audio(ws, silence(8))
        ws.send_json({"type": "stop"})
        messages = drain(ws)
    assert [m for m in messages if m["type"] in ("partial", "final")] == []
    assert fake_engine.calls == []


@pytest.mark.parametrize(
    ("client", "headers"),
    [
        (("127.0.0.1", 1), {"origin": "https://evil.example"}),
        (("203.0.113.9", 1), ORIGIN),
        (("127.0.0.1", 1), {"origin": "http://localhost:5174"}),
    ],
)
def test_ws_rejects_foreign_origins_and_non_loopback_clients(fake_engine, client, headers):
    with pytest.raises(WebSocketDisconnect) as info:
        with TestClient(app, client=client).websocket_connect("/api/stt/ws", headers=headers):
            pass
    assert info.value.code == 1008
    assert fake_engine.calls == []


def _connects(origin: str, client=("127.0.0.1", 1)) -> bool:
    try:
        with TestClient(app, client=client).websocket_connect(
            "/api/stt/ws", headers={"origin": origin}
        ):
            return True
    except WebSocketDisconnect as exc:
        assert exc.code == 1008
        return False


def test_default_policy_has_no_extra_origins(fake_engine, monkeypatch):
    monkeypatch.delenv(stt_ws.EXTRA_ORIGINS_ENV, raising=False)
    assert stt_ws._extra_origins() == frozenset()
    assert not _connects(
        "http://localhost:5176"
    )  # sin configuración, el puerto alternativo se rechaza


def test_extra_origin_is_opt_in_exact_and_loopback_only(fake_engine, monkeypatch):
    monkeypatch.setenv(stt_ws.EXTRA_ORIGINS_ENV, "http://localhost:5176")
    assert _connects("http://localhost:5176")  # el origen pedido
    assert _connects("http://localhost:5173")  # los de siempre se conservan
    assert not _connects("http://localhost:5177")  # otro puerto no queda abierto
    assert not _connects("http://127.0.0.1:5176")  # ni otro host aunque coincida el puerto
    assert not _connects("https://evil.example")
    assert not _connects(
        "http://localhost:5176", client=("203.0.113.9", 1)
    )  # el cliente debe seguir siendo loopback


@pytest.mark.parametrize(
    "raw",
    [
        "*",
        "http://*",
        "http://localhost:*",
        "https://localhost:5176",
        "http://localhost:5176/ruta",
        "http://localhost",
        "http://localhost:80",
        "http://localhost:70000",
        "http://0.0.0.0:5176",
        "http://192.168.1.10:5176",
        "https://evil.example, null",
        "http://localhost:5176 http://localhost:5177",
    ],
)
def test_extra_origins_ignore_wildcards_and_non_loopback_entries(fake_engine, monkeypatch, raw):
    monkeypatch.setenv(stt_ws.EXTRA_ORIGINS_ENV, raw)
    assert stt_ws._extra_origins() == frozenset()
    assert not _connects("http://localhost:5176")


def test_extra_origins_accepts_a_list_of_valid_entries_and_drops_the_rest(monkeypatch):
    monkeypatch.setenv(
        stt_ws.EXTRA_ORIGINS_ENV,
        "http://localhost:5176, *, http://[::1]:5180 ,https://evil.example",
    )
    assert stt_ws._extra_origins() == frozenset({"http://localhost:5176", "http://[::1]:5180"})


def test_ws_rejects_oversized_or_misaligned_frames(fake_engine):
    for payload in (b"\x00" * (stt_ws.MAX_FRAME_BYTES + 2), b"\x00\x01\x02"):
        with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as ws:
            ws.send_json({"type": "start", "language": "es"})
            ws.send_bytes(payload)
            with pytest.raises(WebSocketDisconnect) as info:
                while True:
                    ws.receive_text()
            assert info.value.code == 1009


@pytest.mark.parametrize("language", ["klingon", "auto"])
def test_ws_invalid_start_is_a_protocol_error(fake_engine, language):
    with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "language": language})
        with pytest.raises(WebSocketDisconnect) as info:
            ws.receive_text()
    assert info.value.code == 1002


def test_second_concurrent_session_is_told_it_is_busy(fake_engine):
    with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as first:
        first.send_json({"type": "start", "language": "es"})
        assert json.loads(first.receive_text())["state"] == "preparing"
        with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as second:
            message = json.loads(second.receive_text())
            assert message["state"] == "error" and message["recoverable"] is True
        first.send_json({"type": "stop"})
        drain(first)


def test_ws_engine_errors_are_recoverable_until_they_repeat(fake_engine):
    fake_engine.fail = True
    with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "language": "es"})
        send_audio(ws, np.concatenate([speech(1.5), silence(1.0), speech(1.5), silence(1.0)]))
        ws.send_json({"type": "stop"})
        messages = drain(ws)
    errors = [m for m in messages if m.get("state") == "error"]
    assert errors and errors[0]["recoverable"] is True
    assert fake_engine.released == [1]


def test_engine_load_failure_is_reported_without_crashing(monkeypatch):
    def boom():
        raise EngineError("modelo corrupto")

    monkeypatch.setattr(stt_ws, "engine_status", lambda: AVAILABLE)
    monkeypatch.setattr(stt_ws, "acquire_engine", boom)
    with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "language": "es"})
        messages = drain(ws)
    assert messages[-1]["state"] == "unavailable"
    assert "corrupto" in messages[-1]["detail"]


def test_status_without_model_points_to_the_setup_command(monkeypatch, tmp_path):
    monkeypatch.setattr("hackcore.stt.engine.importlib.util.find_spec", lambda name: object())
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setattr("hackcore.stt.model_store.cache_root", lambda: tmp_path)
    monkeypatch.delenv("HACK_WHISPER_MODEL", raising=False)
    body = LOCAL.get("/api/stt/status").json()
    assert (body["available"], body["reason"], body["model"]) == (
        False,
        "missing-model",
        "ggml-small.bin",
    )
    assert "start.py --with-voice-model" in body["detail"]
    assert str(tmp_path) not in json.dumps(body)


def test_status_finds_the_verified_model_in_the_user_cache_automatically(monkeypatch, tmp_path):
    (tmp_path / "ggml-small.bin").write_bytes(b"x")
    monkeypatch.setattr("hackcore.stt.engine.importlib.util.find_spec", lambda name: object())
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setattr("hackcore.stt.model_store.cache_root", lambda: tmp_path)
    monkeypatch.setattr("hackcore.stt.model_store.is_verified", lambda *a, **k: True)
    monkeypatch.delenv("HACK_WHISPER_MODEL", raising=False)
    body = LOCAL.get("/api/stt/status").json()
    assert body["available"] is True and body["model"] == "ggml-small.bin"


def test_unverified_cache_file_is_not_trusted(monkeypatch, tmp_path):
    (tmp_path / "ggml-small.bin").write_bytes(b"descarga a medias")  # sin marcador verificado
    monkeypatch.setattr("hackcore.stt.engine.importlib.util.find_spec", lambda name: object())
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setattr("hackcore.stt.model_store.cache_root", lambda: tmp_path)
    monkeypatch.delenv("HACK_WHISPER_MODEL", raising=False)
    assert LOCAL.get("/api/stt/status").json()["reason"] == "missing-model"


@pytest.mark.parametrize(
    "payload", ["[]", "5", '"x"', "null", "{no es json", '{"type":"language","language":["es"]}']
)
def test_ws_malformed_control_messages_never_crash_the_handler(fake_engine, payload):
    quiet = TestClient(app, client=("127.0.0.1", 50000), raise_server_exceptions=True)
    with quiet.websocket_connect("/api/stt/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "language": "es"})
        assert json.loads(ws.receive_text())["state"] == "preparing"
        assert json.loads(ws.receive_text())["state"] == "ready"
        ws.send_text(payload)
        if payload.startswith('{"type"'):  # idioma inválido: se ignora y la sesión sigue viva
            ws.send_json({"type": "stop"})
        with pytest.raises(WebSocketDisconnect):
            ws.receive_text()
    assert fake_engine.released == [1]  # el motor se libera siempre


def test_ws_start_without_language_defaults_to_spanish_not_autodetect(fake_engine):
    with LOCAL.websocket_connect("/api/stt/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "start"})
        send_audio(ws, speech(2.0))
        ws.send_json({"type": "stop"})
        drain(ws)
    assert fake_engine.calls
    assert {c["language"] for c in fake_engine.calls} == {"es"}
