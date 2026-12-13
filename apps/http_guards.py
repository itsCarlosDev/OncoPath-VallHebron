"""Protecciones HTTP del adaptador FastAPI para el asistente (T-021). Sin lógica de negocio.

- `BodyLimitMiddleware`: corta cuerpos demasiado grandes ANTES de leerlos enteros (la pregunta
  admite 2000 caracteres).
- `assistant_validation_handler`: los 422 del asistente NO devuelven de vuelta lo recibido
  (pydantic incluye `input`).
- `LOCAL_HOSTS`: `Host` aceptados. El servidor es solo loopback; validar el `Host` impide que una
  página web ajena lo lea tras un DNS rebinding (CORS no protege ese caso).
"""

from __future__ import annotations

import os

from fastapi import Request
from fastapi.exception_handlers import http_exception_handler, request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

# 2000 caracteres de 4 bytes (UTF-8) + sobrecarga JSON < 9 KB; 32 KB deja margen sin permitir
# cuerpos enormes.
MAX_ASSISTANT_BODY_BYTES = 32 * 1024
ASSISTANT_PREFIX = "/api/assistant"
DATASETS_PREFIX = "/api/datasets"
MAX_DATASETS_BODY_BYTES = 16 * 1024  # búsqueda ≤ 200 caracteres y ≤ 8 filtros
ANOMALY_PREFIX = "/api/admin/clinical-anomalies"
MAX_ANOMALY_BODY_BYTES = 16 * 1024
TTS_PREFIX = "/api/tts"
MAX_TTS_BODY_BYTES = 8 * 1024  # 500 caracteres de 4 bytes + sobrecarga JSON < 3 KB
LOCAL_HOSTS = [
    "localhost",
    "127.0.0.1",
    "testserver",
]  # `testserver`: el cliente de pruebas de Starlette

TOO_LARGE = {"detail": "La petición es demasiado grande."}
INVALID = {
    "detail": (
        "Petición no válida: se espera un JSON {question: 1-2000 caracteres, lang?: es|ca|en}."
    )
}
INVALID_ANOMALY = {"detail": "Petición no válida."}
ANOMALY_DISABLED = {"detail": "Recurso no disponible."}
INVALID_TTS = {"detail": "Petición no válida: se espera {text: 1-500 caracteres, voice, speed?}."}
INVALID_DATASETS = {
    "detail": "Petición no válida: revisa dataset, página, orden, búsqueda y filtros."
}


def anomaly_demo_enabled() -> bool:
    return os.environ.get("ANOMALY_DEMO_MODE") == "1"


class AnomalyDemoMiddleware:
    """Comprueba el modo antes de leer o validar el cuerpo."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            path = scope["path"].rstrip("/")
            if (
                (path == ANOMALY_PREFIX or path.startswith(ANOMALY_PREFIX + "/"))
                and path != ANOMALY_PREFIX + "/status"
                and not anomaly_demo_enabled()
            ):
                await JSONResponse(ANOMALY_DISABLED, status_code=404)(scope, receive, send)
                return
        await self.app(scope, receive, send)


class BodyLimitMiddleware:
    """ASGI puro: rechaza con 413 por `Content-Length` y también si el cuerpo en streaming supera
    el límite."""

    def __init__(
        self, app, max_bytes: int = MAX_ASSISTANT_BODY_BYTES, prefix: str = ASSISTANT_PREFIX
    ):
        self.app, self.max_bytes, self.prefix = app, max_bytes, prefix

    async def __call__(self, scope, receive, send):
        guarded = (
            scope["type"] == "http"
            and scope["path"].startswith(self.prefix)
            and scope["method"] in ("POST", "PUT", "PATCH")
        )
        if not guarded:
            await self.app(scope, receive, send)
            return
        length = dict(scope["headers"]).get(b"content-length", b"")
        if length.isdigit() and int(length) > self.max_bytes:
            await JSONResponse(TOO_LARGE, status_code=413)(scope, receive, send)
            return
        seen = 0
        responded = False  # ya se envió una respuesta (la nuestra o la de la app)

        async def limited_receive():
            nonlocal seen, responded
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > self.max_bytes:
                    if not responded:
                        responded = True
                        await JSONResponse(TOO_LARGE, status_code=413)(scope, receive, send)
                    return {"type": "http.disconnect"}  # la app deja de leer el cuerpo
            return message

        async def tracking_send(message):
            nonlocal responded
            if message["type"] == "http.response.start":
                if responded:
                    return  # ya respondimos 413: se descarta cualquier otra respuesta de la app
                responded = True
            elif responded and message["type"] == "http.response.body" and seen > self.max_bytes:
                return
            await send(message)

        await self.app(scope, limited_receive, tracking_send)


async def assistant_validation_handler(request: Request, exc: RequestValidationError):
    """422 genérico para el asistente (sin `input`); el resto de rutas conserva el comportamiento
    por defecto."""
    if request.url.path.startswith(ANOMALY_PREFIX):
        return JSONResponse(INVALID_ANOMALY, status_code=422)
    if request.url.path.startswith(ASSISTANT_PREFIX):
        return JSONResponse(INVALID, status_code=422)
    if request.url.path.startswith(TTS_PREFIX):
        return JSONResponse(INVALID_TTS, status_code=422)  # sin eco del texto
    if request.url.path.startswith(DATASETS_PREFIX):
        return JSONResponse(INVALID_DATASETS, status_code=422)  # sin eco de lo que envió el cliente
    return await request_validation_exception_handler(request, exc)


async def anomaly_http_exception_handler(request: Request, exc: HTTPException):
    if exc.status_code == 400 and request.url.path.startswith(ANOMALY_PREFIX + "/"):
        # FastAPI usa 400 si el cuerpo JSON ni siquiera se puede decodificar.
        return JSONResponse(INVALID_ANOMALY, status_code=422)
    return await http_exception_handler(request, exc)
