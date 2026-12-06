"""Bilder und GIFs in die Zwischenablage (Bilder-/GIF-Suche, api.copy_media).

Die Zwischenablage von Qt darf nur der Haupt-Thread anfassen; api.copy_media läuft im Bridge-Thread. copy()
schickt die Daten deshalb über ein Signal. GIFs kommen als Datei (bleibt animiert, z. B. beim Einfügen in Chats),
als image/gif und als erstes Bild - für Programme, die nur Bilder annehmen. Kopiert werden nur Bildpixel bzw. die
Datei, keine Links und kein HTML. Die GIF-Dateien liegen im Temp-Ordner und werden nach einem Tag aufgeräumt.
"""
from __future__ import annotations

import logging
import re
import tempfile
import time
import uuid
from pathlib import Path

from PyQt5.QtCore import QMimeData, QObject, QUrl, pyqtSignal
from PyQt5.QtGui import QImage
from PyQt5.QtWidgets import QApplication

log = logging.getLogger(__name__)

TEMP_DIR = Path(tempfile.gettempdir()) / "PersonalDigitalAgent-gifs"
KEEP_S = 86400


class ClipboardWriter(QObject):
    _requested = pyqtSignal(bytes, str, str)

    def __init__(self) -> None:
        super().__init__()
        self._requested.connect(self._write)

    def copy(self, data: bytes, mime: str, title: str = "") -> None:
        """Aus jedem Thread aufrufbar."""
        self._requested.emit(bytes(data), mime, title or "")

    def _write(self, data: bytes, mime: str, title: str) -> None:
        image = QImage.fromData(data)
        if image.isNull():
            log.warning("Bild für die Zwischenablage nicht lesbar (%s)", mime)
            return
        clipboard = QApplication.clipboard()
        if mime != "image/gif":
            clipboard.setImage(image)
            return
        _clean_temp()
        TEMP_DIR.mkdir(parents=True, exist_ok=True)
        name = re.sub(r"[^\w-]+", "_", title)[:40].strip("_") or "gif"
        path = TEMP_DIR / f"{name}-{uuid.uuid4().hex[:8]}.gif"
        path.write_bytes(data)
        mime_data = QMimeData()
        mime_data.setData("image/gif", data)
        mime_data.setImageData(image)
        mime_data.setUrls([QUrl.fromLocalFile(str(path))])
        clipboard.setMimeData(mime_data)


def _clean_temp() -> None:
    try:
        for entry in TEMP_DIR.iterdir():
            if entry.is_file() and time.time() - entry.stat().st_mtime > KEEP_S:
                entry.unlink()
    except OSError:
        pass
