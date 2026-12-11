"""Proaktive Meldungen: Meldung formulieren, an Chat und Benachrichtigung verteilen, api.proactive_message."""
import datetime
import unittest
from unittest import mock

from backend import api, proactive
from backend.assistant import AssistantReply, ProactiveAssistant
from backend.assistant.commands import CommandAssistant
from backend.assistant.tools import ToolResult
from backend.events import ASSISTANT_MESSAGE, PROACTIVE_NOTICE, EventBus, events
from backend.views import TemplateView

FIXED_NOW = datetime.datetime(2026, 11, 2, 14, 5)
OCCASION = proactive.Occasion("Titel", "Sag Hallo", "Ersatztext", "Test")
# So liefert list_calendar_events (mcp_servers/google_calendar.py) die Termine von heute
CALENDAR_DATA = {"type": "calendar", "start": "2026-11-02", "days": 1, "query": "", "more": False, "events": [
    {"title": "Frühstück", "start": "2026-11-02T08:00:00+01:00", "end": "2026-11-02T09:00:00+01:00", "all_day": False},
    {"title": "Zahnarzt", "start": "2026-11-02T16:30:00+01:00", "end": "2026-11-02T17:00:00+01:00", "all_day": False},
    {"title": "Meeting", "start": "2026-11-02T14:00:00+01:00", "end": "2026-11-02T15:00:00+01:00", "all_day": False},
    {"title": "Urlaub", "start": "2026-11-02", "end": "2026-11-03", "all_day": True},
]}
CALENDAR_TEXT = "Termine von Mo 02.11. bis Mo 02.11.: Frühstück, Meeting, Zahnarzt, Urlaub"


class Announcer:
    def __init__(self, result):
        self.result = result
        self.instructions = []

    def reply(self, message):
        raise AssertionError("reply darf für proaktive Meldungen nicht aufgerufen werden")

    def announce(self, instruction):
        self.instructions.append(instruction)
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def compose(assistant):
    return proactive.compose(assistant, OCCASION, clock=lambda: FIXED_NOW)


class ComposeTest(unittest.TestCase):
    def test_assistant_formulates_message(self):
        assistant = Announcer("Hallo von selbst!")
        self.assertIsInstance(assistant, ProactiveAssistant)
        reply = compose(assistant)
        self.assertEqual(reply.text, "Hallo von selbst!")
        self.assertEqual(assistant.instructions, ["Sag Hallo"])
        self.assertIsInstance(reply.view, TemplateView)
        self.assertEqual(reply.view.data["title"], "Titel")
        self.assertIn(["Ausgelöst", "02.11.2026, 14:05 Uhr"], reply.view.data["rows"])
        self.assertIn(["Formuliert von", "Sprachmodell"], reply.view.data["rows"])

    def test_fallback_without_model(self):
        reply = compose(Announcer(None))
        self.assertEqual(reply.text, "Ersatztext")
        self.assertIn(["Formuliert von", "festem Text (kein Sprachmodell)"], reply.view.data["rows"])

    def test_fallback_when_assistant_fails(self):
        with self.assertLogs("backend.proactive", "ERROR"):
            reply = compose(Announcer(RuntimeError("kaputt")))
        self.assertEqual(reply.text, "Ersatztext")

    def test_fallback_for_assistant_without_announce(self):
        self.assertNotIsInstance(CommandAssistant(), ProactiveAssistant)
        self.assertEqual(compose(CommandAssistant()).text, "Ersatztext")


