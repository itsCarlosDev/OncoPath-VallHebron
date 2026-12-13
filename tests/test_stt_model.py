"""Descarga, verificación y reutilización del modelo Whisper (servidor local; sin red real)."""

from __future__ import annotations

import hashlib
import json
import os
import re
import threading
import types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from hackcore.stt import model_store as ms

PAYLOAD = bytes(range(256)) * (3 * 4096 + 7)  # ~3 MiB, varios trozos de descarga


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # silencio
        pass

    def do_GET(self):
        srv = self.server
        srv.requests.append(self.headers.get("Range"))
        start, status = 0, 200
        rng = self.headers.get("Range")
        if rng and srv.honor_range:
            start, status = int(rng.split("=")[1].split("-")[0]), 206
        body = srv.payload[start:]
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if srv.cut_after is not None:  # corte a mitad: anuncia el total pero cierra antes
            self.wfile.write(body[: srv.cut_after])
            self.wfile.flush()
            self.close_connection = True
            return
        self.wfile.write(body)


@pytest.fixture
def server():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    srv.requests, srv.payload, srv.honor_range, srv.cut_after = [], PAYLOAD, True, None
    thread = threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
    thread.start()
    yield srv
    srv.shutdown()
    srv.server_close()


def spec_for(server, payload: bytes = PAYLOAD, sha: str | None = None) -> ms.ModelSpec:
    return ms.ModelSpec(
        name="ggml-test.bin",
        url=f"http://127.0.0.1:{server.server_port}/model.bin",
        sha256=sha or hashlib.sha256(payload).hexdigest(),
        size=len(payload),
    )


def ensure(spec, root, lines=None):
    return ms.ensure_model(spec, root, out=(lines.append if lines is not None else lambda _: None))


def test_download_verifies_and_leaves_only_model_and_marker(server, tmp_path):
    spec, lines = spec_for(server), []
    path = ensure(spec, tmp_path, lines)
    assert path.read_bytes() == PAYLOAD
    assert sorted(p.name for p in tmp_path.iterdir()) == [
        "ggml-test.bin",
        "ggml-test.bin.verified.json",
    ]
    assert ms.is_verified(spec, tmp_path)
    assert any("MiB" in line and "%" in line for line in lines)  # tamaño y progreso visibles
    assert (
        json.loads((tmp_path / "ggml-test.bin.verified.json").read_text())["sha256"] == spec.sha256
    )


def test_second_run_reuses_the_verified_model_without_network(server, tmp_path):
    spec = spec_for(server)
    ensure(spec, tmp_path)
    before = len(server.requests)
    server.shutdown()  # sin servidor: cualquier intento de red fallaría
    lines = []
    assert ensure(spec, tmp_path, lines) == ms.model_file(spec, tmp_path)
    assert len(server.requests) == before
    assert any("no se descarga" in line for line in lines)


def test_wrong_checksum_never_leaves_a_valid_model(server, tmp_path):
    spec = spec_for(server, sha="0" * 64)
    with pytest.raises(ms.ModelError, match="SHA-256 incorrecto"):
        ensure(spec, tmp_path)
    assert not ms.model_file(spec, tmp_path).exists()
    assert not ms.is_verified(spec, tmp_path)
    assert list(tmp_path.iterdir()) == []  # ni .part ni marcador


def test_interrupted_download_is_not_valid_and_resumes_with_range(server, tmp_path):
    spec = spec_for(server)
    server.cut_after = 1_500_000
    with pytest.raises(ms.ModelError, match="(interrumpi|incompleta)"):
        ensure(spec, tmp_path)
    assert not ms.model_file(spec, tmp_path).exists()
    assert not ms.is_verified(spec, tmp_path)
    part = tmp_path / "ggml-test.bin.part"
    assert 0 < part.stat().st_size < spec.size

    server.cut_after = None
    server.requests.clear()
    ensure(spec, tmp_path)
    assert server.requests == [
        f"bytes={part.stat().st_size if part.exists() else 0}-"
    ] or server.requests[0].startswith("bytes=")
    assert ms.model_file(spec, tmp_path).read_bytes() == PAYLOAD
    assert ms.is_verified(spec, tmp_path)
    assert not part.exists()


def test_server_ignoring_range_restarts_cleanly(server, tmp_path):
    spec = spec_for(server)
    (tmp_path / "ggml-test.bin.part").write_bytes(b"basura que no es un prefijo")
    server.honor_range = False
    ensure(spec, tmp_path)
    assert ms.model_file(spec, tmp_path).read_bytes() == PAYLOAD


def test_corrupt_partial_is_caught_by_the_hash(server, tmp_path):
    spec = spec_for(server)
    (tmp_path / "ggml-test.bin.part").write_bytes(
        b"\x00" * 1000
    )  # prefijo incorrecto, Range lo respeta
    with pytest.raises(ms.ModelError, match="SHA-256 incorrecto"):
        ensure(spec, tmp_path)
    assert not ms.model_file(spec, tmp_path).exists()
    ensure(spec, tmp_path)  # el .part corrupto se descartó: el siguiente intento va bien
    assert ms.is_verified(spec, tmp_path)


