"""Wechselt zwischen lokalem Ollama, Ollama-Cloud, Gemini, Claude (Abo) und Claude (API) mit getrennten Verläufen.

Kennungen in der Auswahl: "<anbieter>/<modell>", z. B. "ollama/qwen3:8b", "ollama-cloud/gpt-oss:120b",
"claude-api/claude-opus-5-5". Anbieter ohne Schlüssel liefern einfach keine Modelle."""
from __future__ import annotations

from collections.abc import Sequence

from backend.assistant.base import AssistantReply
from backend.assistant.claude_code_assistant import ClaudeCodeAssistant
from backend.assistant.commands import COMMANDS
from backend.assistant.gemini_assistant import GeminiAssistant
from backend.assistant.model_assistant import (PROVIDER_PREFERENCE, ModelAssistant, model_help_reply,
                                               model_list_reply, model_select_reply)
from backend.assistant.ollama_assistant import OllamaAssistant
from backend.preferences import PreferenceStore


class ModelPicker:
    def __init__(self, gemini: GeminiAssistant, ollama: OllamaAssistant, preferences: PreferenceStore,
                 claude: ClaudeCodeAssistant | None = None, ollama_cloud: OllamaAssistant | None = None,
                 claude_api: ModelAssistant | None = None):
        self._assistants = {"gemini": gemini, "ollama": ollama, **({"claude": claude} if claude else {}),
                            **({"ollama-cloud": ollama_cloud} if ollama_cloud else {}),
                            **({"claude-api": claude_api} if claude_api else {})}
        saved = preferences.get(PROVIDER_PREFERENCE)
        self._provider = saved if saved in self._assistants else "gemini"
        self._preferences = preferences
        self.tools = gemini.tools

    def reply(self, message: str) -> AssistantReply:
        command = message.strip().lower()
        if command == "neu":
            for assistant in self._assistants.values():
                assistant.new_conversation()
            return COMMANDS["neu"][1]()
        if command == "hilfe":
            return model_help_reply({
                "modelle": f"Zeigt {self._provider_names()}",
                "modell <name>": "Wechselt das Modell, optional mit Präfix " + " oder ".join(
                    f"{provider}/" for provider in self._assistants),
            })
        if command == "modelle":
            hint = "Ollama läuft lokal. Gemini verarbeitet Anfragen in der Google-Cloud."
            if "claude" in self._assistants:
                hint += " Claude läuft über dein Claude-Abo bei Anthropic."
            if "ollama-cloud" in self._assistants:
                hint += " Ollama-Cloud-Modelle laufen auf ollama.com."
            if "claude-api" in self._assistants:
                hint += " Claude (API) läuft über deinen API-Schlüssel bei Anthropic."
            return model_list_reply(self, hint)
        if command.startswith("modell "):
            return model_select_reply(self, message.strip()[len("modell "):].strip())
        return self._assistants[self._provider].reply(message)

    def new_conversation(self) -> None:
        for assistant in self._assistants.values():
            assistant.new_conversation()

    def restore_conversation(self, messages: Sequence[tuple[str, str]]) -> None:
        """Alle Anbieter kennen das gespeicherte Gespräch - auch nach einem Modellwechsel geht es weiter."""
        for assistant in self._assistants.values():
            assistant.restore_conversation(messages)

    def refresh_view(self):
        return self._assistants[self._provider].refresh_view()

    def announce(self, instruction: str) -> str | None:
        return self._assistants[self._provider].announce(instruction)

    def consult(self, prompt: str) -> str | None:
        return self._assistants[self._provider].consult(prompt)

    def available_models(self) -> list[dict]:
        return [{**model, "id": f"{provider}/{model['name']}"}
                for provider, assistant in self._assistants.items() for model in assistant.available_models()]

    def current_model(self) -> str:
        return f"{self._provider}/{self._assistants[self._provider].current_model()}"

    def select_model(self, name: str) -> None:
        provider, separator, model_name = name.partition("/")
        if not separator or provider not in self._assistants:
            model_name = name
            provider = next((key for key in ("gemini", "claude", "claude-api")
                             if key in self._assistants and name in self._assistants[key].model.selectable()),
                            "ollama")
        self._assistants[provider].select_model(model_name)
        if provider != self._provider:
            self._preferences.set(PROVIDER_PREFERENCE, provider)
            self._provider = provider

    def _provider_names(self) -> str:
        names = {"ollama": "lokale Ollama-", "gemini": "Gemini-", "claude": "Claude-Abo-",
                 "ollama-cloud": "Ollama-Cloud-", "claude-api": "Claude-API-"}
        labels = [names[provider] for provider in self._assistants]
        return ", ".join(labels[:-1]) + " und " + labels[-1] + "Modelle"
