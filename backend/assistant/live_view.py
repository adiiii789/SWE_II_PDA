"""Anzeige oben: zu jedem Werkzeug etwas Sichtbares und aktuell gehalten (backend/business_views.py).

Jede Antwort mit Werkzeugen zeigt oben, was sie getan hat:

  Abfrage    list_tasks, list_calendar_events, list_emails: Liste, Kalender, Postfach. LiveView merkt sich
             diese Aufrufe samt Argumenten. Ändert danach ein Werkzeug etwas (update_task, Termin
             verschieben, Mail löschen ...), laufen sie noch einmal und die Anzeige zeigt den neuen Stand -
             ohne dass das Sprachmodell erneut auflisten muss.
  Änderung   ohne passende Liste in der Anzeige: die Liste des betroffenen Bereichs kommt dazu (neuer Termin
             -> Kalender dieses Tages, neue Aufgabe -> Aufgaben, Mail archiviert -> Posteingang).
  Ergebnis   alles andere mit eigenen Daten (Wetter, Börse, gelesene Mail, Anhang, freie Zeit, Uhrzeit,
             Rechnung, gesendete Mail): eine Karte mit genau diesem Ergebnis. Sie wird nicht neu abgefragt
             (Börse: Tageslimit; gesendete Mails nie zweimal senden!), bleibt aber beim Aktualisieren stehen.
  sonst      Werkzeuge ohne Daten (z. B. von einem fremden MCP-Server): eine Karte mit dem Text des Ergebnisses.

Ohne Sprachmodell geht das Aktualisieren auch (refresh), z. B. wenn das Popup wieder in den Vordergrund
kommt. Eine Instanz teilen sich alle Anbieter (Gemini, Ollama, Claude), damit ein Modellwechsel die
Anzeige nicht vergisst.
"""
from __future__ import annotations

import datetime
import logging
from collections.abc import Mapping, Sequence
from typing import Any

from backend import business_views
from backend.assistant.llm import ToolCall
from backend.assistant.settings import AssistantSettings
from backend.assistant.tool_activity import tool_label
from backend.assistant.tools import ToolProvider, ToolResult
from backend.views import TemplateView

log = logging.getLogger(__name__)

ToolLog = Sequence[tuple[ToolCall, ToolResult]]

MAX_ITEMS = 4                 # mehr Karten auf einmal werden unübersichtlich
MAX_RESULT_CHARS = 4000       # Text-Ergebnisse fremder Werkzeuge
AUXILIARY = ("clock",)        # nur zeigen, wenn die Antwort sonst nichts zeigt

# Abfrage je Bereich und die Werkzeuge, die dort etwas ändern
QUERIES = {"calendar": "list_calendar_events", "tasks": "list_tasks", "mails": "list_emails"}
CHANGES = {
    "calendar": ("create_calendar_event", "update_calendar_event", "delete_calendar_event",
                 "respond_to_calendar_invitation"),
    "tasks": ("create_task", "update_task", "complete_task", "delete_task", "move_task", "create_task_list"),
    "mails": ("organize_email", "delete_email"),
}
_AREA_OF_CHANGE = {tool: area for area, tools in CHANGES.items() for tool in tools}
_AREA_OF_QUERY = {tool: area for area, tool in QUERIES.items()}


