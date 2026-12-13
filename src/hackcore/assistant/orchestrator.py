"""Dispatch one validated tool and build the result locally.

Nodi uses fixed synthetic examples for remote interpretation. The generic starter
entry point retains its existing opt-in router for explicit internal callers.
"""

from __future__ import annotations

import logging
import re
import time

from hackcore.ai.provider import AssistantProvider, ProviderError
from hackcore.assistant.messages import norm_lang, t
from hackcore.assistant.router import route
from hackcore.assistant.tools import (
    TOOLS,
    ToolContext,
    ToolOutput,
    ToolValidationError,
    tool_specs,
)
from hackcore.config import ConfigError, Settings
from hackcore.contracts import (
    ASSISTANT_ROUTE_IDS,
    ASSISTANT_VERSION,
    CLINICAL_ASSISTANT_ROUTE_IDS,
    AssistantContext,
    AssistantError,
    AssistantResponse,
    AssistantToolCall,
)

MAX_QUESTION_CHARS = 2000
MAX_TTS_CHARS = 500
log = logging.getLogger("hackcore.assistant")
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


class AssistantInputError(ValueError):
    """La pregunta no es válida (vacía o demasiado larga)."""


def clean_question(question: object) -> str:
    if not isinstance(question, str):
        raise AssistantInputError("La pregunta debe ser texto.")
    text = _CONTROL.sub(" ", question).strip()
    if not text:
        raise AssistantInputError("La pregunta está vacía.")
    if len(text) > MAX_QUESTION_CHARS:
        raise AssistantInputError(f"La pregunta supera los {MAX_QUESTION_CHARS} caracteres.")
    return text


def _llm_choice(
    provider: AssistantProvider, question: str, ctx: ToolContext
) -> tuple[AssistantToolCall | None, str | None]:
    """(llamada validada | None, aviso). Nunca lanza por culpa del proveedor."""
    vendor = provider.label.split(":")[0].capitalize()
    try:
        choice = provider.choose_tool(question, tool_specs())
    except ProviderError as exc:
        return None, f"{vendor} no disponible ({exc.code})."
    except Exception as exc:  # un proveedor defectuoso no debe tumbar la respuesta local
        log.warning("provider_failure type=%s", type(exc).__name__)
        return None, f"{vendor} falló."
    if choice is None:
        return None, f"{vendor} no eligió ninguna herramienta."
    tool = TOOLS.get(choice.name) if isinstance(choice.name, str) else None
    if tool is None:
        return None, f"{vendor} propuso una herramienta no autorizada; se ignoró."
    try:
        return AssistantToolCall(tool.name, tool.validate(choice.args, ctx)), None
    except ToolValidationError:
        return None, f"{vendor} propuso argumentos no válidos; se ignoraron."
    except ConfigError:
        raise
    except Exception as exc:
        log.warning("choice_validation type=%s", type(exc).__name__)
        return None, f"{vendor} propuso una llamada no válida; se ignoró."


def _tts(text: str) -> str:
    return text if len(text) <= MAX_TTS_CHARS else text[: MAX_TTS_CHARS - 1].rstrip() + "…"


