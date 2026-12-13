"""Abstracción mínima de IA. Sin proveedor real por defecto; Gemini es opcional (ver gemini.py)."""

from hackcore.ai.provider import (
    AssistantProvider,
    DisabledProvider,
    LLMProvider,
    ProviderError,
    ToolChoice,
    ToolSpec,
)

__all__ = [
    "AssistantProvider",
    "DisabledProvider",
    "LLMProvider",
    "ProviderError",
    "ToolChoice",
    "ToolSpec",
]
