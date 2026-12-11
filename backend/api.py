"""Funktionen für das Frontend.

Jede Funktion in dieser Datei ist im Frontend (frontend/*.js) unter demselben
Namen aufrufbar:  result = await name(arg1, arg2);
Funktionen mit "_" am Anfang bleiben privat.
Argumente und Rückgabewerte müssen JSON-tauglich sein (str, int, list, dict ...).
Aufrufe laufen in einem Hintergrund-Thread - auch langsame Funktionen frieren
das Popup nicht ein.
"""
from __future__ import annotations

import atexit
import datetime
import logging
import os
import re
import subprocess
import sys
import threading
import urllib.parse
import webbrowser
from functools import cache
from typing import Any

from backend import api_keys, config, proactive
from backend.assistant import (Assistant, ConsultingAssistant, ConversationMemory, ModelPreloading, ModelSelection,
                               create_assistant)
from backend.assistant.base import AssistantReply
from backend.assistant.commands import is_new_conversation
from backend.chat_history import ChatHistory, ChatStore, valid_chat_id
from backend.chat_settings import ChatSettings
from backend.assistant.settings import AssistantSettings, is_internal_tool
from backend.assistant.skills.travel.settings import TravelSettingsForm
from backend.assistant.tools import ToolResult
from backend.companion_models import BUILT_IN, is_model, list_models as list_companion_models
from backend.preferences import JsonPreferenceStore, default_store
from backend.events import CHARACTER, FIGURE_SAY, POPUP_ENLARGED, SPEECH_OUTPUT, events
from backend.miku.actions import strip_actions
from backend.presenter import attachment_store, present, renderer
from backend.proactive_settings import ProactiveSettings
from backend.speech import (SpeechInput, SpeechOutput, Voice, create_fallback_synthesizer, create_speech_input,
                            create_speech_output, play_record_cue, speakable)
from backend.miku.speech_plan import speech_segments
from backend.miku.avatar import avatar_state
from backend.miku.figure_voice import FigureVoice
from backend.miku.server import AssetServer
from backend.miku.services import TtsService
from backend.miku.voices import MikuSynthesizer, RoutedSynthesizer
from backend.miku.web_page import best_page as _best_page
from backend.integrations.media_search import MediaError, media_store
from backend.views import TemplateView
from backend.voice_settings import STANDARD as STANDARD_VOICE
from backend.voice_settings import VoiceSettings
from backend.startup import Startup, Step
from backend.views import START_VIEW, view_from_dict
from backend.watcher import ProactiveWatcher

log = logging.getLogger(__name__)

# Der Assistent ist nicht thread-sicher. Bridge-Aufrufe laufen nacheinander, proaktive
# Meldungen kommen aber aus einem anderen Thread (backend/desktop/application.py).
_assistant_lock = threading.Lock()

@cache
def _assistant() -> Assistant:
    """Ein Assistent für die ganze Laufzeit (behält später z. B. den Chat-Verlauf)."""
    return create_assistant()


def chat(message: str) -> dict[str, Any]:
    """Antwort des Assistenten: {"text", "html", "attachments"} (siehe backend/presenter.py).
    Nachricht und Antwort kommen in den laufenden Chat (backend/chat_history.py). Nach "neu" beginnt
    ein neuer Chat, dann steht zusätzlich "new_chat": true in der Antwort."""
    with _assistant_lock:
        reply = _assistant().reply(message)
    presented = present(reply)
    if reply.pages and not presented["html"] and character()["web_on_board"]:
        page = _best_page(reply.pages, reply.text)
        if page:   # gelesene Webseite auf die Anzeige (extern als Vorlage, intern auf dem Board)
            presented["page"] = page
            presented["html"] = renderer().render(TemplateView("web_page", {
                **page, "host": urllib.parse.urlsplit(page["url"]).hostname or ""}))
    with _history_lock:
        if is_new_conversation(message):
            _chat_history().start_new()
            return {**presented, "new_chat": True}
        _chat_history().record_exchange(message, presented)
    return presented


# --- Gespeicherte Chats (backend/chat_history.py, frontend/chats.js) ---------------------------------
# Reihenfolge der Locks immer _assistant_lock vor _history_lock.
_history_lock = threading.Lock()


@cache
def _chat_history() -> ChatHistory:
    return ChatHistory(ChatStore(config.CHATS_DIR, config.CHATS_MAX), save_all=lambda: _chat_settings().save_all())


@cache
def _chat_settings() -> ChatSettings:
    return ChatSettings(default_store())


def list_chats() -> list[dict[str, Any]]:
    """Gespeicherte Chats, zuletzt geänderte zuerst:
    [{"id", "title", "updated" (ISO-Zeitpunkt), "count" (Nachrichten), "current" (der laufende Chat)}]"""
    with _history_lock:
        return _chat_history().summaries()


