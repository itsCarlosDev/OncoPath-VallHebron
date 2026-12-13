"""Voz neuronal local (Piper): catálogo, motor con cola y /api/tts.

La mayoría usa un motor simulado (sin piper-tts ni voces). `test_real_*` solo corre si el extra
`tts` y las voces están instalados (`scripts/dev.py setup --profile web --with-tts`).
"""

from __future__ import annotations

import io
import threading
import wave
from pathlib import Path

import pytest

pytest.importorskip("fastapi", reason="extra 'api' no instalado")

from fastapi.testclient import TestClient  # noqa: E402

import apps.tts_api as tts_api  # noqa: E402
from apps.api import app  # noqa: E402
from hackcore.config import REPO_ROOT  # noqa: E402
from hackcore.tts import MAX_CHARS, TtsError, engine, synthesize, tts_status  # noqa: E402
from hackcore.tts import voices as catalog  # noqa: E402

LOCAL = TestClient(app, client=("127.0.0.1", 50000))
REMOTE = TestClient(app, client=("203.0.113.9", 50000))
ES = "es_ES-davefx-medium"
CA = "ca_ES-upc_ona-medium"


def make_wav(seconds: float = 0.1, rate: int = 22050) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframes(b"\x01\x00" * int(seconds * rate))
    return buffer.getvalue()


@pytest.fixture(autouse=True)
def clean_engine():
    engine.unload_voices()
    yield
    engine.unload_voices()


# --- catálogo ------------------------------------------------------------------------------


def test_catalog_is_pinned_verified_and_mentions_licenses():
    ids = [v.id for v in catalog.VOICES]
    assert len(ids) == len(set(ids)) and {v.lang for v in catalog.VOICES} == {"es", "ca"}
    for voice in catalog.VOICES:
        assert voice.license and voice.attribution
        for file in voice.files:
            assert len(file.sha256) == 64 and int(file.sha256, 16) >= 0
            assert file.size > 0 and file.url.startswith("https://huggingface.co/")
            assert "/resolve/main/" not in file.url  # revisión inmutable, no una rama
            assert file.name.startswith(voice.id)
    assert "CC BY-SA" in catalog.voice_by_id(CA).license  # la restricción debe ser visible
    assert catalog.voice_by_id("../x") is None


def test_cache_is_outside_the_repo_and_overridable(monkeypatch, tmp_path):
    monkeypatch.delenv("HACK_TTS_DIR", raising=False)
    assert REPO_ROOT not in catalog.cache_root().parents
    monkeypatch.setenv("HACK_TTS_DIR", str(tmp_path))
    assert catalog.cache_root() == tmp_path


# --- estado --------------------------------------------------------------------------------


def test_status_explains_missing_package_and_missing_voices(monkeypatch, tmp_path):
    monkeypatch.setenv("HACK_TTS_DIR", str(tmp_path))
    monkeypatch.setattr(engine, "has_package", lambda: False)
    status = tts_status()
    assert (status.available, status.reason) == (False, "missing-package")
    assert "no está incluida" in status.detail and all(not v.installed for v in status.voices)
    monkeypatch.setattr(engine, "has_package", lambda: True)
    status = tts_status()
    assert (status.available, status.reason) == (False, "missing-voice")


def test_status_ok_lists_which_voices_are_installed(monkeypatch):
    monkeypatch.setattr(engine, "has_package", lambda: True)
    monkeypatch.setattr(engine, "voice_installed", lambda v: v.id == ES)
    body = LOCAL.get("/api/tts/status").json()
    assert body["available"] is True and body["reason"] == "ok" and body["engine"] == "piper"
    assert {v["id"]: v["installed"] for v in body["voices"]} == {ES: True, CA: False}
    assert str(Path.home()) not in str(body)  # sin rutas del equipo


# --- API -----------------------------------------------------------------------------------


