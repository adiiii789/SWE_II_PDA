"""Assistent hinter dem Chat.

Aufbau:
  base.py              Assistant-Protokoll + AssistantReply (Ansichten: backend/views.py)
  commands.py          CommandAssistant - feste Befehle, ohne Sprachmodell
  llm.py               LanguageModel-Protokoll
  gemini.py            GeminiModel - LanguageModel über die Google Gemini API
  ollama.py            OllamaModel - lokal installierte Modelle
  claude_code.py       ClaudeCodeModel - Claude über die Claude-Code-Anmeldung (eigenes Claude-Abo)
  claude_api.py        ClaudeApiModel - Claude über die Claude API (eigener API-Schlüssel)
  model_assistant.py   Gemeinsamer Verlauf und Werkzeugaufrufe für je einen Anbieter
  tool_activity.py     Welches Werkzeug gerade läuft - Anzeige im Popup
  model_picker.py      Wechsel zwischen den Anbietern
  tools.py             ToolProvider-Protokoll (Integrationen, MCP) + CompositeToolProvider
  skills/              Fähigkeiten des Assistenten (morning, travel, organization)

Es gibt einen durchgehenden Assistenten. Welcher läuft, legt
config.ASSISTANT_BACKEND fest ("models", "gemini", "ollama", "claude" oder "commands").
"""
from __future__ import annotations

from collections.abc import Callable
from functools import partial

from backend import config
from backend.assistant.base import (Assistant, AssistantReply, ConsultingAssistant, ConversationMemory, ModelPreloading,
                                    ModelSelection, ProactiveAssistant)
from backend.assistant.commands import CommandAssistant


def _model_assistant(backend: str) -> Assistant:
    from backend.assistant.claude_code import ClaudeCodeModel
    from backend.assistant.claude_code_assistant import ClaudeCodeAssistant
    from backend.assistant.gemini import GeminiModel
    from backend.assistant.gemini_assistant import GeminiAssistant
    from backend.assistant.live_view import LiveView
    from backend.assistant.model_picker import ModelPicker
    from backend import api_keys
    from backend.assistant.claude_api import ClaudeApiAssistant, ClaudeApiModel
    from backend.assistant.ollama import OllamaClient, OllamaModel
    from backend.assistant.ollama_assistant import OllamaAssistant, OllamaCloudAssistant
    from backend.miku.avatar import avatar_state
    from backend.assistant.skills import SKILLS
    from backend.assistant.tools import CompositeToolProvider
    from backend.integrations.mcp_client import load_mcp_servers
    from backend.preferences import default_store

    from backend.plugins.runtime import configure as configure_plugins
    from backend.plugins.tools import PluginTools

    mcp_servers = load_mcp_servers(config.MCP_SERVERS_FILE, config.ROOT_DIR)
    plugins = PluginTools(configure_plugins(config.PLUGINS_DIR, config.PLUGINS_EXCLUDE))   # Toolbar-Plugins
    tools = CompositeToolProvider([*mcp_servers, *(skill.tools for skill in SKILLS), plugins])
    instructions = "\n\n".join(skill.instructions for skill in SKILLS)
    preferences = default_store()
    args = (tools, preferences, instructions, config.ASSISTANT_MAX_TOOL_ROUNDS, config.ASSISTANT_MAX_HISTORY)
    from backend.events import TOOL_ACTIVITY, events
    # eine Anzeige für alle Anbieter; laufende Werkzeugaufrufe gehen ans Popup ("Termine abrufen …")
    # extra_instructions: [aktionen] der sichtbaren 3D-Figur (backend/miku/avatar.py), sonst leer
    shared = {"live_view": LiveView(), "on_tool": partial(events.publish, TOOL_ACTIVITY),
              "extra_instructions": avatar_state.instructions}
    gemini = GeminiAssistant(GeminiModel(config.GEMINI_MODEL, config.GEMINI_TIMEOUT_S), *args, **shared)
    ollama = OllamaAssistant(OllamaModel(OllamaClient(config.OLLAMA_TIMEOUT_S, config.OLLAMA_CATALOG_TIMEOUT_S)),
                             *args, **shared)
    claude = ClaudeCodeAssistant(ClaudeCodeModel(config.CLAUDE_MODEL, config.CLAUDE_WORK_DIR,
                                                 config.CLAUDE_TIMEOUT_S, config.CLAUDE_EFFORT), *args, **shared)
    ollama_cloud = OllamaCloudAssistant(OllamaModel(OllamaClient(
        config.OLLAMA_TIMEOUT_S, config.HTTP_TIMEOUT_S, config.OLLAMA_CLOUD_URL,
        api_key=lambda: api_keys.get("OLLAMA_API_KEY")), cloud=True), *args, **shared)
    claude_api = ClaudeApiAssistant(ClaudeApiModel(config.CLAUDE_API_MODELS, lambda: api_keys.get("ANTHROPIC_API_KEY"),
                                                   config.CLAUDE_API_MAX_TOKENS), *args, **shared)
    if backend == "models":
        return ModelPicker(gemini, ollama, preferences, claude if config.CLAUDE_ENABLED else None,
                           ollama_cloud, claude_api if config.CLAUDE_API_MODELS else None)
    return {"gemini": gemini, "ollama": ollama, "claude": claude}[backend]


_BACKENDS: dict[str, Callable[[], Assistant]] = {
    "commands": CommandAssistant,
    "models": partial(_model_assistant, "models"),
    "gemini": partial(_model_assistant, "gemini"),
    "ollama": partial(_model_assistant, "ollama"),
    "claude": partial(_model_assistant, "claude"),
}


def create_assistant(backend: str = config.ASSISTANT_BACKEND) -> Assistant:
    try:
        factory = _BACKENDS[backend]
    except KeyError:
        raise ValueError(f"Unbekanntes Assistant-Backend: {backend!r} (verfügbar: {sorted(_BACKENDS)})") from None
    return factory()


__all__ = ["Assistant", "AssistantReply", "ConsultingAssistant", "ConversationMemory", "ModelPreloading",
           "ModelSelection", "ProactiveAssistant", "create_assistant"]