def open_chat(chat_id: str) -> dict[str, Any]:
    """Gespeicherten Chat fortsetzen: Der Assistent bekommt das Gespräch als Verlauf.
    Gibt {"id", "title", "messages": [{"role": "user"|"assistant", "text", "time",
    optional "proactive", "title", "html", "view_button"}]} zurück. Unbekannte ID: ValueError."""
    if not valid_chat_id(chat_id):
        raise ValueError("Ungültige Chat-ID")
    with _assistant_lock, _history_lock:
        try:
            saved = _chat_history().open(chat_id)
        except KeyError:
            raise ValueError("Diesen Chat gibt es nicht mehr.") from None
        assistant = _assistant()
        if isinstance(assistant, ConversationMemory):
            assistant.restore_conversation(saved.dialogue())
        return {"id": saved.id, "title": saved.title or "Neuer Chat", "messages": saved.messages, "saved": True}


def chat_saved() -> bool:
    """Ob der laufende Chat gespeichert wird (sonst ist er temporär)."""
    with _history_lock:
        return _chat_history().saved


def set_chat_saved(saved: bool) -> bool:
    """Laufenden Chat speichern (True; auch alle weiteren Nachrichten darin) oder wieder temporär machen
    (False; er verschwindet aus den gespeicherten Chats, bleibt aber im Popup). Gibt den neuen Zustand zurück."""
    with _history_lock:
        try:
            return _chat_history().set_saved(bool(saved))
        except OSError as error:
            log.exception("Chat nicht gespeichert")
            raise ValueError(f"Chat konnte nicht gespeichert werden: {error}") from None


def new_chat() -> None:
    """Neuen, temporären Chat beginnen; ein gespeicherter bisheriger bleibt gespeichert, ein temporärer ist weg.
    Der Assistent vergisst den Verlauf."""
    with _assistant_lock, _history_lock:
        assistant = _assistant()
        if isinstance(assistant, ConversationMemory):
            assistant.new_conversation()
        _chat_history().start_new()


def delete_chat(chat_id: str) -> dict[str, Any]:
    """Gespeicherten Chat löschen: {"chats": list_chats(), "cleared": bool}. cleared = es war der
    laufende Chat; dann beginnt ein neuer und der Assistent vergisst den Verlauf."""
    if not valid_chat_id(chat_id):
        raise ValueError("Ungültige Chat-ID")
    with _assistant_lock, _history_lock:
        cleared = _chat_history().delete(chat_id)
        assistant = _assistant()
        if cleared and isinstance(assistant, ConversationMemory):
            assistant.new_conversation()
        return {"chats": _chat_history().summaries(), "cleared": cleared}


def _record_reply(message: dict[str, Any]) -> None:
    """Proaktive Meldung im laufenden Chat festhalten. Aus jedem Thread aufrufbar."""
    try:
        with _history_lock:
            _chat_history().record_reply(message)
    except Exception:  # noqa: BLE001  # die Meldung ist schon im Popup
        log.exception("Meldung nicht im Chat gespeichert")


def render_view(request: dict[str, Any]) -> str:
    """HTML fürs iframe aus einer Anfrage - Template oder eigenes HTML:

    {"template": "default", "data": {"title": "...", ...}}
    {"html": "<h1>...</h1>"}
    """
    return renderer().render(view_from_dict(request))


def refresh_view() -> str | None:
    """Anzeige oben (Kalender, Aufgaben, Mails) mit frischen Daten, ohne Sprachmodell: führt die Abfragen
    hinter der aktuellen Anzeige erneut aus (backend/assistant/live_view.py). None = nichts zu aktualisieren."""
    refresh = getattr(_assistant(), "refresh_view", None)
    if refresh is None:
        return None
    with _assistant_lock:
        view = refresh()
    return renderer().render(view) if view else None


def start_view() -> str:
    """HTML der Startansicht fürs iframe."""
    return renderer().render(START_VIEW)


_TASK_REF = re.compile(r"[^\s:]{1,200}::[^\s:]{1,200}")   # Liste::Aufgabe, wie google_tasks.make_ref


def complete_task_from_view(task_id: str, done: bool = True) -> str:
    """Aufgabe abhaken (oder wieder öffnen), weil der Nutzer sie in der Aufgabenansicht angeklickt hat
    (frontend/templates/dashboard.html.j2). Läuft ohne Sprachmodell direkt über das Werkzeug complete_task."""
    if not isinstance(task_id, str) or not _TASK_REF.fullmatch(task_id):
        raise ValueError("Ungültige Aufgaben-ID")
    tools = getattr(_assistant(), "tools", None)
    if tools is None:
        raise RuntimeError("Aufgaben sind nicht verfügbar")
    with _assistant_lock:   # MCP-Clients teilt der Assistent - nicht gleichzeitig benutzen
        result = tools.call_tool("complete_task", {"task_id": task_id, "done": bool(done)})
    if result.is_error:
        raise RuntimeError(result.content)
    return result.content


def list_models() -> dict[str, Any]:
    """Wählbare Sprachmodelle: {"models": [{"name", "tools", "cloud", optional "id"}], "current": str | None}.
    Ohne Sprachmodell (CommandAssistant) ist die Liste leer."""
    assistant = _assistant()
    if not isinstance(assistant, ModelSelection):
        return {"models": [], "current": None}
    with _assistant_lock:
        return {"models": assistant.available_models(), "current": assistant.current_model()}


