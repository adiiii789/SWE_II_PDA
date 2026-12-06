"""Einstiegspunkt von EVE."""
from __future__ import annotations

import ctypes
import logging
import sys

from backend.speech import load_before_qt

load_before_qt()   # muss vor PyQt5 passieren, siehe backend/speech.py

from PyQt5.QtCore import Qt  # noqa: E402
from PyQt5.QtWidgets import QApplication  # noqa: E402

from backend import config  # noqa: E402
from backend.desktop.application import Application  # noqa: E402

def configure_qt() -> None:
    """Einstellungen, die vor dem Erzeugen der QApplication gesetzt sein müssen."""
    QApplication.setAttribute(Qt.AA_EnableHighDpiScaling, True)
    QApplication.setAttribute(Qt.AA_UseHighDpiPixmaps, True)
    # Skalierung genau wie eingestellt (125 %, 150 % …) statt auf ganze Zahlen gerundet - sonst wird aus
    # 150 % ein Faktor 2 und ein 2K-Bildschirm wirkt für die Größenberechnung (backend/desktop/layout.py)
    # wie 1280 × 800.
    QApplication.setHighDpiScaleFactorRoundingPolicy(Qt.HighDpiScaleFactorRoundingPolicy.PassThrough)
    if sys.platform == "darwin":
        QApplication.setAttribute(Qt.AA_DontUseNativeMenuBar, True)
    if sys.platform == "win32":  # eigenes Taskleisten-Icon statt python.exe
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(config.APP_USER_MODEL_ID)


LOG_FORMAT = "%(levelname)s %(name)s: %(message)s"
LOG_MAX_BYTES = 2 * 1024 * 1024   # danach eine neue Datei, zwei alte bleiben


def configure_logging() -> None:
    """Protokoll in die Konsole - ohne Konsole (Start mit pythonw.exe, z. B. per Autostart) in eine Datei:
    <App-Datenordner>/logs/eve.log. Dorthin gehen dann auch print-Ausgaben (Plugins) und Absturzmeldungen."""
    if sys.stderr is not None and sys.stdout is not None:
        logging.basicConfig(level=logging.INFO, format=LOG_FORMAT)
        return
    from logging.handlers import RotatingFileHandler

    folder = config.APP_DATA_DIR / "logs"
    folder.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(folder / "eve.log", maxBytes=LOG_MAX_BYTES, backupCount=2, encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s " + LOG_FORMAT, handlers=[handler])
    stream = open(folder / "eve-ausgabe.log", "a", encoding="utf-8", buffering=1)   # noqa: SIM115  # bleibt offen
    sys.stdout = sys.stdout or stream
    sys.stderr = sys.stderr or stream


def main() -> int:
    configure_logging()
    configure_qt()
    qt_app = QApplication(sys.argv)
    qt_app.setApplicationName(config.APP_NAME)
    qt_app.setApplicationDisplayName(config.APP_NAME)
    if sys.platform == "darwin":
        from backend.desktop.macos import configure_application
        configure_application()
    application = Application(qt_app)  # noqa: F841  # Referenz halten, solange die App läuft
    return qt_app.exec_()


if __name__ == "__main__":
    sys.exit(main())
