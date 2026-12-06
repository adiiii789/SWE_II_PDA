"""Claude über die Claude API von Anthropic (SDK "anthropic") - mit eigenem API-Schlüssel (⚙ → Zugangsdaten).

Übernommen aus der Toolbar (scripts/_a3d/ai/backend/assistant/claude.py). Anders als das Claude-Abo
(claude_code.py) laufen die Werkzeuge wie bei Ollama und Gemini hier im PDA: Claude antwortet mit tool_use-
Blöcken, der ModelAssistant ruft die Werkzeuge auf und schickt die Ergebnisse als tool_result zurück.

Denken: Die Modelle denken immer (adaptiv); der Denkmodus (💭) steuert nur den Aufwand (effort).
Denkblöcke sind signiert und an alles gebunden, was in der Anfrage davor steht. Sie gehen unverändert zurück
(provider_content); ändert sich doch etwas davor (z. B. die Uhrzeit in der Systemanweisung), verwirft die API
sie (prefix_mismatch_behavior "drop_block") statt mit 400 abzulehnen. Lehnt ein Modell aus Sicherheitsgründen ab,
antwortet serverseitig ein anderes (fallbacks "default").
"""
from __future__ import annotations

import logging
from collections.abc import Callable, Sequence
from typing import Any

from backend.assistant.llm import ChatMessage, LanguageModelError, ModelInfo, ModelResponse, ToolCall
from backend.assistant.model_assistant import ModelAssistant
from backend.assistant.tools import ToolSpec

log = logging.getLogger(__name__)

_BINDING_BETA = "thinking-binding-controls-2026-08-01"
_FALLBACK_BETA = "server-side-fallback-2026-07-01"
_FALLBACK_MODELS = ("claude-opus-5-5", "claude-sonnet-5-5")
_EFFORT = {False: "low", True: "high"}   # Denkmodus -> effort
_CACHE = {"type": "ephemeral"}
_PROVIDER_KEY = "claude_api"             # in ChatMessage.provider_content


class ClaudeApiError(LanguageModelError):
    """Claude API nicht erreichbar, Schlüssel falsch oder Anfrage abgelehnt."""


class ClaudeApiModel:
    """Erfüllt SelectableLanguageModel. api_key liefert den Schlüssel bei jeder Anfrage neu."""

    def __init__(self, models: Sequence[str], api_key: Callable[[], str], max_tokens: int = 16000):
        self.models = list(models)
        self.api_key = api_key
        self.max_tokens = max_tokens
        self.name = ""
        self.think: bool | None = None
        self._client: Any = None
        self._client_key = ""
        self._tools: list[dict[str, Any]] = []   # zuletzt angebotene Werkzeuge, siehe chat()

    @property
    def default_name(self) -> str:
        return self.models[0] if self.models else ""

    def ready(self) -> bool:
        return bool(self.models and self.api_key())

    def available_models(self) -> list[ModelInfo]:
        return [ModelInfo(name, True, cloud=True) for name in self.models] if self.ready() else []

    def selectable(self) -> list[str]:
        return list(self.models)

    def _get_client(self) -> Any:
        key = self.api_key()
        if not key:
            raise ClaudeApiError("Für Claude (API) fehlt der API-Schlüssel - einzutragen unter ⚙ → Zugangsdaten.")
        if self._client is not None and key == self._client_key:
            return self._client
        try:
            import anthropic
        except ImportError:
            raise ClaudeApiError("Für Claude (API) fehlt das Paket anthropic (pip install anthropic).") from None
        self._client = anthropic.Anthropic(api_key=key)
        self._client_key = key
        return self._client

    def chat(self, messages: Sequence[ChatMessage], tools: Sequence[ToolSpec] = ()) -> ModelResponse:
        client = self._get_client()   # meldet ein fehlendes Paket anthropic verständlich
        if tools:
            self._tools = [_tool_to_claude(spec) for spec in tools]
        params: dict[str, Any] = {}
        if self._tools:
            # Ohne Werkzeuge (letzte Runde) dieselben schicken, nur keins erlauben: Ein anderes tools-Feld
            # machte die Denkblöcke ungültig, und ein Verlauf mit tool_use braucht die Definitionen.
            params["tools"] = [*self._tools[:-1], {**self._tools[-1], "cache_control": _CACHE}]
            params["tool_choice"] = {"type": "auto" if tools else "none"}
        system = "\n\n".join(m.content for m in messages if m.role == "system")
        if system:
            params["system"] = system
        params["output_config"] = {"effort": _EFFORT[bool(self.think)]}
        betas = [_BINDING_BETA]
        if self.name in _FALLBACK_MODELS:
            betas.append(_FALLBACK_BETA)
            params["fallbacks"] = "default"
        try:
            response = client.beta.messages.create(
                model=self.name, max_tokens=self.max_tokens, messages=_messages_to_claude(messages),
                thinking={"type": "adaptive", "block_binding": {"prefix_mismatch_behavior": "drop_block"}},
                cache_control=_CACHE, betas=betas, **params)
        except Exception as error:
            message = _error_message(error)
            if message is None:
                raise
            raise ClaudeApiError(message) from None

        usage = response.usage
        log.info("Claude %s: %s Tokens Eingabe (+%s aus dem Cache), %s Ausgabe", response.model,
                 usage.input_tokens, usage.cache_read_input_tokens or 0, usage.output_tokens)
        if response.stop_reason == "refusal":
            raise ClaudeApiError("Claude hat die Anfrage abgelehnt")
        calls = tuple(ToolCall(block.name, block.input if isinstance(block.input, dict) else {}, block.id)
                      for block in response.content if block.type == "tool_use")
        if calls and response.stop_reason == "max_tokens":
            raise ClaudeApiError("Antwort abgeschnitten (CLAUDE_API_MAX_TOKENS), der Werkzeugaufruf ist unvollständig")
        text = "\n".join(block.text for block in response.content if block.type == "text").strip()
        return ModelResponse(ChatMessage("assistant", text, calls,
                                         provider_content={_PROVIDER_KEY: list(response.content)}))


