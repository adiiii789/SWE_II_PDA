"""[aktionen] im Antworttext: Die Figur führt sie aus (frontend/miku/js/actions.js), Chat und Vorlesen nicht.

Schreibweise [kategorie.funktion] oder [kategorie.funktion(wert)], z. B. "[geste.winken] Hallo!".
Nur Klammern mit bekannter Kategorie sind Aktionen - "[1]" oder "[siehe oben]" bleiben Text. Die
Kategorien sind dieselben wie ACTION_CATEGORIES in actions.js (deutsch und englisch).
"""
from __future__ import annotations

import re

CATEGORIES = ("geste", "gesture", "station", "position", "gehe", "walk", "mimik", "expression", "stimmung", "mood",
              "clip", "animation", "board", "raum", "room", "pause", "wait", "bewegung", "motion")
_ACTION = re.compile(r"\[\s*(?:" + "|".join(CATEGORIES) + r")\s*\.\s*[^\[\]]{1,300}?\s*\]", re.IGNORECASE)
_SPACES = re.compile(r"[ \t]{2,}")
_SPACE_BEFORE_PUNCTUATION = re.compile(r"[ \t]+([.,!?;:])")


def has_actions(text: str) -> bool:
    return bool(_ACTION.search(text or ""))


def strip_actions(text: str) -> str:
    """Text ohne [aktionen]; doppelte Leerzeichen, die dabei entstehen, fallen weg."""
    if not text or not has_actions(text):
        return text
    stripped = _ACTION.sub(" ", text)
    stripped = _SPACE_BEFORE_PUNCTUATION.sub(r"\1", stripped)
    lines = [_SPACES.sub(" ", line).strip() for line in stripped.split("\n")]
    return "\n".join(lines).strip()
