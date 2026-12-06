"""Schnittstelle zwischen Chat (Frontend) und Assistent.

Jeder Assistent - der heutige CommandAssistant ebenso wie ein späterer
Gemini/MCP-Assistent - implementiert das Protokoll Assistant.
"""
from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol, runtime_checkable

from backend.assistant.tools import Attachment
from backend.views import View


@dataclass(frozen=True)
class AssistantReply:
    text: str
    view: View | None = None   # TemplateView oder HtmlView; None = aktuelle Ansicht beibehalten
    attachments: tuple[Attachment, ...] = ()   # Dateien im Chat, z. B. Mail-Anhänge (backend/attachments.py)
    view_button: str | None = None              # öffnet die Ansicht erneut aus dem Chat
    # Webseiten der Runde (web_fetch/web_search), beste zuerst - die erste einbettbare kommt aufs Board
    # (backend/miku/web_page.py), wenn die Antwort keine eigene Ansicht hat
    pages: tuple[str, ...] = ()


@runtime_checkable
class Assistant(Protocol):
    def reply(self, message: str) -> AssistantReply:
        """Antwort auf eine Chat-Nachricht des Nutzers."""
        ...


@runtime_checkable
class ModelSelection(Protocol):
    """Optional: Assistenten mit Sprachmodell, deren Modell man im Popup wählen kann."""

    def available_models(self) -> list[dict]:
        """Wählbare Modelle: [{"name": str, "tools": bool, "cloud": bool}, ...]"""
        ...

    def current_model(self) -> str:
        ...

    def select_model(self, name: str) -> None:
        ...


@runtime_checkable
class ModelPreloading(Protocol):
    """Optional: Assistenten, deren Sprachmodell sich vor der ersten Nachricht laden lässt (Ladebildschirm)."""

    def preload_model(self) -> None:
        ...


@runtime_checkable
class ProactiveAssistant(Protocol):
    """Optional: Assistenten, die eine Meldung von sich aus formulieren können (backend/proactive.py)."""

    def announce(self, instruction: str) -> str | None:
        """Meldung an den Nutzer zum Auftrag `instruction` (kommt vom Programm, nicht vom Nutzer).
        Die Meldung gehört danach zum Gesprächsverlauf. None = gerade nicht möglich (z. B. kein Modell)."""
        ...


@runtime_checkable
class ConversationMemory(Protocol):
    """Optional: Assistenten mit Gesprächsverlauf - gespeicherte Chats lassen sich fortsetzen
    (backend/chat_history.py)."""

    def new_conversation(self) -> None:
        """Verlauf vergessen."""
        ...

    def restore_conversation(self, messages: Sequence[tuple[str, str]]) -> None:
        """Verlauf durch ein gespeichertes Gespräch ersetzen: (Rolle "user"|"assistant", Text)."""
        ...


@runtime_checkable
class ConsultingAssistant(Protocol):
    """Optional: Assistenten, die eine einmalige Frage beantworten können (backend/watcher.py)."""

    def consult(self, prompt: str) -> str | None:
        """Antwort ohne Werkzeuge und ohne Gesprächsverlauf. None = gerade nicht möglich."""
        ...
