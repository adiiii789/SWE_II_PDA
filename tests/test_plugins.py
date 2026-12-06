"""Toolbar-Plugins (backend/plugins/) und Figurwahl mit Stimme (api.select_figure)."""
import json
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest import mock

from backend import api, config
from backend.assistant.settings import VOICE_KEY
from backend.assistant.tools import ToolResult, ToolSpec
from backend.events import CHARACTER, events
from backend.plugins import runtime as runtime_module
from backend.plugins.catalog import find_plugin, list_plugins, scan_tools
from backend.plugins.runtime import PluginRuntime, install_services
from backend.plugins.tools import PluginTools, ShadowedTools
from backend.preferences import default_store

TIMER = textwrap.dedent('''
    """Countdown."""
    NAME = "Timer"
    ASSISTANT_TOOLS = {
        "timer_start": {"description": "Starts a timer.", "parameters": {"minutes": {"type": "number"}},
                        "required": ["minutes"], "window": True},
        "broken": {"parameters": {}},
    }
    class PluginWidget: pass
''')
NOTES = textwrap.dedent('''
    DESCRIPTION = "Notizen schreiben."
    ASSISTANT_TOOLS = {"timer_start": {"description": "Other timer.", "board": False}}
    def assistant_call(tool, args): return {"ok": tool}
    class PluginWidget: pass
''')


class CatalogTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "work tools").mkdir()
        (self.root / "work tools" / "Timer.py").write_text(TIMER, encoding="utf-8")
        (self.root / "Notizen.py").write_text(NOTES, encoding="utf-8")
        (self.root / "_hidden.py").write_text(TIMER, encoding="utf-8")
        (self.root / "Skip.py").write_text(TIMER, encoding="utf-8")
        (self.root / "Kaputt.py").write_text("def (:", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def test_scan_tools(self):
        tools = scan_tools(self.root, frozenset({"Skip.py"}))
        self.assertEqual([(t.name, t.plugin_name, t.window, t.board) for t in tools],
                         [("timer_start", "Notizen", False, False), ("timer_timer_start", "Timer", True, True)])
        self.assertEqual(tools[1].input_schema["required"], ["minutes"])
        self.assertEqual(scan_tools(None), [])

    def test_list_and_find(self):
        plugins = list_plugins(self.root, exclude=frozenset({"Skip.py"}))
        self.assertEqual([p["name"] for p in plugins], ["Notizen", "Timer"])
        self.assertEqual(plugins[0]["description"], "Notizen schreiben.")
        self.assertEqual(plugins[1]["folder"], "work tools")
        self.assertEqual(list_plugins(self.root, "countdown", frozenset({"Skip.py"}))[0]["name"], "Timer")
        self.assertTrue(find_plugin(self.root, "timer", frozenset({"Skip.py"})).endswith("Timer.py"))
        self.assertTrue(find_plugin(self.root, "Notiz").endswith("Notizen.py"))
        self.assertIsNone(find_plugin(self.root, "gibtsnicht"))


class FakeHost:
    def __init__(self):
        self.stream = mock.Mock(id="sid")
        self.widgets = {}
        self.shown = []
        self.module_calls = []

    def run_in_main(self, action):
        return action()

    def show(self, path):
        self.shown.append(path)

    def module(self, path):
        return mock.Mock(assistant_call=lambda tool, args: self.module_calls.append(tool) or {"done": tool})

    def widget(self, path, create=True):
        if create:
            self.widgets.setdefault(path, mock.Mock(assistant_call=lambda tool, args: f"{tool} {args}"))
        return self.widgets.get(path)


class PluginToolsTest(CatalogTest):
    def setUp(self):
        super().setUp()
        self.runtime = PluginRuntime(self.root, frozenset({"Skip.py"}))
        self.server = mock.Mock()
        self.server.url.side_effect = lambda path, query: f"http://127.0.0.1:1{path}?s={query['s']}&k=t"
        self.host = FakeHost()
        with mock.patch.object(runtime_module, "install_services"):
            self.runtime.attach(self.host, self.server)
        self.tools = PluginTools(self.runtime)

    def test_list(self):
        names = [spec.name for spec in self.tools.list_tools()]
        self.assertEqual(names, ["show_plugin", "toolbar_list_plugins", "timer_start", "timer_timer_start"])
        self.assertEqual(PluginTools(PluginRuntime(None)).list_tools(), [])

    def test_replaced_tools_step_back(self):
        self.runtime.replaced = lambda: frozenset({"timer_start"})   # z. B. Google statt lokalem Kalender
        self.assertEqual([spec.name for spec in self.tools.list_tools()], ["show_plugin", "toolbar_list_plugins"])
        self.assertTrue(self.tools.call_tool("timer_start", {}).is_error)
        self.assertIn("Notizen is now open", self.tools.call_tool("show_plugin", {"name": "Notizen"}).content)

    def test_google_login_replaces_calendar_plugin(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(config, "GOOGLE_DIR", Path(tmp)):
            self.assertEqual(runtime_module.google_replaces(), frozenset())
            (Path(tmp) / "token.json").write_text("{}", encoding="utf-8")
            self.assertEqual(runtime_module.google_replaces(), config.PLUGIN_TOOLS_REPLACED_BY_GOOGLE)

    def test_window_tool_and_board(self):
        result = self.tools.call_tool("timer_timer_start", {"minutes": 5})
        self.assertEqual(result.content, "timer_start {'minutes': 5}")
        self.assertEqual(result.view.template, "plugin_board")
        self.assertIn("/board/plugin.html?s=sid", result.view.data["url"])
        self.assertTrue(self.host.shown[0].endswith("Timer.py"))

    def test_module_tool_without_board(self):
        result = self.tools.call_tool("timer_start", {})
        self.assertEqual(json.loads(result.content), {"done": "timer_start"})
        self.assertIsNone(result.view)
        self.assertEqual(self.host.shown, [])

    def test_builtins_and_errors(self):
        self.assertEqual([p["name"] for p in json.loads(self.tools.call_tool("toolbar_list_plugins", {}).content)
                          ["plugins"]], ["Notizen", "Timer"])
        shown = self.tools.call_tool("show_plugin", {"name": "notizen"})
        self.assertIn("Notizen is now open", shown.content)
        self.assertTrue(self.tools.call_tool("show_plugin", {"name": "xyz"}).is_error)
        self.assertTrue(self.tools.call_tool("nope", {}).is_error)
        self.host.run_in_main = mock.Mock(side_effect=RuntimeError("Plugin kaputt"))
        self.assertEqual(self.tools.call_tool("timer_start", {}).content, "Plugin kaputt")

    def test_routes_and_shadowing(self):
        get = self.server.add_get.call_args.args[1]
        post = self.server.add_post.call_args.args[1]
        self.host.stream.wait_frame.return_value = (3, b"jpg")
        response = get("", {"s": "sid", "after": "2"})
        self.assertEqual((response.body, response.headers["X-Seq"]), (b"jpg", "3"))
        self.assertEqual(response.headers["Access-Control-Allow-Origin"], "*")
        self.assertEqual(get("", {"s": "falsch"}).status, 404)
        self.host.stream.wait_frame.return_value = (2, b"jpg")
        self.assertEqual(get("", {"s": "sid", "after": "2"}).status, 204)
        self.assertEqual(post({"s": "sid", "type": "down", "x": 0.5}).status, 204)
        self.host.stream.input.emit.assert_called_once_with({"type": "down", "x": 0.5})
        native = mock.Mock()
        native.list_tools.return_value = [ToolSpec("timer_start", ""), ToolSpec("pomodoro_start", "")]
        native.call_tool.return_value = ToolResult("ok")
        shadowed = ShadowedTools(native, self.runtime.tool_names)
        self.assertEqual([s.name for s in shadowed.list_tools()], ["pomodoro_start"])
        self.assertEqual(shadowed.call_tool("x", {}).content, "ok")

    def test_services_shim(self):
        import sys
        saved = sys.modules.pop("services", None)
        try:
            install_services(self.runtime)
            services = sys.modules["services"]
            with mock.patch.object(api, "_announce_reply") as announce:
                services.say("Zeit ist um")
                for _ in range(50):
                    if announce.called:
                        break
                    import time
                    time.sleep(0.02)
            self.assertEqual(announce.call_args.args[0].text, "Zeit ist um")
            self.assertFalse(services.reveal(object()))
            self.assertFalse(services.push("gibtsnicht.py", {}))
        finally:
            sys.modules.pop("services", None)
            if saved is not None:
                sys.modules["services"] = saved


@unittest.skipUnless(config.MIKU_MODEL.is_file(), "Miku-Modell fehlt (git lfs pull)")
class SelectFigureTest(unittest.TestCase):
    def setUp(self):
        default_store().set(api.CHARACTER_KEY, {})
        default_store().set(VOICE_KEY, {"voice": "de_DE-thorsten-low"})
        self.received = []
        self.unsubscribe = events.subscribe(lambda name, payload: self.received.append((name, payload)))
        tts = mock.Mock()
        tts.installed.return_value = True
        self.patch = mock.patch.object(api, "_miku_tts", return_value=tts)
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        self.unsubscribe()
        default_store().set(api.CHARACTER_KEY, {})
        default_store().set(VOICE_KEY, {})

    def voice(self):
        return api._voice_settings().values()["voice"]

    def test_miku_switches_voice_and_back(self):
        info = api.select_figure("miku")
        self.assertTrue(info["miku"])
        self.assertEqual(self.voice(), "miku:de")
        api.set_character_mode("internal")
        api.select_figure("companion.glb")
        self.assertEqual(self.voice(), "de_DE-thorsten-low")
        info = api.character()
        self.assertEqual((info["mode"], info["miku"]), ("external", False))
        self.assertIn((CHARACTER, {"mode": "external"}), self.received)
        with self.assertRaises(ValueError):
            api.set_character_mode("internal")   # Bühne nur mit Miku
        default_store().set(VOICE_KEY, {"voice": "miku:en"})   # gewählte Miku-Sprache bleibt
        api.select_figure("miku")
        self.assertEqual(self.voice(), "miku:en")

    def test_same_figure_changes_nothing(self):
        api.select_figure("miku")
        default_store().set(VOICE_KEY, {"voice": "de_DE-thorsten-high"})
        api.select_figure("miku")
        self.assertEqual(self.voice(), "de_DE-thorsten-high")
        with self.assertRaises(ValueError):
            api.select_figure("")


if __name__ == "__main__":
    unittest.main()


class CalendarSyncTest(unittest.TestCase):
    def setUp(self):
        from backend.plugins.calendar_sync import CalendarSync
        self.tmp = tempfile.TemporaryDirectory()
        self.token = Path(self.tmp.name) / "token.json"
        self.module = mock.Mock(load_config=lambda: ["https://calendar.example/basic.ics", "C:/lokal.ics"],
                                is_subscription=lambda entry: entry.startswith("https://"),
                                refresh_subscriptions=mock.Mock(return_value=True))
        host = mock.Mock(run_in_main=lambda action: action(), module=lambda path: self.module)
        self.runtime = mock.Mock(available=True, host=host, find=lambda name: "Kalender.py")
        self.answers = [True]
        self.sync = CalendarSync(self.runtime, lambda: self.answers[-1], self.token, interval_s=600, start_delay_s=0)

    def tearDown(self):
        self.tmp.cleanup()

    def test_refreshes_subscriptions_of_local_calendar(self):
        self.assertTrue(self.sync.refresh_local())
        self.module.refresh_subscriptions.assert_called_once_with(["https://calendar.example/basic.ics"], 300)
        self.assertEqual(self.sync.subscriptions, 1)
        self.runtime.find = lambda name: None
        self.assertFalse(self.sync.refresh_local())

    def test_google_preferred_only_while_it_answers(self):
        names = frozenset({"calendar_list_events"})
        self.assertEqual(self.sync.replaced_tools(names), frozenset())   # nicht angemeldet: lokal
        self.token.write_text("{}", encoding="utf-8")
        self.sync.run_once()
        self.assertEqual(self.sync.replaced_tools(names), names)          # Google antwortet: Google
        self.answers.append(False)
        self.sync.run_once()
        self.assertEqual(self.sync.replaced_tools(names), frozenset())   # Verbindung weg: lokaler Kalender
        self.answers.append(True)
        self.sync.check_google()
        self.assertEqual(self.sync.replaced_tools(names), names)

    def test_runtime_uses_sync_and_thread_stops(self):
        from backend.plugins import calendar_sync
        self.token.write_text("{}", encoding="utf-8")
        self.sync.google_ok = False
        with mock.patch.object(calendar_sync, "calendar_sync", self.sync):
            self.assertEqual(runtime_module.google_replaces(), frozenset())
        stop = self.sync.start()
        stop()
        self.sync._thread.join(5)
        self.assertFalse(self.sync._thread.is_alive())