def _error_message(error: Exception) -> str | None:
    """Verständliche Meldung zu einem Fehler des SDK anthropic; None für alle anderen Fehler."""
    try:
        import anthropic
    except ImportError:   # kein SDK, aber ein Client (z. B. in Tests): kein SDK-Fehler
        return None
    if isinstance(error, anthropic.AuthenticationError):
        return "API-Schlüssel ungültig (⚙ → Zugangsdaten)"
    if isinstance(error, anthropic.PermissionDeniedError):
        return f"Kein Zugriff: {error.message}"
    if isinstance(error, anthropic.RateLimitError):
        return "Zu viele Anfragen - kurz warten und noch einmal versuchen"
    if isinstance(error, anthropic.APIStatusError):
        return error.message
    if isinstance(error, anthropic.APIConnectionError):
        return "Claude ist nicht erreichbar. Internetverbindung da?"
    return None


def _tool_to_claude(spec: ToolSpec) -> dict[str, Any]:
    schema = spec.input_schema or {"type": "object", "properties": {}}
    return {"name": spec.name, "description": spec.description, "input_schema": {**schema, "type": "object"}}


def _messages_to_claude(messages: Sequence[ChatMessage]) -> list[dict[str, Any]]:
    """Verlauf ins Format der Claude API (Systemanweisung geht extra). Ergebnisse einer Runde stehen zusammen in
    einer Nutzernachricht. Aufrufe ohne ID (aus Text erkannt) bekommen eine aus ihrer Position."""
    result: list[dict[str, Any]] = []
    pending: list[str] = []   # IDs der letzten Aufrufe, deren Ergebnis noch fehlt
    for index, message in enumerate(messages):
        if message.role == "system":
            continue
        if message.role == "assistant":
            ids = [call.id or f"call_{index}_{n}" for n, call in enumerate(message.tool_calls)]
            original = (message.provider_content or {}).get(_PROVIDER_KEY)
            if original:
                content: list[Any] = list(original)
            else:
                content = [{"type": "text", "text": message.content}] if message.content.strip() else []
                content += [{"type": "tool_use", "id": call_id, "name": call.name, "input": call.arguments}
                            for call_id, call in zip(ids, message.tool_calls)]
            pending = ids
            if content:
                result.append({"role": "assistant", "content": content})
        elif message.role == "tool":
            call_id = message.tool_call_id if message.tool_call_id in pending else (pending[0] if pending else "")
            if not call_id:
                result.append({"role": "user", "content": message.content or "(leer)"})
                continue
            pending.remove(call_id)
            block = {"type": "tool_result", "tool_use_id": call_id, "content": message.content or "(leer)"}
            previous = result[-1] if result else None
            if previous and previous["role"] == "user" and isinstance(previous["content"], list):
                previous["content"].append(block)
            else:
                result.append({"role": "user", "content": [block]})
        else:
            result.append({"role": "user", "content": message.content or "…"})
    return result


class ClaudeApiAssistant(ModelAssistant):
    model: ClaudeApiModel
    provider = "Claude (API)"
    model_preference = "claude_api_model"
    model_commands = {
        "modelle": "Zeigt die Claude-Modelle der API",
        "modell <name>": "Wählt ein Claude-Modell, z. B. modell claude-opus-5-5",
    }
    model_hint = "Claude läuft bei Anthropic; abgerechnet wird über deinen API-Schlüssel."
    no_model_hint = ("Für Claude (API) fehlt der API-Schlüssel (platform.claude.com) - "
                     "einzutragen unter ⚙ → Zugangsdaten.")
    unknown_model_message = "{name!r} ist kein angebotenes Claude-Modell"

    def _ensure_model(self) -> bool:
        if not self.model.ready():
            return False
        if not self.model.name:
            saved = self.preferences.get(self.model_preference)
            self.model.name = saved if isinstance(saved, str) and saved in self.model.selectable() \
                else self.model.default_name
        return bool(self.model.name)
