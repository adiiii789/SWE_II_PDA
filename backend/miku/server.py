"""Lokaler HTTP-Server für Miku (übernommen aus "3D Assistent.py" der Toolbar).

Warum ein Server? Der Viewer (frontend/miku/viewer.html) lädt Modelle und Raum per fetch (GLTFLoader), spielt
die Stimme über Web Audio und speichert seine Einstellungen (Blick-Kalibrierung, Stationen, Raum) - das geht
über file:// nicht. Der Server läuft im PDA-Prozess (Daemon-Threads), nur auf 127.0.0.1, auf einem freien Port.

  GET  /<datei>                 statische Dateien aus frontend/miku (nur dieser Ordner)
  GET  /<einstellung>.json      Einstellungen des Viewers aus config.MIKU_DATA_DIR      (Token)
  POST /<einstellung>.json      ... speichern - nur die Namen aus WRITABLE_JSON, nur JSON (Token)
  weitere Pfade                 registrieren Module selbst (add_get/add_post): /tts (backend/api.py),
                                /media/<id> (Bilder- und GIF-Suche, backend/integrations/media_search.py)

Zugang: Alles außer den statischen Dateien braucht das Token - als Header X-A3D-Token (frontend/miku/js/token.js
hängt ihn an jedes fetch) oder als ?k=… (Bilder in Ansichten). Sonst könnte jedes Programm auf dem PC, oder eine
Webseite, die den Port errät, Miku sprechen lassen oder ihre Einstellungen ändern. Das Token ist bei jedem Start neu.
"""
from __future__ import annotations

import hmac
import json
import logging
import re
import secrets
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlencode, urlparse

log = logging.getLogger(__name__)

TOKEN_HEADER = "X-A3D-Token"
MAX_JSON_BYTES = 16 * 1024
# Vom Viewer beschreibbare Dateien: Blick-Kalibrierung je Modus, Panel, Stationen, Stimme/Darstellung, Raum
WRITABLE_JSON = frozenset({"look_calibration_stage.json", "look_calibration_companion.json", "panel_state.json",
                           "stations.json", "viewer_settings.json", "room_state.json"})


@dataclass(frozen=True)
class Response:
    body: bytes = b""
    content_type: str = "application/json; charset=utf-8"
    status: int = 200
    headers: dict[str, str] = field(default_factory=dict)


def json_response(value: Any, status: int = 200) -> Response:
    return Response(json.dumps(value, ensure_ascii=False).encode("utf-8"), status=status)


def error_response(message: str, status: int = 400) -> Response:
    return json_response({"error": message}, status)


GetHandler = Callable[[str, dict[str, str]], Response]       # (Rest des Pfads, Query) -> Antwort
PostHandler = Callable[[dict[str, Any]], Response]           # JSON-Objekt -> Antwort


class AssetServer:
    def __init__(self, static_dir: Path, data_dir: Path, token: str | None = None):
        self.static_dir = Path(static_dir)
        self.data_dir = Path(data_dir)
        self.token = token or secrets.token_urlsafe(24)
        self._get: dict[str, GetHandler] = {}
        self._post: dict[str, tuple[PostHandler, int]] = {}
        self._server: ThreadingHTTPServer | None = None
        self._lock = threading.Lock()

    # --- Routen --------------------------------------------------------------------------
    def add_get(self, prefix: str, handler: GetHandler) -> None:
        """GET-Pfade, die mit prefix beginnen (z. B. "/media/"), gehen an handler (Token nötig)."""
        self._get[prefix] = handler

    def add_post(self, path: str, handler: PostHandler, max_bytes: int = MAX_JSON_BYTES) -> None:
        self._post[path] = (handler, max_bytes)

    # --- Start und Adressen ------------------------------------------------------------------
    def start(self) -> int:
        """Startet einmalig (Port 0 = das System wählt einen freien); gibt den Port zurück."""
        with self._lock:
            if self._server is None:
                handler = partial(_Handler, self, directory=str(self.static_dir))
                server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
                server.daemon_threads = True
                threading.Thread(target=server.serve_forever, name="miku-server", daemon=True).start()
                self._server = server
                log.info("Miku-Server läuft auf http://127.0.0.1:%d", server.server_address[1])
            return self._server.server_address[1]

    @property
    def port(self) -> int:
        return self.start()

    def stop(self) -> None:
        with self._lock:
            server, self._server = self._server, None
        if server is not None:
            server.shutdown()
            server.server_close()

    def url(self, path: str, query: dict[str, str] | None = None, with_token: bool = True) -> str:
        params = dict(query or {})
        if with_token:
            params["k"] = self.token
        return f"http://127.0.0.1:{self.port}{path}" + (f"?{urlencode(params)}" if params else "")

    def viewer_url(self, mode: str) -> str:
        """Adresse des Viewers: mode "stage" (Bühne im Popup) oder "companion" (Begleiter neben dem Popup)."""
        return self.url("/viewer.html", {"mode": mode})

    def authorized(self, sent: str) -> bool:
        return hmac.compare_digest(str(sent or ""), self.token)

    # --- Einstellungen des Viewers ------------------------------------------------------------
    def read_setting(self, name: str) -> bytes | None:
        try:
            return (self.data_dir / name).read_bytes()
        except OSError:
            return None

    def write_setting(self, name: str, value: dict[str, Any]) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        target = self.data_dir / name
        temporary = target.with_suffix(".tmp")
        temporary.write_text(json.dumps(value, indent=2, ensure_ascii=False), encoding="utf-8")
        temporary.replace(target)   # atomar: nie eine halb geschriebene Datei


