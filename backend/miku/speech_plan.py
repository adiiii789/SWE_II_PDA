"""Text so in Sprech-Stücke zerlegen, wie es die Figur tut - damit sich die Stimme vorab erzeugen lässt.

Die Figur (frontend/miku/js/actions.js: runActionParts, voice.js: splitSentences) zerlegt eine Antwort erst an den
[aktionen] in Textstücke und jedes Stück in Sätze (lange Sätze an Kommas, sehr kurze an den nächsten gehängt) und
fordert jeden Satz einzeln an (POST /tts). Erzeugt EVE dieselben Sätze vorher (backend/miku/figure_voice.py: prepare),
liegen sie im Cache, wenn die Figur sie anfordert - sie spricht sofort. Muss zu den beiden JS-Funktionen passen.
"""
from __future__ import annotations

import re

from backend.miku.actions import _ACTION

MAX_PART = 200        # wie VOICE.maxPart in voice.js
SHORT_PART = 12       # kürzere Stücke kommen an das nächste (splitSentences)
_SENTENCE_END = re.compile(r"(?<=[.!?。！？…])\s+|\n+")
_SPACE_BEFORE_PUNCTUATION = re.compile(r"\s+([.,!?;:])")
_SPACES = re.compile(r"\s+")
_SPEAKABLE = re.compile(r"[^\W_]")   # Buchstabe oder Ziffer (JS: /[\p{L}\p{N}]/u)


def split_sentences(text: str) -> list[str]:
    """voice.js: splitSentences."""
    parts: list[str] = []
    for raw in _SENTENCE_END.split(_SPACES.sub(" ", text)):
        sentence = raw.strip()
        while len(sentence) > MAX_PART:
            # JS lastIndexOf(", ", 200): Treffer, der spätestens bei 200 beginnt
            cut = max(sentence.rfind(", ", 0, MAX_PART + 2), sentence.rfind("、", 0, MAX_PART + 1))
            if cut < 20:
                break
            parts.append(sentence[:cut + 1])
            sentence = sentence[cut + 1:].strip()
        if sentence:
            parts.append(sentence)
    merged: list[str] = []
    for part in parts:
        if merged and len(merged[-1]) < SHORT_PART:
            merged[-1] += " " + part
        else:
            merged.append(part)
    return merged


def speech_segments(text: str) -> list[str]:
    """Alle Sätze, die die Figur zu text anfordert (actions.js: Textstücke zwischen den Aktionen)."""
    sentences: list[str] = []
    for part in _ACTION.split(text or ""):
        cleaned = _SPACES.sub(" ", _SPACE_BEFORE_PUNCTUATION.sub(r"\1", part)).strip()   # stripActions je Stück
        if _SPEAKABLE.search(cleaned):
            sentences.extend(split_sentences(cleaned))
    return sentences
