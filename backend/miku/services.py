"""Miku-Stimme als eigener Dienst (miku_tts/miku_tts_server.py) - übernommen aus der Toolbar ("3D Assistent.py").

Der Dienst liegt in einem eigenen Ordner mit eigener Python-Umgebung (venv/, eingerichtet mit
miku_tts/setup_tts.bat): Torch und RVC vertragen sich nicht mit PyQt5 in diesem Prozess. Er läuft als
Unterprozess auf einem freien Port von 127.0.0.1 und beendet sich selbst, wenn der PDA endet (--parent-pid).
Gestartet wird er erst beim ersten Sprechen - das Laden des Stimmmodells dauert. Wird er lange nicht gebraucht,
beendet ihn TtsService wieder (idle_stop_s) und gibt so den Speicher des Stimmmodells frei.
"""
from __future__ import annotations

import json
import logging
import os
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

CREATE_NO_WINDOW = 0x08000000


class LocalService:
    """Ein Hilfsdienst mit eigener venv in folder; das Skript versteht --port und --parent-pid."""

    script = ""
    label = ""
    setup_hint = ""
    ready_timeout_s = 60.0
    ready_poll_s = 0.5

    def __init__(self, folder: Path):
        self.folder = Path(folder)
        self._lock = threading.Lock()
        self._proc: subprocess.Popen | None = None
        self.port: int | None = None
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))   # localhost ohne Proxy

    # --- Einrichtung und Start --------------------------------------------------------
    def start_args(self) -> list[str]:
        return []

    def python_exe(self) -> Path:
        return self.folder / "venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")

    def installed(self) -> bool:
        return self.python_exe().is_file() and (self.folder / self.script).is_file()

    def running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def ensure_started(self) -> bool:
        """Dienst starten, falls eingerichtet und noch nicht gestartet."""
        with self._lock:
            if not self.installed():
                return False
            if self.running():
                return True
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", 0))
                self.port = probe.getsockname()[1]
            logs = self.folder / "logs"
            logs.mkdir(exist_ok=True)
            # Der Dienst schreibt in seine eigene Kopie des Handles - unsere kann gleich wieder zu
            with open(logs / "dienst_start.log", "w", encoding="utf-8") as start_log:
                self._proc = subprocess.Popen(
                    [str(self.python_exe()), self.script, "--port", str(self.port), "--parent-pid", str(os.getpid()),
                     *self.start_args()],
                    cwd=self.folder, stdout=start_log, stderr=subprocess.STDOUT,
                    creationflags=CREATE_NO_WINDOW if os.name == "nt" else 0)
            log.info("%s gestartet (Port %s)", self.label, self.port)
            return True

    def stop(self) -> None:
        with self._lock:
            proc, self._proc = self._proc, None
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(5)
            except subprocess.TimeoutExpired:
                proc.kill()

    # --- Zustand --------------------------------------------------------------------------
    def url(self, path: str) -> str:
        return f"http://127.0.0.1:{self.port}{path}"

    def status(self, start: bool = True) -> dict[str, Any]:
        """{"state": "missing" | "idle" | "starting" | "error" | "ready", "message", ...}.
        start: einen nicht laufenden Dienst dafür starten (sonst "idle")."""
        if not self.installed():
            return {"state": "missing", "message": f"Nicht eingerichtet: {self.setup_hint}"}
        if not self.running():
            if not start:
                return {"state": "idle", "message": "Startet beim ersten Sprechen"}
            self.ensure_started()
        if not self.running():
            return {"state": "error", "message": f"Dienst beendet - siehe {self.folder / 'logs'}"}
        try:
            with self._opener.open(self.url("/health"), timeout=3) as response:
                health = json.loads(response.read())
        except (OSError, ValueError):
            return {"state": "starting", "message": "Dienst startet …"}
        return self._state_from_health(health)

    def _state_from_health(self, health: dict[str, Any]) -> dict[str, Any]:
        return {**health, "state": "ready"}

    def wait_ready(self) -> dict[str, Any]:
        deadline = time.monotonic() + self.ready_timeout_s
        while time.monotonic() < deadline:
            state = self.status()
            if state["state"] in ("ready", "error", "missing"):
                return state
            time.sleep(self.ready_poll_s)
        return {"state": "error", "message": "Zeitüberschreitung beim Start"}


