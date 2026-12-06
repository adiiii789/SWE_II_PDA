"""Miku im PDA (backend/miku/): Aktionen, Anleitung fürs Modell, Server, Stimme."""
import io
import json
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import wave
from pathlib import Path
from unittest import mock

import numpy as np

from backend.miku.actions import has_actions, strip_actions
from backend.miku.avatar import AvatarState, avatar_instructions, clean_abilities
from backend.miku.figure_voice import FigureVoice
from backend.miku.server import AssetServer, Response, json_response
from backend.miku.services import TtsService
from backend.miku.voices import MikuSynthesizer, RoutedSynthesizer, decode_wav, edge_rate, is_miku, wav_bytes
from backend.speech import Voice


class ActionsTest(unittest.TestCase):
    def test_actions_are_removed_and_spacing_fixed(self):
        text = "[geste.winken] Hallo, ich bin Miku! [station.Board Mitte] Hier [mimik.fröhlich(4)] ist es ."
        self.assertTrue(has_actions(text))
        self.assertEqual(strip_actions(text), "Hallo, ich bin Miku! Hier ist es.")

    def test_english_categories_and_case(self):
        self.assertEqual(strip_actions("[GESTURE.wave] Hi [Expression.happy]"), "Hi")

    def test_other_brackets_stay(self):
        text = "Siehe [1] und [siehe oben] sowie [gest.winken]"
        self.assertFalse(has_actions(text))
        self.assertEqual(strip_actions(text), text)

    def test_empty(self):
        self.assertEqual(strip_actions(""), "")


class AvatarTest(unittest.TestCase):
    abilities = {"gestures": ["winken", "nicken", "winken"], "expressions": ["fröhlich"], "stations": [],
                 "unknown": ["x"]}

    def test_instructions_list_only_given_names(self):
        text = avatar_instructions(self.abilities)
        self.assertIn("[geste.NAME] Geste, NAME aus: winken, nicken", text)
        self.assertIn("[mimik.NAME]", text)
        self.assertNotIn("[station.NAME]", text)

    def test_no_abilities_no_instructions(self):
        self.assertEqual(avatar_instructions(None), "")
        self.assertEqual(avatar_instructions({"gestures": []}), "")
        self.assertIsNone(clean_abilities({"gestures": [5, ""]}))

    def test_names_are_cut(self):
        cleaned = clean_abilities({"gestures": ["x" * 100] + [f"g{i}" for i in range(40)]})
        self.assertEqual(len(cleaned["gestures"]), 25)
        self.assertEqual(len(cleaned["gestures"][0]), 40)

    def test_state(self):
        state = AvatarState()
        self.assertFalse(state.active)
        self.assertEqual(state.instructions(), "")
        state.set(self.abilities)
        self.assertTrue(state.active)
        self.assertIn("winken", state.instructions())
        state.set(None)
        self.assertFalse(state.active)


