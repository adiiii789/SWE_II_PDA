"""Setzt die Bausteine zusammen (Composition Root)."""
from __future__ import annotations

import json
import logging
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from PyQt5.QtCore import QRect, QUrl, QUrlQuery
from PyQt5.QtWidgets import QApplication

from backend import api, api_keys, config
from backend.assistant.skills import start_triggers
from backend.bridge.function_registry import FunctionRegistry
from backend.companion_models import is_model, model_entry
from backend.desktop.companion_window import CompanionWindow
from backend.desktop.hotkey import GlobalHotkey
from backend.desktop.popup_window import PopupWindow
from backend.desktop.screens import ScreenWatcher
from backend.desktop.tray_icon import TrayIcon
from backend.desktop.web_view import WebView
from backend.events import (COMPANION, COMPANION_LAP, COMPANION_READY, POPUP_ENLARGED, PROACTIVE_NOTICE,
                            STOP_SPEAKING, EventBus, events)

log = logging.getLogger(__name__)


def create_popup() -> PopupWindow:
    # COMPANION: Zustand und Gesten für den 3D-Begleiter, sofort und am Bridge-Thread vorbei
    # STOP_SPEAKING: Vorlesen anhalten, ohne auf eine laufende Antwort zu warten (forward_speech_stop)
    view = WebView(config.POPUP_PAGE, FunctionRegistry.from_module(api), events, config.POPUP_BACKGROUND,
                   notifications=frozenset({COMPANION, STOP_SPEAKING}))
    return PopupWindow(view)


def companion_query(model: Path) -> str:
    """Startmodell an die Seite des Begleiters übergeben (frontend/companion.js), falls vorhanden - samt
    seiner Einstellungen (backend/companion_models.py). Wählt der Nutzer ein anderes, schickt das Popup es."""
    if not is_model(model):
        return ""
    entry = model_entry(model)
    query = QUrlQuery()
    query.addQueryItem("model", entry["url"])
    query.addQueryItem("options", json.dumps(entry["options"]))
    return query.toString(QUrl.FullyEncoded)


def create_companion(popup: PopupWindow) -> CompanionWindow | None:
    """3D-Begleiter neben dem Popup; ohne Python-Funktionen, er hört nur auf Ereignisse."""
    if not config.COMPANION_ENABLED:
        return None
    view = WebView(config.COMPANION_PAGE, FunctionRegistry({}), events, "transparent",
                   notifications=frozenset({COMPANION_READY, COMPANION_LAP}), query=companion_query(config.COMPANION_MODEL))
    companion = CompanionWindow(view, popup, events)
    popup.companion_geometry = lambda: companion.geometry() if companion.isVisible() else QRect()
    popup.side_reserve = companion.reserve
    return companion


def forward_popup_events(popup: PopupWindow, event_bus: EventBus) -> Callable[[], None]:
    """Ereignisse fürs Fenster (z. B. vergrößern) ans Popup weiterleiten; gibt die Abmeldung zurück.

    Der Handler kennt nur das Popup, nicht die Application - sonst entstünde ein
    Referenzzyklus und Qt-Objekte würden erst irgendwann vom GC freigegeben.
    """
    def forward(name: str, payload: Any) -> None:
        # Läuft im Thread des Senders - deshalb über das Signal statt direkt am Fenster.
        if name == POPUP_ENLARGED:
            popup.enlarge_requested.emit(bool(payload))

    return event_bus.subscribe(forward)


def forward_speech_stop(event_bus: EventBus) -> Callable[[], None]:
    """Stopp-Knopf und Escape im Popup (STOP_SPEAKING) halten das Vorlesen sofort an. Gibt die Abmeldung zurück."""
    def forward(name: str, payload: Any) -> None:  # noqa: ARG001 (EventHandler)
        if name == STOP_SPEAKING:
            api.stop_speaking()

    return event_bus.subscribe(forward)


def forward_proactive_notices(tray: TrayIcon, popup: PopupWindow, event_bus: EventBus,
                              open_popup: bool = config.PROACTIVE_OPEN_POPUP) -> Callable[[], None]:
    """Proaktive Meldungen (backend/proactive.py) sichtbar machen: das Popup öffnet sich von selbst
    wie bei einem Klick aufs Tray-Icon - oder (open_popup=False) eine Systembenachrichtigung,
    deren Klick das Popup öffnet. Gibt die Abmeldung zurück."""
    def forward(name: str, payload: Any) -> None:
        if name != PROACTIVE_NOTICE:
            return
        # Läuft im Thread des Auslösers - deshalb über Signale. "display" setzt die Einstellung im Popup.
        if payload.get("display", "popup" if open_popup else "notice") == "popup":
            popup.show_requested.emit()
        else:
            tray.notify_requested.emit(payload["title"], payload["text"], config.PROACTIVE_NOTICE_MS)

    return event_bus.subscribe(forward)


