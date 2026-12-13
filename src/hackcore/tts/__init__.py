"""Voz neuronal local opcional (Piper).

El núcleo no depende de FastAPI ni de ningún proveedor remoto. Nada se importa ni se descarga hasta
que alguien lo pide: sin el paquete o sin voces, `tts_status()` lo explica y la aplicación sigue
con Web Speech.
"""

from hackcore.tts.engine import (
    MAX_CHARS,
    TtsError,
    synthesize,
    tts_status,
    unload_voices,
)

__all__ = ["MAX_CHARS", "TtsError", "synthesize", "tts_status", "unload_voices"]
