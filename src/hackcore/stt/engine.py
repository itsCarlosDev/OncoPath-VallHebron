"""Motor whisper.cpp (vía `pywhispercpp`, extra opcional `stt`) y su ciclo de vida.

Nada se importa ni se descarga hasta que alguien lo pide: si falta el paquete o el modelo,
`engine_status()` lo explica y el resto de la aplicación sigue funcionando.

El modelo se busca así (ver `model_store`): `HACK_WHISPER_MODEL` si está definida (ruta a un ggml,
sin verificar) o, si no, el `ggml-small.bin` verificado de la caché de usuario que instala
`scripts/dev.py setup --profile web --with-stt`. Este módulo nunca descarga nada.

Variables (ver .env.example):
  HACK_WHISPER_MODEL    Ruta a un modelo ggml propio (opcional).
  HACK_WHISPER_THREADS  Hilos de CPU (opcional; vacío = valor por defecto de whisper.cpp).
  HACK_WHISPER_GPU      `0` fuerza CPU (diagnóstico). Por defecto se usa el backend de GPU si el
                        paquete lo incluye (Metal en el wheel de macOS ARM64).

Comprobado contra pywhispercpp 1.5.1: `Model(ruta_a_archivo, ...)` carga sin red solo si la ruta es
un archivo existente (si no, el paquete intentaría descargar un modelo por su cuenta); `transcribe`
acepta un array float32 mono a 16 kHz.
"""

from __future__ import annotations

import importlib.util
import os
import threading
from pathlib import Path

import numpy as np

from hackcore.config import REPO_ROOT, load_dotenv
from hackcore.contracts import SttStatusResult
from hackcore.stt import model_store

IDLE_UNLOAD_S = 45.0  # el modelo se libera si nadie lo usa durante este tiempo


class EngineError(RuntimeError):
    """El motor falló en una decodificación (recuperable: la sesión puede continuar)."""


def model_path() -> Path | None:
    load_dotenv()
    path, _ = model_store.resolve_model()
    if path is not None and not path.is_absolute():
        path = REPO_ROOT / path
    return path


SETUP_HINT = "uv run --locked python scripts/dev.py setup --profile web --with-stt"


def engine_status() -> SttStatusResult:
    """Comprobación barata (no carga el modelo): ¿se puede arrancar la transcripción local?"""
    if importlib.util.find_spec("pywhispercpp") is None:
        return SttStatusResult(
            False, "missing-package", "whisper.cpp", None,
            f"Falta el paquete pywhispercpp. Instálalo con: {SETUP_HINT} (ver docs/STT.md).",
        )  # fmt: skip
    path = model_path()
    if path is None or not path.is_file():
        return SttStatusResult(
            False, "missing-model", "whisper.cpp", path.name if path else model_store.SMALL.name,
            "Falta el modelo verificado. Descárgalo con: "
            f"{SETUP_HINT} (o define HACK_WHISPER_MODEL; ver docs/STT.md).",
        )  # fmt: skip
    return SttStatusResult(True, "ok", "whisper.cpp", path.name, "Motor local disponible.")


class WhisperCppEngine:
    name = "whisper.cpp"

    def __init__(self, path: Path, threads: int | None = None, use_gpu: bool = True) -> None:
        if not path.is_file():
            # pywhispercpp descargaría por su cuenta un modelo que no encuentra: aquí nunca.
            raise EngineError(f"No existe el modelo: {path.name}")
        from pywhispercpp.model import Model  # import diferido: extra opcional

        kwargs: dict[str, object] = {
            "print_realtime": False,
            "print_progress": False,
            "redirect_whispercpp_logs_to": None,  # silencia los logs nativos
            "context_params": {"use_gpu": use_gpu},
        }
        if threads:
            kwargs["n_threads"] = threads
        try:
            self._model = Model(str(path), **kwargs)
        except Exception as exc:  # noqa: BLE001 - error nativo: se informa sin tumbar el servidor
            raise EngineError(f"No se pudo cargar el modelo: {exc}") from exc
        self._lock = threading.Lock()  # el contexto de whisper.cpp no es reentrante

    def transcribe(self, audio: np.ndarray, *, language: str | None, prompt: str | None) -> str:
        # "" = detección automática (con "auto", whisper.cpp avisa «unknown language»).
        params: dict[str, object] = {"language": language or ""}
        if prompt:
            params["initial_prompt"] = prompt
        try:
            with self._lock:
                segments = self._model.transcribe(
                    np.ascontiguousarray(audio, dtype=np.float32), **params
                )
        except Exception as exc:  # noqa: BLE001 - el motor nativo puede lanzar cualquier cosa
            raise EngineError(f"whisper.cpp falló: {exc}") from exc
        return " ".join(s.text.strip() for s in segments).strip()


# -- ciclo de vida: una sola instancia compartida, cargada bajo demanda y liberada al quedar
# ociosa ------------
_state_lock = threading.Lock()
_engine: WhisperCppEngine | None = None
_users = 0
_unload_timer: threading.Timer | None = None


def acquire_engine() -> WhisperCppEngine:
    """Carga el modelo una sola vez (bloquea mientras carga: llamar desde un hilo). Pareja de
    `release_engine`."""
    global _engine, _users, _unload_timer
    with _state_lock:
        if _unload_timer:
            _unload_timer.cancel()
            _unload_timer = None
        if _engine is None:
            status = engine_status()
            if not status.available:
                raise EngineError(status.detail)
            path = model_path()
            assert path is not None
            threads = os.environ.get("HACK_WHISPER_THREADS", "").strip()
            gpu = os.environ.get("HACK_WHISPER_GPU", "").strip() != "0"
            _engine = WhisperCppEngine(path, int(threads) if threads.isdigit() else None, gpu)
        _users += 1
        return _engine


def release_engine() -> None:
    global _users, _unload_timer
    with _state_lock:
        _users = max(0, _users - 1)
        if _users == 0 and _engine is not None:
            _unload_timer = threading.Timer(IDLE_UNLOAD_S, _unload_if_idle)
            _unload_timer.daemon = True
            _unload_timer.start()


def _unload_if_idle() -> None:
    global _engine
    with _state_lock:
        if _users == 0:
            _engine = None  # libera el modelo (la memoria vuelve al sistema al recolectar)
