"""Stimme für die Figur im Viewer: Text -> WAV, abgelegt im Cache, abgespielt von frontend/miku/js/voice.js.

Die Figur spielt den Ton selbst (Web Audio), damit der Mund der Lautstärke folgt. Welche Stimme spricht, steht
in den Einstellungen (⚙ → Stimme): eine Miku-Stimme oder Piper - die Anfrage des Viewers nennt keine.

  POST /tts {"text"}        -> {"url": "tts/<hash>.wav"}   gleicher Satz mit gleicher Stimme = sofort aus dem Cache
  GET  /tts/<hash>.wav      die WAV
  GET  /tts_status          welche Stimme gerade spricht und ob sie bereit ist (Panel "🔊 Stimme" im Viewer)
  GET  /tts_voices          {"voices": [], "default": ""} - die Auswahl steht im PDA unter ⚙ → Stimme
"""
from __future__ import annotations

import hashlib
import logging
import re
import threading
import time
from pathlib import Path
from typing import Any

from backend.miku.actions import strip_actions
from backend.miku.server import AssetServer, Response, error_response, json_response
from backend.speech import speakable

log = logging.getLogger(__name__)

PLAY_GRACE_S = 120          # so lange bleibt eine WAV mindestens liegen (der Viewer lädt oder spielt sie gerade)
MAX_TEXT_CHARS = 2000
_NAME = re.compile(r"^[0-9a-f]{20}\.wav$")


class FigureVoice:
    def __init__(self, server: AssetServer, synthesizer: Any, cache_dir: Path, max_files: int = 40):
        """synthesizer: RoutedSynthesizer (backend/miku/voices.py) oder None, wenn keine Stimme da ist."""
        self.server = server
        self.synthesizer = synthesizer
        self.cache_dir = Path(cache_dir)
        self.max_files = max_files
        self._lock = threading.Lock()

    def register(self) -> None:
        self.server.add_post("/tts", self._tts)
        self.server.add_get("/tts/", self._wav)
        self.server.add_get("/tts_status", lambda _rest, query: json_response(self.status()))
        self.server.add_get("/tts_voices", lambda _rest, query: json_response({"voices": [], "default": ""}))

    def status(self) -> dict[str, Any]:
        if self.synthesizer is None:
            return {"state": "missing", "message": "Keine Stimme verfügbar (Pakete aus requirements.txt?)"}
        return self.synthesizer.status(start=False)

    # --- POST /tts ----------------------------------------------------------------------------
    def _tts(self, body: dict[str, Any]) -> Response:
        if not speakable(strip_actions(str(body.get("text") or ""))):
            raise ValueError("kein Text")
        if self.synthesizer is None:
            return error_response("Keine Stimme verfügbar", 503)
        try:
            name = self.prepare(str(body.get("text") or ""))
        except Exception as error:  # noqa: BLE001  # ohne Stimme spricht die Figur stumm weiter
            log.warning("Stimme für die Figur fehlgeschlagen: %s", error)
            return error_response(str(error), 503)
        return json_response({"url": f"tts/{name}"})

    def prepare(self, text: str) -> str:
        """WAV zu einem Satz erzeugen (oder aus dem Cache) und den Dateinamen liefern - auch vorab, bevor die Figur
        ihn anfordert (api._prepare_speech: proaktive Meldungen). Gleicher Satz mit gleicher Stimme = gleiche Datei."""
        text = speakable(strip_actions(text))[:MAX_TEXT_CHARS]
        if not text or self.synthesizer is None:
            raise ValueError("kein Text oder keine Stimme")
        voice = self.synthesizer.current_voice()
        key = f"{voice!r}|{self.synthesizer.miku_usable()}\n{text}"
        name = hashlib.sha1(key.encode("utf-8")).hexdigest()[:20] + ".wav"
        target = self.cache_dir / name
        if target.is_file():
            target.touch()   # zuletzt benutzt
        else:
            data = self.synthesizer.synthesize_wav(text, voice)
            self.cache_dir.mkdir(parents=True, exist_ok=True)
            temporary = target.with_suffix(f".{threading.get_ident()}.tmp")
            temporary.write_bytes(data)
            temporary.replace(target)
        self.cleanup()
        return name

    def _wav(self, rest: str, _query: dict[str, str]) -> Response:
        if not _NAME.match(rest):
            return error_response("unbekannte Datei", 404)
        try:
            data = (self.cache_dir / rest).read_bytes()
        except OSError:
            return error_response("nicht (mehr) vorhanden", 404)
        return Response(data, "audio/wav")

    # --- Aufräumen ------------------------------------------------------------------------------
    def cleanup(self) -> None:
        """Nur die max_files zuletzt benutzten Sätze behalten; liegengebliebene .tmp-Reste weg."""
        with self._lock:
            try:
                entries = sorted(((path.stat().st_mtime, path) for path in self.cache_dir.iterdir()
                                  if path.suffix in (".wav", ".tmp")), reverse=True)
            except OSError:
                return
            now, kept = time.time(), 0
            for modified, path in entries:
                if now - modified < PLAY_GRACE_S:
                    kept += path.suffix == ".wav"
                    continue
                if path.suffix == ".tmp" or kept >= self.max_files:   # (auch "<name>.<thread>.tmp")
                    try:
                        path.unlink()
                    except OSError:
                        pass   # gerade in Benutzung - beim nächsten Mal
                else:
                    kept += 1
