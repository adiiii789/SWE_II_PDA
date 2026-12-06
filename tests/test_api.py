import json
import subprocess
import unittest
from pathlib import Path
from unittest import mock

from backend import api
from backend.voice_settings import VoiceSettings
from backend.events import POPUP_ENLARGED, SPEECH_OUTPUT, events
from tests.assistant.test_settings import MemoryStore
from backend.views import InvalidViewRequestError


class ChatTest(unittest.TestCase):
    def test_chat_returns_json_serializable_reply_with_rendered_view(self):
        reply = api.chat("system")
        self.assertEqual(json.loads(json.dumps(reply)), reply)
        self.assertEqual(reply["text"], "Hier sind die Systeminfos.")
        self.assertIn("<table>", reply["html"])

    def test_chat_without_view(self):
        self.assertIsNone(api.chat("unbekannt")["html"])

    def test_start_view(self):
        self.assertIn("EVE", api.start_view())


class ModelSelectionApiTest(unittest.TestCase):
    # Die Tests laufen mit dem CommandAssistant (tests/conftest.py): kein Sprachmodell.
    def test_list_models_without_language_model(self):
        self.assertEqual(api.list_models(), {"models": [], "current": None})

    def test_select_model_without_language_model(self):
        with self.assertRaises(ValueError):
            api.select_model("llama3.2")

    def test_with_model_selection(self):
        class FakeAssistant:
            def reply(self, message): ...
            def available_models(self): return [{"name": "a", "tools": True}]
            def current_model(self): return "a"
            def select_model(self, name): self.selected = name

        fake = FakeAssistant()
        with mock.patch.object(api, "_assistant", return_value=fake):
            self.assertEqual(api.list_models(), {"models": [{"name": "a", "tools": True}], "current": "a"})
            self.assertEqual(api.select_model("a"), "a")
        self.assertEqual(fake.selected, "a")


