"""Bilder- und GIF-Suche (aus der Toolbar: "Bildersuche.py", "Gifsuche.py", "_web_images.py").

Werkzeuge fürs Sprachmodell:
  image_search(query)   Bilder im Internet (DuckDuckGo über ddgs, ohne Schlüssel)
  gif_search(query)     animierte GIFs über KLIPY (Schlüssel PDA_KLIPY_KEY, ⚙ → Zugangsdaten)
Die Treffer erscheinen als Raster auf der Anzeige (Vorlage media_grid.html.j2); ein Klick kopiert das Bild bzw. das
GIF in die Zwischenablage (api.copy_media). Das Modell bekommt nur die Anzahl - Titel und Adressen stammen von
fremden Seiten und könnten Anweisungen an das Modell enthalten (Prompt Injection).

Sicherheit (wie in der Toolbar):
  - Vorschaubilder lädt der PDA selbst und gibt sie über den lokalen Miku-Server weiter (GET /media/<id>, mit
    Token) - die Ansicht spricht keine fremden Server an. Ohne Server (PDA_MIKU=0) lädt die Ansicht sie direkt.
  - Nur öffentliche http(s)-Adressen, auch nach Weiterleitungen (Suchergebnisse könnten sonst auf Router, NAS oder
    Dienste auf diesem PC zeigen); nur JPEG, PNG, GIF, WebP (Inhaltstyp und Dateianfang geprüft), kein SVG;
    Größen- und Zeitlimit.
"""
from __future__ import annotations

import ipaddress
import json
import logging
import secrets
import socket
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from backend.assistant.tools import ToolResult, ToolSpec
from backend.views import TemplateView

log = logging.getLogger(__name__)

TIMEOUT_S = 15
USER_AGENT = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/130.0 Safari/537.36")
THUMB_MAX_BYTES = 3 * 1024 * 1024
FULL_MAX_BYTES = 15 * 1024 * 1024
MAX_IMAGES = 48
GIFS_PER_PAGE = 36
SAFESEARCH = "moderate"
REGION = "wt-wt"
KLIPY_URL = "https://api.klipy.com/api/v1/{key}/gifs/search"
KLIPY_FILTER = "medium"
PREVIEW_SIZES = ("sm", "xs", "md")     # bewegte Vorschau
COPY_SIZES = ("md", "hd", "sm")        # zum Kopieren (md: gute Größe für Chats)
STORE_ENTRIES = 400                    # so viele Treffer merkt sich der Store (für Vorschau und Kopieren)
THUMB_CACHE = 120                      # so viele Vorschaubilder im Speicher
_FORMATS = {"image/jpeg": b"\xff\xd8", "image/png": b"\x89PNG", "image/gif": b"GIF8", "image/webp": b"RIFF"}
PREFERENCE = "media_search"            # {"klipy_customer": zufällige Kennung} - KLIPY möchte eine


class MediaError(Exception):
    """Erwarteter Fehler beim Laden (Adresse gesperrt, kein Bild, zu groß …) - Text für Nutzer/Modell."""


