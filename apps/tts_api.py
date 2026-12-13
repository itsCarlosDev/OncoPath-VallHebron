"""Adaptador fino: voz neuronal local (Piper). Sin lógica de síntesis (vive en `hackcore.tts`).

  GET  /api/tts/status  -> TtsStatusResult (¿hay motor y qué voces están instaladas?)
  POST /api/tts         -> audio/wav   {text: 1-500 caracteres, voice: id del catálogo, speed?}

Seguridad: solo clientes de loopback (además del control de `Host` de la app); cuerpo acotado; el
texto no se devuelve ni se registra; errores genéricos. Detalle en docs/TTS.md.
"""

from __future__ import annotations

import ipaddress
from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictFloat, StrictInt

from hackcore.tts import MAX_CHARS, TtsError, synthesize, tts_status

router = APIRouter()

_STATUS = {
    "missing-package": 503,
    "missing-voice": 503,
    "bad-voice": 422,
    "bad-text": 422,
    "busy": 429,
    "engine-failed": 500,
}
_MESSAGES = {
    "missing-package": "La voz neuronal local no está instalada.",
    "missing-voice": "La voz neuronal elegida no está instalada.",
    "bad-voice": "Voz desconocida.",
    "bad-text": f"El texto debe tener entre 1 y {MAX_CHARS} caracteres.",
    "busy": "El motor de voz está ocupado; vuelve a intentarlo.",
    "engine-failed": "La síntesis de voz falló.",
}


class TtsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1, max_length=MAX_CHARS)
    voice: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    speed: StrictFloat | StrictInt = Field(default=1, ge=0.75, le=1.25)


def _is_loopback(host: str | None) -> bool:
    try:
        return host is not None and ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _local_only(request: Request) -> None:
    if not _is_loopback(request.client.host if request.client else None):
        raise HTTPException(status_code=403, detail="La voz local solo acepta clientes locales.")


@router.get("/api/tts/status")
def status(request: Request) -> dict[str, Any]:
    _local_only(request)
    return tts_status().to_dict()


@router.post("/api/tts")
def speak(body: TtsRequest, request: Request) -> Response:
    _local_only(request)
    try:
        audio = synthesize(body.text, body.voice, float(body.speed))
    except TtsError as exc:
        raise HTTPException(
            status_code=_STATUS[exc.reason],
            detail={"reason": exc.reason, "message": _MESSAGES[exc.reason]},
        ) from exc
    return Response(content=audio, media_type="audio/wav", headers={"Cache-Control": "no-store"})