def select_model(name: str) -> str:
    """Sprachmodell wechseln (bleibt gespeichert). Gibt den Namen zurück."""
    assistant = _assistant()
    if not isinstance(assistant, ModelSelection):
        raise ValueError("Dieser Assistent nutzt kein Sprachmodell")
    with _assistant_lock:
        assistant.select_model(name)
    return name


def open_attachment(attachment_id: str) -> str:
    """Datei aus dem Chat mit dem Standardprogramm öffnen. Gibt den Dateinamen zurück."""
    return attachment_store().open(attachment_id)


def save_attachment(attachment_id: str) -> str:
    """Datei aus dem Chat in den Download-Ordner kopieren. Gibt den Zielpfad zurück."""
    return attachment_store().save(attachment_id)


@cache
def _speech_input() -> SpeechInput | None:
    return create_speech_input()


@cache
def _voice_settings() -> VoiceSettings:
    return VoiceSettings(default_store(), config.SPEECH_DIR / "piper", config.PIPER_VOICE,
                         lambda: config.MIKU_ENABLED and _miku_tts().installed())


@cache
def _miku_tts() -> TtsService:
    """Miku-Stimme als eigener Dienst (backend/miku/services.py) - startet erst beim ersten Sprechen."""
    service = TtsService(config.MIKU_TTS_DIR, config.MIKU_TTS_DEVICE, config.MIKU_TTS_TIMEOUT_S,
                         config.MIKU_TTS_READY_TIMEOUT_S, config.MIKU_TTS_IDLE_STOP_S)
    atexit.register(service.stop)
    return service


@cache
def _synthesizer() -> RoutedSynthesizer | None:
    """Alle Stimmen: Miku über den Dienst, sonst Piper & Co.; geht Miku nicht, spricht die Standardstimme."""
    miku = MikuSynthesizer(_miku_tts()) if config.MIKU_ENABLED else None
    fallback = create_fallback_synthesizer(Voice(config.PIPER_VOICE))
    if fallback is None and (miku is None or not miku.available()):
        return None
    return RoutedSynthesizer(miku, fallback, lambda: _voice_settings().voice(),
                             lambda: _voice_settings().voice({"voice": STANDARD_VOICE}), config.MIKU_TTS_RETRY_AFTER_S)


@cache
def _speech_output() -> SpeechOutput | None:
    return create_speech_output(lambda: _voice_settings().voice(),   # Stimme aus den Einstellungen
                                lambda speaking: events.publish(SPEECH_OUTPUT, {"speaking": speaking}),
                                synthesizer=_synthesizer(), volume=lambda: _voice_settings().volume())


READ_ALOUD = "read_aloud"   # Präferenz: Antworten und Meldungen vorlesen (Lautsprecher-Knopf im Chat)


def speech_support() -> dict[str, bool]:
    """Welche Sprachfunktionen da sind: {"input": bool, "output": bool} - fehlende blendet das Frontend aus."""
    return {"input": _speech_input() is not None, "output": _speech_output() is not None}


def start_recording() -> None:
    """Spracheingabe starten (unterbricht das Vorlesen, damit das Mikrofon es nicht aufnimmt). Vorher kommt
    der Startton (⚙ → Stimme), fertig gespielt, bevor das Mikrofon zuhört."""
    stop_speaking()
    speech_input = _require(_speech_input(), "Spracheingabe")
    if _record_cue_on():
        play_record_cue(_voice_settings().volume())
    speech_input.start()


def _record_cue_on() -> bool:
    """Spielt die Spracheingabe beim Start einen Ton? (⚙ → Stimme)"""
    try:
        return _voice_settings().record_cue()
    except Exception:  # noqa: BLE001  # Einstellungen kaputt: lieber mit Ton
        log.exception("Einstellung für den Startton nicht lesbar")
        return True


def stop_recording() -> str:
    """Spracheingabe beenden; gibt den erkannten Text zurück (leer, wenn nichts erkannt wurde)."""
    return _require(_speech_input(), "Spracheingabe").stop()


def cancel_recording() -> None:
    """Spracheingabe verwerfen."""
    if (speech_input := _speech_input()) is not None:
        speech_input.cancel()


def speak(text: str) -> None:
    """Text vorlesen; kehrt sofort zurück."""
    _require(_speech_output(), "Sprachausgabe").speak(text)


def preview_voice(values: dict[str, Any]) -> None:
    """Probe der Stimme aus dem Formular, noch ohne zu speichern ({"voice", "speed"}, siehe
    backend/voice_settings.py); kehrt sofort zurück. Ungültige Werte: ValueError."""
    voice = _voice_settings().voice(values)
    _require(_speech_output(), "Sprachausgabe").speak(_voice_settings().form()["sample"], voice,
                                                      _voice_settings().volume(values))


def stop_speaking() -> None:
    """Vorlesen abbrechen."""
    if (speech_output := _speech_output()) is not None:
        speech_output.stop()


