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

from backend import api, api_keys, config, proactive
from backend.assistant.skills import start_triggers
from backend.bridge.function_registry import FunctionRegistry
from backend.companion_models import is_model, model_entry
from backend.desktop.companion_window import CompanionWindow
from backend.desktop.hotkey import GlobalHotkey
from backend.desktop.popup_window import PopupWindow
from backend.desktop.screens import ScreenWatcher
from backend.desktop.tray_icon import TrayIcon
from backend.desktop.web_view import WebView
from backend.desktop.clipboard import ClipboardWriter
from backend.plugins import calendar_sync
from backend.plugins.host import PluginHost
from backend.plugins.runtime import configure as configure_plugins, plugin_runtime
from backend.events import (CHARACTER, COMPANION, COMPANION_LAP, COMPANION_READY, FIGURE, POPUP_ENLARGED,
                            PROACTIVE_NOTICE, STOP_SPEAKING, VOICE_INPUT, EventBus, events)

log = logging.getLogger(__name__)

VOICE_HINT_MS = 4000   # Hinweis des Sprach-Makros am Tray-Icon ("Ich höre zu …")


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


def create_companion(popup: PopupWindow, miku_url: str = "") -> CompanionWindow | None:
    """3D-Begleiter neben dem Popup; ohne Python-Funktionen, er hört nur auf Ereignisse.
    miku_url: Miku-Viewer im Begleiter-Modus (backend/miku/server.py) - die Figur "Miku" lädt ihn statt der
    GLB-Seite; Miku meldet sich über FIGURE beim Popup (Stimme, Fähigkeiten)."""
    if not config.COMPANION_ENABLED:
        return None
    query = companion_query(config.COMPANION_MODEL)
    view = WebView(config.COMPANION_PAGE, FunctionRegistry({}), events, "transparent",
                   notifications=frozenset({COMPANION_READY, COMPANION_LAP, FIGURE}), query=query)
    home = QUrl.fromLocalFile(str(config.COMPANION_PAGE))
    if query:
        home.setQuery(query)
    companion = CompanionWindow(view, popup, events, home_url=home.toString(), miku_url=miku_url)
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
        elif name == CHARACTER and isinstance(payload, dict):
            popup.stage_requested.emit(payload.get("mode") == "internal")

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


class VoiceShortcut:
    """Sprach-Makro: der erste Druck startet die Aufnahme, der zweite beendet sie (spätestens nach
    max_recording_s). Erkennen und Beantworten laufen im Hintergrund (answer, z. B. api._answer_by_voice),
    die Antwort kommt als proaktive Meldung. Bis dahin zählt kein weiterer Druck.

    Jeden Zustand meldet es als Ereignis VOICE_INPUT ans Popup; hint(text) zeigt Hinweise auch bei
    geschlossenem Popup (Benachrichtigung am Tray-Icon)."""

    def __init__(self, start: Callable[[], None] = api.start_recording, stop: Callable[[], str] = api.stop_recording,
                 answer: Callable[[str], Any] = api._answer_by_voice, event_bus: EventBus = events,
                 hint: Callable[[str], None] = lambda text: None, hotkey: str = config.VOICE_HOTKEY,
                 max_recording_s: float = config.VOICE_MAX_RECORDING_S,
                 listening_hint: Callable[[], bool] = lambda: True):
        self._start, self._stop, self._answer = start, stop, answer
        self._events = event_bus
        self._hint = hint
        self._hotkey = hotkey
        self._max_recording_s = max_recording_s
        self._listening_hint = listening_hint   # "Ich höre zu …" zeigen? Nicht nötig, wenn ein Startton kommt
        self._lock = threading.Lock()
        self._recording = 0   # Nummer der laufenden Aufnahme - ein alter Zeitgeber beendet keine neue
        self.state = "idle"

    def press(self) -> None:
        with self._lock:
            if self.state == "idle":
                self._begin()
            elif self.state == "recording":
                self._finish()
            # erkennt oder antwortet gerade: Druck ignorieren

    def _begin(self) -> None:
        try:
            self._start()
        except Exception as error:  # noqa: BLE001  # z. B. kein Mikrofon - als Hinweis zeigen
            log.warning("Sprach-Makro: Aufnahme nicht gestartet: %s", error)
            self._set("idle", str(error))
            self._hint(str(error))
            return
        self._recording += 1
        timer = threading.Timer(self._max_recording_s, self._time_up, args=(self._recording,))
        timer.daemon = True
        timer.start()
        self._set("recording")
        if self._listening_hint():
            self._hint(f"Ich höre zu … Zum Abschicken nochmal {self._hotkey} drücken.")

    def _time_up(self, recording: int) -> None:
        with self._lock:
            if self.state == "recording" and recording == self._recording:
                self._finish()

    def _finish(self) -> None:
        self._set("transcribing")
        threading.Thread(target=self._run, name="voice-shortcut", daemon=True).start()

    def _run(self) -> None:
        error = ""
        try:
            question = self._stop().strip()
            if question:
                self._set("thinking")
                self._answer(question)
            else:
                error = "Ich habe nichts verstanden."
        except Exception as failure:  # noqa: BLE001  # Hintergrund-Thread: zeigen und weiter bereit sein
            log.exception("Sprach-Makro fehlgeschlagen")
            error = str(failure) or "Die Spracheingabe ist fehlgeschlagen."
        with self._lock:
            self._set("idle", error)
        if error:
            self._hint(error)

    def _set(self, state: str, error: str = "") -> None:
        self.state = state
        self._events.publish(VOICE_INPUT, {"state": state, "error": error} if error else {"state": state})


