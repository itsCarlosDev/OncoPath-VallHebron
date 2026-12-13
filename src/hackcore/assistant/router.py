"""Enrutado local por reglas (es/ca/en). Siempre disponible, determinista y sin red.

Devuelve la herramienta y sus argumentos; la validación definitiva la hace `Tool.validate`.
Es deliberadamente simple: lo que no entiende devuelve None (el asistente lo dice, no lo inventa).
"""

from __future__ import annotations

import re
import unicodedata

from hackcore.assistant.tools import DEFAULT_TOP_N, MAX_TOP_N, ToolContext
from hackcore.contracts import AssistantToolCall

MAP_WORDS = {"mapa", "mapas", "mapes", "map", "maps"}
TOP_WORDS = {
    "top", "ranking", "mayor", "mayores", "mejores", "mejor", "principales", "maximo", "maximos",
    "primeros", "major", "majors", "millors", "millor", "highest", "best",
}  # fmt: skip
MEAN_WORDS = {"media", "promedio", "mitjana", "mean", "average"}
COUNT_WORDS = {"filas", "fila", "cuantos", "cuantas", "recuento", "count", "files", "quantes"}
SUMMARY_WORDS = {
    "resumen", "resum", "summary", "total", "totales", "general", "kpi", "kpis", "datos", "dades",
    "data", "filas", "files", "grupos", "grups", "cuantas", "cuantos", "quantes", "overview",
}  # fmt: skip


def normalize(text: str) -> str:
    """Minúsculas, sin acentos y solo letras/dígitos separados por un espacio."""
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^a-z0-9]+", " ", plain).split())


def route(question: str, ctx: ToolContext) -> AssistantToolCall | None:
    text = normalize(question)
    tokens = set(text.split())
    if tokens & MAP_WORDS:
        return AssistantToolCall("open_map", {})
    for group in ctx.group_names():
        needle = normalize(group)
        if needle and re.search(rf"(?<![a-z0-9]){re.escape(needle)}(?![a-z0-9])", text):
            return AssistantToolCall("group_detail", {"group": group})
    if tokens & TOP_WORDS:
        number = re.search(r"\b(\d{1,3})\b", text)
        n = min(max(int(number.group(1)), 1), MAX_TOP_N) if number else DEFAULT_TOP_N
        if tokens & MEAN_WORDS:
            metric = "mean"
        elif tokens & COUNT_WORDS:
            metric = "count"
        else:
            metric = "total"
        return AssistantToolCall("top_groups", {"n": n, "metric": metric})
    if tokens & SUMMARY_WORDS:
        return AssistantToolCall("dataset_summary", {})
    return None
