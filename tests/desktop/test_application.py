import threading
import sys
import time
import unittest
from unittest import mock

from PyQt5.QtCore import QEvent, QObject, QRect, QUrl, pyqtSignal
from PyQt5.QtWidgets import QSystemTrayIcon

from tests.qt_helpers import qt_app, wait_until

from backend import api, config
from backend.desktop.application import (Application, ProactiveTrigger, VoiceShortcut, create_popup,
                                         forward_proactive_notices, forward_speech_stop, open_when_page_loaded)
from backend.desktop.popup_window import PopupWindow, popup_geometry
from backend.desktop.tray_icon import TrayIcon
from backend.desktop.web_view import WebView
from backend.events import PROACTIVE_NOTICE, STOP_SPEAKING, VOICE_INPUT, EventBus, events


def settle(seconds: float = 0.3) -> None:
    """Ereignisse eine Weile abarbeiten. Nach hide() schickt Windows noch "Fenster inaktiv" - würde
    das Popup im selben Durchlauf wieder geöffnet, schlösse diese späte Nachricht es gleich wieder.
    Im Betrieb liegen Schließen und neues Öffnen nie so dicht beieinander."""
    wait_until(lambda: False, seconds)


class CreatePopupTest(unittest.TestCase):
    def test_popup_contains_web_view_with_api_functions(self):
        qt_app()
        popup = create_popup()
        self.addCleanup(qt_app().sendPostedEvents, None, QEvent.DeferredDelete)   # läuft als letztes
        self.addCleanup(popup.content.deleteLater)
        self.addCleanup(popup.content.close_bridge)
        self.assertIsInstance(popup, PopupWindow)
        self.assertIsInstance(popup.content, WebView)
        script = popup.content.page().scripts().findScript("python-bridge").sourceCode()
        self.assertTrue(callable(api.chat))
        self.assertIn('["cancel_recording", "character", "chat", "chat_saved", "companion_models", "complete_task_from_view", "copy_media", "delete_chat", "enlarge_popup", "get_settings", "list_chats", "list_models", "loading_status", "new_chat", "open_attachment", "open_chat", "open_link", "preview_voice", "proactive_message", "read_aloud", "refresh_view", "render_view", "reset_settings", "save_attachment", "save_settings", "select_figure", "select_model", "set_avatar", "set_character", "set_character_mode", "set_chat_saved", "set_figure_voice", "set_read_aloud", "set_think_mode", "speak", "speech_support", "start_recording", "start_view", "stop_recording", "stop_speaking", "think_mode"]', script)
        expected = QUrl.fromLocalFile(str(config.POPUP_PAGE))
        self.assertTrue(wait_until(lambda: popup.content.url() == expected))