class CalendarOccasionTest(unittest.TestCase):
    def setUp(self):
        # Zeiten in den Daten haben +01:00 - die Tests rechnen in dieser Zone, egal wo sie laufen
        local = mock.patch.object(proactive, "_local", side_effect=lambda moment: moment.replace(tzinfo=None))
        local.start()
        self.addCleanup(local.stop)

    def test_model_says_what_is_left_and_the_day_view_comes_along(self):
        occasion = proactive.calendar_occasion(CALENDAR_TEXT, CALENDAR_DATA, FIXED_NOW)
        assistant = Announcer("Gleich ist dein Meeting.")
        reply = proactive.compose(assistant, occasion)
        self.assertEqual(reply.text, "Gleich ist dein Meeting.")
        self.assertIn(CALENDAR_TEXT, assistant.instructions[0])
        self.assertIn("14:05 Uhr", assistant.instructions[0])
        self.assertEqual(reply.view.template, "dashboard")
        self.assertEqual(reply.view.data["components"][0]["kind"], "day")
        self.assertEqual(reply.view_button, "Kalender anzeigen")

    def test_without_model_the_upcoming_events_are_listed(self):
        occasion = proactive.calendar_occasion(CALENDAR_TEXT, CALENDAR_DATA, FIXED_NOW)
        reply = proactive.compose(None, occasion)
        # Frühstück ist vorbei, das Meeting läuft noch, sortiert nach Uhrzeit, ganztägige am Ende
        self.assertEqual(reply.text, "Heute steht noch an: 14:00 Uhr: Meeting; 16:30 Uhr: Zahnarzt; ganztägig: Urlaub.")
        self.assertEqual(reply.view.template, "dashboard")

    def test_empty_day(self):
        data = {**CALENDAR_DATA, "events": []}
        occasion = proactive.calendar_occasion("Keine Termine", data, FIXED_NOW)
        self.assertEqual(occasion.fallback, "Heute steht in deinem Kalender nichts mehr an.")
        self.assertIsNotNone(occasion.view)

    def test_unreachable_calendar_says_why(self):
        occasion = proactive.calendar_occasion("Google-Anmeldung abgelaufen", None, FIXED_NOW)
        self.assertEqual(occasion.title, "Kalender nicht erreichbar")
        self.assertIn("Google-Anmeldung abgelaufen", proactive.compose(None, occasion).text)

    def test_briefing_keeps_its_short_chat_text(self):
        occasion = proactive.Occasion("Guten Morgen", "", "Langer Text", "Test", view=TemplateView("morning", {}),
                                      chat_text="Kurz")
        assistant = Announcer("nicht gefragt")
        reply = proactive.compose(assistant, occasion)
        self.assertEqual((reply.text, reply.view_button, assistant.instructions), ("Kurz", "Briefing anzeigen", []))


class AnnounceTest(unittest.TestCase):
    def test_publishes_chat_message_and_notice(self):
        bus = EventBus()
        received = []
        bus.subscribe(lambda name, payload: received.append((name, payload)))
        message = proactive.announce({"text": "**Hallo**", "html": None, "attachments": []}, OCCASION, bus)
        self.assertEqual(message, {"text": "**Hallo**", "html": None, "attachments": [],
                                   "proactive": True, "title": "Titel"})
        self.assertEqual(received, [(ASSISTANT_MESSAGE, message),
                                    (PROACTIVE_NOTICE, {"title": "Titel", "text": "Hallo"})])


class NoticeTextTest(unittest.TestCase):
    def test_removes_markdown_and_line_breaks(self):
        self.assertEqual(proactive.notice_text("# Hallo\n\n**du**  `x`"), "Hallo du x")

    def test_long_text_is_shortened(self):
        text = proactive.notice_text("a " * 500)
        self.assertEqual(len(text), proactive.NOTICE_MAX_CHARS)
        self.assertTrue(text.endswith("…"))


class OccasionTest(unittest.TestCase):
    def test_demo_exists(self):
        self.assertIs(proactive.occasion(proactive.DEMO), proactive.OCCASIONS["demo"])

    def test_unknown_occasion(self):
        with self.assertRaisesRegex(ValueError, "Unbekannter Anlass"):
            proactive.occasion("gibt_es_nicht")


