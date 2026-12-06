"""Lokaler Kalender als Rückfall für den Google-Kalender.

Der Kalender der Toolbar (Plugin "Kalender", .ics-Dateien) kann Google als iCal-Abo eintragen (Knopf "Abo (URL)",
private iCal-Adresse) und hält davon eine Kopie in seinem Zwischenspeicher - aufgefrischt aber nur, solange sein
Fenster offen ist. Dieser Hintergrund-Abgleich:

  1. frischt alle Abos des lokalen Kalenders alle config.CALENDAR_SYNC_INTERVAL_S auf - auch bei geschlossenem
     Fenster. Fällt die Verbindung aus, bleibt der zuletzt geladene Stand (halbwegs aktuell) erhalten.
  2. prüft dabei, ob der Google-Kalender antwortet (list_calendar_events über den MCP-Server). Solange er antwortet,
     treten die Kalender-Werkzeuge des Plugins zurück (Google bevorzugt, backend/plugins/runtime.py). Antwortet er
     nicht (Anmeldung abgelaufen, offline, Fehler bei Google), bekommt der Assistent sie zurück - mit dem
     gespeicherten Stand des Abos. Beim nächsten erfolgreichen Abgleich ist wieder Google dran.
"""
from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

PLUGIN_NAME = "Kalender"
START_DELAY_S = 45   # erst nach dem Hochfahren (Assistent, MCP-Server)


class CalendarSync:
    def __init__(self, runtime: Any, probe: Callable[[], bool], token_file: Path, interval_s: float = 600,
                 start_delay_s: float = START_DELAY_S):
        self.runtime = runtime              # backend/plugins/runtime.py: PluginRuntime
        self.probe = probe                  # True = Google-Kalender antwortet
        self.token_file = Path(token_file)
        self.interval_s = interval_s
        self.start_delay_s = start_delay_s
        self.google_ok = True               # bis zur ersten Prüfung: Google bevorzugt
        self.last_check: float | None = None
        self.last_refresh: float | None = None
        self.subscriptions = 0
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    # --- Lauf -------------------------------------------------------------------------------------
    def start(self) -> Callable[[], None]:
        self._thread = threading.Thread(target=self._loop, name="calendar-sync", daemon=True)
        self._thread.start()
        return self.stop

    def stop(self) -> None:
        self._stop.set()

    def _loop(self) -> None:
        if self._stop.wait(self.start_delay_s):
            return
        while not self._stop.is_set():
            try:
                self.run_once()
            except Exception:  # noqa: BLE001  # Hintergrund: nur protokollieren, beim nächsten Mal wieder
                log.exception("Kalender-Abgleich fehlgeschlagen")
            if self._stop.wait(self.interval_s):
                return

    def run_once(self) -> None:
        self.check_google()
        self.refresh_local()

    # --- Google prüfen ----------------------------------------------------------------------------------
    def check_google(self) -> bool:
        """Nur mit Google-Anmeldung (token.json); ohne ist der lokale Kalender ohnehin dran."""
        if not self.token_file.is_file():
            return False
        try:
            ok = bool(self.probe())
        except Exception:  # noqa: BLE001
            ok = False
        if ok != self.google_ok:
            log.info("Google-Kalender %s - %s", "antwortet wieder" if ok else "antwortet nicht",
                     "Google bevorzugt" if ok else "lokaler Kalender (Abo-Zwischenspeicher) übernimmt")
        self.google_ok = ok
        self.last_check = time.time()
        return ok

    # --- lokalen Kalender auffrischen ------------------------------------------------------------------
    def refresh_local(self) -> bool:
        """Abos des Kalender-Plugins neu laden; True, wenn sich etwas geändert hat."""
        path = self.runtime.find(PLUGIN_NAME) if self.runtime.available else None
        if path is None or self.runtime.host is None:
            return False
        host = self.runtime.host
        module = host.run_in_main(lambda: host.module(path))   # Plugins lädt nur der Hauptthread
        load, is_subscription, refresh = (getattr(module, name, None) for name in
                                          ("load_config", "is_subscription", "refresh_subscriptions"))
        if not (callable(load) and callable(is_subscription) and callable(refresh)):
            log.warning("Kalender-Plugin ohne Abo-Funktionen - kein Abgleich")
            return False
        entries = [entry for entry in load() if is_subscription(entry)]
        self.subscriptions = len(entries)
        if not entries:
            return False
        changed = bool(refresh(entries, self.interval_s / 2))   # Netz und Dateien - hier im Hintergrund
        self.last_refresh = time.time()
        return changed

    def replaced_tools(self, names: frozenset[str]) -> frozenset[str]:
        """Werkzeuge, die Google gerade übernimmt: alle, solange Google angemeldet ist und antwortet."""
        return names if self.token_file.is_file() and self.google_ok else frozenset()


calendar_sync: CalendarSync | None = None   # setzt backend/desktop/application.py