def answer(
    question: str,
    *,
    mode: str | None = None,
    provider: AssistantProvider | None = None,
    lang: str | None = None,
    allow_remote: bool = False,
    clinical: bool = False,
    anomaly_demo: bool = False,
    context: AssistantContext | None = None,
) -> AssistantResponse:
    text = clean_question(question)
    started = time.perf_counter()
    lang = norm_lang(lang)
    if clinical:
        from hackcore.ai.synthetic import DEMO_QUESTIONS, DEMO_SPECS
        from hackcore.assistant.clinical import clinical_help, route_clinical, run_clinical

    # Keep the external payload independent from request data, including local context.
    demo = next((fixed for fixed in DEMO_QUESTIONS if text == fixed), None) if clinical else None
    context = context or AssistantContext()
    if demo:
        mode = "sample"
    ctx = ToolContext(mode=mode, lang=lang)
    notice: str | None = None
    routed_by = "rules"
    provider_label: str | None = None
    call: AssistantToolCall | None = None
    out: ToolOutput | None = None
    error: AssistantError | None = None

    clinical_message = None
    try:
        clinical_call = (
            route_clinical(text, context.selected_nhc, context.previous_nhc) if clinical else None
        )
        if isinstance(clinical_call, str):
            clinical_message = clinical_call
        elif clinical_call is not None:
            call = clinical_call
            if demo and provider is not None and allow_remote is True:
                try:
                    choice = provider.choose_tool(demo, DEMO_SPECS)
                    if choice is not None and choice.name == call.name and choice.args == {}:
                        routed_by, provider_label = "llm", provider.label
                    else:
                        notice = (
                            "El proveedor no propuso la herramienta esperada. "
                            "Consulta resuelta en local."
                        )
                except Exception as exc:
                    log.warning("synthetic_provider_failure type=%s", type(exc).__name__)
                    notice = "El proveedor no está disponible. Consulta resuelta en local."
            if call.name == "clinical_help":
                out = clinical_help(lang, context.screen, bool(context.selected_nhc))
            else:
                lang = "es"
                out = run_clinical(call, mode, anomaly_demo)
        else:
            call = route(text, ctx)  # 1) siempre primero, en local
            if call is not None:
                call = AssistantToolCall(call.name, TOOLS[call.name].validate(call.params, ctx))
            elif not clinical and provider is not None and allow_remote is True:
                call, notice = _llm_choice(provider, text, ctx)
                if call is not None:
                    routed_by, provider_label = "llm", provider.label
            if call is not None:
                out = TOOLS[call.name].run(ctx, call.params)
    except ConfigError as exc:
        error = AssistantError("config", str(exc), False)
    except ToolValidationError as exc:
        error = AssistantError("tool_failed", str(exc), False)
    except Exception as exc:  # DuckDB, E/S...: nunca se filtra el detalle interno
        log.warning("tool_failure tool=%s type=%s", call.name if call else "-", type(exc).__name__)
        error = AssistantError("tool_failed", t(lang, "tool_failed"), True)

    elapsed = int((time.perf_counter() - started) * 1000)
    summary = ctx._summary
    mode_name = summary.mode if summary else _mode_name(mode)
    source = summary.source if summary and out is not None and out.uses_dataset else ""

    if out is not None and out.source:
        source = out.source

    remote_available = (
        provider is not None
        and error is None
        and ((demo is not None and not allow_remote) if clinical else call is None)
    )

    def build(status: str, message: str, **extra) -> AssistantResponse:
        return AssistantResponse(
            version=ASSISTANT_VERSION,
            status=status,  # type: ignore[arg-type]
            lang=lang,  # type: ignore[arg-type]
            question=text,
            answer=message,
            routed_by=routed_by,  # type: ignore[arg-type]
            provider=provider_label,
            tool=extra.get("tool"),
            blocks=extra.get("blocks", []),
            actions=extra.get("actions", []),
            tts_text=_tts(message),
            mode=mode_name,
            source=source,
            notice=notice,
            error=extra.get("error"),
            elapsed_ms=elapsed,
            remote_available=remote_available,
        )

    if error is not None:
        return build("error", error.message, error=error)
    if call is None or out is None:
        return build(
            "no_match",
            clinical_message
            or (
                "Puedo consultar recorridos por NHC, vías frecuentes, variantes, "
                "transiciones, tiempos y alertas agrupadas."
                if clinical
                else t(lang, "no_match")
            ),
        )
    route_ids = (
        ASSISTANT_ROUTE_IDS + CLINICAL_ASSISTANT_ROUTE_IDS if clinical else ASSISTANT_ROUTE_IDS
    )
    actions = [a for a in out.actions if a.type == "navigate" and a.route_id in route_ids]
    return build(
        "empty" if out.empty else "ok",
        out.answer,
        tool=call,
        blocks=out.blocks,
        actions=actions,
    )


def _mode_name(mode: str | None) -> str:
    try:
        return Settings.from_env(mode).mode
    except ConfigError:
        return mode or "sample"