def read_aloud() -> bool:
    """Ob Antworten im Chat und proaktive Meldungen vorgelesen werden (Standard: ja)."""
    return bool(default_store().get(READ_ALOUD, True))


def set_read_aloud(enabled: bool) -> bool:
    """Vorlesen ein- oder ausschalten (bleibt gespeichert); ausschalten bricht laufendes Vorlesen ab.
    Gibt den neuen Zustand zurück."""
    enabled = bool(enabled)
    default_store().set(READ_ALOUD, enabled)
    if not enabled:
        stop_speaking()
    return enabled


def open_link(url: str) -> None:
    """Web- und Mail-Links öffnen. Spotify-Tracks bevorzugt in der Desktop-App."""
    if not url.lower().startswith(("http://", "https://", "mailto:")):
        raise ValueError(f"Diesen Link öffne ich nicht: {url}")
    track = re.fullmatch(r"https://open\.spotify\.com/track/([A-Za-z0-9]{22})", url)
    if track is not None and _open_spotify_track(track.group(1)):
        return
    webbrowser.open(url)


def _open_spotify_track(track_id: str) -> bool:
    """Übergibt einen geprüften Track an Spotify, sofern die App verfügbar ist."""
    uri = f"spotify:track:{track_id}"
    try:
        if sys.platform == "darwin":
            subprocess.run(["/usr/bin/open", "-b", "com.spotify.client", uri],
                           check=True, capture_output=True, timeout=5)
        elif sys.platform == "win32":
            os.startfile(uri)  # noqa: S606  # Windows öffnet den registrierten Spotify-Protokollhandler.
        else:
            return False
    except (OSError, NotImplementedError, subprocess.SubprocessError):
        return False
    return True


def enlarge_popup(enlarged: bool) -> bool:
    """Popup-Fenster vergrößern oder auf Normalgröße zurücksetzen. Gibt den neuen Zustand zurück."""
    enlarged = bool(enlarged)
    events.publish(POPUP_ENLARGED, enlarged)
    return enlarged


def proactive_message(occasion: str = proactive.DEMO) -> dict[str, Any]:
    """EVE meldet sich von sich aus (Anlass aus backend/proactive.py, z. B. "demo").

    Die Meldung erscheint als Push im Chat und als Windows-Benachrichtigung und wird
    vorgelesen (config.PROACTIVE_SPEAK). Gibt die Chat-Nachricht zurück. Darf aus jedem
    Thread aufgerufen werden; dauert so lange, wie das Sprachmodell braucht.
    """
    if occasion == proactive.CALENDAR:
        return _calendar_message()
    return _deliver_proactive(proactive.occasion(occasion), speak=config.PROACTIVE_SPEAK)


def _calendar_message() -> dict[str, Any]:
    """Makro Strg+Alt+P: Kalender von heute als proaktive Meldung - Tagesansicht in der Anzeige (intern aufs
    Board), das Sprachmodell sagt, was noch ansteht. Ist der Kalender nicht erreichbar, steht der Grund im Chat.
    Aus jedem Thread aufrufbar."""
    result = _watch_tool("list_calendar_events", {"days": 1})
    found = proactive.calendar_occasion(result.content, None if result.is_error else result.data,
                                        datetime.datetime.now())
    return _deliver_proactive(found, formulate=not result.is_error, speak=config.PROACTIVE_SPEAK)


def _deliver_proactive(occasion: proactive.Occasion, formulate: bool = True, speak: bool = True,
                       display: str | None = None) -> dict[str, Any]:
    """Meldung formulieren (oder fester Text), zeigen und ggf. vorlesen. Aus jedem Thread aufrufbar."""
    with _assistant_lock:
        reply = proactive.compose(_assistant() if formulate else None, occasion)
    spoken = occasion.fallback if occasion.chat_text is not None else reply.text
    if speak:
        _prepare_speech(spoken)   # erst den Ton erzeugen - dann spricht die Meldung sofort, wenn sie erscheint
    message = proactive.announce(present(reply), occasion, events, display)
    _record_reply(message)
    if speak:
        _speak(spoken)
    return message


VOICE_TITLE = "Antwort auf deine Frage"


def _answer_by_voice(question: str) -> dict[str, Any]:
    """Per Sprach-Makro gestellte Frage (backend/desktop/application.py, VoiceShortcut) beantworten wie im Chat
    und die Antwort wie eine proaktive Meldung bringen: im Chat samt Frage ("question"), Popup oder
    Benachrichtigung, vorgelesen. Aus jedem Thread aufrufbar; dauert so lange wie das Sprachmodell."""
    presented = chat(question)   # landet wie eine getippte Frage im gespeicherten Chat
    spoken = presented.get("performance") or presented["text"]
    _prepare_speech(spoken)
    occasion = proactive.Occasion(VOICE_TITLE, "", presented["text"], "Sprach-Makro")
    message = proactive.announce({**presented, "question": question}, occasion, events)
    _speak(spoken)
    return message


