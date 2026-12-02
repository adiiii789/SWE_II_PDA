"""LiveView: Anzeige oben nach Änderungen neu laden (backend/assistant/live_view.py)."""
import datetime
import unittest

from backend.assistant.live_view import LiveView
from backend.assistant.llm import ToolCall
from backend.assistant.settings import AssistantSettings
from backend.assistant.tools import ToolResult

NOW = datetime.datetime(2026, 11, 12, 14, 0)
WEATHER = {"type": "weather", "location": "Stuttgart", "days": [
    {"date": "2026-11-12", "low": 3, "high": 9, "condition": "Sonnig", "icon": "sun",
     "hours": [{"time": "15:00", "temp": 8, "condition": "Sonnig", "icon": "sun"}]}]}
CLOCK = {"type": "clock", "time": "2026-11-12T14:00:00+01:00"}


class MemoryPreferences:
    def __init__(self, **values):
        self.values = dict(values)

    def get(self, key, default=None):
        return self.values.get(key, default)

    def set(self, key, value):
        self.values[key] = value

    def all(self):
        return dict(self.values)


class TaskTools:
    """Google Tasks in klein: list_tasks zeigt die Liste, update_task benennt um."""

    def __init__(self):
        self.titles = {"l::1": "Steuer"}
        self.calls = []
        self.fail = False
        self.extra = {}   # weitere Werkzeuge: Name -> ToolResult

    def list_tools(self):
        return []

    def call_tool(self, name, arguments):
        self.calls.append((name, arguments))
        if self.fail:
            raise ConnectionError("offline")
        if name in self.extra:
            return self.extra[name]
        if name == "list_tasks":
            tasks = [{"id": key, "title": title} for key, title in self.titles.items()]
            return ToolResult("Aufgaben ...", data={"type": "tasks", "tasks": tasks})
        if name == "update_task":
            self.titles[arguments["task_id"]] = arguments["title"]
            # wie der echte MCP-Server: auch Text-Werkzeuge haben structuredContent
            return ToolResult("Geändert", data={"result": "Geändert"})
        if name == "create_task":
            self.titles[f"l::{len(self.titles) + 1}"] = arguments["title"]
            return ToolResult("Angelegt", data={"result": "Angelegt"})
        return ToolResult("ok")


def titles(view):
    return [task["title"] for part in view.data["components"] for task in part.get("tasks", [])]