# --- sicher laden -------------------------------------------------------------------------
def check_public_url(url: str) -> str:
    """Nur http(s) zu öffentlichen Adressen; gibt die URL zurück oder wirft MediaError."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise MediaError("nur http(s)")
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80))
    except (socket.gaierror, UnicodeError) as error:
        raise MediaError(f"Adresse unbekannt: {parts.hostname}") from error
    for info in infos:
        address = ipaddress.ip_address(info[4][0].split("%")[0])
        if not address.is_global:
            raise MediaError("Adresse nicht öffentlich")
    return url


class _CheckedRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_public_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


OPENER = urllib.request.build_opener(_CheckedRedirect())


def fetch_image(url: str, max_bytes: int) -> tuple[bytes, str]:
    """(Daten, Inhaltstyp) eines Bildes - nur JPEG/PNG/GIF/WebP, höchstens max_bytes."""
    request = urllib.request.Request(check_public_url(url), headers={"User-Agent": USER_AGENT,
                                                                     "Accept": "image/*"})
    try:
        with OPENER.open(request, timeout=TIMEOUT_S) as response:
            data = response.read(max_bytes + 1)
            declared = (response.headers.get_content_type() or "").lower()
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as error:
        raise MediaError(f"nicht ladbar: {getattr(error, 'reason', error)}") from None
    if len(data) > max_bytes:
        raise MediaError("zu groß")
    for mime, magic in _FORMATS.items():
        if data.startswith(magic) and (mime != "image/webp" or data[8:12] == b"WEBP"):
            if declared and not declared.startswith("image/") and declared != "application/octet-stream":
                raise MediaError("kein Bild")
            return data, mime
    raise MediaError("kein unterstütztes Bildformat")


# --- Suche ---------------------------------------------------------------------------------
def search_images(query: str) -> list[dict[str, Any]]:
    from ddgs import DDGS   # erst hier: lädt einiges

    results = DDGS().images(query, region=REGION, safesearch=SAFESEARCH, max_results=MAX_IMAGES)
    return [{"title": str(r.get("title") or ""), "full": str(r["image"]), "thumb": str(r["thumbnail"]),
             "page": str(r.get("url") or ""), "width": r.get("width"), "height": r.get("height")}
            for r in results or [] if r.get("thumbnail") and r.get("image")]


def search_gifs(query: str, key: str, customer: str) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode({"q": query, "page": 1, "per_page": GIFS_PER_PAGE, "customer_id": customer,
                                     "locale": "de", "content_filter": KLIPY_FILTER, "format_filter": "gif,jpg"})
    url = KLIPY_URL.format(key=urllib.parse.quote(key, safe="")) + "?" + params
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    try:
        with OPENER.open(request, timeout=TIMEOUT_S) as response:
            body = json.loads(response.read(2 * 1024 * 1024).decode("utf-8"))
    except urllib.error.HTTPError as error:   # Text ohne URL - die enthält den Schlüssel
        try:
            body = json.loads(error.read(65536).decode("utf-8"))
        except ValueError:
            raise MediaError(f"KLIPY antwortet mit HTTP {error.code}") from None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as error:
        raise MediaError(f"KLIPY nicht erreichbar: {getattr(error, 'reason', error)}") from None
    if not body.get("result"):
        messages = (body.get("errors") or {}).get("message") or ["unbekannter Fehler"]
        raise MediaError("KLIPY: " + " ".join(str(m) for m in messages))
    gifs = []
    for item in ((body.get("data") or {}).get("data") or []):
        files = item.get("file") or {}

        def pick(sizes: tuple[str, ...], fmt: str) -> dict | None:
            for size in sizes:
                entry = (files.get(size) or {}).get(fmt) or {}
                if entry.get("url"):
                    return entry
            return None

        preview, copy = pick(PREVIEW_SIZES, "gif"), pick(COPY_SIZES, "gif")
        if preview and copy:
            gifs.append({"title": str(item.get("title") or ""), "thumb": preview["url"], "full": copy["url"],
                         "width": copy.get("width"), "height": copy.get("height")})
    return gifs


# --- Store: Treffer, Vorschau-Proxy, Kopieren ------------------------------------------------------
@dataclass(frozen=True)
class MediaItem:
    kind: str        # "image" | "gif"
    title: str
    thumb: str
    full: str


class MediaStore:
    """Merkt sich Treffer unter zufälligen Kennungen; liefert Vorschaubilder (über den Miku-Server) und Originale."""

    def __init__(self) -> None:
        self._items: OrderedDict[str, MediaItem] = OrderedDict()
        self._thumbs: OrderedDict[str, tuple[bytes, str]] = OrderedDict()
        self._lock = threading.Lock()
        self.thumb_url: Callable[[str], str] | None = None   # setzt register(); None = direkt laden

    def register(self, server: Any) -> None:
        """Vorschaubilder über den Miku-Server (backend/miku/server.py) ausliefern: GET /media/<id>."""
        from backend.miku.server import Response, error_response

        def handle(rest: str, _query: dict[str, str]) -> Any:
            try:
                data, mime = self.thumbnail(rest)
            except (KeyError, MediaError) as error:
                return error_response(str(error), 404)
            return Response(data, mime, headers={"Cache-Control": "private, max-age=3600"})

        server.add_get("/media/", handle)
        self.thumb_url = lambda media_id: server.url(f"/media/{media_id}")

    def add(self, item: MediaItem) -> str:
        media_id = secrets.token_hex(8)
        with self._lock:
            self._items[media_id] = item
            while len(self._items) > STORE_ENTRIES:
                self._items.popitem(last=False)
        return media_id

    def item(self, media_id: str) -> MediaItem:
        with self._lock:
            return self._items[media_id]

    def src(self, media_id: str) -> str:
        return self.thumb_url(media_id) if self.thumb_url else self.item(media_id).thumb

    def thumbnail(self, media_id: str) -> tuple[bytes, str]:
        with self._lock:
            cached = self._thumbs.get(media_id)
        if cached:
            return cached
        result = fetch_image(self.item(media_id).thumb, THUMB_MAX_BYTES)
        with self._lock:
            self._thumbs[media_id] = result
            while len(self._thumbs) > THUMB_CACHE:
                self._thumbs.popitem(last=False)
        return result

    def original(self, media_id: str) -> tuple[bytes, str, MediaItem]:
        """Original zum Kopieren; geht es nicht, die Vorschau. (Daten, Inhaltstyp, Treffer)"""
        item = self.item(media_id)
        try:
            data, mime = fetch_image(item.full, FULL_MAX_BYTES)
        except MediaError:
            data, mime = self.thumbnail(media_id)
        return data, mime, item


media_store = MediaStore()


class MediaTools:
    """Erfüllt ToolProvider: image_search, gif_search (gif_search nur mit KLIPY-Schlüssel)."""

    def __init__(self, store: MediaStore, klipy_key: Callable[[], str], preferences: Any,
                 images: Callable[[str], list[dict]] = search_images,
                 gifs: Callable[[str, str, str], list[dict]] = search_gifs):
        self.store = store
        self.klipy_key = klipy_key
        self.preferences = preferences
        self._images = images
        self._gifs = gifs

    def list_tools(self) -> list[ToolSpec]:
        query = {"type": "object", "required": ["query"], "properties": {
            "query": {"type": "string", "description": "What to search for, e.g. 'sunset over the sea'"}}}
        tools = [ToolSpec("image_search", "Searches the internet for images and shows them to the user as a grid on "
                                          "the display; the user can click one to copy it to the clipboard. You only "
                                          "get the number of results (no titles or links).", query)]
        if self.klipy_key():
            tools.append(ToolSpec("gif_search", "Searches animated GIFs (KLIPY) and shows them as moving previews on "
                                                "the display; the user can click one to copy the GIF. You only get the "
                                                "number of results.", query))
        return tools

    def call_tool(self, name: str, arguments: dict[str, Any]) -> ToolResult:
        query = str(arguments.get("query") or "").strip()
        if not query:
            return ToolResult("Please give a search term.", is_error=True)
        try:
            if name == "image_search":
                found, kind, label = self._images(query), "image", "Bilder"
            elif name == "gif_search":
                key = self.klipy_key()
                if not key:
                    return ToolResult("No KLIPY API key is set up - the user can add one under "
                                      "Einstellungen → Zugangsdaten (free at partner.klipy.com).", is_error=True)
                found, kind, label = self._gifs(query, key, self._customer()), "gif", "GIFs"
            else:
                return ToolResult(f"Unbekanntes Werkzeug: {name!r}", is_error=True)
        except MediaError as error:
            return ToolResult(str(error), is_error=True)
        except Exception as error:  # noqa: BLE001  # ddgs wirft je nach Backend Verschiedenes
            log.warning("%s fehlgeschlagen: %s", name, error)
            return ToolResult(f"Search failed: {error}", is_error=True)
        items = []
        for entry in found:
            media_id = self.store.add(MediaItem(kind, entry.get("title", ""), entry["thumb"], entry["full"]))
            items.append({"id": media_id, "src": self.store.src(media_id), "title": entry.get("title", ""),
                          "size": f"{entry['width']}×{entry['height']}" if entry.get("width") and entry.get("height")
                          else ""})
        view = TemplateView("media_grid", {"title": f"{label} zu „{query}“", "kind": kind, "items": items,
                                           "source": "KLIPY" if kind == "gif" else "DuckDuckGo"})
        if not items:
            return ToolResult(f"No {label} found for {query!r}.", view=view)
        return ToolResult(f"{len(items)} {kind}s are now shown to the user on the display; a click copies one to the "
                          "clipboard. Tell the user briefly.", view=view)

    def _customer(self) -> str:
        """KLIPY möchte eine gleichbleibende Nutzerkennung - eine zufällige, nichts Persönliches."""
        stored = self.preferences.get(PREFERENCE) or {}
        if not stored.get("klipy_customer"):
            stored = {**stored, "klipy_customer": uuid.uuid4().hex}
            self.preferences.set(PREFERENCE, stored)
        return stored["klipy_customer"]
