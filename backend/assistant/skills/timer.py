"""Fähigkeit "timer": Countdown-Timer und Pomodoro (aus der Toolbar: "Timer.py", "Coffee Pomodoro.py").

Werkzeuge:
  timer_start(minutes, seconds, label, done_message)   Countdown; mehrere gleichzeitig möglich
  timer_status()                                       laufende Timer mit Restzeit
  timer_cancel(label)                                  einen (per Name) oder alle stoppen
  pomodoro_start(work_minutes, break_minutes, rounds)  Arbeits- und Pausenphasen im Wechsel
Ist ein Timer abgelaufen, meldet sich der Assistent von selbst wie bei einer proaktiven Meldung (Popup öffnet sich,
Miku bzw. die Stimme sagt done_message). Die Anzeige zeigt die laufenden Timer mit Countdown (timer.html.j2).
Die Timer leben nur, solange der PDA läuft.
"""
from __future__ import annotations

import datetime
import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from backend.assistant.base import AssistantReply
from backend.assistant.skills.base import Skill
from backend.assistant.tools import ToolResult, ToolSpec
from backend.views import TemplateView

log = logging.getLogger(__name__)

MAX_TIMERS = 10
MAX_SECONDS = 24 * 3600

INSTRUCTIONS = ("Timer und Pomodoro: Für \"stell einen Timer\", \"erinnere mich in 10 Minuten\" oder \"Pomodoro\" "
                "rufst du timer_start bzw. pomodoro_start auf - behaupte nie, einen Timer gestellt zu haben, ohne "
                "das Werkzeug aufgerufen zu haben. done_message ist ein kurzer Satz in der Sprache des Nutzers, den "
                "du sagst, wenn die Zeit um ist.")


@dataclass
class Timer:
    label: str
    ends_at: float                   # time.time()
    total_s: int
    done_message: str
    phase: str = ""                  # Pomodoro: "Arbeit" | "Pause"
    pomodoro: dict[str, Any] | None = None   # {"work", "break", "rounds", "round"}
    handle: threading.Timer | None = field(default=None, repr=False)

    def remaining(self, now: float) -> int:
        return max(0, round(self.ends_at - now))


class TimerService:
    """Hält die laufenden Timer; notify(reply, title) meldet das Ende (aus einem Hintergrund-Thread)."""

    def __init__(self, notify: Callable[[AssistantReply, str], None], clock: Callable[[], float] = time.time,
                 schedule: Callable[[float, Callable[[], None]], threading.Timer] | None = None):
        self._notify = notify
        self._clock = clock
        self._schedule = schedule or _thread_timer
        self._timers: dict[str, Timer] = {}
        self._lock = threading.Lock()

    def start(self, seconds: int, label: str, done_message: str, phase: str = "",
              pomodoro: dict[str, Any] | None = None) -> Timer:
        label = _unique(label.strip() or "Timer", self._timers)
        with self._lock:
            if len(self._timers) >= MAX_TIMERS:
                raise ValueError(f"Es laufen schon {MAX_TIMERS} Timer - erst einen stoppen.")
            timer = Timer(label, self._clock() + seconds, seconds, done_message, phase, pomodoro)
            self._timers[label] = timer
        timer.handle = self._schedule(seconds, lambda: self._expire(label, timer))
        return timer

    def cancel(self, label: str = "") -> list[str]:
        with self._lock:
            names = [name for name in self._timers if not label or name.lower() == label.strip().lower()]
            stopped = [self._timers.pop(name) for name in names]
        for timer in stopped:
            if timer.handle is not None:
                timer.handle.cancel()
        return [timer.label for timer in stopped]

    def now(self) -> float:
        return self._clock()

    def running(self) -> list[Timer]:
        with self._lock:
            return sorted(self._timers.values(), key=lambda timer: timer.ends_at)

    def view(self) -> TemplateView:
        now = self._clock()
        return TemplateView("timer", {"title": "Timer", "timers": [
            {"label": t.label, "remaining": t.remaining(now), "total": t.total_s, "phase": t.phase,
             "ends": datetime.datetime.fromtimestamp(t.ends_at).strftime("%H:%M:%S"),
             "round": f"{t.pomodoro['round']}/{t.pomodoro['rounds']}" if t.pomodoro else ""}
            for t in self.running()]})

    def _expire(self, label: str, timer: Timer) -> None:
        with self._lock:
            if self._timers.get(label) is not timer:
                return   # inzwischen gestoppt oder ersetzt
            del self._timers[label]
        message = timer.done_message or f"Die Zeit für „{timer.label}“ ist um."
        if timer.pomodoro:
            message = self._next_pomodoro_phase(timer) or message
        try:
            self._notify(AssistantReply(message, self.view() if self.running() else None), f"⏰ {timer.label}")
        except Exception:  # noqa: BLE001  # Hintergrund-Thread: nur protokollieren
            log.exception("Timer-Meldung fehlgeschlagen")

    def _next_pomodoro_phase(self, timer: Timer) -> str | None:
        state = dict(timer.pomodoro or {})
        if timer.phase == "Arbeit":
            if state["round"] >= state["rounds"]:
                return f"Geschafft! Alle {state['rounds']} Pomodoro-Runden sind fertig. Gönn dir eine längere Pause."
            self.start(state["break"] * 60, "Pomodoro", "", "Pause", state)
            return f"Runde {state['round']} geschafft - jetzt {state['break']} Minuten Pause."
        state["round"] += 1
        self.start(state["work"] * 60, "Pomodoro", "", "Arbeit", state)
        return f"Pause vorbei - Runde {state['round']} von {state['rounds']}: {state['work']} Minuten konzentriert arbeiten."