def test_network_failure_is_actionable_and_leaves_nothing(tmp_path):
    spec = ms.ModelSpec("ggml-test.bin", "http://127.0.0.1:9/model.bin", "0" * 64, 100)
    with pytest.raises(ms.ModelError, match="No se pudo conectar"):
        ensure(spec, tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_existing_file_with_correct_hash_is_adopted_without_download(server, tmp_path):
    spec = spec_for(server)
    (tmp_path / "ggml-test.bin").write_bytes(PAYLOAD)
    ensure(spec, tmp_path)
    assert server.requests == []
    assert ms.is_verified(spec, tmp_path)


def test_existing_corrupt_file_is_replaced(server, tmp_path):
    spec = spec_for(server)
    (tmp_path / "ggml-test.bin").write_bytes(b"corrupto")
    ensure(spec, tmp_path)
    assert ms.model_file(spec, tmp_path).read_bytes() == PAYLOAD


def test_marker_goes_stale_when_the_file_changes(server, tmp_path):
    spec = spec_for(server)
    path = ensure(spec, tmp_path)
    before = path.stat().st_mtime_ns
    path.write_bytes(PAYLOAD[:-1] + b"X")  # mismo tamaño y otro contenido
    # El mtime debe ser distinto SIEMPRE: con la resolución del sistema de ficheros dos escrituras
    # seguidas pueden compartirlo y el test fallaba de forma intermitente (T-021).
    os.utime(path, ns=(before + 2_000_000_000, before + 2_000_000_000))
    assert not ms.is_verified(spec, tmp_path)


def test_not_enough_disk_fails_before_touching_the_network(server, tmp_path, monkeypatch):
    spec = spec_for(server)
    monkeypatch.setattr(ms.shutil, "disk_usage", lambda _: types.SimpleNamespace(free=1000))
    with pytest.raises(ms.ModelError, match="Espacio insuficiente"):
        ensure(spec, tmp_path)
    assert server.requests == []


@pytest.mark.parametrize(
    ("platform", "env", "expected"),
    [
        ("darwin", {}, ("Library", "Caches", "crowdflow", "whisper")),
        (
            "win32",
            {"LOCALAPPDATA": "{home}/AppData/Local"},
            ("AppData", "Local", "crowdflow", "whisper"),
        ),
        ("linux", {"XDG_CACHE_HOME": "{home}/xdg"}, ("xdg", "crowdflow", "whisper")),
        ("linux", {}, (".cache", "crowdflow", "whisper")),
    ],
)
def test_cache_is_per_user_per_platform_and_outside_the_repo(
    platform, env, expected, tmp_path, monkeypatch
):
    for key in ("LOCALAPPDATA", "XDG_CACHE_HOME"):
        monkeypatch.delenv(key, raising=False)
    for key, value in env.items():
        monkeypatch.setenv(key, value.format(home=tmp_path))
    monkeypatch.setattr(ms.Path, "home", classmethod(lambda cls: tmp_path))
    monkeypatch.setattr(ms, "sys", types.SimpleNamespace(platform=platform))
    root = ms.cache_root()
    assert root == tmp_path.joinpath(*expected)
    repo = Path(__file__).resolve().parents[1]
    assert repo not in root.parents and root != repo


def test_resolve_model_prefers_a_custom_path_then_the_verified_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(ms, "cache_root", lambda: tmp_path)
    assert ms.resolve_model({}) == (None, "cache")  # nada instalado
    path, origin = ms.resolve_model({"HACK_WHISPER_MODEL": "~/mi/modelo.bin"})
    assert origin == "custom" and path == Path("~/mi/modelo.bin").expanduser()
    monkeypatch.setattr(ms, "is_verified", lambda *a, **k: True)
    assert ms.resolve_model({}) == (tmp_path / ms.SMALL.name, "cache")
    assert ms.resolve_model({"HACK_WHISPER_MODEL": "  "})[1] == "cache"  # vacío = no definido


def test_pinned_model_spec_is_immutable_and_hash_checked():
    assert re.fullmatch(r"[0-9a-f]{64}", ms.SMALL.sha256)
    assert ms.SMALL.sha256 == "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b"
    assert re.search(r"/resolve/[0-9a-f]{40}/ggml-small\.bin$", ms.SMALL.url)  # commit, no `main`
    assert ms.SMALL.url.startswith("https://huggingface.co/ggerganov/whisper.cpp/")


def test_gitignore_blocks_weights_and_partial_downloads():
    text = (Path(__file__).resolve().parents[1] / ".gitignore").read_text(encoding="utf-8")
    for pattern in ("*.bin", "*.part", "*.verified.json"):
        assert pattern in text.split()