def _announce_reply(reply: AssistantReply, title: str, trigger: str, display: str | None = None,
                    speak: bool = False) -> dict[str, Any]:
    """Fertige Antwort (mit eigener Ansicht) als proaktive Meldung zeigen, z. B. die Reise-Erinnerung.
    display wie bei proactive.announce. Aus jedem Thread aufrufbar."""
    occasion = proactive.Occasion(title, "", reply.text, trigger)
    if speak:
        _prepare_speech(reply.text)
    message = proactive.announce(present(reply), occasion, events, display)
    _record_reply(message)
    if speak:
        _speak(reply.text)
    return message


def _prepare_speech(text: str, timeout_s: float | None = None) -> bool:
    """Den Ton zu einer Meldung schon erzeugen, bevor sie erscheint: für die Figur Satz für Satz in ihren Cache
    (backend/miku/speech_plan.py, dieselben Sätze, die sie anfordert), sonst für das Vorlesen über Python. Wartet
    höchstens timeout_s; was bis dahin fehlt, entsteht im Hintergrund weiter. True = alles fertig."""
    if not text or not read_aloud():
        return True
    route = _figure_route if _figure_voice.is_set() else None
    synthesizer = _synthesizer()
    if route is None and synthesizer is None:
        return True

    def work() -> None:
        try:
            if route is not None:
                for sentence in speech_segments(text):
                    route.prepare(sentence)
            else:
                spoken = speakable(strip_actions(text))
                if spoken:
                    synthesizer.synthesize(spoken)
        except Exception as error:  # noqa: BLE001  # dann eben beim Abspielen
            log.info("Stimme nicht vorab erzeugt: %s", error)

    thread = threading.Thread(target=work, name="speech-prepare", daemon=True)
    thread.start()
    thread.join(config.SPEECH_PREPARE_TIMEOUT_S if timeout_s is None else timeout_s)
    return not thread.is_alive()


def _warm_up_voice() -> bool:
    """Miku-Stimme laden und aufwärmen, falls gewählt (beim Start, nach Wechsel der Stimme). Blockiert - im
    Hintergrund aufrufen. True, wenn sie bereit ist."""
    synthesizer = _synthesizer() if config.MIKU_ENABLED else None
    return bool(synthesizer is not None and synthesizer.warm_up())


def _warm_up_in_background() -> None:
    threading.Thread(target=_warm_up_voice, name="voice-warm-up", daemon=True).start()


def _wake_voice() -> None:
    """Popup geht auf: Wurde die Miku-Stimme wegen Leerlauf beendet, schon mal laden - bis die Antwort da ist,
    ist sie bereit. Nur, wenn eine Miku-Stimme gewählt ist (das prüft _warm_up_voice)."""
    if config.MIKU_ENABLED and _miku_tts().installed() and not _miku_tts().running():
        _warm_up_in_background()


def _speak(text: str) -> None:
    if not read_aloud():
        return
    if _figure_voice.is_set():   # die 3D-Figur spricht selbst, samt [aktionen] (frontend/character.js)
        events.publish(FIGURE_SAY, {"text": text})
        return
    text = strip_actions(text)
    if (speech_output := _speech_output()) is not None:
        try:
            speech_output.speak(text)
        except Exception:  # noqa: BLE001  # Meldung ist schon da - Vorlesen ist Zugabe
            log.exception("Proaktive Meldung konnte nicht vorgelesen werden")


def _watch_tool(name: str, arguments: dict[str, Any]) -> ToolResult:
    """Internes Werkzeug für den Wächter; Fehler kommen als Ergebnis zurück, nie als Ausnahme."""
    with _assistant_lock:   # MCP-Clients teilt der Assistent - nicht gleichzeitig benutzen
        tools = getattr(_assistant(), "tools", None)
        if tools is None:
            return ToolResult("Dieser Assistent hat keine Werkzeuge", is_error=True)
        try:
            return tools.call_tool(name, arguments)
        except Exception as error:  # noqa: BLE001  # z. B. MCP-Server gerade nicht erreichbar
            return ToolResult(str(error), is_error=True)


def _google_calendar_ok() -> bool:
    """Antwortet der Google-Kalender (MCP-Server, Anmeldung gültig)? Für backend/plugins/calendar_sync.py."""
    return not _watch_tool("list_calendar_events", {"days": 1, "limit": 1}).is_error


def _consult_model(prompt: str) -> str | None:
    """Einmalige Frage ans Sprachmodell, ohne Verlauf und Werkzeuge; None, wenn es nicht antwortet."""
    with _assistant_lock:
        assistant = _assistant()
        return assistant.consult(prompt) if isinstance(assistant, ConsultingAssistant) else None


@cache
def _proactive_settings() -> ProactiveSettings:
    return ProactiveSettings(default_store())


@cache
def _proactive_watcher() -> ProactiveWatcher:
    """Der eine Wächter der App; application.py startet ihn."""
    return ProactiveWatcher(_proactive_settings(), JsonPreferenceStore(config.PROACTIVE_STATE_FILE), _watch_tool,
                            _consult_model, _deliver_proactive)