class SpeechApiTest(unittest.TestCase):
    def setUp(self):
        self.speech_input, self.speech_output = mock.Mock(), mock.Mock()
        self.speech_input.stop.return_value = "Hallo"
        for name, value in (("_speech_input", self.speech_input), ("_speech_output", self.speech_output)):
            patcher = mock.patch.object(api, name, return_value=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        cue = mock.patch.object(api, "play_record_cue")   # kein echter Ton aus den Lautsprechern
        self.play_cue = cue.start()
        self.addCleanup(cue.stop)

    def test_speech_support(self):
        self.assertEqual(api.speech_support(), {"input": True, "output": True})

    def test_recording_stops_speaking_first(self):
        api.start_recording()
        self.speech_output.stop.assert_called_once()
        self.speech_input.start.assert_called_once()
        self.assertEqual(api.stop_recording(), "Hallo")
        api.cancel_recording()
        self.speech_input.cancel.assert_called_once()

    def test_cue_plays_before_the_microphone_listens(self):
        order = []
        self.play_cue.side_effect = lambda volume: order.append(("cue", volume))
        self.speech_input.start.side_effect = lambda: order.append("mic")
        store = MemoryStore()
        settings = VoiceSettings(store, Path(__file__).parent / "keine-stimmen", "de_DE-pavoque-low")
        with mock.patch.object(api, "_voice_settings", return_value=settings):
            api.start_recording()
            self.assertEqual(order, [("cue", 1.0), "mic"])
            settings.store_validated(settings.validated({"record_cue": False}))
            api.start_recording()
            self.assertEqual(order, [("cue", 1.0), "mic", "mic"])   # ausgeschaltet: kein Ton

    def test_speak_and_stop(self):
        api.speak("Hallo")
        self.speech_output.speak.assert_called_once_with("Hallo")
        api.stop_speaking()
        self.speech_output.stop.assert_called_once()

    def test_read_aloud_is_on_by_default_and_remembered(self):
        store = MemoryStore()
        with mock.patch.object(api, "default_store", return_value=store):
            self.assertTrue(api.read_aloud())
            self.assertFalse(api.set_read_aloud(False))
            self.assertFalse(api.read_aloud())
            self.assertEqual(store.values, {api.READ_ALOUD: False})
            self.speech_output.stop.assert_called_once()   # ausschalten bricht laufendes Vorlesen ab
            self.assertTrue(api.set_read_aloud(True))
            self.speech_output.stop.assert_called_once()

    def test_messages_are_not_spoken_when_read_aloud_is_off(self):
        with mock.patch.object(api, "default_store", return_value=MemoryStore(read_aloud=False)):
            api._speak("Hallo")
        self.speech_output.speak.assert_not_called()
        with mock.patch.object(api, "default_store", return_value=MemoryStore()):
            api._speak("Hallo")
        self.speech_output.speak.assert_called_once_with("Hallo")

    def test_without_speech_packages(self):
        with mock.patch.object(api, "_speech_input", return_value=None), \
                mock.patch.object(api, "_speech_output", return_value=None):
            self.assertEqual(api.speech_support(), {"input": False, "output": False})
            api.cancel_recording()   # nichts zu tun - kein Fehler
            api.stop_speaking()
            with self.assertRaisesRegex(RuntimeError, "Spracheingabe"):
                api.start_recording()
            with self.assertRaisesRegex(RuntimeError, "Sprachausgabe"):
                api.speak("Hallo")


class SpeakingStateTest(unittest.TestCase):
    def test_speaking_state_goes_to_the_popup(self):
        received = []
        self.addCleanup(events.subscribe(lambda name, payload: received.append((name, payload))))
        with mock.patch.object(api, "create_speech_output") as create:
            api._speech_output.__wrapped__()   # ohne Cache: erzeugt eine eigene Sprachausgabe
        on_change = create.call_args.args[1]
        on_change(True)
        self.assertEqual(received, [(SPEECH_OUTPUT, {"speaking": True})])


class OpenLinkTest(unittest.TestCase):
    TRACK_ID = "0ACACkoHUwgfgY5CxVIL4N"
    SPOTIFY_URL = f"https://open.spotify.com/track/{TRACK_ID}"

    def test_opens_web_links_in_browser(self):
        with mock.patch("webbrowser.open") as browser:
            api.open_link("https://ollama.com")
        browser.assert_called_once_with("https://ollama.com")

    def test_spotify_track_opens_in_macos_app(self):
        with mock.patch.object(api.sys, "platform", "darwin"), \
                mock.patch.object(api.subprocess, "run") as launch, mock.patch("webbrowser.open") as browser:
            api.open_link(self.SPOTIFY_URL)
        launch.assert_called_once_with(
            ["/usr/bin/open", "-b", "com.spotify.client", f"spotify:track:{self.TRACK_ID}"],
            check=True, capture_output=True, timeout=5)
        browser.assert_not_called()

    def test_spotify_track_opens_in_windows_app(self):
        with mock.patch.object(api.sys, "platform", "win32"), \
                mock.patch.object(api.os, "startfile", create=True) as launch, mock.patch("webbrowser.open") as browser:
            api.open_link(self.SPOTIFY_URL)
        launch.assert_called_once_with(f"spotify:track:{self.TRACK_ID}")
        browser.assert_not_called()

    def test_spotify_launch_failure_opens_browser(self):
        with mock.patch.object(api.sys, "platform", "darwin"), \
                mock.patch.object(api.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "open")), \
                mock.patch("webbrowser.open") as browser:
            api.open_link(self.SPOTIFY_URL)
        browser.assert_called_once_with(self.SPOTIFY_URL)

    def test_similar_spotify_host_opens_only_in_browser(self):
        url = self.SPOTIFY_URL.replace("spotify.com", "spotify.com.example")
        with mock.patch.object(api, "_open_spotify_track") as launch, mock.patch("webbrowser.open") as browser:
            api.open_link(url)
        launch.assert_not_called()
        browser.assert_called_once_with(url)

    def test_rejects_other_schemes(self):
        with mock.patch("webbrowser.open") as browser:
            for url in ("javascript:alert(1)", "file:///C:/Windows/System32/cmd.exe", f"spotify:track:{self.TRACK_ID}"):
                with self.assertRaises(ValueError):
                    api.open_link(url)
        browser.assert_not_called()


class EnlargePopupTest(unittest.TestCase):
    def test_publishes_event(self):
        received = []
        unsubscribe = events.subscribe(lambda name, payload: received.append((name, payload)))
        self.addCleanup(unsubscribe)
        self.assertTrue(api.enlarge_popup(True))
        self.assertFalse(api.enlarge_popup(0))
        self.assertEqual(received, [(POPUP_ENLARGED, True), (POPUP_ENLARGED, False)])


class RenderViewTest(unittest.TestCase):
    def test_template_request(self):
        html = api.render_view({"template": "default", "data": {"title": "Hallo", "text": "Welt"}})
        self.assertIn("<h2>Hallo</h2>", html)
        self.assertIn("<p>Welt</p>", html)

    def test_html_request(self):
        self.assertEqual(api.render_view({"html": "<b>own</b>"}), "<b>own</b>")

    def test_invalid_request(self):
        with self.assertRaises(InvalidViewRequestError):
            api.render_view({"template": "default", "html": "<b>"})


if __name__ == "__main__":
    unittest.main()