def request(url, data=None, headers=None):
    body = json.dumps(data).encode("utf-8") if data is not None else None
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=5) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        (base / "static").mkdir()
        (base / "static" / "viewer.html").write_text("<h1>Miku</h1>", encoding="utf-8")
        self.server = AssetServer(base / "static", base / "data", token="geheim")
        self.server.add_get("/echo/", lambda rest, query: json_response({"rest": rest, "q": query.get("x")}))
        self.server.add_post("/sum", lambda body: json_response({"sum": body["a"] + body["b"]}))
        self.server.add_post("/boom", lambda body: (_ for _ in ()).throw(RuntimeError("kaputt")))
        self.server.start()
        self.base = f"http://127.0.0.1:{self.server.port}"
        self.auth = {"X-A3D-Token": "geheim"}

    def tearDown(self):
        self.server.stop()
        self.tmp.cleanup()

    def test_static_files_are_open_but_no_listing(self):
        self.assertEqual(request(self.base + "/viewer.html"), (200, b"<h1>Miku</h1>"))
        self.assertEqual(request(self.base + "/")[0], 404)

    def test_routes_need_token(self):
        self.assertEqual(request(self.base + "/echo/abc?x=1")[0], 403)
        status, body = request(self.base + "/echo/abc?x=1", headers=self.auth)
        self.assertEqual((status, json.loads(body)), (200, {"rest": "abc", "q": "1"}))
        status, _ = request(self.base + "/echo/abc?k=geheim")
        self.assertEqual(status, 200)

    def test_post_routes(self):
        self.assertEqual(request(self.base + "/sum", {"a": 1, "b": 2})[0], 403)
        status, body = request(self.base + "/sum", {"a": 1, "b": 2}, self.auth)
        self.assertEqual(json.loads(body), {"sum": 3})
        self.assertEqual(request(self.base + "/nope", {"a": 1}, self.auth)[0], 404)
        status, body = request(self.base + "/boom", {"a": 1}, self.auth)
        self.assertEqual(status, 500)
        self.assertIn("kaputt", json.loads(body)["error"])

    def test_viewer_settings_are_stored_only_for_known_names(self):
        self.assertEqual(request(self.base + "/stations.json", headers=self.auth)[0], 404)
        self.assertEqual(request(self.base + "/stations.json", {"a": 1}, self.auth)[0], 204)
        status, body = request(self.base + "/stations.json", headers=self.auth)
        self.assertEqual((status, json.loads(body)), (200, {"a": 1}))
        self.assertEqual(request(self.base + "/evil.json", {"a": 1}, self.auth)[0], 404)
        self.assertEqual(request(self.base + "/stations.json", headers={})[0], 403)

    def test_urls(self):
        self.assertTrue(self.server.viewer_url("stage").endswith("/viewer.html?mode=stage&k=geheim"))
        self.assertEqual(self.server.url("/x", with_token=False), f"{self.base}/x")
        self.assertTrue(self.server.authorized("geheim"))
        self.assertFalse(self.server.authorized("falsch"))


def make_wav(seconds=0.1, rate=16000):
    return wav_bytes(np.zeros(int(seconds * rate), dtype=np.int16), rate)


class FakeSynth:
    def __init__(self, voice=Voice("miku", "de")):
        self.voice = voice
        self.calls = 0

    def current_voice(self):
        return self.voice

    def miku_usable(self):
        return True

    def synthesize_wav(self, text, voice):
        self.calls += 1
        return make_wav()

    def status(self, start=False):
        return {"state": "ready", "device": "cpu"}


class FigureVoiceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.server = AssetServer(base, base / "data", token="t")
        self.synth = FakeSynth()
        self.voice = FigureVoice(self.server, self.synth, base / "tts", max_files=1)
        self.voice.register()
        self.server.start()
        self.base = f"http://127.0.0.1:{self.server.port}"
        self.auth = {"X-A3D-Token": "t"}

    def tearDown(self):
        self.server.stop()
        self.tmp.cleanup()

    def test_tts_caches_and_serves_wav(self):
        status, body = request(self.base + "/tts", {"text": "[geste.winken] Hallo **Welt**"}, self.auth)
        url = json.loads(body)["url"]
        self.assertEqual(status, 200)
        request(self.base + "/tts", {"text": "Hallo Welt"}, self.auth)
        self.assertEqual(self.synth.calls, 1)   # Aktionen und Markdown zählen nicht - gleicher Satz aus dem Cache
        status, wav = request(f"{self.base}/{url}", headers=self.auth)
        self.assertEqual(status, 200)
        self.assertEqual(decode_wav(wav)[1], 16000)
        self.assertEqual(request(f"{self.base}/tts/../secret.wav", headers=self.auth)[0], 404)

    def test_empty_text_and_status(self):
        self.assertEqual(request(self.base + "/tts", {"text": "  "}, self.auth)[0], 400)
        status, body = request(self.base + "/tts_status", headers=self.auth)
        self.assertEqual(json.loads(body)["state"], "ready")
        status, body = request(self.base + "/tts_voices", headers=self.auth)
        self.assertEqual(json.loads(body), {"voices": [], "default": ""})

    def test_without_synthesizer(self):
        self.voice.synthesizer = None
        self.assertEqual(self.voice.status()["state"], "missing")
        self.assertEqual(request(self.base + "/tts", {"text": "Hallo"}, self.auth)[0], 503)

    def test_cleanup_keeps_newest(self):
        folder = Path(self.tmp.name) / "tts"
        folder.mkdir()
        old = time.time() - 1000
        for name in ("a" * 20 + ".wav", "b" * 20 + ".wav", "c.tmp"):
            path = folder / name
            path.write_bytes(b"x")
            import os
            os.utime(path, (old, old + (name[0] == "b")))
        self.voice.cleanup()
        self.assertEqual(sorted(p.name for p in folder.iterdir()), ["b" * 20 + ".wav"])


