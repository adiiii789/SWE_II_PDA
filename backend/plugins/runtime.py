"""Verbindet Plugin-Ordner, Qt-Host und Anzeige (siehe backend/plugins/__init__.py).

Anzeige: Ein Plugin auf der Anzeige ist eine Ansicht (Vorlage plugin_board.html.j2) mit frontend/miku/board/plugin.html
darin - so erscheint es extern in der Ansicht des Popups und intern auf dem Board der Bühne, auf demselben Weg wie
jede andere Ansicht. Die Seite holt Bilder (GET /board/frame) und schickt Eingaben (POST /board/input) an den
Miku-Server (backend/miku/server.py). Sie läuft in der Sandbox der Ansicht (eigener, leerer Ursprung), deshalb
erlauben diese beiden Routen fremde Ursprünge (CORS) - geschützt sind sie wie alles Dynamische durch das Token.

services: Plugins der Toolbar rufen services.say(text) (z. B. der Timer, wenn die Zeit um ist), services.push und
services.reveal - die Toolbar fehlt hier, also gibt es einen Ersatz, der dasselbe mit EVE tut.
"""
from __future__ import annotations

import logging
import os
import sys
import threading
import types
from collections.abc import Callable
from pathlib import Path
from typing import Any

from backend.plugins.catalog import PluginTool, find_plugin, plugin_name, scan_tools
from backend.views import TemplateView

log = logging.getLogger(__name__)