@cache
def _travel_settings() -> TravelSettingsForm:
    """Reise-Einstellungen (⚙ → Reise) auf demselben Store wie der Reise-Assistent."""
    return TravelSettingsForm(default_store(), lambda: {
        "ors": bool(api_keys.get("PDA_ORS_KEY")),
        "rail": bool(api_keys.get("PDA_DB_CLIENT_ID") and api_keys.get("PDA_DB_API_KEY"))})


@cache
def _settings() -> AssistantSettings:
    """Einstellungen auf demselben Store wie der Assistent (preferences.default_store)."""
    return AssistantSettings(default_store())


def _available_tools() -> list[tuple[str, str]]:
    """Werkzeuge des Assistenten als (Name, Beschreibung); leer ohne Sprachmodell oder wenn keine da sind."""
    tools = getattr(_assistant(), "tools", None)
    if tools is None:
        return []
    try:
        with _assistant_lock:   # MCP-Clients teilt der Assistent - nicht gleichzeitig benutzen
            return [(spec.name, spec.description) for spec in tools.list_tools() if not is_internal_tool(spec.name)]
    except Exception:  # noqa: BLE001  # Einstellungen sollen sich trotzdem öffnen lassen
        log.exception("Werkzeuge für die Einstellungen nicht abrufbar")
        return []


def companion_models() -> dict[str, Any]:
    """3D-Modelle für den Begleiter (frontend/miku/assets/models/figures, backend/companion_models.py):
    {"models": [{"id", "title", "url", "options"}], "start": Kennung des Startmodells oder "builtin"}.
    Die eingebaute Figur steht nicht in "models"."""
    models = list_companion_models(config.COMPANION_MODELS_DIR)
    start = config.COMPANION_MODEL.name if is_model(config.COMPANION_MODEL) else BUILT_IN
    if character()["available"]:   # Miku (frontend/miku): eigener Viewer statt GLB-Figur - und Standard
        models = [{"id": config.MIKU_COMPANION_ID, "title": "Miku (3D-Assistentin, spricht und gestikuliert)",
                   "url": "", "options": {}, "figure": "miku"}, *models]
        start = config.MIKU_COMPANION_ID
    return {"models": models, "start": start}


def get_settings() -> dict[str, Any]:
    """Formular der Einstellungen (⚙ im Popup), siehe backend/assistant/settings.py:
    {"answer": {"fields": [...], "values": {...}},
     "tools": [{"id", "title", "description", "tools", "available", "fields", "values"}, ...],
     "proactive": [gleicher Aufbau wie "tools", siehe backend/proactive_settings.py],
     "voice": {"fields", "values", "sample"} (backend/voice_settings.py),
     "travel": [gleicher Aufbau, siehe backend/assistant/skills/travel/settings.py],
     "chat": {"fields", "values"} (backend/chat_settings.py),
     "keys": [{"name", "label", "group", "help", "set", "source"}] - ohne Werte (backend/api_keys.py)}
    fields: [{"key", "label", "kind": "choice"|"multi"|"bool"|"number"|"text"|"time", "default", "help",
              "choices"?: [{"value", "label"}], "minimum"?, "maximum"?, "step"?}]"""
    return {**_settings().form(_available_tools()), "proactive": _proactive_settings().form(),
            "voice": _voice_settings().form(), "travel": _travel_settings().form(), "chat": _chat_settings().form(),
            "keys": api_keys.status()}


def save_settings(changes: dict[str, Any]) -> dict[str, Any]:
    """Einstellungen speichern: {"answer": {key: value}, "tools": {group_id: {key: value}},
    "proactive": {bereich: {key: value}}, "voice": {key: value}, "travel": {gruppe: {key: value}}, "chat": {key: value},
    "keys": {NAME: neuer Wert, "" = löschen}} - alles optional, nur geänderte Werte nötig. Ungültige
    Werte: ValueError, dann wird nichts gespeichert. Gilt ab der nächsten Nachricht bzw. Prüfung.
    Gibt das aktualisierte Formular zurück."""
    proactive_values = _proactive_settings().validated(changes.get("proactive"))
    voice_values = _voice_settings().validated(changes.get("voice"))
    travel_values = _travel_settings().validated(changes.get("travel"))
    chat_values = _chat_settings().validated(changes.get("chat"))
    key_values = api_keys.validated(changes.get("keys"))
    _settings().save(changes.get("answer"), changes.get("tools"))
    _proactive_settings().store_validated(proactive_values)
    _voice_settings().store_validated(voice_values)
    if voice_values is not None and str(voice_values.get("voice", "")).startswith("miku:"):
        _warm_up_in_background()   # neue Miku-Stimme gleich laden
    _travel_settings().store_validated(travel_values)
    _chat_settings().store_validated(chat_values)
    if chat_values is not None and _chat_settings().save_all():
        try:   # gerade eingeschaltet: der laufende Chat zählt gleich mit
            set_chat_saved(True)
        except ValueError:   # Datei nicht schreibbar (schon protokolliert) - das Lesezeichen bleibt dann leer
            pass
    api_keys.store(key_values)
    return get_settings()