class ApiProactiveMessageTest(unittest.TestCase):
    """Tests laufen mit dem CommandAssistant (tests/conftest.py) - also mit dem Ersatztext."""

    def setUp(self):
        self.received = []
        self.addCleanup(events.subscribe(lambda name, payload: self.received.append((name, payload))))
        self.speech = mock.Mock()
        patcher = mock.patch.object(api, "_speech_output", return_value=self.speech)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_message_reaches_chat_notice_and_speech(self):
        demo = proactive.OCCASIONS[proactive.DEMO]
        with mock.patch.object(api.config, "PROACTIVE_SPEAK", True):
            message = api.proactive_message()
        self.assertTrue(message["proactive"])
        self.assertEqual(message["text"], demo.fallback)
        self.assertIn(demo.title, message["html"])
        self.assertEqual([name for name, _ in self.received], [ASSISTANT_MESSAGE, PROACTIVE_NOTICE])
        self.speech.speak.assert_called_once_with(demo.fallback)

    def test_speech_can_be_switched_off(self):
        with mock.patch.object(api.config, "PROACTIVE_SPEAK", False):
            api.proactive_message("demo")
        self.speech.speak.assert_not_called()

    def test_speech_error_does_not_lose_message(self):
        self.speech.speak.side_effect = RuntimeError("kein Lautsprecher")
        with mock.patch.object(api.config, "PROACTIVE_SPEAK", True), self.assertLogs("backend.api", "ERROR"):
            message = api.proactive_message("demo")
        self.assertTrue(message["proactive"])

    def test_calendar_shortcut_shows_todays_calendar(self):
        tool = mock.Mock(return_value=ToolResult(CALENDAR_TEXT, data=CALENDAR_DATA))
        with mock.patch.object(api, "_watch_tool", tool), mock.patch.object(api.config, "PROACTIVE_SPEAK", False):
            message = api.proactive_message(proactive.CALENDAR)
        tool.assert_called_once_with("list_calendar_events", {"days": 1})
        self.assertEqual(message["title"], proactive.CALENDAR_TITLE)
        self.assertEqual(message["view_button"], "Kalender anzeigen")
        self.assertIn("Zahnarzt", message["html"])
        self.assertEqual([name for name, _ in self.received], [ASSISTANT_MESSAGE, PROACTIVE_NOTICE])

    def test_calendar_shortcut_without_calendar(self):
        # CommandAssistant (Tests) hat keine Werkzeuge - die Meldung sagt das, statt still nichts zu tun
        with mock.patch.object(api.config, "PROACTIVE_SPEAK", False):
            message = api.proactive_message(proactive.CALENDAR)
        self.assertEqual(message["title"], "Kalender nicht erreichbar")
        self.assertIn("keine Werkzeuge", message["text"])

    def test_finished_reply_keeps_its_view(self):
        # z. B. die Reise-Erinnerung: eigener Text und eigene Ansicht, nicht vom Sprachmodell formuliert
        reply = AssistantReply("In 15 Minuten los.", TemplateView("default", {"title": "Reiseplan", "text": "x"}))
        message = api._announce_reply(reply, "Zeit loszufahren", "Reise-Assistent", "notice", speak=True)
        self.assertEqual((message["text"], message["title"]), ("In 15 Minuten los.", "Zeit loszufahren"))
        self.assertIn("Reiseplan", message["html"])
        notice = self.received[-1]
        self.assertEqual(notice, (PROACTIVE_NOTICE, {"title": "Zeit loszufahren", "text": "In 15 Minuten los.",
                                                      "display": "notice"}))
        self.speech.speak.assert_called_once_with("In 15 Minuten los.")

    def test_finished_reply_only_in_chat(self):
        api._announce_reply(AssistantReply("Los.", None), "Zeit loszufahren", "Reise-Assistent", "chat")
        self.assertEqual([name for name, _ in self.received], [ASSISTANT_MESSAGE])
        self.speech.speak.assert_not_called()


if __name__ == "__main__":
    unittest.main()