class Application:
    """Verbindet Tray-Icon und Popup mit der laufenden QApplication."""

    def __init__(self, qt_app: QApplication):
        qt_app.setQuitOnLastWindowClosed(False)
        try:   # frühere Key-Dateien (gemini-api-key.txt …) und mcp_servers/.env in die .env übernehmen
            api_keys.migrate_legacy_files()
            api_keys.migrate_legacy_env()
        except Exception:  # noqa: BLE001  # die App startet trotzdem; der Key fehlt dann eben
            log.exception("Keys nicht in die .env übernommen")

        configure_plugins(config.PLUGINS_DIR, config.PLUGINS_EXCLUDE)
        self.popup = create_popup()
        try:   # Miku (backend/miku/): lokaler Server für den Viewer, Darstellung intern/extern
            figure = api.character()
        except Exception:  # noqa: BLE001  # ohne Miku läuft der PDA wie bisher
            log.exception("Miku nicht verfügbar")
            figure = {"mode": "external", "companion_url": ""}
        self.companion = create_companion(self.popup, figure.get("companion_url", ""))
        self.popup.set_stage(figure.get("mode") == "internal")
        if self.companion is not None:
            self.companion.set_internal(figure.get("mode") == "internal")
        # Qt-Plugins der Toolbar (backend/plugins/): Fenster liegen verdeckt unter dem Popup, die Anzeige zeigt sie
        qt_app.setProperty("toolbar_theme", "dark")   # Plugins der Toolbar lesen ihr Farbschema hier
        self.plugin_host = PluginHost(self.popup.content, zoom=self.popup.content.zoomFactor)
        plugin_runtime.attach(self.plugin_host, api._miku_server() if config.MIKU_ENABLED else None)
        # Lokaler Kalender als Rückfall für Google: Abos auffrischen, bei Ausfall übernimmt er (calendar_sync.py)
        self.stop_calendar_sync = lambda: None
        if config.CALENDAR_SYNC_INTERVAL_S > 0 and plugin_runtime.available:
            calendar_sync.calendar_sync = calendar_sync.CalendarSync(
                plugin_runtime, api._google_calendar_ok, config.GOOGLE_DIR / "token.json",
                config.CALENDAR_SYNC_INTERVAL_S)
            self.stop_calendar_sync = calendar_sync.calendar_sync.start()
        self.clipboard = ClipboardWriter()
        api._clipboard = self.clipboard.copy   # Bilder-/GIF-Suche: Klick kopiert (api.copy_media)
        self.tray = TrayIcon(config.TRAY_ICON, config.APP_NAME)
        self.popup.anchor = self.tray.anchor
        self.popup.tray_geometry = self.tray.geometry
        self.tray.left_clicked.connect(self.popup.toggle_at_anchor)
        # Beamer/Monitor an- oder abgesteckt, dupliziert, Auflösung oder Skalierung geändert: live anpassen
        self.screens = ScreenWatcher(qt_app)
        self.screens.changed.connect(self.adapt_to_screens)
        self.tray.quit_requested.connect(qt_app.quit)
        self.tray.show()

        # Proaktive Meldungen: Das Tastenkürzel zeigt den Kalender von heute, das Tray-Menü die Vorführung.
        self.proactive = ProactiveTrigger()
        self.hotkey = GlobalHotkey(config.PROACTIVE_HOTKEY)
        self.hotkey.triggered.connect(lambda: self.proactive.fire(proactive.CALENDAR))
        self.tray.proactive_test_requested.connect(lambda: self.proactive.fire(proactive.DEMO))
        open_when_page_loaded(self.popup)   # beim Start mit dem Ladebildschirm öffnen
        self.tray.messageClicked.connect(self.popup.show_requested.emit)
        # Sprach-Makro: Frage einsprechen, ohne das Popup zu öffnen - die Antwort meldet sich von selbst
        self.voice = VoiceShortcut(hint=self.voice_hint, listening_hint=lambda: not api._record_cue_on())
        self.voice_hotkey = GlobalHotkey(config.VOICE_HOTKEY)
        self.voice_hotkey.triggered.connect(self.voice.press)
        shortcuts = [f"Kalender: {config.PROACTIVE_HOTKEY}"] if self.hotkey.registered else []
        if self.voice_hotkey.registered:
            shortcuts.append(f"Sprechen: {config.VOICE_HOTKEY}")
        if shortcuts:
            self.tray.setToolTip(f"{config.APP_NAME} - " + ", ".join(shortcuts))

        self._unsubscribe = [forward_popup_events(self.popup, events),
                             forward_speech_stop(events),
                             forward_proactive_notices(self.tray, self.popup, events)]
        self.watcher = api._proactive_watcher() if config.PROACTIVE_WATCH else None
        if self.watcher is not None:
            self.watcher.start()   # meldet sich von selbst bei Mails, Aufgaben und Terminen
        self.stop_triggers = start_triggers()   # autonome Fähigkeiten, z. B. Reise-Erinnerung
        if config.MIKU_ENABLED and config.MIKU_TTS_PRELOAD:   # Miku-Stimme gleich laden, nicht erst bei der 1. Meldung
            threading.Thread(target=api._warm_up_voice, name="voice-warm-up", daemon=True).start()
        self.popup.opened.connect(api._wake_voice)   # nach Leerlauf entladen: beim Öffnen wieder laden
        qt_app.aboutToQuit.connect(self.shutdown)

    def voice_hint(self, text: str) -> None:
        """Hinweis des Sprach-Makros - bei offenem Popup zeigt es das Popup selbst (VOICE_INPUT)."""
        if not self.popup.isVisible():
            self.tray.notify_requested.emit(config.APP_NAME, text, VOICE_HINT_MS)

    def adapt_to_screens(self) -> None:
        self.popup.adapt_to_screens()
        if self.companion is not None and self.companion.isVisible():
            self.companion.follow()   # Größe hängt an der Bildschirmhöhe, auch wenn das Popup gleich bleibt

    def shutdown(self) -> None:
        """Bridge-Thread beenden und Web-View freigeben (vermeidet WebEngine-Warnungen)."""
        self.stop_triggers()
        self.stop_calendar_sync()
        self.screens.stop()
        if self.watcher is not None:
            self.watcher.stop()
        for unsubscribe in self._unsubscribe:
            unsubscribe()
        self._unsubscribe = []
        self.hotkey.unregister()
        self.voice_hotkey.unregister()
        self.tray.hide()
        self.popup.hide()
        if self.companion is not None:
            self.companion.release()
            self.companion.hide()
            self.companion.content.close_bridge()
            self.companion.content.deleteLater()
        api._clipboard = None
        server = api._miku_server() if config.MIKU_ENABLED else None
        if server is not None:
            server.stop()
        self.popup.release_desktop_resources()
        self.popup.content.close_bridge()
        self.popup.content.deleteLater()
