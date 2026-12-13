"""Configuración del asistente por entorno (nombres en .env.example). Sin secretos en el código.

AI_PROVIDER          "disabled" (por defecto), "gemini" o "anthropic".
AI_MODEL             Modelo de Gemini (por defecto gemini-3.5-flash-lite).
GEMINI_API_KEY       Solo en el backend. Nunca VITE_*.
ANTHROPIC_API_KEY    Solo en el backend. Nunca VITE_*.
AI_SEND_RESULTS      Reservada: en esta versión NUNCA se envían resultados ni filas al proveedor.
AI_MAX_REMOTE_CALLS  Configuración histórica. Nodi usa una llamada por ejemplo autorizado.
AI_TIMEOUT_S         Presupuesto de tiempo TOTAL de la petición remota, compartido por sus
                     reintentos (1-30 s, por defecto 8). Agotado, la respuesta es un aviso (sin
                     otro proveedor).
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field

from hackcore.ai.provider import AssistantProvider
from hackcore.config import load_dotenv

DEFAULT_MODEL = "gemini-3.5-flash-lite"
MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_TRUE = {"1", "true", "yes", "on"}


def _int_env(name: str, default: int, low: int, high: int) -> int:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        return default
    return min(max(value, low), high)


@dataclass(frozen=True)
class AssistantConfig:
    provider: str
    model: str
    api_key: str | None = field(repr=False)  # nunca en repr/logs/tracebacks
    send_results_requested: bool
    max_remote_calls: int
    timeout_s: int
    notice: str | None

    @classmethod
    def from_env(cls) -> AssistantConfig:
        load_dotenv()
        notes: list[str] = []
        provider = (os.environ.get("AI_PROVIDER") or "disabled").strip().lower()
        if provider not in ("disabled", "gemini", "anthropic"):
            notes.append("Proveedor de Nodi no habilitado; se usa el enrutado local.")
            provider = "disabled"
        from hackcore.ai.anthropic import SONNET_MODEL

        model = SONNET_MODEL
        if provider == "gemini":
            requested_model = (os.environ.get("AI_MODEL") or "").strip()
            model = requested_model if MODEL_RE.fullmatch(requested_model) else DEFAULT_MODEL
        key = (
            (os.environ.get("ANTHROPIC_API_KEY") or "").strip() or None
            if (provider == "anthropic")
            else None
        )
        if provider == "gemini":
            key = (os.environ.get("GEMINI_API_KEY") or "").strip() or None
            if not key:
                notes.append("Falta GEMINI_API_KEY; se usa el enrutado local.")
        requested = (os.environ.get("AI_SEND_RESULTS") or "").strip().lower() in _TRUE
        if requested:
            notes.append(
                "AI_SEND_RESULTS=true aún no está soportado: no se envían resultados al proveedor."
            )
        if provider == "anthropic" and not key:
            notes.append("Falta ANTHROPIC_API_KEY; se usa el enrutado local.")
        return cls(
            provider=provider,
            model=model,
            api_key=key,
            send_results_requested=requested,
            max_remote_calls=_int_env("AI_MAX_REMOTE_CALLS", 1, 1, 3),
            timeout_s=_int_env("AI_TIMEOUT_S", 8, 1, 30),
            notice=" ".join(notes) or None,
        )

    @property
    def remote_enabled(self) -> bool:
        return self.provider in {"anthropic", "gemini"} and self.api_key is not None


def build_provider(config: AssistantConfig) -> AssistantProvider | None:
    """Proveedor remoto si está configurado y es usable; si no, None (enrutado local)."""
    if not config.remote_enabled or config.api_key is None:
        return None
    if config.provider == "gemini":
        from hackcore.ai.gemini import GeminiProvider

        return GeminiProvider(config.api_key, config.model, timeout_s=config.timeout_s, max_calls=1)
    from hackcore.ai.anthropic import AnthropicProvider

    return AnthropicProvider(api_key=config.api_key, timeout_s=config.timeout_s)