class VoicesTest(unittest.TestCase):
    def test_helpers(self):
        self.assertEqual(edge_rate(1.0), "+0%")
        self.assertEqual(edge_rate(0.85), "+18%")
        self.assertEqual(edge_rate(1.25), "-20%")
        self.assertTrue(is_miku(Voice("miku", "de")))
        self.assertFalse(is_miku(Voice("de_DE-thorsten-low")))
        samples, rate = decode_wav(wav_bytes(np.arange(10, dtype=np.int16), 22050))
        self.assertEqual((list(samples), rate), (list(range(10)), 22050))

    def routed(self, miku_ok=True, available=True):
        service = mock.Mock()
        service.installed.return_value = available
        service.status.return_value = {"state": "idle"}
        if miku_ok:
            service.synthesize.return_value = make_wav()
        else:
            service.synthesize.side_effect = RuntimeError("offline")
        fallback = mock.Mock()
        fallback.synthesize.return_value = (np.zeros(5, dtype=np.int16), 22050)
        clock = mock.Mock(return_value=100.0)
        routed = RoutedSynthesizer(MikuSynthesizer(service), fallback, lambda: Voice("miku", "en", 0.85),
                                   lambda: Voice("piper-standard"), retry_after_s=60, clock=clock)
        return routed, service, fallback, clock

    def test_miku_voice_goes_to_service(self):
        routed, service, fallback, _ = self.routed()
        self.assertEqual(routed.synthesize("Hi")[1], 16000)
        service.synthesize.assert_called_once_with("Hi", {"voice": "en-US-AnaNeural", "f0_up_key": 2, "rate": "+18%"})
        fallback.synthesize.assert_not_called()
        self.assertEqual(routed.status(), {"state": "idle"})

    def test_failed_miku_falls_back_and_waits(self):
        routed, service, fallback, clock = self.routed(miku_ok=False)
        routed.synthesize("Hi")
        fallback.synthesize.assert_called_once_with("Hi", Voice("piper-standard"))
        self.assertFalse(routed.miku_usable())
        self.assertEqual(routed.status()["device"], "piper")
        routed.synthesize_wav("Hi")
        self.assertEqual(service.synthesize.call_count, 1)   # in der Wartezeit gleich Piper
        clock.return_value = 200.0
        self.assertTrue(routed.miku_usable())

    def test_other_voices_go_to_fallback(self):
        routed, service, fallback, _ = self.routed()
        routed.synthesize_wav("Hi", Voice("de_DE-thorsten-low"))
        fallback.synthesize.assert_called_once_with("Hi", Voice("de_DE-thorsten-low"))
        service.synthesize.assert_not_called()

    def test_not_installed_miku_uses_fallback(self):
        routed, service, fallback, _ = self.routed(available=False)
        routed.synthesize_wav("Hi")
        service.synthesize.assert_not_called()
        fallback.synthesize.assert_called_once()