def test_post_returns_wav_and_never_caches(monkeypatch):
    calls = []
    monkeypatch.setattr(
        tts_api, "synthesize", lambda t, v, s: calls.append((t, v, s)) or make_wav()
    )
    response = LOCAL.post("/api/tts", json={"text": "Hola", "voice": ES, "speed": 1.1})
    assert response.status_code == 200 and response.headers["content-type"] == "audio/wav"
    assert response.headers["cache-control"] == "no-store"
    assert response.content[:4] == b"RIFF"
    assert calls == [("Hola", ES, 1.1)]


@pytest.mark.parametrize(
    "body",
    [
        {"text": "", "voice": ES},
        {"text": "x" * (MAX_CHARS + 1), "voice": ES},
        {"text": "hola", "voice": "../../etc/passwd"},
        {"text": "hola", "voice": ES, "speed": 9},
        {"text": "hola", "voice": ES, "speed": "rápido"},
        {"text": "hola", "voice": ES, "extra": 1},
        {"voice": ES},
    ],
)
def test_invalid_requests_are_rejected_without_echo(body):
    response = LOCAL.post("/api/tts", json=body)
    assert response.status_code == 422
    assert "hola" not in response.text and "passwd" not in response.text


def test_only_loopback_clients_may_use_it(monkeypatch):
    monkeypatch.setattr(tts_api, "synthesize", lambda *a: pytest.fail("no debe sintetizar"))
    assert REMOTE.post("/api/tts", json={"text": "hola", "voice": ES}).status_code == 403
    assert REMOTE.get("/api/tts/status").status_code == 403


def test_oversized_bodies_are_cut_before_parsing():
    response = LOCAL.post(
        "/api/tts", content=b"x" * 20_000, headers={"content-type": "application/json"}
    )
    assert response.status_code == 413


@pytest.mark.parametrize(
    ("reason", "status"),
    [("missing-package", 503), ("missing-voice", 503), ("busy", 429), ("engine-failed", 500)],
)
def test_engine_errors_map_to_safe_statuses(monkeypatch, reason, status):
    def boom(*_):
        raise TtsError(reason, "detalle interno con el texto secreto")

    monkeypatch.setattr(tts_api, "synthesize", boom)
    response = LOCAL.post("/api/tts", json={"text": "texto secreto", "voice": ES})
    assert response.status_code == status
    assert response.json()["detail"]["reason"] == reason
    assert "secreto" not in response.text


def test_without_package_the_endpoint_says_so(monkeypatch, tmp_path):
    monkeypatch.setenv("HACK_TTS_DIR", str(tmp_path))
    monkeypatch.setattr(engine, "has_package", lambda: False)
    response = LOCAL.post("/api/tts", json={"text": "Hola", "voice": ES})
    assert response.status_code == 503 and response.json()["detail"]["reason"] == "missing-package"


def test_missing_voice_files_never_trigger_a_download(monkeypatch, tmp_path):
    monkeypatch.setenv("HACK_TTS_DIR", str(tmp_path))
    monkeypatch.setattr(engine, "has_package", lambda: True)
    monkeypatch.setattr(
        "urllib.request.urlopen", lambda *a, **k: pytest.fail("el motor no descarga nada")
    )
    response = LOCAL.post("/api/tts", json={"text": "Hola", "voice": CA})
    assert response.status_code == 503 and response.json()["detail"]["reason"] == "missing-voice"
    assert list(tmp_path.iterdir()) == []


# --- motor ---------------------------------------------------------------------------------


class FakeVoice:
    def __init__(self, gate: threading.Event | None = None, fail: bool = False):
        self.gate, self.fail, self.calls = gate, fail, []

    def synthesize_wav(self, text, wav, syn_config=None):
        self.calls.append((text, syn_config.length_scale))
        if self.gate:
            self.gate.wait(5)
        if self.fail:
            raise RuntimeError("fallo nativo con el texto " + text)
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(22050)
        wav.writeframes(b"\x01\x00" * 2205)


needs_piper = pytest.mark.skipif(not engine.has_package(), reason="extra 'tts' no instalado")


