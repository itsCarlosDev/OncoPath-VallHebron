"""Adaptador fino: canal WebSocket local de transcripción progresiva. Sin lógica de Whisper.

Protocolo (docs/STT.md):
  cliente -> servidor  texto  {"type": "start", "language": "es" | "ca"}   (primer mensaje)
                       texto  {"type": "language", "language": ...} | {"type": "stop"}
                       binario  audio PCM int16 little-endian, mono, 16 kHz (trozos de <= 64 KiB)
  servidor -> cliente  texto  {"type": "status", "state": "preparing" | "ready" | "unavailable" |
                              "error", "reason"?, "detail"?, "recoverable"?}
                       texto  {"type": "partial" | "final", "seq", "text", "start_s", ...}

Seguridad: solo clientes de loopback y orígenes de la web local; una sola sesión a la vez; el
audio no se guarda ni sale del proceso.
"""

from __future__ import annotations

import asyncio
import contextlib
import ipaddress
import json
import logging
import os
import re

import numpy as np
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from hackcore.contracts import SttStatusResult
from hackcore.stt import (
    EngineError,
    SpeechEngine,
    StreamingTranscriber,
    acquire_engine,
    engine_status,
    release_engine,
)

log = logging.getLogger("hackcore.stt")
router = APIRouter()

ALLOWED_ORIGINS = frozenset(
    {
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    }
)
# Opt-in SOLO para desarrollo local con otro puerto de Vite (p. ej. dos sesiones a la vez): orígenes
# EXACTOS separados por comas en la variable de entorno de ESTE proceso (no se persiste ni cambia la
# política por defecto). Solo se aceptan `http://localhost|127.0.0.1|[::1]:<puerto>` sin ruta ni
# comodines; el resto se descarta. El cliente sigue teniendo que ser loopback.
EXTRA_ORIGINS_ENV = "HACK_STT_EXTRA_ORIGINS"
_LOOPBACK_ORIGIN = re.compile(r"^http://(?:localhost|127\.0\.0\.1|\[::1\]):(?:[1-9]\d{3,4})$")
LANGUAGES = {"es": "es", "ca": "ca"}
MAX_FRAME_BYTES = 64 * 1024
START_TIMEOUT_S = 10.0
MAX_CONSECUTIVE_ERRORS = 3

_session_active = asyncio.Lock()  # una sola sesión: protege CPU/memoria en un portátil


def _is_loopback(host: str | None) -> bool:
    try:
        return host is not None and ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _extra_origins() -> frozenset[str]:
    """Orígenes loopback adicionales pedidos explícitamente por entorno (vacío por defecto)."""
    entries = [i.strip() for i in os.environ.get(EXTRA_ORIGINS_ENV, "").split(",") if i.strip()]
    valid = {
        i for i in entries if _LOOPBACK_ORIGIN.fullmatch(i) and int(i.rsplit(":", 1)[1]) < 65536
    }
    for item in entries:
        if item not in valid:
            log.warning("origen STT adicional descartado (solo loopback con puerto): %r", item)
    return frozenset(valid)


def _allowed(ws: WebSocket) -> bool:
    origin = ws.headers.get("origin")
    # Sin cabecera Origin (cliente no navegador, p. ej. pruebas) solo se admite desde loopback.
    return _is_loopback(ws.client.host if ws.client else None) and (
        origin is None or origin in ALLOWED_ORIGINS or origin in _extra_origins()
    )


@router.get("/api/stt/status", response_model=SttStatusResult)
def stt_status() -> SttStatusResult:
    return engine_status()


async def _send(ws: WebSocket, **payload: object) -> None:
    await ws.send_text(json.dumps(payload, ensure_ascii=False))


@router.websocket("/api/stt/ws")
async def stt_ws(ws: WebSocket) -> None:
    if not _allowed(ws):
        await ws.close(code=1008)  # política: origen o cliente no permitido
        return
    await ws.accept()
    if _session_active.locked():
        await _send(
            ws, type="status", state="error", detail="Ya hay una sesión activa.", recoverable=True
        )
        await ws.close()
        return
    async with _session_active:
        await _serve(ws)


