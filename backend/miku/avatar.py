"""Was die Figur gerade kann und wo sie steht - daraus entsteht die Anleitung für die [aktionen] im Antworttext.

Ist Miku zu sehen (intern auf der Bühne oder extern als Begleiter), schickt das Popup die Fähigkeiten der
Figur (Gesten mit Hinweisen, Mimik, Stationen) und die Szene (wo sie steht, wo das Board ist) über
api.set_avatar (frontend/miku/js/assistant.js: avatarAbilities, pda.js meldet Änderungen). Der Assistent hängt
instructions() an seine Systemanweisung (ModelAssistant, extra_instructions). Ist keine Figur zu sehen, ist die
Anleitung leer - dann schreibt das Modell auch keine Aktionen.

Die Aktionen laufen dort ab, wo sie im Text stehen: Eine Geste vor einem Satz startet, wenn dieser Satz gesprochen
wird (actions.js: runActionParts). Darum soll das Modell sie wie beim freien Sprechen über den Text verteilen.
"""
from __future__ import annotations

import re
import threading
from typing import Any

MAX_NAMES = 25   # pro Liste - lange Listen kosten kleine Modelle Kontext und Aufmerksamkeit
MAX_NAME_CHARS = 40
MAX_HINT_CHARS = 90

INTRO = (
    "Du trittst gerade als animierte 3D-Figur Miku auf: Alles, was du schreibst, wird laut vorgelesen. "
    "Schreib deshalb gesprochene Sätze; Tabellen, Listen und Code gehören auf die Anzeige (Board) - dafür gibt es "
    "das Werkzeug show_on_board, sofern es angeboten wird. Werkzeuge wie web_search oder timer_start schreibst du "
    "nie als Text, auch nicht in Klammern - die rufst du als echten Werkzeugaufruf auf.\n"
    "Deine Figur steuerst du mit Aktionen in eckigen Klammern im Antworttext. Sie werden nicht angezeigt und nicht "
    "vorgelesen, sondern genau an ihrer Stelle ausgeführt: Eine Aktion direkt vor einem Satz startet, wenn dieser "
    "Satz gesprochen wird. So setzt du sie ein:\n"
    "- Begleite deine Worte mit Gesten wie jemand, der frei spricht: Setze die Geste direkt vor den Satz, zu dem "
    "sie inhaltlich passt, nicht gesammelt an den Anfang.\n"
    "- Etwa eine Aktion pro ein bis zwei Sätze. Eine Antwort aus einem Satz bekommt höchstens eine, eine lange "
    "höchstens sechs. Nicht jeder Satz braucht eine Geste, und dieselbe Geste nie zweimal hintereinander.\n"
    "- Eine Geste dauert etwa drei Sekunden; zwischen zwei Gesten steht mindestens ein ganzer Satz.\n"
    "- Mimik nur, wenn sich das Gefühl ändert und nicht schon die Geste es zeigt.\n"
    "- Verwende ausschließlich die Namen aus den Listen und schreibe sonst keine eckigen Klammern. "
    "Die Aktionen bewegen nur die Figur, am PC bewirken sie nichts."
)
LISTS = (("geste", "Geste", "gestures"),
         ("mimik", "kurzer Gesichtsausdruck", "expressions"),
         ("station", "zu diesem Ort laufen (du sprichst erst weiter, wenn du angekommen bist - nur, wenn es hilft, "
                     "z. B. um am Board etwas zu erklären)", "stations"))

# Szene (assistant.js: avatarScene) - nur diese Werte werden übernommen
VIEWS = ("buehne", "schmal", "begleiter")
BOARD_STATES = ("da", "weg")
BOARD_SIDES = ("rechts", "links", "hinter")
BOARD_CONTENTS = ("leer", "webseite", "plugin", "inhalt")
CONTENT_TEXT = {"leer": "Das Board ist gerade leer.", "webseite": "Auf dem Board ist gerade eine Webseite zu sehen.",
                "plugin": "Auf dem Board ist gerade ein Programmfenster zu sehen.",
                "inhalt": "Auf dem Board ist gerade eine Ansicht zu sehen."}
