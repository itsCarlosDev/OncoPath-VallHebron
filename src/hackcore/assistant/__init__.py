"""Asistente: herramientas cerradas de solo lectura + enrutado local/opcional. Ver
docs/AI_ASSISTANT_PLAN.md."""

from hackcore.assistant.orchestrator import MAX_QUESTION_CHARS, AssistantInputError, answer
from hackcore.assistant.tools import TOOLS

__all__ = ["MAX_QUESTION_CHARS", "TOOLS", "AssistantInputError", "answer"]