class TtsService(LocalService):
    """Miku-Stimme: Text -> Edge-TTS (online) -> RVC (lokal) -> WAV."""

    script = "miku_tts_server.py"
    label = "Miku-Stimme"
    setup_hint = "miku_tts/setup_tts.bat ausführen (oder PDA_MIKU_TTS_DIR auf eine eingerichtete Stimme setzen)"
    ready_poll_s = 1.0

    idle_check_s = 60.0

    def __init__(self, folder: Path, device: str = "auto", timeout_s: float = 180, ready_timeout_s: float = 300,
                 idle_stop_s: float = 0, clock=time.monotonic):
        super().__init__(folder)
        self.device = device if device in ("auto", "cpu", "dml") else "auto"
        self.timeout_s = timeout_s
        self.ready_timeout_s = ready_timeout_s
        self.idle_stop_s = idle_stop_s   # so lange nichts gesprochen: Dienst beenden (0 = nie)
        self._clock = clock
        self._last_used = clock()
        self._busy = 0
        self._usage_lock = threading.Lock()
        self._watcher: threading.Thread | None = None

    # --- Leerlauf: Stimmmodell aus dem Speicher nehmen ------------------------------------
    def ensure_started(self) -> bool:
        started = super().ensure_started()
        if started and self.idle_stop_s > 0 and self._watcher is None:
            self._watcher = threading.Thread(target=self._watch_idle, name="miku-tts-idle", daemon=True)
            self._watcher.start()
        return started

    def _watch_idle(self) -> None:
        while True:
            time.sleep(self.idle_check_s)
            self.stop_if_idle()

    def stop_if_idle(self) -> bool:
        """Dienst beenden, wenn er läuft, gerade nichts erzeugt und idle_stop_s lang nicht gebraucht wurde.
        Beim nächsten Sprechen startet er von selbst wieder. True, wenn beendet."""
        with self._usage_lock:   # gehalten bis zum Ende: ein Satz, der gerade anfängt, wartet und startet neu
            idle = self._busy == 0 and self._clock() - self._last_used >= self.idle_stop_s
            if self.idle_stop_s <= 0 or not idle or not self.running():
                return False
            log.info("%s %d min nicht gebraucht - beendet, um Speicher freizugeben",
                     self.label, self.idle_stop_s // 60)
            self.stop()
            return True

    def _use(self, delta: int) -> None:
        with self._usage_lock:
            self._busy += delta
            self._last_used = self._clock()

    def start_args(self) -> list[str]:
        return ["--device", self.device]

    def installed(self) -> bool:
        return super().installed() and (self.folder / "models").is_dir()

    def _state_from_health(self, health: dict[str, Any]) -> dict[str, Any]:
        if health.get("ready"):
            return {"state": "ready", "device": health.get("device"), "model": health.get("model")}
        if health.get("error"):
            return {"state": "error", "message": str(health["error"])}
        return {"state": "starting", "message": "Stimmmodell wird geladen …"}

    def synthesize(self, text: str, overrides: dict[str, Any] | None = None) -> bytes:
        """Text -> WAV-Bytes. overrides: z. B. {"voice", "f0_up_key", "rate"} statt tts_config.json.
        Scheitert DirectML, läuft der Dienst danach auf der CPU weiter (einmal neu gestartet)."""
        self._use(+1)
        try:
            return self._synthesize(text, overrides)
        finally:
            self._use(-1)

    def _synthesize(self, text: str, overrides: dict[str, Any] | None) -> bytes:
        state = self.wait_ready()
        if state["state"] != "ready":
            raise RuntimeError(state.get("message", "Miku-Stimme nicht bereit"))
        try:
            return self._post(text, overrides or {})
        except urllib.error.HTTPError as error:
            try:
                info = json.loads(error.read().decode("utf-8"))
            except (OSError, ValueError):
                info = {}
            if error.code == 500 and info.get("device") == "dml" and self.device != "cpu":
                log.warning("DirectML-Fehler - Miku-Stimme läuft ab jetzt auf der CPU: %s", info.get("error"))
                self.stop()
                self.device = "cpu"
                if self.wait_ready()["state"] == "ready":
                    return self._post(text, overrides or {})
            raise RuntimeError(info.get("error") or f"Miku-Stimme: HTTP {error.code}") from None
        except OSError as error:
            raise RuntimeError(f"Miku-Stimme nicht erreichbar: {error}") from None

    def _post(self, text: str, overrides: dict[str, Any]) -> bytes:
        body = json.dumps({**overrides, "text": text}).encode("utf-8")
        request = urllib.request.Request(self.url("/tts"), data=body, headers={"Content-Type": "application/json"})
        with self._opener.open(request, timeout=self.timeout_s) as response:
            return response.read()