# Wo das Board von einer festen Station aus liegt (stations.js: STATIONS_DEFAULT) und womit du darauf zeigst.
# Die Zeige-Gesten gelten aus Sicht des Zuschauers ("rechts" = rechte Bildschirmseite).
STATION_BOARD = (("Start", "rechts neben dir", "[geste.nach rechts zeigen]"),
                 ("Board links", "rechts neben dir", "[geste.nach rechts zeigen]"),
                 ("Board Mitte", "hinter dir", "[geste.nach links zeigen] für die linke, [geste.nach rechts zeigen] "
                                               "für die rechte Hälfte"),
                 ("Board rechts", "links neben dir", "[geste.nach links zeigen]"))
POINT_GESTURES = {"rechts": "nach rechts zeigen", "links": "nach links zeigen"}
STICK_GESTURE = "zeigestock"   # mit dem Zeigestock (linke Hand) - ohne Ziel immer nach rechts im Bild
# Mit Ziel ([geste.zeigestock(Wort)]) sucht der Viewer das Wort auf dem Board, geht hin und tippt es an
# (gestures.js: pointStickAt) - geht nur bei Ansichten, in die er hineinsehen kann (nicht Webseite/Programm).

_UNSAFE = re.compile(r"[\[\]\s]+")   # Klammern und Zeilenumbrüche -> ein Leerzeichen


def _text(value: Any, limit: int) -> str:
    """Eine Zeile ohne eckige Klammern - Werte kommen von der Seite des Viewers und landen in der Anleitung."""
    return _UNSAFE.sub(" ", value).strip()[:limit] if isinstance(value, str) else ""