class LiveViewTest(unittest.TestCase):
    def setUp(self):
        self.tools = TaskTools()
        self.settings = AssistantSettings(MemoryPreferences())
        self.live = LiveView()

    def round(self, *names_and_args):
        log = []
        for name, arguments in names_and_args:
            call = ToolCall(name, arguments, f"c{len(log)}")
            log.append((call, self.tools.call_tool(name, arguments)))
        return self.live.after_round(log, self.tools, self.settings, NOW)

    def test_query_shows_its_data_and_is_remembered(self):
        view = self.round(("list_tasks", {"list": "Privat"}))
        self.assertEqual(titles(view), ["Steuer"])
        self.assertEqual([(call.name, call.arguments) for call in self.live.calls], [("list_tasks", {"list": "Privat"})])

    def test_change_in_later_round_reloads_the_view(self):
        self.round(("list_tasks", {}))
        view = self.round(("update_task", {"task_id": "l::1", "title": "Steuer 2026"}))
        self.assertEqual(titles(view), ["Steuer 2026"])
        self.assertEqual(self.tools.calls[-1], ("list_tasks", {}))   # mit denselben Argumenten

    def test_text_result_with_data_counts_as_change_not_query(self):
        self.round(("list_tasks", {}))
        view = self.round(("create_task", {"title": "Einkaufen"}))
        self.assertEqual(titles(view), ["Steuer", "Einkaufen"])
        self.assertEqual([call.name for call in self.live.calls], ["list_tasks"])   # create_task nie erneut
        self.live.refresh(self.tools, self.settings, NOW)
        self.assertEqual([name for name, _ in self.tools.calls].count("create_task"), 1)

    def test_change_after_query_in_same_round_reloads(self):
        view = self.round(("list_tasks", {}), ("update_task", {"task_id": "l::1", "title": "Neu"}))
        self.assertEqual(titles(view), ["Neu"])

    def test_query_after_change_needs_no_reload(self):
        self.round(("update_task", {"task_id": "l::1", "title": "Neu"}), ("list_tasks", {}))
        self.assertEqual(self.tools.calls[-1][0], "list_tasks")
        self.assertEqual(len(self.tools.calls), 2)

    def test_text_results_of_other_tools_become_a_card(self):
        self.round(("list_tasks", {}))
        view = self.round(("echo", {}))
        self.assertEqual([(part["kind"], part["body"]) for part in view.data["components"]], [("result", ["ok"])])
        self.assertEqual(self.live.calls, [])   # die Anzeige zeigt jetzt nur noch das Ergebnis
        self.assertEqual(self.live.refresh(self.tools, self.settings, NOW).data, view.data)

    def test_own_data_becomes_a_card_and_is_never_called_again(self):
        self.tools.extra["get_weather_forecast"] = ToolResult("Wetter ...", data=WEATHER)
        view = self.round(("list_tasks", {}), ("get_weather_forecast", {"location": "Stuttgart"}))
        self.assertEqual([part["kind"] for part in view.data["components"]], ["tasks", "weather"])
        self.round(("update_task", {"task_id": "l::1", "title": "Neu"}))
        view = self.live.refresh(self.tools, self.settings, NOW)
        self.assertEqual([part["kind"] for part in view.data["components"]], ["tasks", "weather"])
        self.assertEqual(titles(view), ["Neu"])
        self.assertEqual([name for name, _ in self.tools.calls].count("get_weather_forecast"), 1)

    def test_clock_only_when_nothing_else_is_shown(self):
        self.tools.extra["get_current_time"] = ToolResult("Montag", data=CLOCK)
        view = self.round(("get_current_time", {}))
        self.assertEqual([part["kind"] for part in view.data["components"]], ["clock"])
        view = self.round(("get_current_time", {}), ("list_tasks", {}))
        self.assertEqual([part["kind"] for part in view.data["components"]], ["tasks"])

    def test_change_without_shown_list_shows_the_area(self):
        view = self.round(("update_task", {"task_id": "l::1", "title": "Neu"}))
        self.assertEqual(titles(view), ["Neu"])
        self.assertEqual(self.tools.calls[-1], ("list_tasks", {}))

    def test_new_event_shows_its_day(self):
        self.tools.extra["create_calendar_event"] = ToolResult("Termin erstellt", data={"result": "Termin erstellt"})
        self.round(("create_calendar_event", {"title": "Zahnarzt", "start": "2026-11-20T09:00"}))
        self.assertEqual(self.tools.calls[-1], ("list_calendar_events", {"start_date": "2026-11-20", "days": 1}))

    def test_sent_mail_is_shown_but_never_sent_again(self):
        self.tools.extra["send_email"] = ToolResult("Gesendet an Anna", data={
            "type": "mail_out", "action": "sent", "status": "Gesendet an Anna", "subject": "Hi", "body": "Hallo"})
        view = self.round(("send_email", {"subject": "Hi", "body": "Hallo"}))
        self.assertEqual(view.data["components"][0]["title"], "Mail gesendet")
        self.live.refresh(self.tools, self.settings, NOW)
        self.assertEqual([name for name, _ in self.tools.calls].count("send_email"), 1)

    def test_view_off_hides_the_card(self):
        self.settings.save(tools={"tool:echo": {"view": "aus"}})
        self.assertIsNone(self.round(("echo", {})))

    def test_failed_reload_keeps_the_view(self):
        self.round(("list_tasks", {}))
        self.tools.fail = True
        self.assertIsNone(self.live.refresh(self.tools, self.settings, NOW))

    def test_errors_are_no_changes(self):
        self.round(("list_tasks", {}))
        log = [(ToolCall("update_task", {}, "c"), ToolResult("kaputt", is_error=True))]
        self.assertIsNone(self.live.after_round(log, self.tools, self.settings, NOW))


class AssistantRefreshTest(unittest.TestCase):
    """Rückfragen vor riskanten Aufrufen sind keine Änderung; refresh_view lädt ohne Sprachmodell neu."""

    def test_refresh_view_and_confirm_request(self):
        from backend.assistant.gemini_assistant import GeminiAssistant
        from backend.assistant.model_assistant import CONFIRM_REQUEST
        from tests.assistant.test_gemini_assistant import FakeModel, calls, text

        tools = TaskTools()
        model = FakeModel(calls(ToolCall("list_tasks")), text("Hier"),
                          calls(ToolCall("delete_task", {"task_id": "l::1"})), text("Sicher?"))
        assistant = GeminiAssistant(model, tools, MemoryPreferences(gemini_model=model.models[0]))
        self.assertEqual(assistant.reply("Aufgaben?").view.template, "dashboard")
        reply = assistant.reply("lösch die")
        self.assertIn(CONFIRM_REQUEST, model.calls[-1][0][-1].content)
        self.assertIsNone(reply.view)   # nichts gelöscht, nichts neu geladen
        tools.titles["l::1"] = "Von woanders geändert"
        self.assertEqual(titles(assistant.refresh_view()), ["Von woanders geändert"])


if __name__ == "__main__":
    unittest.main()
