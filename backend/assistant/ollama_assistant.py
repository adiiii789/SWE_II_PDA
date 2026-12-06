"""Modellwahl und gespeicherte Auswahl für lokales Ollama."""
from __future__ import annotations

from backend.assistant.model_assistant import ModelAssistant
from backend.assistant.ollama import OllamaError, OllamaModel


class OllamaAssistant(ModelAssistant):
    model: OllamaModel
    provider = "Ollama"
    text_tool_calls = True   # kleine lokale Modelle schreiben Werkzeuge gern als Text
    model_preference = "ollama_model"
    model_commands = {
        "modelle": "Zeigt lokal installierte Ollama-Modelle",
        "modell <name>": "Wählt ein installiertes Modell",
    }
    model_hint = "Ollama führt die hier gelisteten Modelle auf diesem Rechner aus."
    no_model_hint = "Installiere ein lokales Ollama-Modell, damit EVE es verwenden kann."
    unknown_model_message = "{name!r} ist kein installiertes lokales Ollama-Modell"

    def available_models(self) -> list[dict]:
        try:
            return super().available_models()
        except OllamaError:
            return []

    def current_model(self) -> str:
        try:
            return super().current_model()
        except OllamaError:
            return ""

    # --- ModelPreloading ---------------------------------------------------------------
    def preload_model(self) -> None:
        """Gewähltes Modell schon vor der ersten Nachricht in den Speicher laden."""
        if self._ensure_model():
            self.model.preload()

    def _ensure_model(self) -> bool:
        if not self.model.name:
            saved = self.preferences.get(self.model_preference)
            if isinstance(saved, str) and saved:
                self.model.name = saved
            else:
                self.model.name = next(iter(self.model.selectable()), "")
        return bool(self.model.name)


class OllamaCloudAssistant(OllamaAssistant):
    """Modelle der Ollama-Cloud (ollama.com) - braucht OLLAMA_API_KEY (⚙ → Zugangsdaten)."""

    provider = "Ollama-Cloud"
    model_preference = "ollama_cloud_model"
    model_commands = {
        "modelle": "Zeigt die Modelle der Ollama-Cloud",
        "modell <name>": "Wählt ein Modell der Ollama-Cloud",
    }
    model_hint = "Die Ollama-Cloud führt diese Modelle auf ollama.com aus (Chatverlauf geht ins Internet)."
    no_model_hint = ("Für die Ollama-Cloud fehlt der API-Schlüssel (ollama.com/settings/keys) - "
                     "einzutragen unter ⚙ → Zugangsdaten.")
    unknown_model_message = "{name!r} ist kein Modell der Ollama-Cloud"

    def preload_model(self) -> None:
        return None   # läuft auf ollama.com