def open_when_page_loaded(popup: PopupWindow, open_popup: bool = config.STARTUP_OPEN_POPUP) -> None:
    """Beim Programmstart das Popup mit dem Ladebildschirm zeigen - sobald die Seite da ist, sonst
    sähe man kurz nur die leere Fensterfläche."""
    if not open_popup:
        return

    def show(_ok: bool) -> None:
        popup.content.loadFinished.disconnect(show)
        popup.show_requested.emit()

    popup.content.loadFinished.connect(show)


class ProactiveTrigger:
    """Startet eine proaktive Meldung im Hintergrund - das Sprachmodell braucht ein paar Sekunden,
    Tray und Tastenkürzel sollen so lange nicht blockieren. Solange eine läuft, zählt kein weiterer Druck."""

    def __init__(self, send: Callable[[str], Any] = api.proactive_message):
        self._send = send
        self._busy = threading.Lock()

    def fire(self, occasion: str = "demo") -> bool:
        """Gibt False zurück, wenn gerade schon eine Meldung entsteht."""
        if not self._busy.acquire(blocking=False):
            return False
        threading.Thread(target=self._run, args=(occasion,), name="proactive", daemon=True).start()
        return True

    def _run(self, occasion: str) -> None:
        try:
            self._send(occasion)
        except Exception:  # noqa: BLE001  # Hintergrund-Thread: nur protokollieren
            log.exception("Proaktive Meldung %r fehlgeschlagen", occasion)
        finally:
            self._busy.release()


class Application:
    """Verbindet Tray-Icon und Popup mit der laufenden QApplication."""

    def __init__(self, qt_app: QApplication):
        qt_app.setQuitOnLastWindowClosed(False)
        try:   # frühere Key-Dateien (gemini-api-key.txt …) und mcp_servers/.env in die .env übernehmen
            api_keys.migrate_legacy_files()
            api_keys.migrate_legacy_env()
        except Exception:  # noqa: BLE001  # die App startet trotzdem; der Key fehlt dann eben
            log.exception("Keys nicht in die .env übernommen")

        self.popup = create_popup()
        self.companion = create_companion(self.popup)
        self.tray = TrayIcon(config.TRAY_ICON, config.APP_NAME)
        self.popup.anchor = self.tray.anchor
        self.popup.tray_geometry = self.tray.geometry
        self.tray.left_clicked.connect(self.popup.toggle_at_anchor)
        # Beamer/Monitor an- oder abgesteckt, dupliziert, Auflösung oder Skalierung geändert: live anpassen
        self.screens = ScreenWatcher(qt_app)
        self.screens.changed.connect(self.adapt_to_screens)
        self.tray.quit_requested.connect(qt_app.quit)
        self.tray.show()

        # Proaktive Meldungen: Test-Makro (Tastenkürzel) und Tray-Menü lösen die Vorführung aus.
        self.proactive = ProactiveTrigger()
        self.hotkey = GlobalHotkey(config.PROACTIVE_HOTKEY)
        self.hotkey.triggered.connect(self.proactive.fire)
        self.tray.proactive_test_requested.connect(self.proactive.fire)
        open_when_page_loaded(self.popup)   # beim Start mit dem Ladebildschirm öffnen
        self.tray.messageClicked.connect(self.popup.show_requested.emit)
        if self.hotkey.registered:
            self.tray.setToolTip(f"{config.APP_NAME} - Test-Meldung: {config.PROACTIVE_HOTKEY}")

        self._unsubscribe = [forward_popup_events(self.popup, events),
                             forward_speech_stop(events),
                             forward_proactive_notices(self.tray, self.popup, events)]
        self.watcher = api._proactive_watcher() if config.PROACTIVE_WATCH else None
        if self.watcher is not None:
            self.watcher.start()   # meldet sich von selbst bei Mails, Aufgaben und Terminen
        self.stop_triggers = start_triggers()   # autonome Fähigkeiten, z. B. Reise-Erinnerung
        qt_app.aboutToQuit.connect(self.shutdown)

    def adapt_to_screens(self) -> None:
        self.popup.adapt_to_screens()
        if self.companion is not None and self.companion.isVisible():
            self.companion.follow()   # Größe hängt an der Bildschirmhöhe, auch wenn das Popup gleich bleibt

    def shutdown(self) -> None:
        """Bridge-Thread beenden und Web-View freigeben (vermeidet WebEngine-Warnungen)."""
        self.stop_triggers()
        self.screens.stop()
        if self.watcher is not None:
            self.watcher.stop()
        for unsubscribe in self._unsubscribe:
            unsubscribe()
        self._unsubscribe = []
        self.hotkey.unregister()
        self.tray.hide()
        self.popup.hide()
        if self.companion is not None:
            self.companion.release()
            self.companion.hide()
            self.companion.content.close_bridge()
            self.companion.content.deleteLater()
        self.popup.release_desktop_resources()
        self.popup.content.close_bridge()
        self.popup.content.deleteLater()