class TtsServiceTest(unittest.TestCase):
    def test_missing_service(self):
        with tempfile.TemporaryDirectory() as tmp:
            service = TtsService(Path(tmp), device="quatsch")
            self.assertEqual(service.device, "auto")
            self.assertFalse(service.installed())
            self.assertFalse(service.ensure_started())
            self.assertEqual(service.status()["state"], "missing")
            with self.assertRaises(RuntimeError):
                service.synthesize("Hallo")

    def test_stops_after_idle_and_not_while_busy(self):
        now = [0.0]
        service = TtsService(Path("."), idle_stop_s=1800, clock=lambda: now[0])
        service.running = lambda: True
        service.stop = mock.Mock()
        now[0] = 1799
        self.assertFalse(service.stop_if_idle())
        service._use(+1)   # erzeugt gerade einen Satz
        now[0] = 9999
        self.assertFalse(service.stop_if_idle())
        service._use(-1)   # fertig: zählt ab jetzt neu
        self.assertFalse(service.stop_if_idle())
        now[0] += 1800
        self.assertTrue(service.stop_if_idle())
        service.stop.assert_called_once()
        service.idle_stop_s = 0   # abgeschaltet
        self.assertFalse(service.stop_if_idle())

    def test_synthesize_counts_as_use(self):
        now = [0.0]
        service = TtsService(Path("."), idle_stop_s=60, clock=lambda: now[0])
        now[0] = 500
        with mock.patch.object(service, "wait_ready", return_value={"state": "error", "message": "x"}):
            with self.assertRaises(RuntimeError):
                service.synthesize("Hallo")
        self.assertEqual((service._busy, service._last_used), (0, 500))

    def test_health_states(self):
        service = TtsService(Path("."))
        self.assertEqual(service._state_from_health({"ready": True, "device": "cpu"})["state"], "ready")
        self.assertEqual(service._state_from_health({"error": "x"}), {"state": "error", "message": "x"})
        self.assertEqual(service._state_from_health({})["state"], "starting")


class ResponseTest(unittest.TestCase):
    def test_json_response(self):
        response = json_response({"a": "ä"}, 201)
        self.assertEqual((response.status, json.loads(response.body)), (201, {"a": "ä"}))
        self.assertEqual(Response().status, 200)


if __name__ == "__main__":
    unittest.main()


class SpeechPlanTest(unittest.TestCase):
    """Muss zu actions.js/voice.js passen (dort gegen die echten JS-Funktionen verglichen)."""

    def test_segments(self):
        from backend.miku.speech_plan import speech_segments, split_sentences
        self.assertEqual(speech_segments("[geste.winken] Guten Morgen! [mimik.fröhlich] Heute wird es sonnig. Ja. Und warm!"),
                         ["Guten Morgen!", "Heute wird es sonnig.", "Ja. Und warm!"])
        self.assertEqual(speech_segments("[geste.winken]"), [])
        self.assertEqual(speech_segments("Hier [1] steht . es"), ["Hier [1] steht.", "es"])
        long = "Wort, " * 60 + "Ende."
        self.assertTrue(all(len(part) <= 202 for part in split_sentences(long)))
        self.assertEqual(" ".join(split_sentences(long)), long.strip())


class PrepareTest(unittest.TestCase):
    def test_figure_voice_prepare_fills_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            synth = FakeSynth()
            route = FigureVoice(AssetServer(Path(tmp), Path(tmp)), synth, Path(tmp) / "tts")
            name = route.prepare("[geste.winken] Hallo!")
            self.assertEqual(route.prepare("Hallo!"), name)
            self.assertEqual(synth.calls, 1)
            self.assertTrue((Path(tmp) / "tts" / name).is_file())

    def test_routed_cache_and_warm_up(self):
        routed, service, fallback, _ = VoicesTest.routed(VoicesTest(), miku_ok=True)
        routed.synthesize("Hallo")
        routed.synthesize("Hallo")
        self.assertEqual(service.synthesize.call_count, 1)   # zweites Mal aus dem Speicher
        self.assertTrue(routed.warm_up())
        service.synthesize.side_effect = RuntimeError("offline")
        self.assertFalse(routed.warm_up())
        routed._voice = lambda: Voice("de_DE-thorsten-low")
        self.assertFalse(routed.warm_up())   # keine Miku-Stimme gewählt: nichts zu laden