def reset_settings() -> dict[str, Any]:
    """Alle Einstellungen auf die Standardwerte (die Heimatadresse und die Zugangsdaten bleiben).
    Gibt das Formular zurück."""
    _settings().reset()
    _proactive_settings().reset()
    _voice_settings().reset()
    _travel_settings().reset()
    _chat_settings().reset()
    return get_settings()


def _prepare_assistant() -> None:
    # Unter dem Lock: Eine proaktive Meldung darf den Assistenten nicht gleichzeitig ein zweites Mal
    # erzeugen. Andere Aufrufer gibt es so früh nicht, das Frontend wartet auf den Ladebildschirm.
    with _assistant_lock:
        _assistant()
    _available_tools()   # startet die MCP-Server


def _load_model() -> None:
    assistant = _assistant()
    if isinstance(assistant, ModelPreloading):
        assistant.preload_model()


@cache
def _startup() -> Startup:
    return Startup([Step("Einstellungen werden gelesen", lambda: _settings().answer_values()),
                    Step("Assistent und Werkzeuge starten", _prepare_assistant),
                    Step("Sprachmodell wird geladen", _load_model, skippable=True)],
                   events)


def loading_status() -> dict[str, Any]:
    """Stand des Hochfahrens fürs Frontend, siehe backend/startup.py. Der erste Aufruf startet es."""
    return _startup().start()


def _require(component: Any, name: str) -> Any:
    if component is None:
        raise RuntimeError(f"{name} nicht verfügbar - Pakete aus requirements.txt installiert?")
    return component


# --- Miku: 3D-Figur intern (Bühne im Popup) oder extern (Begleiter) - backend/miku/, frontend/character.js ---
CHARACTER_KEY = "character"   # Präferenz: {"mode", "web_on_board", "board_input"}
CHARACTER_MODES = ("internal", "external")
_CHARACTER_DEFAULTS = {"mode": "external", "web_on_board": True, "board_input": True}
_figure_voice = threading.Event()   # gesetzt: Die Figur spricht selbst, Python liest nichts vor
_figure_route: FigureVoice | None = None   # Stimme der Figur (POST /tts) - für das Vorab-Erzeugen
_clipboard: Any = None              # setzt backend/desktop/application.py: (Daten, Inhaltstyp, Name) -> None


@cache
def _miku_server() -> AssetServer | None:
    """Lokaler Server für den Viewer (backend/miku/server.py); None, wenn Miku abgeschaltet ist (PDA_MIKU=0)."""
    if not config.MIKU_ENABLED:
        return None
    global _figure_route
    server = AssetServer(config.MIKU_DIR, config.MIKU_DATA_DIR)
    _figure_route = FigureVoice(server, _synthesizer(), config.MIKU_DATA_DIR / "tts", config.MIKU_TTS_CACHE_FILES)
    _figure_route.register()
    media_store.register(server)   # Vorschaubilder der Bilder- und GIF-Suche
    server.start()
    return server


def _character_values() -> dict[str, Any]:
    stored = default_store().get(CHARACTER_KEY) or {}
    values = {}
    for key, default in _CHARACTER_DEFAULTS.items():
        value = stored.get(key, default)
        values[key] = value if isinstance(value, type(default)) else default
    if values["mode"] not in CHARACTER_MODES:
        values["mode"] = _CHARACTER_DEFAULTS["mode"]
    return values


def character() -> dict[str, Any]:
    """Darstellung der Figur: {"mode": "internal"|"external", "web_on_board", "board_input",
    "available" (Miku eingerichtet: Modell da), "figure" (gewählte Figur, select_figure), "miku" (Miku gewählt),
    "stage_url", "companion_url", "figure_id", "voice": "miku"|"piper"}.
    "internal" gibt es nur mit Miku als Figur; stage_url/companion_url sind leer, wenn Miku abgeschaltet ist."""
    values = _character_values()
    server = _miku_server()
    available = server is not None and config.MIKU_MODEL.is_file()
    figure = (default_store().get(CHARACTER_KEY) or {}).get("figure")
    miku = available and figure in (None, config.MIKU_COMPANION_ID)
    if not miku:
        values["mode"] = "external"   # ohne Miku keine Bühne
    return {**values, "available": available, "figure_id": config.MIKU_COMPANION_ID,
            "figure": figure if isinstance(figure, str) else None, "miku": miku,
            "stage_url": server.viewer_url("stage") if server else "",
            "companion_url": server.viewer_url("companion") if server else "",
            "voice": "miku" if _voice_settings().voice().model == "miku" else "piper",
            "volume": _voice_settings().volume()}


