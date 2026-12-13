"""Anthropic Messages adapter for fixed synthetic routing examples."""

import json

from hackcore.ai.gemini import MAX_RESPONSE_BYTES, Transport, urllib_transport
from hackcore.ai.provider import ProviderError, ToolChoice, ToolSpec
from hackcore.ai.synthetic import DEMO_QUESTIONS, DEMO_SPECS

SONNET_MODEL = "claude-sonnet-5-5"


class AnthropicProvider:
    label = f"anthropic:{SONNET_MODEL}"

    def __init__(self, api_key: str, timeout_s: int, transport: Transport = urllib_transport):
        self._api_key = api_key
        self._timeout_s = timeout_s
        self._transport = transport

    def choose_tool(self, question: str, tools: list[ToolSpec]) -> ToolChoice | None:
        # Reconstruct the request exclusively from constants, even for direct provider calls.
        demo = next((fixed for fixed in DEMO_QUESTIONS if question == fixed), None)
        if demo is None:
            return None
        body = {
            "model": SONNET_MODEL,
            "max_tokens": 1024,
            "thinking": {"type": "disabled"},
            "system": "Elige una herramienta para interpretar este ejemplo sintético.",
            "messages": [{"role": "user", "content": demo}],
            "tool_choice": {"type": "auto", "disable_parallel_tool_use": True},
            "tools": [
                {
                    "name": spec.name,
                    "description": spec.description,
                    "input_schema": spec.parameters,
                    "strict": True,
                }
                for spec in DEMO_SPECS
            ],
        }
        status, raw = self._transport(
            "https://api.anthropic.com/v1/messages",
            {
                "x-api-key": self._api_key,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json.dumps(body).encode(),
            self._timeout_s,
        )
        if status != 200 or len(raw) > MAX_RESPONSE_BYTES:
            raise ProviderError("unavailable", "Anthropic no disponible.")
        try:
            reply = json.loads(raw)
            if reply["stop_reason"] != "tool_use":
                return None
            calls = [part for part in reply["content"] if part["type"] == "tool_use"]
            if (
                len(calls) == 1
                and calls[0]["name"] == DEMO_QUESTIONS[demo]
                and calls[0]["input"] == {}
            ):
                return ToolChoice(calls[0]["name"], {})
        except (TypeError, KeyError, ValueError) as exc:
            raise ProviderError("invalid_response", "Respuesta de Anthropic no válida.") from exc
        return None
