"""Qt-Host der Toolbar-Plugins (backend/plugins/host.py) mit einem kleinen Plugin ohne Webansicht."""
import tempfile
import textwrap
import threading
import unittest
from pathlib import Path

from tests.qt_helpers import qt_app, wait_until

from PyQt5.QtWidgets import QWidget  # noqa: E402

from backend.plugins.host import PluginHost, capture_widget  # noqa: E402

PLUGIN = textwrap.dedent('''
    from PyQt5.QtWidgets import QMainWindow, QPushButton
    clicks = []
    class PluginWidget(QMainWindow):
        def __init__(self, mode="Window"):
            super().__init__()
            self.mode = mode
            self.button = QPushButton("Drück mich")
            self.button.clicked.connect(lambda: clicks.append(1))
            self.setCentralWidget(self.button)
        def assistant_call(self, tool, args):
            return tool
''')


class PluginHostTest(unittest.TestCase):
    def setUp(self):
        qt_app()
        self.tmp = tempfile.TemporaryDirectory()
        self.path = str(Path(self.tmp.name) / "Knopf.py")
        Path(self.path).write_text(PLUGIN, encoding="utf-8")
        self.view = QWidget()
        self.view.resize(800, 600)
        self.view.show()
        self.host = PluginHost(self.view)

    def tearDown(self):
        self.host.close_all()
        self.view.close()
        self.tmp.cleanup()

    def test_show_capture_and_click(self):
        self.assertEqual(self.host.show(self.path), "Knopf")
        widget = self.host.widget(self.path, create=False)
        self.assertEqual(widget.mode, "Window")
        self.assertIs(self.host.module(self.path), self.host.module(self.path))   # gecacht
        self.host.stream.input.emit({"type": "size", "w": 300, "h": 200})
        self.assertEqual(self.host.host.size().width(), 300)
        self.assertFalse(capture_widget(widget).isNull())
        self.host._capture()
        self.assertGreater(self.host.stream.seq, 0)
        for kind in ("down", "up"):
            self.host.stream.input.emit({"type": kind, "x": 0.5, "y": 0.5, "button": 0, "buttons": 1})
        self.assertEqual(self.host.module(self.path).clicks, [1])
        self.host.stream.input.emit({"type": "wheel", "x": 0.5, "y": 0.5, "dy": 100})
        self.host.stream.input.emit({"type": "close"})
        self.assertIsNone(self.host.current)
        self.assertFalse(self.host.host.isVisible())

    def test_run_in_main_from_thread(self):
        results = []

        def worker():
            results.append(self.host.run_in_main(lambda: self.host.widget(self.path).assistant_call("x", {})))
            try:
                self.host.run_in_main(lambda: 1 / 0)
            except ZeroDivisionError:
                results.append("fehler")

        thread = threading.Thread(target=worker)
        thread.start()
        self.assertTrue(wait_until(lambda: len(results) == 2))
        thread.join()
        self.assertEqual(results, ["x", "fehler"])

    def test_frames_wake_the_host(self):
        self.host.show(self.path)
        self.host.hide_plugin()
        self.host.current = self.path
        thread = threading.Thread(target=lambda: self.host.stream.wait_frame(-1, 0.2))
        thread.start()
        self.assertTrue(wait_until(lambda: self.host.host.isVisible()))
        thread.join()
        self.assertTrue(self.host.stream.active())


if __name__ == "__main__":
    unittest.main()
