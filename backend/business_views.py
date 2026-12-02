"""Visuelle Ansichten der Werkzeug-Ergebnisse im Anzeigebereich über dem Chat.

Die Werkzeuge des MCP-Servers (mcp_servers/pda_server.py) liefern neben dem Text fürs Sprachmodell
dieselben Daten als structuredContent (ToolResult.data, mit "type"). Daraus entstehen hier Komponenten
für frontend/templates/dashboard.html.j2:

  calendar    Kalender: 1 Tag -> Tagesansicht, 2-7 Tage -> Wochenansicht, mehr -> Monatsraster
  tasks       Aufgaben zum Abhaken (das iframe meldet den Klick ans Popup, siehe api.complete_task_from_view)
  mails       Postfach; ein Klick lässt den Assistenten die Mail vorlesen
  mail        eine gelesene Mail mit Text und Anhängen (read_email)
  document    Text eines Mail-Anhangs (read_attachment)
  mail_out    gesendete Mail, Antwort oder Entwurf (send_email, reply_email, save_email_draft)
  free_time   freie Zeit je Tag als Balken (find_free_time)
  weather     Wettervorhersage mit Stundenverlauf (get_weather_forecast)
  stocks      Schlusskurse mit Kurslinie (get_stock_quotes)
  clock       Uhrzeit und Datum (get_current_time)
  calculation Rechnung und Ergebnis (calculate)
  place       gespeicherte Adresse mit Karte (Reise-Assistent, backend/assistant/skills/travel/view.py)
  result      Text-Ergebnis eines Werkzeugs ohne eigene Daten (z. B. von einem fremden MCP-Server)

Die ersten drei sind Abfragen, die die Anzeige nach Änderungen neu lädt (LIVE_TYPES,
backend/assistant/live_view.py); die übrigen zeigen ein festes Ergebnis.

Mehrere Abfragen einer Antwort ("Was steht heute an?" -> Termine + Aufgaben) erscheinen zusammen.
Alles Rechnen (Lage der Terminblöcke, Überschneidungen, Beschriftungen) passiert hier, damit das
Template einfach bleibt. Text aus den Daten setzt das Template nur escaped ein (Autoescaping), Farben
werden hier geprüft, weil sie in style-Attributen landen.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import re
from collections.abc import Callable, Iterable, Mapping
from typing import Any

HOUR_PX = 44                 # Höhe einer Stunde in Tages- und Wochenansicht
MIN_EVENT_PX = 20            # auch kurze Termine bleiben lesbar
DEFAULT_SCROLL_HOUR = 7      # ohne Termine beginnt die Ansicht hier
VISIBLE_PX = 300             # sichtbare Höhe der Zeitleiste (max-height von .tl-scroll in dashboard.css)
MONTH_EVENTS_PER_DAY = 3     # danach "+n"
DEFAULT_COLOR = "#5B8DEF"

WEEKDAYS = ("Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag")
WEEKDAYS_SHORT = ("Mo", "Di", "Mi", "Do", "Fr", "Sa", "So")
MONTHS = ("Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober",
          "November", "Dezember")
INVITATIONS = {"needsAction": "Einladung offen", "tentative": "Vorbehalt", "declined": "Abgesagt"}

_HEX_COLOR = re.compile(r"#[0-9a-fA-F]{6}")


# --- Einstieg ----------------------------------------------------------------------------------
LIVE_TYPES = ("calendar", "tasks", "mails")


def is_view_data(data: Any) -> bool:
    """Daten, aus denen die Anzeige etwas macht. Der MCP-Server schickt auch bei reinen Text-Werkzeugen
    wie create_task structuredContent mit ({"result": "..."}) - das zählt nicht."""
    return isinstance(data, Mapping) and data.get("type") in _BUILDERS


def is_live_data(data: Any) -> bool:
    """Daten einer Abfrage, die sich nach Änderungen neu laden lässt (Termine, Aufgaben, Mails)."""
    return isinstance(data, Mapping) and data.get("type") in LIVE_TYPES


def components(results: Iterable[Mapping[str, Any]], now: dt.datetime) -> list[dict[str, Any]]:
    """Komponenten aus den Daten der Werkzeug-Ergebnisse, in Aufrufreihenfolge, doppelte nur einmal."""
    found, seen = [], set()
    for data in results:
        builder = _BUILDERS.get(data.get("type")) if isinstance(data, Mapping) else None
        key = json.dumps(data, sort_keys=True, ensure_ascii=False, default=str) if builder else ""
        if not builder or key in seen:
            continue
        seen.add(key)
        try:
            found.append(builder(data, now))
        except (KeyError, TypeError, ValueError):   # unerwartete Daten: lieber ohne Ansicht als Absturz
            continue
    return found


# --- Kalender ----------------------------------------------------------------------------------
def calendar_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    first = dt.date.fromisoformat(data["start"])
    days = max(1, int(data["days"]))
    events = [_event(raw) for raw in data.get("events", [])]
    today = now.date()
    subtitle = _count(len(events), "Termin", "Termine") + (" (es gibt weitere)" if data.get("more") else "")
    if data.get("query"):
        subtitle += f" · Suche: {data['query']}"
    if days > 7:
        return {"kind": "month", "title": _range_title(first, days), "subtitle": subtitle,
                **_month(first, days, events, today)}
    day_list = [first + dt.timedelta(days=offset) for offset in range(days)]
    title = _day_title(first, today) if days == 1 else _range_title(first, days)
    return {"kind": "day" if days == 1 else "week", "title": title, "subtitle": subtitle,
            **_timeline(day_list, events, now)}


def _event(raw: Mapping[str, Any]) -> dict[str, Any]:
    all_day = bool(raw.get("all_day"))
    if all_day:
        start = dt.datetime.combine(dt.date.fromisoformat(raw["start"]), dt.time.min)
        end = dt.datetime.combine(dt.date.fromisoformat(raw["end"]), dt.time.min)   # exklusiv
    else:
        start = _naive(dt.datetime.fromisoformat(raw["start"]))
        end = _naive(dt.datetime.fromisoformat(raw["end"]))
    color = raw.get("color") if _HEX_COLOR.fullmatch(str(raw.get("color", ""))) else DEFAULT_COLOR
    status = INVITATIONS.get(raw.get("invitation", ""), "")
    details = [raw.get("location", ""), raw.get("calendar", "") if not raw.get("primary") else "", status]
    return {"title": str(raw.get("title", "")) or "(ohne Titel)", "start": start, "end": max(end, start),
            "all_day": all_day, "color": color, "tint": _tint(color, 0.18), "location": raw.get("location", ""),
            "status": status, "declined": raw.get("invitation") == "declined",
            "details": " · ".join(part for part in details if part)}


def _timeline(day_list: list[dt.date], events: list[dict], now: dt.datetime) -> dict[str, Any]:
    columns, earliest = [], None
    for day in day_list:
        begin = dt.datetime.combine(day, dt.time.min)
        end = begin + dt.timedelta(days=1)
        timed = [event for event in events if not event["all_day"] and event["start"] < end
                 and (event["end"] > begin or event["start"] == event["end"] >= begin)]
        blocks = _place(timed, begin, end)
        if blocks:
            first_top = min(block["top"] for block in blocks)
            earliest = first_top if earliest is None else min(earliest, first_top)
        columns.append({
            "label": f"{WEEKDAYS_SHORT[day.weekday()]} {day.day}.", "date": day.isoformat(),
            "today": day == now.date(), "weekend": day.weekday() >= 5,
            "all_day": [_chip(event) for event in events if event["all_day"]
                        and event["start"].date() <= day < event["end"].date()],
            "blocks": blocks,
            "now": _minutes(now.replace(tzinfo=None) - begin) * HOUR_PX / 60 if day == now.date() else None,
        })
    # Startposition: beim ersten Termin; ist heute dabei, auch die aktuelle Uhrzeit noch im Bild
    scroll = (earliest if earliest is not None else DEFAULT_SCROLL_HOUR * HOUR_PX) - HOUR_PX / 2
    now_top = next((column["now"] for column in columns if column["now"] is not None), None)
    if now_top is not None:
        scroll = max(min(scroll, now_top - HOUR_PX), now_top - (VISIBLE_PX - HOUR_PX))
    return {"columns": columns, "hours": [f"{hour:02d}:00" for hour in range(24)], "hour_px": HOUR_PX,
            "height": 24 * HOUR_PX, "scroll": max(0, round(scroll)),
            "has_all_day": any(column["all_day"] for column in columns)}


def _place(timed: list[dict], begin: dt.datetime, end: dt.datetime) -> list[dict]:
    """Terminblöcke eines Tages; sich überschneidende stehen nebeneinander."""
    pieces = sorted(((max(event["start"], begin), min(max(event["end"], event["start"]), end), event)
                     for event in timed), key=lambda piece: (piece[0], -(piece[1] - piece[0]).total_seconds()))
    blocks: list[dict] = []
    cluster: list[dict] = []
    cluster_end = None
    lanes: list[dt.datetime] = []
    for start, stop, event in pieces:
        if cluster_end is not None and start >= cluster_end:   # neue Gruppe ohne Überschneidung
            _finish(cluster, len(lanes))
            cluster, lanes, cluster_end = [], [], None
        lane = next((index for index, lane_end in enumerate(lanes) if lane_end <= start), len(lanes))
        visible_stop = max(stop, start + dt.timedelta(minutes=MIN_EVENT_PX * 60 / HOUR_PX))
        if lane == len(lanes):
            lanes.append(visible_stop)
        else:
            lanes[lane] = visible_stop
        cluster_end = visible_stop if cluster_end is None else max(cluster_end, visible_stop)
        top = _minutes(start - begin) * HOUR_PX / 60
        height = max(MIN_EVENT_PX, _minutes(stop - start) * HOUR_PX / 60)
        block = {"title": event["title"], "time": _time_range(event, begin, end), "location": event["location"],
                 "details": event["details"], "color": event["color"], "tint": event["tint"],
                 "declined": event["declined"], "top": round(top, 1), "height": round(height, 1),
                 "lane": lane, "compact": height < 38}
        cluster.append(block)
        blocks.append(block)
    _finish(cluster, len(lanes))
    return blocks


def _finish(cluster: list[dict], lanes: int) -> None:
    for block in cluster:
        block["left"] = round(100 * block["lane"] / max(lanes, 1), 2)
        block["width"] = round(100 / max(lanes, 1), 2)


def _month(first: dt.date, days: int, events: list[dict], today: dt.date) -> dict[str, Any]:
    last = first + dt.timedelta(days=days - 1)
    cursor = first - dt.timedelta(days=first.weekday())
    weeks = []
    while cursor <= last:
        week = []
        for _ in range(7):
            day_events = sorted((event for event in events if _on_day(event, cursor)),
                                key=lambda event: (not event["all_day"], event["start"]))
            week.append({"day": cursor.day, "month_start": cursor.day == 1, "label": _month_label(cursor),
                         "in_range": first <= cursor <= last, "today": cursor == today,
                         "weekend": cursor.weekday() >= 5,
                         "events": [_chip(event) for event in day_events[:MONTH_EVENTS_PER_DAY]],
                         "more": max(0, len(day_events) - MONTH_EVENTS_PER_DAY)})
            cursor += dt.timedelta(days=1)
        weeks.append(week)
    return {"weekdays": list(WEEKDAYS_SHORT), "weeks": weeks}


def _on_day(event: dict, day: dt.date) -> bool:
    begin = dt.datetime.combine(day, dt.time.min)
    end = begin + dt.timedelta(days=1)
    if event["all_day"]:
        return event["start"].date() <= day < event["end"].date()
    return event["start"] < end and (event["end"] > begin or event["start"] == event["end"] >= begin)


def _chip(event: dict) -> dict[str, Any]:
    time = "" if event["all_day"] else f"{event['start']:%H:%M}"
    return {"title": event["title"], "time": time, "color": event["color"], "tint": event["tint"],
            "details": event["details"], "declined": event["declined"]}


def _time_range(event: dict, begin: dt.datetime, end: dt.datetime) -> str:
    start_text = f"{event['start']:%H:%M}" if event["start"] >= begin else "…"
    end_text = f"{event['end']:%H:%M}" if event["end"] <= end else "…"
    return start_text if event["start"] == event["end"] else f"{start_text}–{end_text}"


# --- Aufgaben ----------------------------------------------------------------------------------
def tasks_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    today = now.date()
    completed = bool(data.get("completed"))
    tasks = []
    for raw in data.get("tasks", []):
        due = dt.date.fromisoformat(raw["due"]) if raw.get("due") else None
        tasks.append({"id": str(raw["id"]), "title": str(raw.get("title", "")) or "(ohne Titel)",
                      "notes": raw.get("notes", ""), "time": raw.get("time", ""),
                      "list": raw.get("list", "") if data.get("several_lists") else "",
                      "depth": min(int(raw.get("depth", 0)), 3), "done": bool(raw.get("done")),
                      "due": _due_label(due, today) if due else "",
                      "due_state": "" if not due or completed else
                      "overdue" if due < today else "today" if due == today else ""})
    if completed:
        title, subtitle = "Erledigte Aufgaben", _count(len(tasks), "Aufgabe", "Aufgaben")
    else:
        title = "Aufgaben"
        subtitle = _count(len(tasks), "offene Aufgabe", "offene Aufgaben")
        if data.get("due_until"):
            subtitle += f" · fällig bis {_due_label(dt.date.fromisoformat(data['due_until']), today)}"
    if data.get("more"):
        subtitle += " (es gibt weitere)"
    if data.get("query"):
        subtitle += f" · Suche: {data['query']}"
    return {"kind": "tasks", "title": title, "subtitle": subtitle, "tasks": tasks, "completed": completed}


def _due_label(due: dt.date, today: dt.date) -> str:
    delta = (due - today).days
    named = {-1: "Gestern", 0: "Heute", 1: "Morgen"}.get(delta)
    if named:
        return named
    if 1 < delta < 7:
        return f"{WEEKDAYS_SHORT[due.weekday()]} {due:%d.%m.}"
    return f"{due:%d.%m.}" if due.year == today.year else f"{due:%d.%m.%Y}"


# --- Mails -------------------------------------------------------------------------------------
def mails_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    mails = []
    for raw in data.get("mails", []):
        sent = _naive(dt.datetime.fromisoformat(raw["date"])) if raw.get("date") else None
        uid = str(raw["uid"])
        if not uid.isdigit():
            continue
        mails.append({"uid": uid, "sender": str(raw.get("sender", "")) or str(raw.get("address", "")),
                      "address": raw.get("address", ""), "subject": str(raw.get("subject", "")),
                      "unread": not raw.get("seen"), "date": _mail_date(sent, now) if sent else ""})
    title = "Ungelesene Mails" if data.get("unread_only") else "Posteingang"
    subtitle = _count(len(mails), "Mail", "Mails")
    unread = sum(mail["unread"] for mail in mails)
    if unread and not data.get("unread_only"):
        subtitle += f" · {unread} ungelesen"
    if data.get("query"):
        subtitle += f" · Suche: {data['query']}"
    return {"kind": "mails", "title": title, "subtitle": subtitle, "mails": mails}


def _mail_date(sent: dt.datetime, now: dt.datetime) -> str:
    delta = (now.date() - sent.date()).days
    if delta == 0:
        return f"{sent:%H:%M}"
    if delta == 1:
        return "Gestern"
    if 1 < delta < 7:
        return WEEKDAYS_SHORT[sent.weekday()]
    return f"{sent:%d.%m.}" if sent.year == now.year else f"{sent:%d.%m.%Y}"


# --- Gelesene Mail, Anhang, gesendete Mail -----------------------------------------------------
MAX_BODY_CHARS = 20000


def mail_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    sent = _naive(dt.datetime.fromisoformat(data["date"])) if data.get("date") else None
    sender = str(data.get("sender", "")) or str(data.get("address", ""))
    attachments = [{"name": str(item.get("name", "")), "size": str(item.get("size", ""))}
                   for item in data.get("attachments", []) if isinstance(item, Mapping)]
    return {"kind": "mail", "title": str(data.get("subject", "")) or "(ohne Betreff)",
            "subtitle": _long_date(sent, now) if sent else "", "sender": sender,
            "address": str(data.get("address", "")) if data.get("address") != sender else "",
            "to": str(data.get("to", "")), "cc": str(data.get("cc", "")),
            "body": _paragraphs(str(data.get("body", ""))[:MAX_BODY_CHARS]), "attachments": attachments}


def document_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    parts = max(1, int(data.get("parts", 1)))
    subtitle = " · ".join(part for part in (
        "Anhang", str(data.get("size", "")), f"Teil {int(data.get('part', 1))} von {parts}" if parts > 1 else "")
        if part)
    return {"kind": "document", "title": str(data.get("name", "")) or "Anhang", "subtitle": subtitle,
            "body": _paragraphs(str(data.get("text", ""))[:MAX_BODY_CHARS]), "note": str(data.get("note", ""))}


_OUTGOING = {"sent": "Mail gesendet", "reply": "Antwort gesendet", "draft": "Entwurf gespeichert"}


def mail_out_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    action = data.get("action") if data.get("action") in _OUTGOING else "sent"
    return {"kind": "mail_out", "title": _OUTGOING[action], "subtitle": f"{now:%H:%M} Uhr", "action": action,
            "status": str(data.get("status", "")), "to": str(data.get("to", "")),
            "subject": str(data.get("subject", "")), "body": _paragraphs(str(data.get("body", ""))[:MAX_BODY_CHARS]),
            "attachments": [str(name) for name in data.get("attachments", [])]}


def _paragraphs(text: str) -> list[str]:
    """Absätze (Leerzeilen trennen); Zeilenumbrüche darin bleiben (white-space: pre-line im CSS)."""
    return [part.strip("\n") for part in re.split(r"\n\s*\n", text.replace("\r\n", "\n")) if part.strip()]


def _long_date(moment: dt.datetime, now: dt.datetime) -> str:
    return f"{_day_title(moment.date(), now.date())}, {moment:%H:%M}"


# --- Freie Zeit --------------------------------------------------------------------------------
def free_time_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    opening, closing = dt.time.fromisoformat(data["day_start"]), dt.time.fromisoformat(data["day_end"])
    span = _minutes(dt.datetime.combine(now.date(), closing) - dt.datetime.combine(now.date(), opening))
    if span <= 0:
        raise ValueError("Tagesende vor Tagesbeginn")
    days, total = [], 0
    for raw in data.get("days", []):
        day = dt.date.fromisoformat(raw["date"])
        begin_of_day = dt.datetime.combine(day, opening)
        slots = []
        for slot in raw.get("slots", []):
            start, end = (_naive(dt.datetime.fromisoformat(slot[key])) for key in ("start", "end"))
            left = max(0.0, min(100.0, _minutes(start - begin_of_day) / span * 100))
            right = max(left, min(100.0, _minutes(end - begin_of_day) / span * 100))
            slots.append({"time": f"{start:%H:%M}–{end:%H:%M}", "duration": _duration(end - start),
                          "left": round(left, 2), "width": round(right - left, 2)})
        total += len(slots)
        past = None
        if day == now.date():   # schon vorbei: grau hinterlegt
            past = round(max(0.0, min(100.0, _minutes(now - begin_of_day) / span * 100)), 2)
        days.append({"label": _day_title(day, now.date()), "slots": slots, "past": past})
    subtitle = f"mindestens {_duration(dt.timedelta(minutes=int(data.get('minutes', 60))))} · " \
               f"{opening:%H:%M}–{closing:%H:%M} Uhr"
    if data.get("more"):
        subtitle += " · weitere Lücken nicht gezeigt"
    hours = [{"label": f"{hour:02d}", "left": round((hour * 60 - opening.hour * 60 - opening.minute) / span * 100, 2)}
             for hour in range(opening.hour + (1 if opening.minute else 0), closing.hour + 1)
             if (hour - opening.hour) % max(1, round(span / 60 / 6)) == 0]
    return {"kind": "free_time", "title": "Freie Zeit", "subtitle": subtitle, "days": days, "hours": hours,
            "empty": total == 0}


def _duration(delta: dt.timedelta) -> str:
    minutes = int(delta.total_seconds() // 60)
    hours, rest = divmod(minutes, 60)
    if not hours:
        return f"{rest} Min."
    return f"{hours} Std." if not rest else f"{hours} Std. {rest} Min."


# --- Wetter und Börse --------------------------------------------------------------------------
def weather_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    days = []
    for raw in data["days"]:
        day = dt.date.fromisoformat(raw["date"])
        days.append({"label": {0: "Heute", 1: "Morgen"}.get((day - now.date()).days, WEEKDAYS_SHORT[day.weekday()]),
                     "date": f"{day:%d.%m.}", "low": _degrees(raw["low"]), "high": _degrees(raw["high"]),
                     "condition": str(raw.get("condition", "")), "icon": str(raw.get("icon", ""))})
    first = data["days"][0]
    hours = [{"time": str(hour["time"]), "icon": str(hour.get("icon", "")), "condition": str(hour.get("condition", "")),
              "temp": _degrees(hour["temp"]) if hour.get("temp") is not None else None}
             for hour in first.get("hours", [])]
    if dt.date.fromisoformat(first["date"]) == now.date():   # heute: ab der aktuellen Stunde
        later = [hour for hour in hours if hour["time"] >= f"{now:%H}:00"]
        hours = later or hours
    return {"kind": "weather", "title": "Wetter", "subtitle": str(data.get("location", "")), "today": days[0],
            "days": days[1:], "hours": hours[:24], "hours_label": days[0]["label"]}


def stocks_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    quotes = [stock_row(quote) for quote in data["quotes"]]
    sessions = max((quote["trend"]["sessions"] for quote in quotes if "trend" in quote), default=0)
    subtitle = "Schlusskurse · Alpha Vantage"
    if sessions:
        subtitle += f" · Verlauf {sessions} Handelstage"
    return {"kind": "stocks", "title": "Börse", "subtitle": subtitle, "quotes": quotes}


def stock_row(quote: Mapping[str, Any]) -> dict[str, Any]:
    """Eine Zeile der Kurstabelle (auch fürs Morning-Briefing): Kurs und Änderung im deutschen Format,
    Richtung und Kurslinie. Ohne gültige Kurse nur das Kürzel."""
    label = " ".join(str(quote.get("symbol") or "").split())[:20]
    try:
        close, previous_close = float(quote["close"]), float(quote["previous_close"])
        if not (math.isfinite(close) and math.isfinite(previous_close)) or close <= 0 or previous_close <= 0:
            raise ValueError("Ungültiger Schlusskurs")
        percent = round((close / previous_close - 1) * 100, 2)
        return {"symbol": label, "close": f"{close:.2f}".replace(".", ","),
                "change": f"{percent:+.2f}".replace(".", ",") if percent else "0,00",
                "direction": "up" if percent > 0 else "down" if percent < 0 else "flat",
                "day": f"{dt.date.fromisoformat(quote['day']):%d.%m.}",
                "trend": stock_trend([float(value) for value in quote["closes"]] or [previous_close, close])}
    except (KeyError, TypeError, ValueError, OverflowError, AttributeError):
        return {"symbol": label, "error": str(quote.get("error", "")) if isinstance(quote, Mapping) else ""}


def stock_trend(closes: list[float]) -> dict[str, Any]:
    """Kurslinie aus den Schlusskursen (älteste zuerst); die Endpunkte liegen bei x=2 und x=62."""
    closes = [close for close in closes if math.isfinite(close) and close > 0]
    if len(closes) < 2:
        raise ValueError("Zu wenige Kurse für eine Linie")
    low, high = min(closes), max(closes)
    ys = [2 + 20 * ((high - close) / (high - low)) if high > low else 12 for close in closes]
    points = " ".join(f"{2 + 60 * index / (len(ys) - 1):.1f},{y:.1f}" for index, y in enumerate(ys))
    return {"points": points, "last_y": f"{ys[-1]:.1f}", "sessions": len(ys)}


def _degrees(value: Any) -> str:
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("Keine endliche Zahl")
    return f"{number:.0f}"


# --- Uhrzeit, Rechnung, Ort, Text-Ergebnis -----------------------------------------------------
def clock_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    moment = dt.datetime.fromisoformat(data["time"])
    local = _naive(moment)
    week = local.isocalendar()[1]
    return {"kind": "clock", "title": "Uhrzeit", "subtitle": f"Kalenderwoche {week}",
            "time": f"{local:%H:%M}", "date": f"{WEEKDAYS[local.weekday()]}, {local.day}. {MONTHS[local.month - 1]} "
                                              f"{local.year}"}


def calculation_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    result = data["result"]
    if isinstance(result, bool) or not isinstance(result, (int, float)):
        raise TypeError("Ergebnis ist keine Zahl")
    return {"kind": "calculation", "title": "Rechnung", "subtitle": "",
            "expression": _expression(str(data.get("expression", ""))), "result": _german_number(result)}


def _expression(text: str) -> str:
    """Rechenzeichen wie auf Papier: * -> ·, / -> :, ** -> ^, Punkt -> Komma."""
    text = re.sub(r"\s+", " ", text.strip())[:200]
    text = text.replace("**", "^").replace("*", "·").replace("/", ":")
    return re.sub(r"(\d)\.(\d)", r"\1,\2", text)


def _german_number(value: float) -> str:
    if isinstance(value, float) and not math.isfinite(value):
        return "∞" if value > 0 else "-∞" if value < 0 else "keine Zahl"
    if isinstance(value, float) and value.is_integer() and abs(value) < 1e15:
        value = int(value)
    if isinstance(value, int):
        return f"{value:,}".replace(",", ".") if abs(value) < 10 ** 30 else f"{value:.6e}".replace(".", ",")
    if abs(value) >= 1e15 or (value and abs(value) < 1e-6):
        return f"{value:.6e}".replace(".", ",")
    text = f"{value:,.10f}".rstrip("0").rstrip(".")
    return text.replace(",", " ").replace(".", ",").replace(" ", ".")


def place_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    return {"kind": "place", "title": str(data.get("title", "")) or "Ort gespeichert",
            "subtitle": str(data.get("key", "")), "label": str(data.get("label", "")),
            "map": data.get("map") if isinstance(data.get("map"), Mapping) else None}


def result_component(data: Mapping[str, Any], now: dt.datetime) -> dict[str, Any]:
    return {"kind": "result", "title": str(data.get("title", "")) or "Ergebnis", "subtitle": "",
            "body": _paragraphs(str(data.get("text", ""))[:MAX_BODY_CHARS])}


# --- Hilfen ------------------------------------------------------------------------------------
def _naive(moment: dt.datetime) -> dt.datetime:
    """Ortszeit ohne Zeitzone - die Daten kommen schon in Ortszeit, gerechnet wird lokal."""
    return moment.astimezone().replace(tzinfo=None) if moment.tzinfo else moment


def _minutes(delta: dt.timedelta) -> float:
    return delta.total_seconds() / 60


def _tint(color: str, alpha: float) -> str:
    red, green, blue = (int(color[index:index + 2], 16) for index in (1, 3, 5))
    return f"rgba({red}, {green}, {blue}, {alpha})"


def _count(number: int, one: str, many: str) -> str:
    return f"{'Keine' if number == 0 else number} {one if number == 1 else many}"


def _day_title(day: dt.date, today: dt.date) -> str:
    named = {0: "Heute", 1: "Morgen", -1: "Gestern"}.get((day - today).days)
    text = f"{WEEKDAYS[day.weekday()]}, {day.day}. {MONTHS[day.month - 1]}"
    if day.year != today.year:
        text += f" {day.year}"
    return f"{named} · {text}" if named else text


def _range_title(first: dt.date, days: int) -> str:
    last = first + dt.timedelta(days=days - 1)
    if first.day == 1 and (last + dt.timedelta(days=1)).day == 1 and first.month == last.month:
        return f"{MONTHS[first.month - 1]} {first.year}"
    if first.year != last.year:
        return f"{first:%d.%m.%Y} – {last:%d.%m.%Y}"
    if first.month != last.month:
        return f"{first.day}. {MONTHS[first.month - 1]} – {last.day}. {MONTHS[last.month - 1]} {last.year}"
    return f"{first.day}.–{last.day}. {MONTHS[first.month - 1]} {first.year}"


def _month_label(day: dt.date) -> str:
    return f"{day.day}. {MONTHS[day.month - 1][:3]}" if day.day == 1 else str(day.day)


_BUILDERS: dict[str, Callable[[Mapping[str, Any], dt.datetime], dict[str, Any]]] = {
    "calendar": calendar_component,
    "tasks": tasks_component,
    "mails": mails_component,
    "mail": mail_component,
    "document": document_component,
    "mail_out": mail_out_component,
    "free_time": free_time_component,
    "weather": weather_component,
    "stocks": stocks_component,
    "clock": clock_component,
    "calculation": calculation_component,
    "place": place_component,
    "result": result_component,
}
