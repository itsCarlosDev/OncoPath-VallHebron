"""Filtros de texto para descartar alucinaciones típicas de Whisper y repeticiones.

Funciones puras.
"""

from __future__ import annotations

import re
import unicodedata
import zlib

# Frases que Whisper genera sobre silencio o ruido (artefactos de sus datos de entrenamiento).
# Comparación normalizada.
_ARTIFACTS = frozenset(
    {
        "gracias por ver el video",
        "gracias por ver",
        "gracies per veure el video",
        "subtitulos realizados por la comunidad de amara org",
        "subtitulos por la comunidad de amara org",
        "subtitols realitzats per la comunitat d amara org",
        "suscribete",
        "suscribete al canal",
        "musica",
        "aplausos",
        "thank you for watching",
        "thanks for watching",
        "you",
    }
)


def normalize(text: str) -> str:
    """Minúsculas, sin tildes ni signos: para comparar y deduplicar."""
    decomposed = unicodedata.normalize("NFKD", text.lower())
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", stripped)).strip()


def clean_text(text: str, *, prompt: str = "") -> str:
    """Devuelve el texto limpio, o cadena vacía si es una alucinación, un bucle o el propio
    prompt."""
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"^[-–—\s]+", "", text)
    norm = normalize(text)
    if not norm:  # solo signos, corchetes de sonido, etc.
        return ""
    if re.fullmatch(r"[\[\(].*[\]\)]", text):  # [Música], (aplausos)…
        return ""
    if norm in _ARTIFACTS:
        return ""
    if prompt and norm == normalize(prompt):  # el modelo repite el contexto en lugar de transcribir
        return ""
    if (
        len(text) > 40
        and len(zlib.compress(text.encode("utf-8"))) / len(text.encode("utf-8")) < 0.3
    ):
        return ""  # bucle de repetición («y y y y y…»)
    words = norm.split()
    if len(words) >= 6 and len(set(words)) <= 2:
        return ""
    return text