_SETTING = re.compile(r"^/([a-z_]+\.json)$")


class _Handler(SimpleHTTPRequestHandler):
    """Statische Dateien aus frontend/miku, alles andere über die Routen des AssetServers."""

    def __init__(self, owner: AssetServer, *args: Any, **kwargs: Any):
        self.owner = owner
        super().__init__(*args, **kwargs)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 (API von http.server)
        pass   # kein Protokoll pro Anfrage

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def list_directory(self, path: Any) -> None:   # keine Ordnerlisten
        self.send_error(404)
        return None

    # --- Hilfen ------------------------------------------------------------------------------
    def _send(self, response: Response) -> None:
        self.send_response(response.status)
        self.send_header("Content-Type", response.content_type)
        self.send_header("Content-Length", str(len(response.body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in response.headers.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(response.body)

    def _query(self) -> dict[str, str]:
        return {key: values[0] for key, values in parse_qs(urlparse(self.path).query).items()}

    def _authorized(self) -> bool:
        sent = self.headers.get(TOKEN_HEADER) or self._query().get("k", "")
        if self.owner.authorized(sent):
            return True
        self._send(error_response("kein Zugriff", 403))
        return False

    def _read_json(self, limit: int) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= limit:
            raise ValueError("Anfrage leer oder zu groß")
        data = json.loads(self.rfile.read(length).decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("kein JSON-Objekt")
        return data

    # --- GET / POST -----------------------------------------------------------------------------
    def do_GET(self) -> None:  # noqa: N802 (API von http.server)
        path = urlparse(self.path).path
        setting = _SETTING.match(path)
        if setting and setting.group(1) in WRITABLE_JSON:
            if not self._authorized():
                return
            data = self.owner.read_setting(setting.group(1))
            self._send(Response(data) if data is not None else error_response("nicht gespeichert", 404))
            return
        for prefix, handler in self.owner._get.items():
            if path.startswith(prefix):
                if self._authorized():
                    self._send(self._run(lambda: handler(path[len(prefix):], self._query())))
                return
        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if not self._authorized():
            return
        setting = _SETTING.match(path)
        if setting and setting.group(1) in WRITABLE_JSON:
            try:
                self.owner.write_setting(setting.group(1), self._read_json(MAX_JSON_BYTES))
            except (OSError, ValueError) as error:
                self._send(error_response(str(error)))
                return
            self._send(Response(status=204, content_type="text/plain"))
            return
        route = self.owner._post.get(path)
        if route is None:
            self._send(error_response("unbekannter Pfad", 404))
            return
        handler, limit = route
        try:
            body = self._read_json(limit)
        except ValueError as error:
            self._send(error_response(str(error)))
            return
        self._send(self._run(lambda: handler(body)))

    @staticmethod
    def _run(call: Callable[[], Response]) -> Response:
        try:
            return call()
        except ValueError as error:
            return error_response(str(error))
        except Exception as error:  # noqa: BLE001  # ein Fehler darf den Server nicht stoppen
            log.exception("Fehler im Miku-Server")
            return error_response(f"{type(error).__name__}: {error}", 500)
