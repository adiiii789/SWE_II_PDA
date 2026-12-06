"""Was die Figur gerade kann - daraus entsteht die Anleitung für die [aktionen] im Antworttext.

Ist Miku zu sehen (intern auf der Bühne oder extern als Begleiter), schickt das Popup die Fähigkeiten der
Figur (Gesten, Mimik, Stationen; frontend/miku/js/pda.js: abilities) über api.set_avatar. Der Assistent
hängt instructions() an seine Systemanweisung (ModelAssistant, extra_instructions). Ist keine Figur zu sehen,
ist die Anleitung leer - dann schreibt das Modell auch keine Aktionen.
"""
from __future__ import annotations

import threading
from typing import Any

MAX_NAMES = 25   # pro Liste - lange Listen kosten kleine Modelle Kontext und Aufmerksamkeit
MAX_NAME_CHARS = 40

INTRO = ("Du trittst gerade als animierte 3D-Figur Miku auf: Alles, was du schreibst, wird laut vorgelesen. "
         "Schreib deshalb gesprochene Sätze; Tabellen, Listen und Code gehören auf die Anzeige (Board) - dafür "
         "gibt es das Werkzeug show_on_board, sofern es angeboten wird. "
         "Du kannst deine Figur mit Aktionen in eckigen Klammern im Antworttext steuern. Sie werden nicht "
         "angezeigt und nicht vorgelesen, sondern genau an dieser Stelle ausgeführt. Setze höchstens zwei "
         "Aktionen pro Antwort und nur, wenn sie zum Inhalt passen. Verwende ausschließlich die Namen aus diesen "
         "Listen und schreibe sonst keine eckigen Klammern. Die Aktionen bewegen nur die Figur, am PC bewirken "
         "sie nichts. Werkzeuge wie web_search oder timer_start schreibst du nie als Text, auch nicht in "
         "Klammern - die rufst du als echten Werkzeugaufruf auf:")
LISTS = (("geste", "Geste", "gestures"),
         ("mimik", "kurzer Gesichtsausdruck", "expressions"),
         ("station", "zu diesem Ort laufen", "stations"))
EXAMPLE = "Beispiel: [geste.winken] Hallo! [mimik.fröhlich] Schön, dass du da bist."


def _names(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    names = [value.strip()[:MAX_NAME_CHARS] for value in value if isinstance(value, str) and value.strip()]
    return list(dict.fromkeys(names))[:MAX_NAMES]


def avatar_instructions(abilities: Any) -> str:
    """Anleitung fürs Sprachmodell; leer, wenn die Figur nichts kann (oder keine zu sehen ist)."""
    if not isinstance(abilities, dict):
        return ""
    lines = [f"[{category}.NAME] {what}, NAME aus: {', '.join(names)}"
             for category, what, key in LISTS if (names := _names(abilities.get(key)))]
    if not lines:
        return ""
    return "\n".join([INTRO, *lines, EXAMPLE])


def clean_abilities(abilities: Any) -> dict[str, list[str]] | None:
    """Nur die bekannten Listen, gekürzt - die Seite des Viewers ist nicht vertrauenswürdiger als nötig."""
    if not isinstance(abilities, dict):
        return None
    cleaned = {key: _names(abilities.get(key)) for _, _, key in LISTS}
    return cleaned if any(cleaned.values()) else None


class AvatarState:
    """Fähigkeiten der gerade sichtbaren Figur; aus jedem Thread lesbar und änderbar."""

    def __init__(self) -> None:
        self._abilities: dict[str, list[str]] | None = None
        self._lock = threading.Lock()

    def set(self, abilities: Any) -> None:
        cleaned = clean_abilities(abilities)
        with self._lock:
            self._abilities = cleaned

    @property
    def active(self) -> bool:
        with self._lock:
            return self._abilities is not None

    def instructions(self) -> str:
        with self._lock:
            abilities = self._abilities
        return avatar_instructions(abilities)


avatar_state = AvatarState()
