"""Catálogo de voces de Piper y su caché de usuario. Solo biblioteca estándar y sin imports de
`hackcore`: `scripts/dev.py setup --with-tts` lo carga por ruta antes de que exista el entorno.

Los pesos NO se distribuyen con el repositorio: cada persona los descarga de forma explícita desde
Hugging Face, a una revisión inmutable y con el SHA-256 de abajo (ver `docs/TTS.md` y
`optional speech license review` para las licencias). Elegir una voz es una decisión de
licencia: añade aquí solo voces con licencia y atribución aclaradas.
"""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path

APP_DIR = "crowdflow"

# Revisión inmutable de `rhasspy/piper-voices` (2026-10-20). Los .onnx coinciden con el SHA-256
# verificado durante la evaluación local; los .json son pequeños y se verifican igual.
_REPO = (
    "https://huggingface.co/rhasspy/piper-voices/resolve/5041a7a49ae5b3a0f30e6837769eb03fdbb231bd"
)


@dataclass(frozen=True)
class VoiceFile:
    name: str
    url: str
    sha256: str
    size: int


@dataclass(frozen=True)
class VoiceSpec:
    id: str
    name: str
    lang: str  # es | ca
    license: str  # licencia del DATASET de la voz (la del motor es otra: GPL-3.0)
    attribution: str
    model: VoiceFile
    config: VoiceFile

    @property
    def files(self) -> tuple[VoiceFile, VoiceFile]:
        return (self.model, self.config)


def _voice(
    voice_id: str, path: str, name: str, lang: str, license_: str, attribution: str, sizes, hashes
) -> VoiceSpec:
    base = f"{_REPO}/{path}/{voice_id}"
    return VoiceSpec(
        id=voice_id,
        name=name,
        lang=lang,
        license=license_,
        attribution=attribution,
        model=VoiceFile(f"{voice_id}.onnx", f"{base}.onnx", hashes[0], sizes[0]),
        config=VoiceFile(f"{voice_id}.onnx.json", f"{base}.onnx.json", hashes[1], sizes[1]),
    )


VOICES: tuple[VoiceSpec, ...] = (
    _voice(
        "es_ES-davefx-medium",
        "es/es_ES/davefx/medium",
        "Dave (castellano)",
        "es",
        "CC0 1.0 (dataset); sin atribución obligatoria",
        "Voz Piper es_ES davefx (dataset CC0)",
        (63_201_294, 4_817),
        (
            "6658b03b1a6c316ee4c265a9896abc1393353c2d9e1bca7d66c2c442e222a917",
            "0e0dda87c732f6f38771ff274a6380d9252f327dca77aa2963d5fbdf9ec54842",
        ),
    ),
    _voice(
        "ca_ES-upc_ona-medium",
        "ca/ca_ES/upc_ona/medium",
        "Ona (català)",
        "ca",
        "CC BY-SA 3.0 ES (dataset UPC/FestCat): atribución y compartir igual",
        "Corpus UPC/FestCat TTS (UPC), collectivat.cat, CC BY-SA 3.0 ES",
        (63_201_294, 4_875),
        (
            "fdb652db8c11a4475527346cf3241cb064d1ba393cf370f3f2ec09a872d118fd",
            "7f76acc9c06f4eda9e6aef2997b75782d97855aab48d4b401eb956a6e655eddc",
        ),
    ),
)


def voice_by_id(voice_id: str) -> VoiceSpec | None:
    return next((v for v in VOICES if v.id == voice_id), None)


def cache_root() -> Path:
    """Caché de usuario por plataforma, nunca dentro del repo. `HACK_TTS_DIR` la sustituye."""
    custom = (os.environ.get("HACK_TTS_DIR") or "").strip()
    if custom:
        return Path(custom).expanduser()
    home = Path.home()
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or home / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = home / "Library" / "Caches"
    else:
        base = Path(os.environ.get("XDG_CACHE_HOME") or home / ".cache")
    return base / APP_DIR / "piper"
