"""Miku-Stimmen und der Synthesizer dazu (Synthesizer-Protokoll aus backend/speech.py).

Eine Miku-Stimme ist eine Edge-TTS-Sprecherin, die RVC in Mikus Stimme umwandelt. Die Tonhöhen sind in der
Toolbar gemessen: Jede Sprecherin landet nach RVC auf Mikus Tonlage (Nanami 245 Hz + 6 Halbtöne ≈ 347 Hz).
Gewählt wird sie wie jede Piper-Stimme unter ⚙ → Stimme (backend/voice_settings.py: "miku:de" usw.).

RoutedSynthesizer verteilt: Miku-Stimmen an den Dienst, alles andere an Piper & Co. Geht die Miku-Stimme
nicht (offline, nicht eingerichtet), spricht die Ersatzstimme - und für MIKU_TTS_RETRY_AFTER_S Sekunden
gleich sie, damit nicht jeder Satz erst auf den Fehler wartet.
"""
from __future__ import annotations

import io
import logging
import threading
import time
import wave
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from backend.miku.services import TtsService

log = logging.getLogger(__name__)

MODEL = "miku"   # Voice.model einer Miku-Stimme; Voice.speaker = Sprache
RECENT_TEXTS = 6  # so viele zuletzt erzeugte Texte hält RoutedSynthesizer (vorab Erzeugtes für proaktive Meldungen)
WARM_UP_TEXT = "Hallo."


@dataclass(frozen=True)
class MikuVoice:
    language: str
    label: str
    edge_voice: str
    f0_up_key: int
    sample: str


MIKU_VOICES: dict[str, MikuVoice] = {
    "de": MikuVoice("de", "Miku - Deutsch", "de-DE-AmalaNeural", 7,
                    "Hallo! Ich bin Miku. Schön, dich kennenzulernen!"),
    "en": MikuVoice("en", "Miku - Englisch", "en-US-AnaNeural", 2, "Hello! I am Miku. Nice to meet you!"),
    "ja": MikuVoice("ja", "Miku - Japanisch", "ja-JP-NanamiNeural", 6, "こんにちは！ミクです。よろしくね！"),
}


def is_miku(voice: Any) -> bool:
    return getattr(voice, "model", None) == MODEL


def edge_rate(length_scale: float) -> str:
    """Piper-Tempo (length_scale, unter 1 = schneller) als Edge-TTS-Rate, z. B. "+18%"."""
    percent = round((1 / max(0.3, length_scale) - 1) * 100)
    return f"{max(-50, min(100, percent)):+d}%"


def wav_bytes(audio: Any, sample_rate: int) -> bytes:
    """int16-Samples (mono) als WAV."""
    import numpy as np

    samples = np.asarray(audio, dtype=np.int16)
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(int(sample_rate))
        wav.writeframes(samples.tobytes())
    return buffer.getvalue()


def decode_wav(data: bytes) -> tuple[Any, int]:
    """WAV (PCM 16 Bit) -> (int16-Samples mono, Abtastrate)."""
    import numpy as np

    with wave.open(io.BytesIO(data), "rb") as wav:
        if wav.getsampwidth() != 2:
            raise ValueError("WAV muss 16 Bit haben")
        frames = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2")
        channels = wav.getnchannels()
        if channels > 1:
            frames = frames.reshape(-1, channels).mean(axis=1).astype(np.int16)
        return frames.copy(), wav.getframerate()


class MikuSynthesizer:
    """Synthesizer für Voice("miku", Sprache, Tempo) über den Dienst."""

    def __init__(self, service: TtsService):
        self.service = service

    def available(self) -> bool:
        return self.service.installed()

    def synthesize_wav(self, text: str, voice: Any) -> bytes:
        miku = MIKU_VOICES.get(getattr(voice, "speaker", None) or "de", MIKU_VOICES["de"])
        return self.service.synthesize(text, {"voice": miku.edge_voice, "f0_up_key": miku.f0_up_key,
                                              "rate": edge_rate(getattr(voice, "length_scale", 1.0))})

    def synthesize(self, text: str, voice: Any = None) -> tuple[Any, int]:
        return decode_wav(self.synthesize_wav(text, voice))


