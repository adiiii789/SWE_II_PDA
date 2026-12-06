"""Einstellungen zu den Chats (⚙ → Chats im Popup): ob jedes Gespräch von selbst gespeichert wird.

Standard: Chats sind temporär und werden nur mit dem Lesezeichen gespeichert (backend/chat_history.py).
"""
from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from backend.assistant.settings import CHAT_KEY, Setting, _cleaned, _merged
from backend.preferences import PreferenceStore

SETTINGS: tuple[Setting, ...] = (
    Setting("save_all", "Alle Chats automatisch speichern", "bool", False,
            help="Aus: Ein Chat ist temporär, bis du ihn mit dem Lesezeichen oben speicherst. "
                 "An: Jeder neue Chat wird von selbst gespeichert (mit dem Lesezeichen wieder temporär)."),
)


class ChatSettings:
    """Liest und schreibt die Chat-Einstellungen im PreferenceStore; hält selbst keinen Zustand."""

    def __init__(self, store: PreferenceStore):
        self.store = store

    def values(self) -> dict[str, Any]:
        return _merged(SETTINGS, self.store.get(CHAT_KEY) or {})

    def save_all(self) -> bool:
        return bool(self.values()["save_all"])

    def form(self) -> dict[str, Any]:
        """Gleicher Aufbau wie der Bereich "answer" - das Popup zeigt ihn mit denselben Feldern."""
        return {"fields": [setting.to_dict() for setting in SETTINGS], "values": self.values()}

    def validated(self, changes: Mapping[str, Any] | None) -> dict[str, Any] | None:
        """Neuer Stand; ValueError bei ungültigen Werten. Geschrieben wird erst mit store_validated."""
        if changes is None:
            return None
        return {**(self.store.get(CHAT_KEY) or {}), **_cleaned(SETTINGS, changes)}

    def store_validated(self, validated: dict[str, Any] | None) -> None:
        if validated is not None:
            self.store.set(CHAT_KEY, validated)

    def reset(self) -> None:
        self.store.set(CHAT_KEY, {})
