"""Transcripción local opcional (Whisper).

El núcleo no depende de FastAPI ni de ningún proveedor remoto.
"""

from hackcore.stt.engine import (
    EngineError,
    acquire_engine,
    engine_status,
    release_engine,
)
from hackcore.stt.session import (
    SpeechEngine,
    StreamConfig,
    StreamingTranscriber,
    TranscriptEvent,
)

__all__ = [
    "EngineError",
    "SpeechEngine",
    "StreamConfig",
    "StreamingTranscriber",
    "TranscriptEvent",
    "acquire_engine",
    "engine_status",
    "release_engine",
]
