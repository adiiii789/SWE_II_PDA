"""Miku in api.py: Darstellung, Figur, Denkmodus, Kopieren, Webseite der Runde; Presenter und Popup-Größe."""
import unittest
from unittest import mock

from backend import api, config, presenter
from backend.assistant import AssistantReply
from backend.desktop.layout import popup_size, ui_scale
from backend.events import CHARACTER, FIGURE_SAY, events
from backend.integrations.media_search import MediaError, MediaItem, media_store
from backend.miku.avatar import avatar_state
from backend.preferences import default_store


class PresenterTest(unittest.TestCase):
    def test_actions_go_to_performance_only(self):
        result = presenter.present(AssistantReply("[geste.winken] Hallo!"))
        self.assertEqual((result["text"], result["performance"]), ("Hallo!", "[geste.winken] Hallo!"))
        self.assertNotIn("performance", presenter.present(AssistantReply("Hallo [1]")))


class CharacterTest(unittest.TestCase):
    def setUp(self):
        default_store().set(api.CHARACTER_KEY, {})
        self.received = []
        self.unsubscribe = events.subscribe(lambda name, payload: self.received.append((name, payload)))

    def tearDown(self):
        self.unsubscribe()
        default_store().set(api.CHARACTER_KEY, {})
        api.set_figure_voice(False)
        avatar_state.set(None)

    def test_defaults_and_urls(self):
        info = api.character()
        self.assertEqual(info["mode"], "external")
        self.assertTrue(info["web_on_board"])
        self.assertEqual(info["available"], config.MIKU_MODEL.is_file())
        self.assertIn("mode=stage", info["stage_url"])
        self.assertIn("mode=companion", info["companion_url"])

    @unittest.skipUnless(config.MIKU_MODEL.is_file(), "Miku-Modell fehlt (git lfs pull)")
    def test_mode_change_is_published(self):
        self.assertEqual(api.set_character_mode("internal")["mode"], "internal")
        self.assertIn((CHARACTER, {"mode": "internal"}), self.received)
        self.received.clear()
        api.set_character({"web_on_board": False})
        self.assertEqual(self.received, [])
        self.assertFalse(api.character()["web_on_board"])

    def test_invalid_changes(self):
        for changes in ({"mode": "seitlich"}, {"web_on_board": "ja"}, {"other": True}, ["mode"]):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                api.set_character(changes)

    def test_companion_models_offer_miku_first(self):
        models = api.companion_models()
        if config.MIKU_MODEL.is_file():
            self.assertEqual(models["models"][0]["id"], "miku")
            self.assertEqual(models["start"], "miku")

    def test_avatar_and_figure_voice(self):
        self.assertTrue(api.set_avatar({"gestures": ["winken"]}))
        self.assertIn("winken", avatar_state.instructions())
        self.assertFalse(api.set_avatar(None))
        self.assertTrue(api.set_figure_voice(True))
        with mock.patch.object(api, "read_aloud", return_value=True):
            api._speak("[geste.winken] Hallo")
        self.assertIn((FIGURE_SAY, {"text": "[geste.winken] Hallo"}), self.received)

    def test_python_speaks_without_actions(self):
        output = mock.Mock()
        with mock.patch.object(api, "read_aloud", return_value=True), \
                mock.patch.object(api, "_speech_output", return_value=output):
            api._speak("[geste.winken] Hallo")
        output.speak.assert_called_once_with("Hallo")

    def test_think_mode(self):
        self.assertTrue(api.set_think_mode(True))
        self.assertTrue(api.think_mode())
        self.assertFalse(api.set_think_mode(False))


class CopyMediaTest(unittest.TestCase):
    def tearDown(self):
        api._clipboard = None

    def test_copy(self):
        media_id = media_store.add(MediaItem("gif", "Tanz", "https://t/x.gif", "https://f/x.gif"))
        with self.assertRaises(RuntimeError):
            api.copy_media(media_id)   # ohne Zwischenablage (keine App)
        copied = []
        api._clipboard = lambda data, mime, title: copied.append((data, mime, title))
        with mock.patch.object(media_store, "original", return_value=(b"GIF8", "image/gif", MediaItem("gif", "Tanz", "", ""))):
            self.assertEqual(api.copy_media(media_id), "Kopiert: Tanz")
        self.assertEqual(copied, [(b"GIF8", "image/gif", "Tanz")])
        with mock.patch.object(media_store, "original", side_effect=MediaError("weg")), self.assertRaises(RuntimeError):
            api.copy_media(media_id)
        with self.assertRaises(RuntimeError):
            api.copy_media("0" * 16)   # unbekannt
        with self.assertRaises(ValueError):
            api.copy_media("../x")


