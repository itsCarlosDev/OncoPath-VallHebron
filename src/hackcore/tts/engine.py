"""Motor Piper (extra opcional `tts`) y su ciclo de vida. Nunca descarga nada.

Las voces se buscan en la caché de usuario que rellena `scripts/dev.py setup --profile web
--with-tts` (`voices.cache_root()`, verificadas con SHA-256). Sin el paquete `piper-tts` o sin
ninguna voz instalada, `tts_status()` lo explica y `synthesize()` falla con un `TtsError`
recuperable: la interfaz sigue con Web Speech.

Seguridad: el texto no se registra ni se devuelve en errores; la longitud está acotada; solo se
aceptan ids del catálogo (nunca rutas); como mucho una síntesis a la vez (espeak no es reentrante) y
una cola corta, para que un portátil no se sature.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import re
import threading
import wave
from typing import Literal

from hackcore.contracts import TtsStatusResult, TtsVoice
from hackcore.stt.model_store import ModelSpec, is_verified
from hackcore.tts import voices as catalog

MAX_CHARS = 500  # igual que `tts_text` del asistente
SPEED_MIN, SPEED_MAX = 0.75, 1.25
IDLE_UNLOAD_S = 120.0  # las voces cargadas se liberan tras este tiempo sin uso
MAX_WAITING = 3  # peticiones esperando turno; la siguiente recibe «ocupado»
SETUP_HINT = "uv run --locked python scripts/dev.py setup --profile web --with-tts"

Reason = Literal[
    "missing-package", "missing-voice", "bad-voice", "bad-text", "busy", "engine-failed"
]
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


class TtsError(RuntimeError):
    """Fallo recuperable de la síntesis. `reason` es estable; el mensaje no incluye el texto."""

    def __init__(self, reason: Reason, message: str) -> None:
        super().__init__(message)
        self.reason = reason


def _spec(file: catalog.VoiceFile) -> ModelSpec:
    return ModelSpec(file.name, file.url, file.sha256, file.size)


def voice_installed(voice: catalog.VoiceSpec) -> bool:
    """Comprobación barata (marcador de verificación, sin hash ni red) de ambos archivos."""
    root = catalog.cache_root()
    return all(is_verified(_spec(f), root) for f in voice.files)


def has_package() -> bool:
    return importlib.util.find_spec("piper") is not None


def tts_status() -> TtsStatusResult:
    """¿Se puede hablar con Piper? No carga ningún modelo."""
    voices = [
        TtsVoice(v.id, v.name, v.lang, voice_installed(v), v.license, v.attribution)  # type: ignore[arg-type]
        for v in catalog.VOICES
    ]
    if not has_package():
        return TtsStatusResult(
            False, "missing-package", "piper", voices,
            f"Falta el paquete piper-tts. Instálalo con: {SETUP_HINT} (ver docs/TTS.md).",
        )  # fmt: skip
    if not any(v.installed for v in voices):
        return TtsStatusResult(
            False, "missing-voice", "piper", voices,
            f"No hay voces verificadas. Descárgalas con: {SETUP_HINT} (ver docs/TTS.md).",
        )  # fmt: skip
    return TtsStatusResult(True, "ok", "piper", voices, "Voz neuronal local disponible.")


# -- ciclo de vida: voces cargadas bajo demanda y liberadas al quedar ociosas ----------------------
_lock = threading.Lock()  # protege el diccionario y serializa las síntesis
_loaded: dict[str, object] = {}
_waiting = 0
_slots = threading.Lock()  # protege `_waiting`
_timer: threading.Timer | None = None


def unload_voices() -> None:
    global _timer
    with _lock:
        _loaded.clear()
        if _timer:
            _timer.cancel()
            _timer = None


def _arm_unload() -> None:
    global _timer
    if _timer:
        _timer.cancel()
    _timer = threading.Timer(IDLE_UNLOAD_S, unload_voices)
    _timer.daemon = True
    _timer.start()


def _load(voice: catalog.VoiceSpec):
    """Carga una voz verificada (con `_lock` tomado). Los archivos se leen solo de la caché."""
    cached = _loaded.get(voice.id)
    if cached is not None:
        return cached
    if not has_package():
        raise TtsError("missing-package", "Falta el paquete piper-tts.")
    if not voice_installed(voice):
        raise TtsError("missing-voice", "La voz no está instalada o no está verificada.")
    from piper import PiperVoice  # import diferido: extra opcional

    try:
        loaded = PiperVoice.load(str(catalog.cache_root() / voice.model.name))
    except Exception as exc:  # noqa: BLE001 - error nativo (onnxruntime/espeak)
        raise TtsError("engine-failed", "No se pudo cargar la voz.") from exc
    _loaded[voice.id] = loaded
    return loaded


def clean_text(text: str) -> str:
    return re.sub(r"\s+", " ", _CONTROL.sub(" ", text)).strip()


@contextlib.contextmanager
def _slot():
    """Cola corta: como mucho `MAX_WAITING` peticiones (una sintetizando y el resto esperando)."""
    global _waiting
    with _slots:
        if _waiting >= MAX_WAITING:
            raise TtsError("busy", "Hay demasiadas peticiones de voz en curso.")
        _waiting += 1
    try:
        yield
    finally:
        with _slots:
            _waiting -= 1


def synthesize(text: str, voice_id: str, speed: float = 1.0) -> bytes:
    """WAV (PCM 16 bit mono) con `text` en la voz `voice_id`. `speed` 0,75-1,25 (1 = normal)."""
    voice = catalog.voice_by_id(voice_id)
    if voice is None:
        raise TtsError("bad-voice", "Voz desconocida.")
    cleaned = clean_text(text)
    if not cleaned or len(cleaned) > MAX_CHARS:
        raise TtsError("bad-text", f"El texto debe tener entre 1 y {MAX_CHARS} caracteres.")
    if speed != speed:  # NaN
        speed = 1.0
    speed = min(SPEED_MAX, max(SPEED_MIN, speed))

    with _slot(), _lock:
        engine = _load(voice)
        from piper import SynthesisConfig

        buffer = io.BytesIO()
        try:
            with wave.open(buffer, "wb") as wav:
                engine.synthesize_wav(  # type: ignore[attr-defined]
                    cleaned, wav, syn_config=SynthesisConfig(length_scale=1.0 / speed)
                )
        except Exception as exc:  # noqa: BLE001 - error nativo; sin eco del texto
            raise TtsError("engine-failed", "La síntesis falló.") from exc
        _arm_unload()
    data = buffer.getvalue()
    if len(data) <= 44:  # solo cabecera WAV: no se generó audio
        raise TtsError("bad-text", "El texto no produjo audio.")
    return data