def _thread_timer(seconds: float, action: Callable[[], None]) -> threading.Timer:
    handle = threading.Timer(seconds, action)
    handle.daemon = True
    handle.name = "timer"
    handle.start()
    return handle


def _unique(label: str, existing: dict[str, Any]) -> str:
    if label not in existing:
        return label
    n = 2
    while f"{label} {n}" in existing:
        n += 1
    return f"{label} {n}"


def _format(seconds: int) -> str:
    hours, rest = divmod(seconds, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours:d}:{minutes:02d}:{secs:02d}" if hours else f"{minutes:d}:{secs:02d}"


def _number(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        raise ValueError(f"Keine Zahl: {value!r}") from None


class TimerTools:
    """Erfüllt ToolProvider."""

    def __init__(self, service: Callable[[], TimerService]):
        self._service = service

    def list_tools(self) -> list[ToolSpec]:
        return [
            ToolSpec("timer_start", "Starts a countdown timer. When it ends, you say done_message out loud.", {
                "type": "object", "required": ["done_message"], "properties": {
                    "minutes": {"type": "number", "description": "Duration in minutes (may be fractional, e.g. 0.5)"},
                    "seconds": {"type": "integer", "description": "Additional seconds (optional)"},
                    "label": {"type": "string", "description": "Short name, e.g. 'Tee' or 'Pizza' (optional)"},
                    "done_message": {"type": "string",
                                     "description": "Short sentence to say when the time is up, in the user's language"},
                }}),
            ToolSpec("timer_status", "Lists the running timers with the remaining time.",
                     {"type": "object", "properties": {}}),
            ToolSpec("timer_cancel", "Stops a timer by its label, or all timers if no label is given.", {
                "type": "object", "properties": {"label": {"type": "string", "description": "Label of the timer"}}}),
            ToolSpec("pomodoro_start", "Starts a Pomodoro session: work and break phases alternate; you announce "
                                       "each phase change.", {
                "type": "object", "properties": {
                    "work_minutes": {"type": "integer", "description": "Length of a work phase (default 25)"},
                    "break_minutes": {"type": "integer", "description": "Length of a break (default 5)"},
                    "rounds": {"type": "integer", "description": "Number of work phases (default 4)"},
                }}),
        ]

    def call_tool(self, name: str, arguments: dict[str, Any]) -> ToolResult:
        service = self._service()
        try:
            if name == "timer_start":
                total = round(_number(arguments.get("minutes")) * 60 + _number(arguments.get("seconds")))
                if not 0 < total <= MAX_SECONDS:
                    return ToolResult("The duration must be between 1 second and 24 hours.", is_error=True)
                timer = service.start(total, str(arguments.get("label") or "Timer"),
                                      str(arguments.get("done_message") or "").strip())
                return ToolResult(f"Timer '{timer.label}' started: {_format(total)}.", view=service.view())
            if name == "timer_status":
                timers = service.running()
                if not timers:
                    return ToolResult("No timer is running.")
                now = service.now()
                lines = [f"{t.label}{' (' + t.phase + ')' if t.phase else ''}: {_format(t.remaining(now))} left"
                         for t in timers]
                return ToolResult("\n".join(lines), view=service.view())
            if name == "timer_cancel":
                stopped = service.cancel(str(arguments.get("label") or ""))
                if not stopped:
                    return ToolResult("No matching timer is running.")
                return ToolResult("Stopped: " + ", ".join(stopped), view=service.view())
            if name == "pomodoro_start":
                work = int(_number(arguments.get("work_minutes")) or 25)
                pause = int(_number(arguments.get("break_minutes")) or 5)
                rounds = int(_number(arguments.get("rounds")) or 4)
                if not (1 <= work <= 180 and 1 <= pause <= 60 and 1 <= rounds <= 12):
                    return ToolResult("work 1-180 min, break 1-60 min, rounds 1-12.", is_error=True)
                service.cancel("Pomodoro")
                service.start(work * 60, "Pomodoro", "", "Arbeit",
                              {"work": work, "break": pause, "rounds": rounds, "round": 1})
                return ToolResult(f"Pomodoro started: {rounds} rounds of {work} min work and {pause} min break.",
                                  view=service.view())
        except ValueError as error:
            return ToolResult(str(error), is_error=True)
        return ToolResult(f"Unbekanntes Werkzeug: {name!r}", is_error=True)


_service: TimerService | None = None
_service_lock = threading.Lock()


def service() -> TimerService:
    global _service
    with _service_lock:
        if _service is None:
            _service = TimerService(_notify)
        return _service


def _notify(reply: AssistantReply, title: str) -> None:
    """Abgelaufenen Timer wie eine proaktive Meldung zeigen und vorlesen."""
    from backend import api   # erst hier: api braucht selbst den Assistenten samt Fähigkeiten

    api._announce_reply(reply, title, "Timer", "popup", speak=True)


def _stop() -> Callable[[], None]:
    return lambda: service().cancel()


def _plugin_tools() -> set[str]:
    from backend.plugins.runtime import plugin_runtime
    return plugin_runtime.tool_names()


def _tools() -> Any:
    from backend.plugins.tools import ShadowedTools
    # Gibt es den Timer der Toolbar als Plugin (timer_start …), hat er Vorrang (backend/plugins/)
    return ShadowedTools(TimerTools(service), _plugin_tools)


SKILL = Skill("timer", INSTRUCTIONS, _tools(), start=_stop)