class LiveView:
    def __init__(self) -> None:
        # Was die Anzeige gerade zeigt, in dieser Reihenfolge: ToolCall = Abfrage (wird neu ausgeführt),
        # dict = festes Ergebnis (Wetter, Rechnung ...)
        self.items: list[ToolCall | dict] = []

    @property
    def calls(self) -> list[ToolCall]:
        """Abfragen hinter der aktuellen Anzeige."""
        return [item for item in self.items if isinstance(item, ToolCall)]

    def clear(self) -> None:
        self.items = []

    def after_round(self, tool_log: ToolLog, tools: ToolProvider, settings: AssistantSettings,
                    now: datetime.datetime) -> TemplateView | None:
        """Anzeige nach einer Antwort. None = Anzeige bleibt, wie sie ist."""
        shown = [(call, result) for call, result in tool_log
                 if not result.is_error and result.view is None and settings.view_shown(call.name)]
        if not shown:
            return None
        queries = [index for index, (_, result) in enumerate(shown) if business_views.is_live_data(result.data)]
        changes = [index for index, (call, result) in enumerate(shown) if _is_change(call, result)]
        # (gemerkter Eintrag, Daten für die Anzeige) in Aufrufreihenfolge
        entries = []
        for call, result in shown:
            if business_views.is_live_data(result.data):
                entries.append((ToolCall(call.name, dict(call.arguments), call.id), result.data))
            elif (snapshot := _snapshot(call, result)) is not None:
                entries.append((snapshot, snapshot))
        if len(entries) > 1 or changes:   # Uhrzeit fragt das Modell oft nur nebenbei ab (für Datumsangaben)
            entries = [(item, data) for item, data in entries
                       if not (isinstance(item, dict) and item.get("type") in AUXILIARY)]
        if not changes or (queries and changes[-1] < queries[-1]):
            if not entries:
                return None
            # neue Abfragen und Ergebnisse ersetzen die bisherige Anzeige; die letzte Abfrage zeigt
            # schon den neuesten Stand, muss also nicht neu laufen
            entries = _unique_entries(entries)[-MAX_ITEMS:]
            self.items = [item for item, _ in entries]
            return _view([data for _, data in entries], now)
        if queries:
            self.items = [item for item, _ in _unique_entries(entries)][-MAX_ITEMS:]
        elif entries:   # Ergebnisse kommen zur Liste dazu
            self.items = _unique([*self.calls, *(item for item, _ in entries)])[-MAX_ITEMS:]
        for index in changes:   # betroffene Bereiche ohne Liste in der Anzeige bekommen eine
            call = shown[index][0]
            area = _AREA_OF_CHANGE[call.name]
            if not any(_AREA_OF_QUERY.get(item.name) == area for item in self.calls):
                self.items = _unique([*self.items, _default_query(area, call)])[-MAX_ITEMS:]
        return self.refresh(tools, settings, now)

    def refresh(self, tools: ToolProvider, settings: AssistantSettings,
                now: datetime.datetime) -> TemplateView | None:
        """Abfragen neu ausführen, feste Ergebnisse bleiben. None, wenn es nichts zu zeigen gibt."""
        data: list[Mapping[str, Any]] = []
        for item in self.items:
            if isinstance(item, dict):
                data.append(item)
                continue
            if not settings.tool_enabled(item.name) or not settings.view_shown(item.name):
                continue
            try:
                result = tools.call_tool(item.name, item.arguments)
            except Exception as error:   # Netz weg o. ä.: dann eben ohne diesen Teil
                log.warning("Anzeige nicht aktualisiert, %s fehlgeschlagen: %s", item.name, error)
                continue
            if not result.is_error and business_views.is_live_data(result.data):
                data.append(result.data)
        if self.calls and not any(business_views.is_live_data(part) for part in data):
            return None   # keine Abfrage gelungen (offline o. ä.): bisherige Anzeige bleibt
        return _view(data, now) if data else None


def _is_change(call: ToolCall, result: ToolResult) -> bool:
    """Erfolgreicher Aufruf, der in einem Bereich (Kalender, Aufgaben, Mails) etwas ändert. Text-Werkzeuge
    liefern vom MCP-Server trotzdem Daten ({"result": "..."}), zählen also nach ihrer Art. Rückfragen vor
    riskanten Aufrufen filtert der Assistent vorher heraus (model_assistant.py)."""
    return call.name in _AREA_OF_CHANGE and not business_views.is_view_data(result.data)


def _snapshot(call: ToolCall, result: ToolResult) -> dict | None:
    """Festes Ergebnis für die Anzeige: eigene Daten des Werkzeugs, sonst sein Text (nicht bei Änderungen
    in einem Bereich - die zeigen ihre Liste)."""
    if business_views.is_view_data(result.data):
        return None if business_views.is_live_data(result.data) else dict(result.data)
    if call.name in _AREA_OF_CHANGE or call.name in _AREA_OF_QUERY or not result.content.strip():
        return None
    return {"type": "result", "tool": call.name, "title": tool_label(call.name),
            "text": result.content[:MAX_RESULT_CHARS]}


def _default_query(area: str, change: ToolCall) -> ToolCall:
    arguments: dict[str, Any] = {}
    start = str(change.arguments.get("start") or "")
    if area == "calendar" and len(start) >= 10:   # Kalender des Tages, an dem sich etwas geändert hat
        try:
            arguments = {"start_date": datetime.date.fromisoformat(start[:10]).isoformat(), "days": 1}
        except ValueError:
            pass
    return ToolCall(QUERIES[area], arguments, f"live-{area}")


def _unique_entries(entries):
    seen, unique = set(), []
    for item, data in entries:
        key = _key(item)
        if key not in seen:
            seen.add(key)
            unique.append((item, data))
    return unique


def _key(item: ToolCall | dict) -> tuple:
    return (item.name, repr(sorted(item.arguments.items()))) if isinstance(item, ToolCall) else ("", repr(item))


def _unique(items) -> list[ToolCall | dict]:
    seen, unique = set(), []
    for item in items:
        key = _key(item)
        if key not in seen:
            seen.add(key)
            unique.append(ToolCall(item.name, dict(item.arguments), item.id) if isinstance(item, ToolCall) else item)
    return unique


def _view(data: list, now: datetime.datetime) -> TemplateView | None:
    parts = business_views.components(data, now)
    return TemplateView("dashboard", {"components": parts}) if parts else None