async def _serve(ws: WebSocket) -> None:
    try:
        first = json.loads(await asyncio.wait_for(ws.receive_text(), START_TIMEOUT_S))
        if first.get("type") != "start" or first.get("language", "es") not in LANGUAGES:
            raise ValueError("start inválido")
    except (TimeoutError, ValueError, WebSocketDisconnect, json.JSONDecodeError, AttributeError):
        with contextlib.suppress(RuntimeError):
            await ws.close(code=1002)
        return

    status = engine_status()
    if not status.available:
        await _send(
            ws, type="status", state="unavailable", reason=status.reason, detail=status.detail
        )
        await ws.close()
        return

    await _send(ws, type="status", state="preparing")
    try:
        engine = await asyncio.to_thread(acquire_engine)  # carga el modelo una sola vez
    except EngineError as exc:
        await _send(ws, type="status", state="unavailable", reason="missing-model", detail=str(exc))
        await ws.close()
        return
    except Exception as exc:  # noqa: BLE001 - error nativo al cargar: se informa sin tumbar el servidor
        log.exception("fallo al cargar el modelo")
        await _send(
            ws,
            type="status",
            state="error",
            detail=f"No se pudo cargar el modelo: {exc}",
            recoverable=False,
        )
        await ws.close()
        return

    try:
        await _stream(ws, engine, LANGUAGES[first.get("language", "es")])
    finally:
        release_engine()  # el modelo se libera tras un periodo ocioso (hackcore.stt.engine)


async def _stream(ws: WebSocket, engine: SpeechEngine, language: str | None) -> None:
    session = StreamingTranscriber(engine, language=language)
    wake = asyncio.Event()
    closing = asyncio.Event()

    async def worker() -> None:
        errors = 0
        while not closing.is_set():
            await wake.wait()
            wake.clear()
            while session.needs_poll() and not closing.is_set():
                try:
                    events = await asyncio.to_thread(session.poll)
                    errors = 0
                except EngineError as exc:
                    errors += 1
                    fatal = errors >= MAX_CONSECUTIVE_ERRORS
                    await _send(
                        ws, type="status", state="error", detail=str(exc), recoverable=not fatal
                    )
                    if fatal:
                        closing.set()
                        return
                    continue
                for event in events:
                    await _send(ws, type=event.kind, **event.to_dict())

    await _send(ws, type="status", state="ready")
    task = asyncio.create_task(worker())
    try:
        while True:
            message = await ws.receive()
            if message["type"] == "websocket.disconnect":
                break
            if (data := message.get("bytes")) is not None:
                if len(data) > MAX_FRAME_BYTES or len(data) % 2:
                    await ws.close(code=1009)
                    break
                session.feed(np.frombuffer(data, dtype="<i2"))
                wake.set()
            elif (text := message.get("text")) is not None:
                command = json.loads(text)
                if not isinstance(command, dict):
                    raise ValueError("mensaje no válido")  # [], 5, "x", null...
                if command.get("type") == "stop":
                    break
                wanted = command.get("language")
                if command.get("type") == "language" and isinstance(wanted, str):
                    if wanted in LANGUAGES:
                        session.language = LANGUAGES[wanted]
            if closing.is_set():
                break
        # Parada ordenada: cierra la frase en curso y envía su final antes de despedirse.
        closing.set()
        wake.set()
        await task
        with contextlib.suppress(RuntimeError, WebSocketDisconnect, EngineError):
            for event in await asyncio.to_thread(session.flush):
                await _send(ws, type=event.kind, **event.to_dict())
            await ws.close()
    except WebSocketDisconnect:
        pass
    except (
        ValueError
    ):  # JSON inválido o que no es un objeto: error de protocolo, sin traza en el servidor
        with contextlib.suppress(RuntimeError):
            await ws.close(code=1002)
    finally:
        closing.set()
        wake.set()
        if not task.done():
            task.cancel()