class WebPageTest(unittest.TestCase):
    def test_chat_shows_best_page_without_own_view(self):
        assistant = mock.Mock()
        assistant.reply.return_value = AssistantReply("Laut Seite sonnig.", pages=("https://a.example/",))
        page = {"url": "https://a.example/#wetter", "title": "Wetter"}
        with mock.patch.object(api, "_assistant", return_value=assistant), \
                mock.patch.object(api, "_best_page", return_value=page):
            result = api.chat("Wetter?")
        self.assertEqual(result["page"], page)
        self.assertIn('src="https://a.example/#wetter"', result["html"])
        self.assertIn('sandbox=""', result["html"])


class StageLayoutTest(unittest.TestCase):
    def test_stage_is_wider_than_popup(self):
        scale = ui_scale(1920, 1040)
        normal = popup_size(1920, 1040, scale, False)
        stage = popup_size(1920, 1040, scale, False, stage=True)
        big = popup_size(1920, 1040, scale, True, stage=True)
        self.assertGreater(stage[0] / stage[1], normal[0] / normal[1])
        self.assertGreater(stage[0] / stage[1], 1)
        self.assertGreaterEqual(big[1], stage[1])
        self.assertLessEqual(big[0], 1920)


if __name__ == "__main__":
    unittest.main()


class VolumeTest(unittest.TestCase):
    def tearDown(self):
        from backend.assistant.settings import VOICE_KEY
        default_store().set(VOICE_KEY, {})

    def test_setting_and_scaling(self):
        import numpy as np
        from backend.speech import VoiceOutput, scale_volume
        settings = api._voice_settings()
        field = next(f for f in settings.form()["fields"] if f["key"] == "volume")
        self.assertEqual((field["kind"], field["slider"], field["maximum"]), ("number", "%", 150))
        self.assertEqual(settings.volume(), 1.0)
        settings.store_validated(settings.validated({"volume": 50}))
        self.assertEqual(api.character()["volume"], 0.5)
        self.assertEqual(settings.volume({"volume": 150}), 1.5)
        with self.assertRaises(ValueError):
            settings.validated({"volume": 300})
        self.assertEqual(list(scale_volume(np.array([1000, -30000], dtype=np.int16), 1.5)), [1500, -32768])
        played = []
        player = mock.Mock(play=lambda audio, rate: played.append(list(audio)))
        synth = mock.Mock(synthesize=mock.Mock(return_value=(np.array([100], dtype=np.int16), 8000)))
        output = VoiceOutput(synth, player, volume=lambda: 0.5)
        output._speak("x", 0, None)
        output._speak("x", 0, None, 2.0)   # Probe mit eigener Lautstärke (begrenzt auf 1,5)
        self.assertEqual(played, [[50], [150]])


class PrepareSpeechTest(unittest.TestCase):
    def tearDown(self):
        api.set_figure_voice(False)

    def test_figure_sentences_are_prepared_before_the_message_appears(self):
        order = []
        route = mock.Mock(prepare=lambda sentence: order.append(("prepare", sentence)))
        api.set_figure_voice(True)
        with mock.patch.object(api, "read_aloud", return_value=True), mock.patch.object(api, "_figure_route", route), \
                mock.patch.object(api.proactive, "announce",
                                  side_effect=lambda message, *a, **k: order.append(("announce",)) or message):
            api._announce_reply(AssistantReply("[geste.winken] Zeit loszufahren! Der Bus kommt."), "Reise", "Test",
                                speak=True)
        self.assertEqual(order, [("prepare", "Zeit loszufahren!"), ("prepare", "Der Bus kommt."), ("announce",)])

    def test_python_voice_is_prepared_and_slow_voice_does_not_block_forever(self):
        import threading
        synth = mock.Mock()
        with mock.patch.object(api, "read_aloud", return_value=True), mock.patch.object(api, "_synthesizer",
                                                                                        return_value=synth):
            self.assertTrue(api._prepare_speech("[geste.winken] **Hallo**"))
            synth.synthesize.assert_called_once_with("Hallo")
            release = threading.Event()
            synth.synthesize.side_effect = lambda text: release.wait(5)
            self.assertFalse(api._prepare_speech("Langsam", timeout_s=0.1))   # Meldung kommt trotzdem
            release.set()
        with mock.patch.object(api, "read_aloud", return_value=False):
            self.assertTrue(api._prepare_speech("Vorlesen aus"))

    def test_warm_up(self):
        synth = mock.Mock()
        synth.warm_up.return_value = True
        with mock.patch.object(api, "_synthesizer", return_value=synth):
            self.assertTrue(api._warm_up_voice())