CORS = {"Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "X-Seq"}


class PluginRuntime:
    def __init__(self, root: Path | None = None, exclude: frozenset[str] = frozenset(),
                 replaced: Callable[[], frozenset[str]] = frozenset):
        self.root = Path(root) if root else None
        self.exclude = exclude
        # Werkzeuge (Namen im Plugin), die gerade jemand anderes übernimmt - z. B. Google statt lokalem Kalender
        self.replaced = replaced
        self.host: Any = None     # backend/plugins/host.py: PluginHost, setzt attach()
        self.server: Any = None   # backend/miku/server.py: AssetServer

    @property
    def available(self) -> bool:
        return self.root is not None and self.root.is_dir()

    def tools(self) -> list[PluginTool]:
        if not self.available:
            return []
        replaced = self.replaced()
        return [tool for tool in scan_tools(self.root, self.exclude) if tool.tool not in replaced]

    def tool_names(self) -> set[str]:
        return {tool.name for tool in self.tools()}

    def find(self, name: str) -> str | None:
        return find_plugin(self.root, name, self.exclude) if self.available else None

    # --- App ---------------------------------------------------------------------------------
    def attach(self, host: Any, server: Any) -> None:
        """Von backend/desktop/application.py: Qt-Host und Miku-Server (None = keine Anzeige der Plugins)."""
        self.host = host
        self.server = server
        install_services(self)
        if server is not None:
            server.add_get("/board/frame", self._frame)
            server.add_post("/board/input", self._input, max_bytes=4096)

    def _frame(self, _rest: str, query: dict[str, str]) -> Any:
        """GET /board/frame?s=<id>&after=<nr> -> nächstes Bild (JPEG, X-Seq), 204 ohne neues."""
        from backend.miku.server import Response, error_response

        stream = self.host.stream if self.host is not None else None
        if stream is None or query.get("s") != stream.id:
            return Response(b'{"error": "kein Plugin"}', status=404, headers=CORS)
        try:
            after = int(query.get("after", "-1"))
        except ValueError:
            return error_response("after")
        seq, frame = stream.wait_frame(after, 1.0)
        if seq == after or not frame:
            return Response(status=204, content_type="text/plain", headers=CORS)
        return Response(frame, "image/jpeg", headers={**CORS, "X-Seq": str(seq)})

    def _input(self, body: dict[str, Any]) -> Any:
        """POST /board/input {"s", "type", ...} -> Eingabe ans Plugin (Qt-Hauptthread)."""
        from backend.miku.server import Response

        stream = self.host.stream if self.host is not None else None
        if stream is None or body.get("s") != stream.id:
            return Response(b'{"error": "kein Plugin"}', status=404, headers=CORS)
        stream.input.emit({key: value for key, value in body.items() if key != "s"})
        return Response(status=204, content_type="text/plain", headers=CORS)

    # --- Plugins zeigen und bedienen -----------------------------------------------------------
    def board_view(self, path: str) -> TemplateView | None:
        if self.server is None or self.host is None:
            return None
        title = plugin_name(path)
        url = self.server.url("/board/plugin.html", {"s": self.host.stream.id, "t": title})
        return TemplateView("plugin_board", {"title": title, "url": url})

    def show(self, path: str) -> TemplateView | None:
        """Plugin auf die Anzeige (Fenster bei Bedarf öffnen) - aus jedem Thread."""
        if self.host is None:
            raise RuntimeError("Plugins gibt es nur in der laufenden App")
        self.host.run_in_main(lambda: self.host.show(path))
        return self.board_view(path)

    def call(self, tool: PluginTool, arguments: dict[str, Any]) -> tuple[Any, TemplateView | None]:
        """Werkzeug eines Plugins ausführen (Qt-Hauptthread); danach das Plugin zeigen ("board", Standard)."""
        if self.host is None:
            raise RuntimeError("Plugins gibt es nur in der laufenden App")
        host = self.host

        def action() -> Any:
            if tool.window:   # Zustand lebt im Fenster (z. B. der Countdown des Timers)
                handler = getattr(host.widget(tool.plugin_path), "assistant_call", None)
                if not callable(handler):
                    raise RuntimeError(f"{tool.plugin_name}: PluginWidget hat kein assistant_call")
                return handler(tool.tool, arguments)
            handler = getattr(host.module(tool.plugin_path), "assistant_call", None)
            if not callable(handler):
                raise RuntimeError(f"{tool.plugin_name}: assistant_call fehlt in der Plugin-Datei")
            result = handler(tool.tool, arguments)
            widget = host.widget(tool.plugin_path, create=False)
            refresh = getattr(widget, "on_assistant_change", None)
            if callable(refresh):   # offenes Fenster nachziehen
                try:
                    refresh(tool.tool, arguments, result)
                except Exception:  # noqa: BLE001  # Anzeige - der Aufruf selbst hat geklappt
                    log.exception("on_assistant_change in %s fehlgeschlagen", tool.plugin_path)
            return result

        result = host.run_in_main(action)
        view = None
        if tool.board:
            try:
                view = self.show(tool.plugin_path)
            except Exception:  # noqa: BLE001  # Anzeige - der Aufruf selbst hat geklappt
                log.exception("%s ließ sich nicht anzeigen", tool.plugin_path)
        return result, view

    def path_of(self, widget: Any) -> str | None:
        if self.host is None:
            return None
        return next((path for path, open_widget in self.host.widgets.items() if open_widget is widget), None)

    def resolve(self, plugin: Any) -> str | None:
        """Pfad zu services.push(plugin): absolut, relativ zum Plugin-Ordner oder Name."""
        text = str(plugin or "")
        if os.path.isabs(text) and os.path.isfile(text):
            return text
        if self.available and (self.root / text).is_file():
            return str(self.root / text)
        return self.find(os.path.splitext(os.path.basename(text))[0])


def install_services(runtime: PluginRuntime) -> None:
    """Modul "services" für die Plugins (Ersatz für services.py der Toolbar). Ein echtes bleibt, wo es eins gibt."""
    if "services" in sys.modules and not getattr(sys.modules["services"], "PDA_SHIM", False):
        return
    module = types.ModuleType("services")
    module.PDA_SHIM = True
    module.ASSISTANT_PLUGIN = ""

    def announce(text: str, title: str, view: Any = None) -> None:
        from backend import api
        from backend.assistant import AssistantReply

        threading.Thread(target=lambda: api._announce_reply(AssistantReply(text, view), title, "Plugin", "popup",
                                                            speak=True), name="plugin-say", daemon=True).start()

    def say(text: Any) -> bool:
        """Der Assistent sagt text (das Popup öffnet sich), z. B. wenn ein Timer abläuft. Darf [aktionen] enthalten."""
        announce(str(text or ""), "Meldung")
        return True

    def push(plugin: Any, data: Any = None) -> bool:
        """Plugin auf die Anzeige holen und ihm data geben (PluginWidget.on_push)."""
        if plugin == module.ASSISTANT_PLUGIN or not plugin:
            return say(data if isinstance(data, str) else (data or {}).get("text", ""))
        path = runtime.resolve(plugin)
        if path is None or runtime.host is None:
            return False

        def deliver() -> None:
            widget = runtime.host.widget(path)
            handler = getattr(widget, "on_push", None)
            if callable(handler):
                handler(data)

        runtime.host.run_in_main(deliver)
        announce(plugin_name(path), plugin_name(path), runtime.show(path))
        return True

    def reveal(widget: Any) -> bool:
        path = runtime.path_of(widget)
        if path is None:
            return False
        announce(plugin_name(path), plugin_name(path), runtime.show(path))
        return True

    def bring_to_front(window: Any) -> None:
        window.show()
        window.raise_()
        window.activateWindow()

    module.say, module.push, module.reveal, module.bring_to_front = say, push, reveal, bring_to_front
    sys.modules["services"] = module


plugin_runtime = PluginRuntime()


def google_replaces() -> frozenset[str]:
    """Kalender-Werkzeuge der Toolbar treten zurück, solange der Google-Kalender angemeldet ist und antwortet
    (bevorzugt). Antwortet er nicht, übernimmt der lokale Kalender (backend/plugins/calendar_sync.py)."""
    from backend import config
    from backend.plugins import calendar_sync

    names = config.PLUGIN_TOOLS_REPLACED_BY_GOOGLE
    if calendar_sync.calendar_sync is not None:
        return calendar_sync.calendar_sync.replaced_tools(names)
    return names if (config.GOOGLE_DIR / "token.json").is_file() else frozenset()


def configure(root: Path | None, exclude: frozenset[str]) -> PluginRuntime:
    plugin_runtime.root = Path(root) if root else None
    plugin_runtime.exclude = exclude
    plugin_runtime.replaced = google_replaces
    return plugin_runtime
