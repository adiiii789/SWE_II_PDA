"""Werkzeuge der Toolbar-Plugins fürs Sprachmodell (ToolProvider, backend/assistant/tools.py).

  <werkzeug>             was die Plugins in ASSISTANT_TOOLS anbieten (Timer, Kalender, Bildersuche …)
  show_plugin(name)      ein Plugin live auf der Anzeige öffnen (bedienbar), z. B. "Kalender", "Minesweeper"
  toolbar_list_plugins   alle Plugins mit Beschreibung

Gleichnamige Werkzeuge des PDA (timer_start, image_search, gif_search …) treten zurück, solange es die Plugins
gibt (ShadowedTools) - die Plugins haben Vorrang.
"""
from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

from backend.assistant.tools import ToolProvider, ToolResult, ToolSpec
from backend.plugins.catalog import list_plugins, plugin_name
from backend.plugins.runtime import PluginRuntime

SHOW_PLUGIN = "show_plugin"
LIST_PLUGINS = "toolbar_list_plugins"
_BUILTIN = [
    ToolSpec(SHOW_PLUGIN, "Opens one of the user's toolbar plugins (apps) live on the display, where the user can "
                          "use it directly - e.g. 'Kalender', 'Timer', 'Notizen', 'Minesweeper'. Use "
                          f"{LIST_PLUGINS} if you don't know the exact name.",
             {"type": "object", "required": ["name"], "properties": {
                 "name": {"type": "string", "description": "Name of the plugin, e.g. 'Kalender'"}}}),
    ToolSpec(LIST_PLUGINS, "Lists all plugins (apps) of the user's toolbar with a short description and the "
                           "assistant tools they offer. Use it when the user asks what the toolbar can do or which "
                           "plugin fits a task.",
             {"type": "object", "properties": {
                 "query": {"type": "string", "description": "Optional: only plugins containing this text"}}}),
]


def _text(result: Any) -> str:
    return result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, default=str)


class PluginTools:
    """Erfüllt ToolProvider."""

    def __init__(self, runtime: PluginRuntime):
        self.runtime = runtime

    def list_tools(self) -> list[ToolSpec]:
        if not self.runtime.available:
            return []
        return [*_BUILTIN, *(ToolSpec(tool.name, tool.description, tool.input_schema) for tool in self.runtime.tools())]

    def call_tool(self, name: str, arguments: dict[str, Any]) -> ToolResult:
        if not self.runtime.available:
            return ToolResult("Kein Plugin-Ordner eingerichtet (PDA_PLUGINS_DIR).", is_error=True)
        try:
            if name == LIST_PLUGINS:
                plugins = list_plugins(self.runtime.root, str(arguments.get("query") or ""), self.runtime.exclude)
                return ToolResult(_text({"plugins": plugins}))
            if name == SHOW_PLUGIN:
                path = self.runtime.find(str(arguments.get("name") or ""))
                if path is None:
                    return ToolResult(f"No plugin named {arguments.get('name')!r}. Use {LIST_PLUGINS}.",
                                      is_error=True)
                view = self.runtime.show(path)
                return ToolResult(f"{plugin_name(path)} is now open on the display; the user can use it there. "
                                  "Tell the user briefly.", view=view)
            tool = next((tool for tool in self.runtime.tools() if tool.name == name), None)
            if tool is None:
                return ToolResult(f"Unbekanntes Werkzeug: {name!r}", is_error=True)
            result, view = self.runtime.call(tool, arguments)
            return ToolResult(_text(result), view=view)
        except Exception as error:  # noqa: BLE001  # Plugin-Code kann alles werfen - Text ans Modell
            return ToolResult(str(error) or type(error).__name__, is_error=True)


class ShadowedTools:
    """Ein ToolProvider ohne die Werkzeuge, die gerade jemand anderes anbietet (hidden: Namen)."""

    def __init__(self, provider: ToolProvider, hidden: Callable[[], set[str]]):
        self.provider = provider
        self.hidden = hidden

    def list_tools(self) -> list[ToolSpec]:
        hidden = self.hidden()
        return [spec for spec in self.provider.list_tools() if spec.name not in hidden]

    def call_tool(self, name: str, arguments: dict[str, Any]) -> ToolResult:
        return self.provider.call_tool(name, arguments)
