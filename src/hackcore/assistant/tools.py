"""Registro CERRADO de herramientas del asistente: solo lectura, SQL/cálculo fijo, argumentos
validados.

Estas herramientas operan sobre el fixture genérico `items.csv` (columnas id, group, value) y son
EJEMPLOS: en el reto se sustituyen por las del problema real manteniendo el patrón. Ninguna ejecuta
procesos, escribe ficheros, accede a rutas elegidas por el usuario ni construye SQL con texto
externo.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from hackcore.ai.provider import ToolSpec
from hackcore.assistant.messages import t, word
from hackcore.contracts import (
    AssistantAction,
    AssistantKpiBlock,
    AssistantTableBlock,
    AssistantTableColumn,
    GroupStat,
    SummaryResult,
)
from hackcore.pipeline import run_summary

MAX_TABLE_ROWS = 50
MAX_TOP_N = 20
DEFAULT_TOP_N = 3
METRICS = ("total", "mean", "count")


class ToolValidationError(ValueError):
    """Argumentos de herramienta inválidos (del usuario, del router local o de un modelo)."""


def fmt(value: float) -> str:
    """Número para mostrar: enteros sin decimales, el resto con hasta 2 decimales.

    Un valor no finito (nan/inf, p. ej. de datos corruptos) se muestra como «n/d» y uno enorme
    en notación científica: nunca cientos de cifras ni un «nan» que parezca un dato.
    """
    if not math.isfinite(value):
        return "n/d"
    if abs(value) >= 1e15:
        return f"{value:.3e}"
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return text or "0"


@dataclass
class ToolContext:
    """Contexto de UNA petición: calcula el resumen como mucho una vez."""

    mode: str | None = None
    lang: str = "es"
    _summary: SummaryResult | None = field(default=None, repr=False)

    def summary(self) -> SummaryResult:
        if self._summary is None:
            self._summary = run_summary(mode=self.mode)
        return self._summary

    def group_names(self) -> list[str]:
        return [g.group for g in self.summary().groups]


@dataclass(frozen=True)
class ToolOutput:
    answer: str
    blocks: list[AssistantKpiBlock | AssistantTableBlock] = field(default_factory=list)
    actions: list[AssistantAction] = field(default_factory=list)
    empty: bool = False
    uses_dataset: bool = True
    source: str = ""


@dataclass(frozen=True)
class ParamSpec:
    name: str
    kind: str  # "group" (texto validado contra los datos) | "enum" | "int"
    description: str
    choices: tuple[str, ...] = ()
    minimum: int = 0
    maximum: int = 0
    required: bool = False
    default: Any = None


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    params: tuple[ParamSpec, ...]
    run: Callable[[ToolContext, dict[str, Any]], ToolOutput]

    def spec(self) -> ToolSpec:
        """Esquema que ve un proveedor remoto: sin valores del dataset (los grupos no se
        enumeran)."""
        props: dict[str, Any] = {}
        for p in self.params:
            if p.kind == "int":
                props[p.name] = {
                    "type": "integer",
                    "description": p.description,
                    "minimum": p.minimum,
                    "maximum": p.maximum,
                }
            elif p.kind == "enum":
                props[p.name] = {
                    "type": "string",
                    "description": p.description,
                    "enum": list(p.choices),
                }
            else:
                props[p.name] = {"type": "string", "description": p.description}
        schema: dict[str, Any] = {"type": "object", "properties": props}
        required = [p.name for p in self.params if p.required]
        if required:
            schema["required"] = required
        return ToolSpec(self.name, self.description, schema)

    def validate(self, args: object, ctx: ToolContext) -> dict[str, Any]:
        """Devuelve los argumentos canónicos o lanza ToolValidationError. Rechaza claves
        desconocidas."""
        if not isinstance(args, dict):
            raise ToolValidationError("Los argumentos deben ser un objeto.")
        known = {p.name for p in self.params}
        extra = set(args) - known
        if extra:
            raise ToolValidationError("Argumentos no permitidos.")
        clean: dict[str, Any] = {}
        for p in self.params:
            if p.name not in args or args[p.name] is None:
                if p.required:
                    raise ToolValidationError(f"Falta el argumento '{p.name}'.")
                if p.default is not None:
                    clean[p.name] = p.default
                continue
            value = args[p.name]
            if p.kind == "int":
                if isinstance(value, float) and value.is_integer():
                    value = int(value)
                if isinstance(value, bool) or not isinstance(value, int):
                    raise ToolValidationError(f"'{p.name}' debe ser un entero.")
                if not p.minimum <= value <= p.maximum:
                    raise ToolValidationError(f"'{p.name}' fuera de rango.")
            elif p.kind == "enum":
                if not isinstance(value, str) or value not in p.choices:
                    raise ToolValidationError(f"'{p.name}' no es un valor permitido.")
            else:
                if not isinstance(value, str) or not 0 < len(value.strip()) <= 64:
                    raise ToolValidationError(f"'{p.name}' no es válido.")
                wanted = value.strip().casefold()
                match = next((g for g in ctx.group_names() if g.casefold() == wanted), None)
                if match is None:
                    raise ToolValidationError("Ese grupo no existe en los datos.")
                value = match
            clean[p.name] = value
        return clean


def _group_table(groups: list[GroupStat], lang: str) -> AssistantTableBlock:
    shown = groups[:MAX_TABLE_ROWS]
    return AssistantTableBlock(
        type="table",
        caption=t(lang, "summary_caption"),
        columns=[
            AssistantTableColumn("group", t(lang, "col_group")),
            AssistantTableColumn("count", "N"),
            AssistantTableColumn("total", t(lang, "col_total")),
            AssistantTableColumn("mean", t(lang, "col_mean")),
        ],
        rows=[
            {"group": g.group, "count": str(g.count), "total": fmt(g.total), "mean": fmt(g.mean)}
            for g in shown
        ],
        truncated=len(groups) > len(shown),
    )


def _dataset_summary(ctx: ToolContext, _args: dict[str, Any]) -> ToolOutput:
    s, lang = ctx.summary(), ctx.lang
    if s.row_count == 0 or not s.groups:
        return ToolOutput(t(lang, "no_rows"), empty=True)
    total = sum(g.total for g in s.groups)
    n = len(s.groups)
    answer = t(
        lang,
        "summary",
        source=s.source,
        mode=s.mode,
        rows=s.row_count,
        row_word=word(lang, "row", s.row_count),
        n=n,
        group_word=word(lang, "group", n),
        total=fmt(total),
    )
    blocks: list[AssistantKpiBlock | AssistantTableBlock] = [
        AssistantKpiBlock("kpi", t(lang, "kpi_rows"), str(s.row_count), None),
        AssistantKpiBlock("kpi", t(lang, "kpi_groups"), str(n), None),
        AssistantKpiBlock(
            "kpi", t(lang, "kpi_total_acc"), fmt(total), t(lang, "kpi_total_acc_hint")
        ),
        _group_table(s.groups, lang),
    ]
    return ToolOutput(answer, blocks)


def _group_detail(ctx: ToolContext, args: dict[str, Any]) -> ToolOutput:
    lang = ctx.lang
    g = next((x for x in ctx.summary().groups if x.group == args["group"]), None)
    if g is None:
        return ToolOutput(t(lang, "group_empty"), empty=True)
    answer = t(
        lang,
        "group_detail",
        group=g.group,
        count=g.count,
        row_word=word(lang, "row", g.count),
        total=fmt(g.total),
        mean=fmt(g.mean),
    )
    blocks: list[AssistantKpiBlock | AssistantTableBlock] = [
        AssistantKpiBlock("kpi", t(lang, "kpi_rows"), str(g.count), None),
        AssistantKpiBlock("kpi", t(lang, "kpi_total"), fmt(g.total), None),
        AssistantKpiBlock("kpi", t(lang, "kpi_mean"), fmt(g.mean), None),
    ]
    return ToolOutput(answer, blocks)


def _top_groups(ctx: ToolContext, args: dict[str, Any]) -> ToolOutput:
    lang = ctx.lang
    groups = ctx.summary().groups
    if not groups:
        return ToolOutput(t(lang, "no_groups"), empty=True)
    metric = args.get("metric", "total")
    n = args.get("n", DEFAULT_TOP_N)

    def rank_key(g: GroupStat):
        v = float(getattr(g, metric))
        return (0.0 if math.isfinite(v) else 1.0, -v if math.isfinite(v) else 0.0, g.group)

    ranked = sorted(groups, key=rank_key)[
        :n
    ]  # los valores no finitos van al final, en orden estable
    label = t(lang, f"metric_{metric}")
    items = ", ".join(f"{g.group} ({fmt(float(getattr(g, metric)))})" for g in ranked)
    answer = t(
        lang,
        "top",
        n=len(ranked),
        group_word=word(lang, "group", len(ranked)),
        metric=label,
        items=items,
    )
    table = AssistantTableBlock(
        type="table",
        caption=t(lang, "top_caption", metric=label),
        columns=[
            AssistantTableColumn("rank", "#"),
            AssistantTableColumn("group", t(lang, "col_group")),
            AssistantTableColumn("value", label.capitalize()),
        ],
        rows=[
            {"rank": str(i), "group": g.group, "value": fmt(float(getattr(g, metric)))}
            for i, g in enumerate(ranked, start=1)
        ],
        truncated=False,
    )
    return ToolOutput(answer, [table])


def _open_map(ctx: ToolContext, _args: dict[str, Any]) -> ToolOutput:
    lang = ctx.lang
    action = AssistantAction("navigate", "map", t(lang, "map_label"))
    answer = t(lang, "map_answer", note=t(lang, "map_note"))
    return ToolOutput(answer, actions=[action], uses_dataset=False)


TOOLS: dict[str, Tool] = {
    t.name: t
    for t in (
        Tool(
            "dataset_summary",
            "Resumen general del conjunto de datos: número de filas, grupos y total acumulado.",
            (),
            _dataset_summary,
        ),
        Tool(
            "group_detail",
            "Detalle de un grupo concreto: filas, total y media.",
            (
                ParamSpec(
                    "group", "group", "Nombre del grupo pedido por el usuario.", required=True
                ),
            ),
            _group_detail,
        ),
        Tool(
            "top_groups",
            "Ranking de los grupos con mayor total, media o número de filas.",
            (
                ParamSpec(
                    "n",
                    "int",
                    "Cuántos grupos mostrar.",
                    minimum=1,
                    maximum=MAX_TOP_N,
                    default=DEFAULT_TOP_N,
                ),
                ParamSpec(
                    "metric", "enum", "Criterio de ordenación.", choices=METRICS, default="total"
                ),
            ),
            _top_groups,
        ),
        Tool(
            "open_map",
            "Ofrece abrir la vista de mapa de la aplicación (no calcula nada).",
            (),
            _open_map,
        ),
    )
}


def tool_specs() -> list[ToolSpec]:
    return [t.spec() for t in TOOLS.values()]