def set_character(changes: dict[str, Any]) -> dict[str, Any]:
    """Darstellung ändern (bleibt gespeichert): {"mode"?, "web_on_board"?, "board_input"?}. Gibt character()
    zurück. Ein Wechsel von mode geht als Ereignis an Fenster und Begleiter (backend/desktop/application.py)."""
    if not isinstance(changes, dict):
        raise ValueError("Änderungen müssen ein Objekt sein")
    stored = dict(default_store().get(CHARACTER_KEY) or {})
    before = character()["mode"]
    for key, value in changes.items():
        if key == "mode":
            if value not in CHARACTER_MODES:
                raise ValueError(f"Unbekannte Darstellung: {value!r}")
            if value == "internal" and not character()["miku"]:
                raise ValueError("Die Bühne gibt es nur mit Miku als Figur (⚙ → Begleiter → Figur)")
        elif key not in _CHARACTER_DEFAULTS or not isinstance(value, bool):
            raise ValueError(f"Ungültige Einstellung: {key!r}")
        stored[key] = value
    default_store().set(CHARACTER_KEY, stored)
    now = character()
    if now["mode"] != before:
        events.publish(CHARACTER, {"mode": now["mode"]})
    return now


def select_figure(figure: str) -> dict[str, Any]:
    """Welche Figur der Begleiter zeigt (⚙ → Begleiter, Kennung aus companion_models()). Wechsel auf Miku stellt die
    Stimme auf Miku um (wenn die Miku-Stimme eingerichtet ist), Wechsel weg von Miku die vorige Stimme zurück und
    die Darstellung auf "extern" - die Bühne gibt es nur mit Miku. Gibt character() zurück."""
    if not isinstance(figure, str) or not figure or len(figure) > 200:
        raise ValueError("Ungültige Figur")
    stored = dict(default_store().get(CHARACTER_KEY) or {})
    if stored.get("figure") == figure:
        return character()
    before_mode = character()["mode"]
    stored["figure"] = figure
    voice = _voice_settings().values()["voice"]
    is_miku_voice = voice.startswith("miku:")
    if figure == config.MIKU_COMPANION_ID:
        if not is_miku_voice and config.MIKU_ENABLED and _miku_tts().installed():
            stored["voice_before"] = voice
            _set_voice(stored.get("miku_voice") or "miku:de")
            _warm_up_in_background()
    else:
        if is_miku_voice:
            stored["miku_voice"] = voice
            _set_voice(stored.pop("voice_before", None) or STANDARD_VOICE)
        stored["mode"] = "external"
    default_store().set(CHARACTER_KEY, stored)
    now = character()
    if now["mode"] != before_mode:
        events.publish(CHARACTER, {"mode": now["mode"]})
    return now


def _set_voice(value: str) -> None:
    try:
        _voice_settings().store_validated(_voice_settings().validated({"voice": value}))
    except ValueError:
        log.warning("Stimme %r nicht wählbar", value)


def set_character_mode(mode: str) -> dict[str, Any]:
    """Intern (Bühne im Popup) oder extern (Begleiter neben dem Popup)."""
    return set_character({"mode": mode})


def set_avatar(abilities: dict[str, Any] | None) -> bool:
    """Was die sichtbare Figur kann (Gesten, Mimik, Stationen) - daraus lernt das Modell die [aktionen]
    (backend/miku/avatar.py). None = keine Figur zu sehen. Gibt zurück, ob eine Figur aktiv ist."""
    avatar_state.set(abilities)
    return avatar_state.active


def set_figure_voice(active: bool) -> bool:
    """True: Die 3D-Figur spricht selbst (Antworten und Meldungen gibt ihr das Popup) - Python liest dann
    proaktive Meldungen nicht zusätzlich vor. Gibt den Zustand zurück."""
    if active:
        _figure_voice.set()
    else:
        _figure_voice.clear()
    return _figure_voice.is_set()


def think_mode() -> bool:
    """Denkmodus (💭): gründlicher, aber langsamer. Modelle ohne Denkmodus ignorieren ihn."""
    from backend.assistant.model_assistant import THINK_PREFERENCE
    return bool(default_store().get(THINK_PREFERENCE, False))


def set_think_mode(enabled: bool) -> bool:
    """Denkmodus ein- oder ausschalten (bleibt gespeichert, gilt ab der nächsten Nachricht)."""
    from backend.assistant.model_assistant import THINK_PREFERENCE
    default_store().set(THINK_PREFERENCE, bool(enabled))
    return bool(enabled)


def copy_media(media_id: str) -> str:
    """Bild oder GIF aus der Bilder-/GIF-Suche in die Zwischenablage (backend/integrations/media_search.py).
    Gibt eine kurze Bestätigung zurück; Fehler als RuntimeError."""
    if not isinstance(media_id, str) or not re.fullmatch(r"[0-9a-f]{16}", media_id):
        raise ValueError("Ungültige Kennung")
    if _clipboard is None:
        raise RuntimeError("Zwischenablage nicht verfügbar")
    try:
        data, mime, item = media_store.original(media_id)
    except KeyError:
        raise RuntimeError("Dieser Treffer ist nicht mehr da - bitte neu suchen.") from None
    except MediaError as error:
        raise RuntimeError(f"Nicht kopiert: {error}") from None
    _clipboard(data, mime, item.title)
    return "Kopiert" + (f": {item.title}" if item.title else "")