def _names(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    names = [name for name in (_text(item, MAX_NAME_CHARS) for item in value) if name]
    return list(dict.fromkeys(names))[:MAX_NAMES]


def _choice(value: Any, allowed: tuple[str, ...]) -> str | None:
    return value if isinstance(value, str) and value in allowed else None


def _hints(value: Any, gestures: list[str]) -> dict[str, str]:
    if not isinstance(value, dict):
        return {}
    given = {_text(key, MAX_NAME_CHARS): _text(hint, MAX_HINT_CHARS) for key, hint in value.items()}
    return {name: given[name] for name in gestures if given.get(name)}   # nur für angebotene Gesten


def _scene(value: Any, stations: list[str]) -> dict[str, str]:
    if not isinstance(value, dict):
        return {}
    station = _text(value.get("station"), MAX_NAME_CHARS)
    scene = {"view": _choice(value.get("view"), VIEWS),
             "station": station if station in stations else None,
             "board": _choice(value.get("board"), BOARD_STATES),
             "board_side": _choice(value.get("board_side"), BOARD_SIDES),
             "board_content": _choice(value.get("board_content"), BOARD_CONTENTS)}
    return {key: item for key, item in scene.items() if item}


def _gesture_lines(gestures: list[str], hints: dict[str, str]) -> list[str]:
    if not any(name in hints for name in gestures):
        return [f"[geste.NAME] Geste, NAME aus: {', '.join(gestures)}"]
    return ["[geste.NAME] Geste - NAME und wofür sie passt:",
            *(f"  {name}: {hints[name]}" if name in hints else f"  {name}" for name in gestures)]


def _scene_lines(scene: dict[str, str], gestures: list[str], stations: list[str]) -> list[str]:
    view = scene.get("view")
    if view == "begleiter":
        return ["So sieht es gerade aus: Du stehst als Figur neben dem Fenster des Assistenten, ohne Raum und Board."]
    if view == "schmal":
        return ["So sieht es gerade aus: Das Fenster ist schmal, man sieht dich im Raum, aber kein Board."]
    if view != "buehne":
        return []
    lines = ["So sieht es gerade aus: Du stehst in einem Raum, rechts im Bild steht ein großes Board (Bildschirm)."]
    where = scene.get("station")
    lines.append(f"Du stehst gerade bei der Station \"{where}\"." if where else "Du stehst gerade nicht an einer Station.")
    if scene.get("board") == "weg":
        point = POINT_GESTURES["rechts"]
        then = f" und kannst mit [geste.{point}] darauf zeigen" if point in gestures and "Start" in stations else ""
        lines.append("Das Board ist gerade zur Seite gerollt und nicht zu sehen. Bringst du mit show_on_board "
                     "etwas darauf, holst du es zurück, bevor du sprichst: Danach stehst du wieder bei \"Start\", "
                     f"das Board steht rechts neben dir{then}. Ohne neuen Inhalt zeige nicht darauf; [board.her] "
                     "holt es auch so zurück.")
        return lines
    content = scene.get("board_content")
    if content:
        lines.append(CONTENT_TEXT[content])
    side = scene.get("board_side")
    point = POINT_GESTURES.get(side or "")
    if side == "hinter":
        lines.append("Das Board ist hinter dir.")
    elif point and point in gestures:
        stick = (f" (geht es um eine bestimmte Stelle darauf, auch mit [geste.{STICK_GESTURE}])"
                 if side == "rechts" and STICK_GESTURE in gestures and content != "inhalt" else "")
        lines.append(f"Das Board ist {side} neben dir - sprichst du über das, was darauf zu sehen ist, zeige mit "
                     f"[geste.{point}]{stick} darauf.")
    if content == "inhalt" and STICK_GESTURE in gestures:
        lines.append(f"Geht es um eine bestimmte Stelle der Ansicht auf dem Board, zeige mit [geste.{STICK_GESTURE}(Wort)] "
                     "genau darauf - Wort = ein Wort oder eine Zahl, die dort sichtbar steht. Du gehst dafür selbst hin "
                     "und danach zurück.")
    known = [(name, where_, how) for name, where_, how in STATION_BOARD
             if name in stations and all(g in gestures for g in POINT_GESTURES.values())]
    if known:
        lines.append("Läufst du mitten in der Antwort zu einer Station, liegt das Board danach so - "
                     + "; ".join(f"{name}: {where_}, zeigen mit {how}" for name, where_, how in known) + ".")
    lines.append("[board.weg] schiebt das Board zur Seite (nur, wenn es wirklich im Weg ist).")
    return lines


def _example(gestures: list[str], expressions: list[str], scene: dict[str, str]) -> str:
    """Beispiel nur mit Aktionen, die es gibt - sonst lernt das Modell aus dem Beispiel falsche Namen."""
    def act(category: str, name: str | None, names: list[str]) -> str:
        return f"[{category}.{name}] " if name and name in names else ""
    point = POINT_GESTURES.get(scene.get("board_side") or "")
    if scene.get("view") == "buehne" and scene.get("board") == "da" and point in gestures:
        return ("Beispiel: " + act("geste", "winken", gestures) + "Hallo! " + act("geste", point, gestures)
                + "Auf dem Board siehst du das Wetter für morgen. Vormittags bleibt es trocken. "
                + act("geste", "wichtiger punkt", gestures) + "Am Nachmittag solltest du aber einen Schirm "
                "mitnehmen. " + act("mimik", "fröhlich", expressions) + "Sonst wird es ein schöner Tag.")
    return ("Beispiel: " + act("geste", "winken", gestures) + "Hallo! Schön, dass du da bist. "
            + act("geste", "argumentieren", gestures) + "Für morgen gibt es zwei Möglichkeiten. Entweder du fährst "
            "früh los, oder du nimmst den späteren Zug. " + act("mimik", "fröhlich", expressions) + "Beides klappt gut.")


def avatar_instructions(abilities: Any) -> str:
    """Anleitung fürs Sprachmodell; leer, wenn die Figur nichts kann (oder keine zu sehen ist)."""
    cleaned = clean_abilities(abilities)
    if cleaned is None:
        return ""
    gestures, stations = cleaned["gestures"], cleaned["stations"]
    lines = [INTRO]
    if gestures:
        lines += _gesture_lines(gestures, cleaned["gesture_hints"])
    lines += [f"[{category}.NAME] {what}, NAME aus: {', '.join(names)}"
              for category, what, key in LISTS[1:] if (names := cleaned[key])]
    lines += _scene_lines(cleaned["scene"], gestures, stations)
    lines.append(_example(gestures, cleaned["expressions"], cleaned["scene"]))
    return "\n".join(lines)


def clean_abilities(abilities: Any) -> dict[str, Any] | None:
    """Nur die bekannten Listen und Werte, gekürzt - die Seite des Viewers ist nicht vertrauenswürdiger als nötig."""
    if not isinstance(abilities, dict):
        return None
    cleaned: dict[str, Any] = {key: _names(abilities.get(key)) for _, _, key in LISTS}
    if not any(cleaned.values()):
        return None
    cleaned["gesture_hints"] = _hints(abilities.get("gesture_hints"), cleaned["gestures"])
    cleaned["scene"] = _scene(abilities.get("scene"), cleaned["stations"])
    return cleaned


class AvatarState:
    """Fähigkeiten der gerade sichtbaren Figur; aus jedem Thread lesbar und änderbar."""

    def __init__(self) -> None:
        self._abilities: dict[str, Any] | None = None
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