def with_voice(monkeypatch, voice):
    monkeypatch.setattr(engine, "has_package", lambda: True)
    monkeypatch.setattr(engine, "voice_installed", lambda v: True)
    monkeypatch.setattr(engine, "_load", lambda v: voice)


@needs_piper
def test_engine_cleans_text_clamps_speed_and_returns_wav(monkeypatch):
    voice = FakeVoice()
    with_voice(monkeypatch, voice)
    data = synthesize("  Hola\x00 \n  mundo ", ES, speed=99)
    assert data[:4] == b"RIFF"
    assert voice.calls[0][0] == "Hola mundo"
    assert voice.calls[0][1] == pytest.approx(1 / 1.25)  # 1,25 es el máximo: length_scale 0,8


@pytest.mark.parametrize("text", ["", "   \n", "x" * (MAX_CHARS + 1)])
def test_engine_rejects_empty_or_too_long_text(text):
    with pytest.raises(TtsError) as info:
        synthesize(text, ES)
    assert info.value.reason == "bad-text"


def test_engine_rejects_unknown_voices_without_touching_the_disk():
    with pytest.raises(TtsError) as info:
        synthesize("hola", "../../x")
    assert info.value.reason == "bad-voice"


@needs_piper
def test_engine_failure_is_generic_and_does_not_leak_the_text(monkeypatch):
    with_voice(monkeypatch, FakeVoice(fail=True))
    with pytest.raises(TtsError) as info:
        synthesize("texto secreto", ES)
    assert info.value.reason == "engine-failed" and "secreto" not in str(info.value)
    assert info.value.__cause__ is not None  # la causa se conserva para el log, no para el cliente


@needs_piper
def test_queue_is_short_so_a_laptop_is_not_saturated(monkeypatch):
    gate = threading.Event()
    with_voice(monkeypatch, FakeVoice(gate=gate))
    results: list[object] = []

    def worker():
        try:
            results.append(synthesize("hola", ES))
        except TtsError as exc:
            results.append(exc.reason)

    threads = [threading.Thread(target=worker) for _ in range(engine.MAX_WAITING)]
    for t in threads:
        t.start()
    pause = threading.Event()
    for _ in range(200):  # espera a que ocupen todos los huecos
        if engine._waiting == engine.MAX_WAITING:
            break
        pause.wait(0.02)
    with pytest.raises(TtsError) as info:
        synthesize("otra", ES)
    assert info.value.reason == "busy"
    gate.set()
    for t in threads:
        t.join(5)
    assert len(results) == engine.MAX_WAITING and all(isinstance(r, bytes) for r in results)
    assert engine._waiting == 0  # los huecos se liberan siempre


# --- motor real (solo si está instalado) -----------------------------------------------------


def _real_ready(voice_id: str) -> bool:
    spec = catalog.voice_by_id(voice_id)
    return engine.has_package() and spec is not None and engine.voice_installed(spec)


@pytest.mark.parametrize(
    ("voice", "text"), [(ES, "Hola, soy tu asistente."), (CA, "Bon dia, sóc l'assistent.")]
)
def test_real_piper_synthesizes_wav_offline(voice, text, monkeypatch):
    if not _real_ready(voice):
        pytest.skip("Piper o la voz no están instalados (setup --with-tts)")
    import socket

    def no_network(*_a, **_k):
        raise OSError("sin red")

    monkeypatch.setattr(socket, "getaddrinfo", no_network)
    monkeypatch.setattr(socket, "create_connection", no_network)
    data = synthesize(text, voice, 1.0)
    with wave.open(io.BytesIO(data)) as wav:
        assert wav.getnchannels() == 1 and wav.getsampwidth() == 2 and wav.getframerate() == 22050
        assert wav.getnframes() > 22050 * 0.5  # al menos medio segundo de audio
    fast = synthesize(text, voice, 1.25)
    with wave.open(io.BytesIO(fast)) as quick, wave.open(io.BytesIO(data)) as normal:
        assert quick.getnframes() < normal.getnframes()  # más rápido = más corto
