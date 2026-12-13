"""Abstracción mínima de IA. Ningún proveedor real hasta conocer el reto."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol


class LLMProvider(Protocol):
    """Un proveedor (AINA, Hugging Face, modelo local...) solo necesita implementar `ask`."""

    def ask(self, prompt: str) -> str: ...


@dataclass(frozen=True)
class DisabledProvider:
    reason: str = "No hay proveedor de IA configurado"

    def ask(self, prompt: str) -> str:
        return f"IA desactivada: {self.reason}"


# --- Enrutado de herramientas para el asistente (docs/AI_ASSISTANT_PLAN.md) --------------------


@dataclass(frozen=True)
class ToolSpec:
    """Lo único que un proveedor remoto llega a ver de una herramienta: nombre, descripción,
    esquema."""

    name: str
    description: str
    parameters: dict  # JSON Schema (subconjunto: object/properties/enum/integer/string)


@dataclass(frozen=True)
class ToolChoice:
    name: str
    args: dict


class ProviderError(Exception):
    """Fallo del proveedor remoto. El mensaje nunca contiene la clave ni el cuerpo enviado."""

    def __init__(self, code: str, message: str, retryable: bool = False):
        super().__init__(message)
        self.code = code
        self.retryable = retryable


class AssistantProvider(Protocol):
    """Elige UNA herramienta para la pregunta. No recibe datos del dataset ni resultados."""

    label: str  # p. ej. "gemini:gemini-3.5-flash-lite"

    def choose_tool(self, question: str, tools: list[ToolSpec]) -> ToolChoice | None: ...