class ApplicationTest(unittest.TestCase):
    def setUp(self):
        self.qt_app = qt_app()
        # Reale Nutzerklicks außerhalb des Testfensters dürfen den Fokus-Test nicht schließen.
        monitor = mock.patch("backend.desktop.macos.OutsideClickMonitor")
        monitor.start()
        self.addCleanup(monitor.stop)
        self.application = Application(self.qt_app)
        self.addCleanup(self._shutdown)

    def _shutdown(self):
        self.application.shutdown()
        # deleteLater() sofort ausführen: Sonst zerstört Qt die WebViews erst, während der
        # nächste Test seine Seite lädt - das bremst deren Laden um Sekunden.
        self.qt_app.sendPostedEvents(None, QEvent.DeferredDelete)

    def test_app_keeps_running_without_windows(self):
        self.assertFalse(self.qt_app.quitOnLastWindowClosed())

    def test_tray_is_configured(self):
        self.assertTrue(self.application.tray.toolTip().startswith(config.APP_NAME))
        # Strg+Alt+P zeigt den Kalender von heute, das Tray-Menü weiter die Vorführung
        with mock.patch.object(self.application.proactive, "fire") as fire:
            self.application.hotkey.triggered.emit()
            self.application.tray.proactive_test_requested.emit()
        self.assertEqual(fire.call_args_list, [mock.call("calendar"), mock.call("demo")])

    def test_left_click_toggles_popup_and_notice_click_opens_it(self):
        # Ein Test statt zwei: jede Application startet ein eigenes Chromium, zu viele davon
        # lassen spätere Tests (test_popup_page) beim Laden scheitern.
        self.application.tray.activated.emit(QSystemTrayIcon.Trigger)
        self.assertTrue(self.application.popup.isVisible())
        self.application.tray.activated.emit(QSystemTrayIcon.Trigger)
        self.assertTrue(wait_until(lambda: not self.application.popup.isVisible()))
        settle()
        self.application.tray.messageClicked.emit()   # Klick auf die Benachrichtigung einer Meldung
        self.assertTrue(wait_until(self.application.popup.isVisible))
        self.application.tray.activated.emit(QSystemTrayIcon.DoubleClick)
        self.assertTrue(wait_until(lambda: not self.application.popup.isVisible()))

    def test_proactive_notice_opens_popup_like_a_tray_click(self):
        # Wie im Betrieb: Meldung aus einem fremden Thread, das Programm hat keinen Fokus, vorher war
        # das Popup schon einmal offen. Ohne Fokusübernahme ginge das Qt.Popup sofort wieder zu.
        popup = self.application.popup
        no_fullscreen = mock.patch("backend.desktop.popup_window.fullscreen_screen_name", return_value=None)
        no_fullscreen.start()   # sonst entscheidet ein gerade laufendes Vollbild-Spiel über den Weg
        self.addCleanup(no_fullscreen.stop)
        self.assertEqual(popup.anchor, self.application.tray.anchor)   # Mitte des Tray-Icons, wie ein Klick
        used = []
        popup.anchor = lambda: used.append(self.application.tray.anchor()) or used[-1]
        popup.show_at_cursor()
        popup.hide()
        settle()
        sender = threading.Thread(target=events.publish, args=(PROACTIVE_NOTICE, {"title": "T", "text": "x"}))
        sender.start()
        sender.join()
        self.assertTrue(wait_until(popup.isVisible))
        deadline = time.monotonic() + 1.5
        while time.monotonic() < deadline:
            self.qt_app.processEvents()
            self.assertTrue(popup.isVisible(), "Popup hat sich wieder geschlossen")
            time.sleep(0.02)
        # Die Icon-Position kann sich ändern, wenn andere Tray-Icons kommen und gehen - daher der beim Öffnen benutzte Punkt.
        anchor, = used
        self.assertEqual(popup._animation.endValue(),
                         popup_geometry(anchor, popup._screen().availableGeometry(), popup.width(), popup.height(), sys.platform == "darwin"))
        popup.hide()

    def test_enlarge_event_resizes_popup(self):
        self.application.popup.show_at_cursor()
        normal = self.application.popup.size()
        api.enlarge_popup(True)
        self.assertTrue(wait_until(lambda: self.application.popup.enlarged))
        self.assertGreater(self.application.popup.width(), normal.width())
        api.enlarge_popup(False)
        self.assertTrue(wait_until(lambda: not self.application.popup.enlarged))
        self.assertEqual(self.application.popup.size(), normal)
        self.application.popup.hide()

    def test_page_is_zoomed_to_the_screen(self):
        from backend.desktop.layout import ui_scale
        popup = self.application.popup
        popup.show_at_cursor()
        available = popup._screen().availableGeometry()
        self.assertAlmostEqual(popup.content.zoomFactor(), ui_scale(available.width(), available.height()), places=2)
        popup.hide()

    def test_screen_change_adapts_popup_and_companion(self):
        # Beamer angesteckt, dupliziert, Auflösung oder Skalierung geändert (backend/desktop/screens.py)
        with mock.patch.object(self.application.popup, "adapt_to_screens") as adapt:
            self.application.screens.changed.emit()
        adapt.assert_called_once_with()

    def test_shutdown_hides_tray(self):
        self.application.shutdown()
        self.assertFalse(self.application.tray.isVisible())


class FakePopup(QObject):
    """Nur das Signal des Popups - ohne eigenes Chromium (davon verträgt der Testlauf nicht beliebig viele)."""
    show_requested = pyqtSignal()


class ForwardProactiveNoticesTest(unittest.TestCase):
    def setUp(self):
        qt_app()
        self.tray = TrayIcon(config.TRAY_ICON, "x")
        self.popup = FakePopup()
        self.notices = []
        self.opened = []
        self.tray.notify_requested.connect(lambda *args: self.notices.append(args))
        self.popup.show_requested.connect(lambda: self.opened.append(True))
        self.bus = EventBus()

    def test_notice_opens_popup_from_other_thread(self):
        self.addCleanup(forward_proactive_notices(self.tray, self.popup, self.bus, open_popup=True))
        self.bus.publish("anderes_ereignis", {})
        sender = threading.Thread(target=self.bus.publish, args=(PROACTIVE_NOTICE, {"title": "T", "text": "x"}))
        sender.start()
        sender.join()
        self.assertTrue(wait_until(lambda: self.opened == [True]))
        self.assertEqual(self.notices, [])

    def test_display_setting_beats_app_default(self):
        self.addCleanup(forward_proactive_notices(self.tray, self.popup, self.bus, open_popup=True))
        self.bus.publish(PROACTIVE_NOTICE, {"title": "T", "text": "Hallo", "display": "notice"})
        self.assertEqual(self.notices, [("T", "Hallo", config.PROACTIVE_NOTICE_MS)])
        self.assertEqual(self.opened, [])

    def test_notice_becomes_tray_notification_when_popup_should_stay_closed(self):
        self.addCleanup(forward_proactive_notices(self.tray, self.popup, self.bus, open_popup=False))
        self.bus.publish(PROACTIVE_NOTICE, {"title": "T", "text": "Hallo"})
        self.assertEqual(self.notices, [("T", "Hallo", config.PROACTIVE_NOTICE_MS)])
        self.assertEqual(self.opened, [])