class RoutedSynthesizer:
    """Miku-Stimmen an MikuSynthesizer, alle anderen (und der Ersatz) an fallback.

    voice: liefert die eingestellte Stimme (backend/voice_settings.py); fallback_voice: die Stimme, die
    spricht, wenn Miku nicht geht (Piper-Standard)."""

    def __init__(self, miku: MikuSynthesizer | None, fallback: Any, voice: Callable[[], Any],
                 fallback_voice: Callable[[], Any], retry_after_s: float = 60,
                 clock: Callable[[], float] = time.monotonic):
        self.miku = miku
        self.fallback = fallback
        self._voice = voice
        self._fallback_voice = fallback_voice
        self._retry_after_s = retry_after_s
        self._clock = clock
        self._failed_at: float | None = None
        self._lock = threading.Lock()
        # zuletzt erzeugte Texte (Vorlesen über Python): vorab erzeugt (api._prepare_speech) = sofort abspielbar
        self._recent: dict[tuple[str, str, bool], tuple[Any, int]] = {}

    def current_voice(self) -> Any:
        return self._voice()

    def miku_usable(self) -> bool:
        """Miku-Stimme eingerichtet und nicht gerade erst gescheitert."""
        if self.miku is None or not self.miku.available():
            return False
        with self._lock:
            return self._failed_at is None or self._clock() - self._failed_at >= self._retry_after_s

    def synthesize(self, text: str, voice: Any = None) -> tuple[Any, int]:
        chosen = voice or self._voice()
        key = (text, repr(chosen), self.miku_usable())
        with self._lock:
            cached = self._recent.get(key)
        if cached is not None:
            return cached
        result = self._synthesize(text, chosen)
        with self._lock:
            self._recent[key] = result
            while len(self._recent) > RECENT_TEXTS:
                self._recent.pop(next(iter(self._recent)))
        return result

    def _synthesize(self, text: str, chosen: Any) -> tuple[Any, int]:
        if is_miku(chosen):
            if self.miku_usable():
                try:
                    return self.miku.synthesize(text, chosen)
                except Exception as error:  # noqa: BLE001  # z. B. offline - dann eben Piper
                    log.warning("Miku-Stimme geht nicht (%s), spreche mit der Ersatzstimme", error)
                    with self._lock:
                        self._failed_at = self._clock()
            chosen = self._fallback_voice()
        if self.fallback is None:
            raise RuntimeError("Keine Ersatzstimme verfügbar")
        return self.fallback.synthesize(text, chosen)

    def synthesize_wav(self, text: str, voice: Any = None) -> bytes:
        """Wie synthesize, aber als WAV (für die Figur im Viewer); Miku-WAVs gehen unverändert durch."""
        chosen = voice or self._voice()
        if is_miku(chosen) and self.miku_usable():
            try:
                return self.miku.synthesize_wav(text, chosen)
            except Exception as error:  # noqa: BLE001
                log.warning("Miku-Stimme geht nicht (%s), spreche mit der Ersatzstimme", error)
                with self._lock:
                    self._failed_at = self._clock()
        return wav_bytes(*self.synthesize(text, self._fallback_voice() if is_miku(chosen) else chosen))

    def warm_up(self) -> bool:
        """Miku-Stimme laden und einmal sprechen lassen (Edge-TTS und RVC sind beim ersten Satz langsamer) - nur,
        wenn eine Miku-Stimme gewählt und eingerichtet ist. True, wenn sie bereit ist."""
        voice = self._voice()
        if not is_miku(voice) or self.miku is None or not self.miku.available():
            return False
        try:
            self.miku.synthesize_wav(WARM_UP_TEXT, voice)
        except Exception as error:  # noqa: BLE001  # z. B. offline - dann beim ersten Sprechen
            log.info("Miku-Stimme nicht vorgeladen: %s", error)
            return False
        log.info("Miku-Stimme bereit")
        return True

    def status(self, start: bool = False) -> dict[str, Any]:
        """Für das Stimm-Panel im Viewer: welche Stimme gerade spricht."""
        voice = self._voice()
        if is_miku(voice) and self.miku is not None and self.miku.available():
            if self.miku_usable():
                return self.miku.service.status(start=start)
            return {"state": "ready", "device": "piper", "message": "Miku gerade nicht erreichbar"}
        if self.fallback is None:
            return {"state": "missing", "message": "Keine Stimme verfügbar (Pakete aus requirements.txt?)"}
        return {"state": "ready", "device": "piper"}
