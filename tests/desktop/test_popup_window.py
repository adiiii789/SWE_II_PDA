import unittest
import sys
from unittest import mock

from PyQt5.QtCore import QAbstractAnimation, QPoint, QRect, Qt
from PyQt5.QtGui import QCloseEvent, QCursor, QGuiApplication
from PyQt5.QtWidgets import QLabel

from tests.qt_helpers import qt_app, wait_until

from backend.desktop import popup_window
from backend.desktop.layout import popup_size, ui_scale
from backend.desktop.popup_window import PopupWindow, popup_geometry


def expected_size(enlarged: bool = False) -> tuple[int, int]:
    available = QGuiApplication.primaryScreen().availableGeometry()
    scale = ui_scale(available.width(), available.height())
    return popup_size(available.width(), available.height(), scale, enlarged)


class PopupWindowTest(unittest.TestCase):
    def setUp(self):
        qt_app()
        monitor = mock.patch("backend.desktop.macos.OutsideClickMonitor")
        monitor.start()
        self.addCleanup(monitor.stop)
        self.content = QLabel("Inhalt")
        self.popup = PopupWindow(self.content)
        self.addCleanup(self.popup.release_desktop_resources)

    def tearDown(self):
        self.popup.hide()

    def test_window_is_translucent_without_shadow(self):
        # Die Seite zeichnet die Ecken je Design selbst (frontend/popup.css, --window-radius).
        self.assertTrue(self.popup.testAttribute(Qt.WA_TranslucentBackground))
        self.assertTrue(self.popup.windowFlags() & Qt.NoDropShadowWindowHint)

    def test_content_is_embedded(self):
        self.assertIs(self.popup.content, self.content)
        self.assertIs(self.content.parent(), self.popup)

    def test_show_at_cursor_uses_relative_size_and_ends_at_cursor(self):
        QCursor.setPos(QPoint(800, 600))
        cursor = QCursor.pos()
        width, height = expected_size()

        self.popup.show_at_cursor()

        self.assertTrue(self.popup.isVisible())
        self.assertEqual((self.popup.width(), self.popup.height()), (width, height))
        end = self.popup._animation.endValue()
        self.assertEqual(end, popup_geometry(cursor, self.popup._screen().availableGeometry(), width, height, sys.platform == "darwin"))

    def test_show_requested_opens_at_anchor_and_takes_focus(self):
        # Proaktive Meldung: wie ein Klick aufs Tray-Icon, nur am Ankerpunkt statt am Mauszeiger.
        self.popup.anchor = lambda: QPoint(900, 700)
        with mock.patch.object(popup_window, "bring_to_front", return_value=True) as front, \
                mock.patch.object(popup_window, "fullscreen_screen_name", return_value=None):
            self.popup.show_requested.emit()
        self.assertTrue(self.popup.isVisible())
        self.assertEqual(self.popup._animation.endValue(), popup_geometry(QPoint(900, 700), self.popup._screen().availableGeometry(), self.popup.width(), self.popup.height(), sys.platform == "darwin"))
        front.assert_called_once_with(int(self.popup.winId()))

    def test_over_fullscreen_app_opens_on_top_without_focus(self):
        # Spiel im Vollbild auf dem Bildschirm des Symbols: anderer Bildschirm (falls da), ganz oben, kein Fokus
        anchor = QGuiApplication.primaryScreen().availableGeometry().bottomRight()
        self.popup.anchor = lambda: anchor
        busy = QGuiApplication.primaryScreen().name()
        with mock.patch.object(popup_window, "bring_to_front") as front, \
                mock.patch.object(popup_window, "fullscreen_screen_name", return_value=busy), \
                mock.patch.object(popup_window, "set_topmost", return_value=True) as topmost:
            self.popup.show_requested.emit()
            self.assertTrue(self.popup.isVisible())
            front.assert_not_called()
            topmost.assert_called_once_with(int(self.popup.winId()), True)
            others = [screen for screen in QGuiApplication.screens() if screen.name() != busy]
            target = QGuiApplication.screenAt(self.popup._animation.endValue().center())
            if others:
                self.assertNotEqual(target.name(), busy)
            self.popup.hide()
            topmost.assert_called_with(int(self.popup.winId()), False)

    def test_tray_click_puts_popup_on_top_until_hidden(self):
        # Auch beim Öffnen über das Symbol ganz oben - sonst liegt es unter einem Spiel im Vollbild
        with mock.patch.object(popup_window, "set_topmost", return_value=True) as topmost:
            self.popup.toggle_at_anchor()
            topmost.assert_called_once_with(int(self.popup.winId()), True)
            self.popup.toggle_at_anchor()
            topmost.assert_called_with(int(self.popup.winId()), False)
        self.assertFalse(self.popup.isVisible())

    def test_screen_beside_fullscreen(self):
        first, second = mock.Mock(), mock.Mock()
        first.name.return_value, second.name.return_value = "A", "B"
        self.assertIs(popup_window.screen_beside_fullscreen("B", first, [first, second]), first)   # Spiel woanders
        self.assertIs(popup_window.screen_beside_fullscreen("A", first, [first, second]), second)
        self.assertIsNone(popup_window.screen_beside_fullscreen("A", first, [first]))

    def test_opened_signal_on_show(self):
        opened = mock.Mock()
        self.popup.opened.connect(opened)
        self.popup.show_at_cursor()
        opened.assert_called_once()   # z. B. Miku-Stimme nach Leerlauf wieder laden

    def test_show_requested_leaves_open_popup_alone(self):
        self.popup.show_at_cursor()
        end = self.popup._animation.endValue()
        self.popup.anchor = lambda: QPoint(300, 300)
        with mock.patch.object(popup_window, "bring_to_front") as front:
            self.popup.show_requested.emit()
        front.assert_not_called()
        self.assertEqual(self.popup._animation.endValue(), end)

    def test_default_anchor_is_bottom_right_of_screen(self):
        self.assertTrue(QGuiApplication.primaryScreen().availableGeometry().contains(self.popup.anchor()))

    def test_show_at_cursor_does_not_force_focus(self):
        with mock.patch.object(popup_window, "bring_to_front") as front:
            self.popup.show_at_cursor()
        front.assert_not_called()

    def test_enlarged_size_is_used_on_next_show(self):
        self.popup.set_enlarged(True)
        self.popup.show_at_cursor()
        self.assertEqual(self.popup.width(), expected_size(enlarged=True)[0])

    def test_enlarge_while_visible_keeps_bottom_right_corner_on_screen(self):
        QCursor.setPos(QPoint(800, 600))
        self.popup.show_at_cursor()
        self.popup._animation.stop()
        self.popup.setGeometry(self.popup._animation.endValue())
        corner = self.popup.geometry().bottomRight()

        self.popup.set_enlarged(True)

        self.assertEqual(self.popup.width(), expected_size(enlarged=True)[0])
        available = QGuiApplication.primaryScreen().availableGeometry()
        self.assertTrue(available.contains(self.popup.geometry().topLeft()))
        self.assertLessEqual(self.popup.geometry().bottom(), max(corner.y(), available.bottom()))

        self.popup.set_enlarged(False)
        self.assertEqual(self.popup.width(), expected_size()[0])

    def test_scale_is_passed_to_the_page(self):
        self.content.set_ui_scale = mock.Mock()
        self.popup.show_at_cursor()
        available = QGuiApplication.primaryScreen().availableGeometry()
        self.content.set_ui_scale.assert_called_with(ui_scale(available.width(), available.height()))

    def test_adapt_to_screens_moves_open_popup_to_the_new_anchor(self):
        # z. B. Beamer dupliziert: Auflösung anders, das Tray-Icon sitzt woanders
        self.popup.anchor = lambda: QPoint(900, 700)
        self.popup.show_at(self.popup.anchor())
        self.popup.anchor = lambda: QPoint(600, 500)
        self.content.set_ui_scale = mock.Mock()

        self.popup.adapt_to_screens()

        self.assertNotEqual(self.popup._animation.state(), QAbstractAnimation.Running)   # sofort, ohne Einfahren
        available = self.popup._screen().availableGeometry()
        width, height = expected_size()
        self.assertEqual(self.popup.geometry(),
                         popup_geometry(QPoint(600, 500), available, width, height, sys.platform == "darwin"))
        self.content.set_ui_scale.assert_called()

    def test_adapt_to_screens_keeps_hidden_popup_hidden_but_rescales_page(self):
        self.content.set_ui_scale = mock.Mock()
        self.popup.adapt_to_screens()
        self.assertFalse(self.popup.isVisible())
        self.content.set_ui_scale.assert_called_once()

    def test_close_only_hides(self):
        self.popup.show()
        event = QCloseEvent()
        self.popup.closeEvent(event)
        self.assertFalse(event.isAccepted())
        self.assertFalse(self.popup.isVisible())

    def test_tray_click_is_not_treated_as_an_outside_click(self):
        icon_pos = QPoint(700, 15)
        self.popup.anchor = lambda: icon_pos
        self.popup.tray_geometry = lambda: QRect(690, 0, 20, 30)
        self.popup.toggle_at_anchor()
        with mock.patch.object(QCursor, "pos", return_value=icon_pos):
            self.popup.outside_click_detected.emit()
        self.assertTrue(self.popup.isVisible())
        self.popup.toggle_at_anchor()
        self.assertFalse(self.popup.isVisible())
        self.popup.toggle_at_anchor()
        self.assertTrue(self.popup.isVisible())
        with mock.patch.object(QCursor, "pos", return_value=QPoint(100, 100)):
            self.popup.outside_click_detected.emit()
        self.assertFalse(self.popup.isVisible())


if __name__ == "__main__":
    unittest.main()