class ForwardSpeechStopTest(unittest.TestCase):
    def test_stop_notification_stops_speaking(self):
        bus = EventBus()
        with mock.patch.object(api, "stop_speaking") as stop:
            unsubscribe = forward_speech_stop(bus)
            bus.publish("anderes_ereignis", None)
            stop.assert_not_called()
            bus.publish(STOP_SPEAKING, None)
            stop.assert_called_once()
            unsubscribe()
            bus.publish(STOP_SPEAKING, None)
            stop.assert_called_once()


class FakeContent(QObject):
    loadFinished = pyqtSignal(bool)


class OpenWhenPageLoadedTest(unittest.TestCase):
    def setUp(self):
        qt_app()
        self.popup = FakePopup()
        self.popup.content = FakeContent()
        self.opened = []
        self.popup.show_requested.connect(lambda: self.opened.append(True))

    def test_opens_once_after_page_has_loaded(self):
        open_when_page_loaded(self.popup, open_popup=True)
        self.assertEqual(self.opened, [])
        self.popup.content.loadFinished.emit(True)
        self.popup.content.loadFinished.emit(True)
        self.assertEqual(self.opened, [True])

    def test_stays_closed_when_switched_off(self):
        open_when_page_loaded(self.popup, open_popup=False)
        self.popup.content.loadFinished.emit(True)
        self.assertEqual(self.opened, [])


class ProactiveTriggerTest(unittest.TestCase):
    def test_runs_in_background_and_ignores_presses_while_busy(self):
        release = threading.Event()
        sent = []

        def send(occasion):
            sent.append((occasion, threading.current_thread() is not threading.main_thread()))
            release.wait(5)

        trigger = ProactiveTrigger(send)
        self.assertTrue(trigger.fire())
        self.assertTrue(wait_until(lambda: bool(sent)))
        self.assertFalse(trigger.fire())   # läuft noch
        release.set()
        self.assertTrue(wait_until(lambda: trigger.fire("demo")))
        self.assertTrue(wait_until(lambda: len(sent) == 2))
        self.assertEqual(sent, [("demo", True), ("demo", True)])

    def test_errors_are_logged_and_trigger_stays_usable(self):
        def send(occasion):
            raise RuntimeError("kaputt")

        trigger = ProactiveTrigger(send)
        with self.assertLogs("backend.desktop.application", "ERROR"):
            trigger.fire()
            self.assertTrue(wait_until(lambda: not trigger._busy.locked()))
        self.assertTrue(trigger.fire())


class VoiceShortcutTest(unittest.TestCase):
    def shortcut(self, stop=lambda: "Wie wird das Wetter?", answer=None, start=lambda: None, max_recording_s=60):
        self.answered, self.hints, self.states = [], [], []
        bus = EventBus()
        bus.subscribe(lambda name, payload: self.states.append(payload) if name == VOICE_INPUT else None)
        return VoiceShortcut(start, stop, answer or self.answered.append, bus, self.hints.append, "Ctrl+Alt+Space",
                             max_recording_s)

    def test_first_press_records_second_sends_question(self):
        release = threading.Event()

        def answer(question):
            self.answered.append(question)
            release.wait(5)

        voice = self.shortcut(answer=answer)
        voice.press()
        self.assertEqual(voice.state, "recording")
        self.assertIn("Ctrl+Alt+Space", self.hints[0])
        voice.press()
        self.assertTrue(wait_until(lambda: voice.state == "thinking"))
        voice.press()   # antwortet noch: ignorieren
        self.assertEqual(self.answered, ["Wie wird das Wetter?"])
        release.set()
        self.assertTrue(wait_until(lambda: voice.state == "idle"))
        self.assertEqual([state["state"] for state in self.states],
                         ["recording", "transcribing", "thinking", "idle"])

    def test_nothing_understood_is_reported(self):
        voice = self.shortcut(stop=lambda: "  ")
        voice.press()
        voice.press()
        self.assertTrue(wait_until(lambda: voice.state == "idle"))
        self.assertEqual(self.answered, [])
        self.assertEqual(self.states[-1], {"state": "idle", "error": "Ich habe nichts verstanden."})
        self.assertEqual(self.hints[-1], "Ich habe nichts verstanden.")

    def test_microphone_error_keeps_shortcut_usable(self):
        def start():
            raise RuntimeError("Kein Mikrofon gefunden")

        voice = self.shortcut(start=start)
        with self.assertLogs("backend.desktop.application", "WARNING"):
            voice.press()
        self.assertEqual(voice.state, "idle")
        self.assertEqual(self.hints, ["Kein Mikrofon gefunden"])

    def test_no_listening_hint_when_a_cue_sounds(self):
        voice = self.shortcut()
        voice._listening_hint = lambda: False
        voice.press()
        self.assertEqual((voice.state, self.hints), ("recording", []))

    def test_recording_stops_by_itself(self):
        voice = self.shortcut(max_recording_s=0.05)
        voice.press()
        self.assertTrue(wait_until(lambda: self.answered == ["Wie wird das Wetter?"]))
        self.assertTrue(wait_until(lambda: voice.state == "idle"))


if __name__ == "__main__":
    unittest.main()
