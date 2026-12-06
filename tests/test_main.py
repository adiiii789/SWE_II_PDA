import unittest
from unittest import mock

import main


class MainTest(unittest.TestCase):
    @mock.patch("backend.desktop.macos.configure_application")
    @mock.patch.object(main, "configure_qt")
    @mock.patch.object(main, "Application")
    @mock.patch.object(main, "QApplication")
    def test_main_builds_application_and_returns_exit_code(self, qapp_cls, application_cls, configure_qt, configure_mac):
        qapp_cls.return_value.exec_.return_value = 7

        self.assertEqual(main.main(), 7)

        configure_qt.assert_called_once()
        application_cls.assert_called_once_with(qapp_cls.return_value)

    @mock.patch.object(main, "ctypes")
    @mock.patch.object(main, "QApplication")
    def test_configure_qt_sets_app_user_model_id_on_windows(self, qapp_cls, ctypes_mod):
        with mock.patch.object(main.sys, "platform", "win32"):
            main.configure_qt()
        self.assertEqual(qapp_cls.setAttribute.call_count, 2)
        ctypes_mod.windll.shell32.SetCurrentProcessExplicitAppUserModelID.assert_called_once_with(
            main.config.APP_USER_MODEL_ID)

    @mock.patch.object(main, "ctypes")
    @mock.patch.object(main, "QApplication")
    def test_configure_qt_skips_app_user_model_id_elsewhere(self, _qapp_cls, ctypes_mod):
        with mock.patch.object(main.sys, "platform", "linux"):
            main.configure_qt()
        ctypes_mod.windll.shell32.SetCurrentProcessExplicitAppUserModelID.assert_not_called()


if __name__ == "__main__":
    unittest.main()


class LoggingTest(unittest.TestCase):
    def test_without_console_logs_go_to_files(self):
        import logging
        import tempfile
        from pathlib import Path
        root = logging.getLogger()
        saved_handlers, saved_level = list(root.handlers), root.level
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(main.config, "APP_DATA_DIR", Path(tmp)), \
                mock.patch.object(main.sys, "stdout", None), mock.patch.object(main.sys, "stderr", None):
            root.handlers = []
            try:
                main.configure_logging()
                logging.getLogger("test").info("Hallo Datei")
                print("aus print")
                self.assertIsNotNone(main.sys.stdout)
                for handler in root.handlers:
                    handler.close()
                main.sys.stdout.close()
                self.assertIn("Hallo Datei", (Path(tmp) / "logs" / "eve.log").read_text(encoding="utf-8"))
                self.assertIn("aus print", (Path(tmp) / "logs" / "eve-ausgabe.log").read_text(encoding="utf-8"))
            finally:
                root.handlers, root.level = saved_handlers, saved_level
