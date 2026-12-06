"""Qt-Plugins der Toolbar live auf der Anzeige (aus der Toolbar: "3D Assistent.py" _BoardStream/_BoardHost).

Das echte Plugin-Fenster (PluginWidget) liegt verdeckt unter der Web-Ansicht des Popups: Bei durchsichtigem
Seitenhintergrund (config.POPUP_BACKGROUND) zeichnet Qt WebEngine seine Fläche immer obenauf. Die Anzeige
(extern: Ansicht des Popups, intern: Board der Bühne) zeigt frontend/miku/board/plugin.html - die Seite holt
laufend Bilder des Fensters (GET /board/frame) und schickt Maus und Rad zurück (POST /board/input). Ein Klick gibt
dem Plugin den Fokus, danach tippt man direkt hinein. Die Fenster bleiben am Leben, auch wenn sie nicht zu sehen
sind (ein Timer läuft weiter).

Alles, was Plugins anfasst, läuft im Qt-Hauptthread: Aufrufe aus dem Assistenten (Bridge-Thread) gehen über
run_in_main() hinüber und warten auf das Ergebnis.
"""
from __future__ import annotations

import concurrent.futures
import importlib.util
import logging
import os
import secrets
import sys
import threading
import time
from collections.abc import Callable
from types import ModuleType
from typing import Any

from PyQt5 import sip
from PyQt5.QtCore import QBuffer, QIODevice, QObject, QPoint, QPointF, QRect, Qt, QTimer, pyqtSignal
from PyQt5.QtGui import QImage, QMouseEvent, QPainter, QRegion, QWheelEvent
from PyQt5.QtQuickWidgets import QQuickWidget
from PyQt5.QtWebEngineWidgets import QWebEngineView
from PyQt5.QtWidgets import QApplication, QStackedWidget, QVBoxLayout, QWidget

from backend.plugins.catalog import plugin_name

log = logging.getLogger(__name__)

FPS = 10                     # Bilder pro Sekunde des Plugins auf der Anzeige
JPEG_QUALITY = 85
FRAME_WAIT_S = 1.0           # GET /board/frame wartet so lange auf ein neues Bild
IDLE_S = 2.5                 # so lange ohne Abfrage der Seite -> Plugin nicht mehr zu sehen, keine Bilder
CALL_TIMEOUT_S = 60
DEFAULT_SIZE = (900, 600)    # bis die Seite ihre Größe meldet


class Stream(QObject):
    """Bilder des Plugins auf der Anzeige und Eingaben zurück. HTTP-Threads lesen (wait_frame) und schicken
    Eingaben über das Signal in den Hauptthread."""
    input = pyqtSignal(dict)
    wanted = pyqtSignal()

    def __init__(self) -> None:
        super().__init__()
        self.id = secrets.token_urlsafe(12)
        self.cond = threading.Condition()
        self.frame = b""
        self.seq = 0
        self.last_request = 0.0

    def publish(self, frame: bytes) -> None:
        with self.cond:
            if frame == self.frame:
                return
            self.frame, self.seq = frame, self.seq + 1
            self.cond.notify_all()

    def wait_frame(self, after: int, timeout: float) -> tuple[int, bytes]:
        idle = time.monotonic() - self.last_request > IDLE_S
        self.last_request = time.monotonic()
        if idle:
            self.wanted.emit()   # Seite zeigt das Plugin (wieder) - Fenster platzieren, Bilder aufnehmen
        with self.cond:
            self.cond.wait_for(lambda: self.seq != after, timeout)
            return self.seq, self.frame

    def active(self) -> bool:
        return time.monotonic() - self.last_request < IDLE_S


class _HostWidget(QWidget):
    """Hält die Plugin-Fenster - verdeckt unter der Web-Ansicht, für Mausklicks durchlässig."""

    def __init__(self, parent: QWidget):
        super().__init__(parent)
        self.setAttribute(Qt.WA_TransparentForMouseEvents, True)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        self.stack = QStackedWidget(self)
        layout.addWidget(self.stack)
        self.hide()


class _NotReady(Exception):
    """Eine sichtbare Webansicht des Plugins hat noch keine fertige Zeichenfläche."""


def capture_widget(widget: QWidget) -> QImage:
    """Bild eines Plugin-Widgets. render() darf nie an ein Widget mit Webansicht darin (stürzt ab): Teilbäume ohne
    Webansicht über render(), Webansichten aus ihrer Zeichenfläche (QQuickWidget.grabFramebuffer)."""
    frames = {}
    for view in widget.findChildren(QWebEngineView):
        if not view.isVisible():
            continue
        proxy = view.focusProxy()
        quick = sip.cast(proxy, QQuickWidget) if proxy is not None else None
        window = quick.quickWindow() if quick is not None else None
        if window is None or not window.isSceneGraphInitialized():
            raise _NotReady(view)
        frames[view] = quick.grabFramebuffer()
    first = next(iter(frames.values()), None)
    fill = (first.pixelColor(2, 2) if first is not None and first.width() > 2 and first.height() > 2
            else widget.palette().color(widget.backgroundRole()))
    ratio = widget.devicePixelRatioF()
    image = QImage(round(widget.width() * ratio), round(widget.height() * ratio), QImage.Format_RGB32)
    image.setDevicePixelRatio(ratio)
    image.fill(fill)
    painter = QPainter(image)
    try:
        _paint_widget(widget, widget, painter, frames, fill)
    finally:
        painter.end()
    return image


def _paint_widget(root: QWidget, widget: QWidget, painter: QPainter, frames: dict, fill: Any) -> None:
    offset = widget.mapTo(root, QPoint(0, 0)) if widget is not root else QPoint(0, 0)
    if isinstance(widget, QWebEngineView):
        if widget in frames:
            painter.drawImage(QRect(offset, widget.size()), frames[widget])
        return
    if not widget.findChildren(QWebEngineView):
        widget.render(painter, offset, QRegion(), QWidget.DrawWindowBackground | QWidget.DrawChildren)
        return
    painter.fillRect(QRect(offset, widget.size()), fill)
    for child in widget.findChildren(QWidget, options=Qt.FindDirectChildrenOnly):
        if child.isVisible() and not child.isWindow():
            _paint_widget(root, child, painter, frames, fill)


_BUTTONS = {0: Qt.LeftButton, 1: Qt.MiddleButton, 2: Qt.RightButton}   # JS MouseEvent.button -> Qt
_EVENT_TYPES = {"down": QMouseEvent.MouseButtonPress, "up": QMouseEvent.MouseButtonRelease,
                "move": QMouseEvent.MouseMove, "dbl": QMouseEvent.MouseButtonDblClick}


def _buttons(mask: Any) -> Any:
    buttons = Qt.NoButton
    for bit, button in ((1, Qt.LeftButton), (2, Qt.RightButton), (4, Qt.MiddleButton)):
        if int(mask or 0) & bit:
            buttons |= button
    return buttons


def _modifiers(event: dict) -> Any:
    mods = Qt.NoModifier
    for key, mod in (("shift", Qt.ShiftModifier), ("ctrl", Qt.ControlModifier), ("alt", Qt.AltModifier)):
        if event.get(key):
            mods |= mod
    return mods


class _Job:
    def __init__(self, action: Callable[[], Any]):
        self.action = action
        self.done = threading.Event()
        self.result: Any = None
        self.error: BaseException | None = None


class PluginHost(QObject):
    """Plugin-Module und -Fenster der laufenden App. parent: Web-Ansicht des Popups (Plugins liegen darunter)."""

    _job_requested = pyqtSignal(object)
    shown = pyqtSignal(str)   # Pfad des Plugins, das jetzt auf der Anzeige liegt

    def __init__(self, parent_view: QWidget, zoom: Callable[[], float] = lambda: 1.0):
        super().__init__(parent_view)
        self.parent_view = parent_view
        self.zoom = zoom
        self.widgets: dict[str, QWidget] = {}
        self._modules: dict[str, tuple[float, ModuleType]] = {}
        self.current: str | None = None
        self.size: tuple[float, float] | None = None   # Bildfläche in plugin.html (CSS-Pixel)
        self._grab: QWidget | None = None              # Ziel der gedrückten Maustaste
        self.host = _HostWidget(parent_view)
        self.stream = Stream()
        self.stream.input.connect(self._on_input)
        self.stream.wanted.connect(self._place)
        self._job_requested.connect(self._run_job, Qt.QueuedConnection)
        self._capture_timer = QTimer(self)
        self._capture_timer.setInterval(1000 // FPS)
        self._capture_timer.timeout.connect(self._capture)
        self._idle_timer = QTimer(self)
        self._idle_timer.setInterval(500)
        self._idle_timer.timeout.connect(self._check_idle)
        self._closing = False
        app = QApplication.instance()
        if app is not None:
            app.aboutToQuit.connect(self.close_all)

    # --- im Hauptthread ausführen -----------------------------------------------------------
    def run_in_main(self, action: Callable[[], Any], timeout: float = CALL_TIMEOUT_S) -> Any:
        """action im Qt-Hauptthread ausführen und das Ergebnis liefern (aus jedem Thread). Gibt action ein
        concurrent.futures.Future zurück (z. B. runJavaScript), wird auf dessen Ergebnis gewartet."""
        if threading.current_thread() is threading.main_thread():
            result = action()
        else:
            job = _Job(action)
            self._job_requested.emit(job)
            if not job.done.wait(timeout):
                raise TimeoutError(f"keine Antwort nach {timeout:.0f} s")
            if job.error is not None:
                raise job.error
            result = job.result
        if isinstance(result, concurrent.futures.Future):
            if threading.current_thread() is threading.main_thread():
                raise RuntimeError("Future im Hauptthread - bitte aus einem Hintergrund-Thread aufrufen")
            result = result.result(timeout)
        return result

    def _run_job(self, job: _Job) -> None:
        try:
            job.result = job.action()
        except BaseException as error:  # noqa: BLE001  # Plugin-Code kann alles werfen
            job.error = error
        finally:
            job.done.set()

    # --- Module und Fenster (Hauptthread) ------------------------------------------------------
    def module(self, path: str) -> ModuleType:
        """Plugin-Datei als Modul - einmal je Dateiänderung (Werkzeuge ohne Fenster behalten ihren Zustand)."""
        path = os.path.abspath(path)
        mtime = os.path.getmtime(path)
        cached = self._modules.get(path)
        if cached and cached[0] == mtime:
            return cached[1]
        spec = importlib.util.spec_from_file_location(f"pda_plugin_{abs(hash(path))}", path)
        if spec is None or spec.loader is None:
            raise ImportError(f"Kein Python-Modul: {path}")
        module = importlib.util.module_from_spec(spec)
        folder = os.path.dirname(path)
        added = folder not in sys.path
        if added:
            sys.path.insert(0, folder)   # Plugins laden Hilfsdateien aus ihrem Ordner
        try:
            spec.loader.exec_module(module)
        finally:
            if added:
                sys.path.remove(folder)
        self._modules[path] = (mtime, module)
        return module

    def widget(self, path: str, create: bool = True) -> QWidget | None:
        """Offenes Fenster des Plugins - bei Bedarf neu (PluginWidget(mode="Window"))."""
        path = os.path.abspath(path)
        widget = self.widgets.get(path)
        if widget is not None and not sip.isdeleted(widget):
            return widget
        if not create:
            return None
        widget_class = getattr(self.module(path), "PluginWidget", None)
        if not isinstance(widget_class, type):
            raise RuntimeError(f"{plugin_name(path)} hat kein Fenster (PluginWidget)")
        try:
            widget = widget_class(mode="Window")
        except TypeError:   # PluginWidget ohne mode-Parameter
            widget = widget_class()
        widget.setWindowFlags(Qt.Widget)   # QMainWindow als eingebettetes Widget
        self.host.stack.addWidget(widget)
        self.widgets[path] = widget
        return widget

    def show(self, path: str) -> str:
        """Plugin auf die Anzeige legen (Fenster bei Bedarf neu). Gibt den Titel zurück."""
        path = os.path.abspath(path)
        widget = self.widget(path)
        self.host.stack.setCurrentWidget(widget)
        self.current = path
        self._grab = None
        self.shown.emit(path)
        self._place()
        return plugin_name(path)

    def hide_plugin(self) -> None:
        """✕ in plugin.html: von der Anzeige nehmen - das Plugin läuft weiter."""
        self.current = None
        self.host.hide()
        self._capture_timer.stop()
        self._idle_timer.stop()

    def _place(self) -> None:
        """Host verdeckt unter die Web-Ansicht legen, so groß wie die Bildfläche in plugin.html."""
        if self._closing or self.current is None:
            return
        zoom = self.zoom() or 1.0
        width, height = self.size or DEFAULT_SIZE
        width, height = max(80, round(width * zoom)), max(60, round(height * zoom))
        parent = self.parent_view
        left = max(0, (parent.width() - width) // 2)
        top = max(0, (parent.height() - height) // 2)
        self.host.setGeometry(left, top, width, height)
        self.host.show()
        self.host.lower()
        if not self._capture_timer.isActive():
            self._capture_timer.start()
        if not self._idle_timer.isActive():
            self._idle_timer.start()

    def _check_idle(self) -> None:
        if not self.stream.active():   # Anzeige zeigt etwas anderes oder Popup zu
            self.host.hide()
            self._capture_timer.stop()
            self._idle_timer.stop()

    def _capture(self) -> None:
        widget = self.host.stack.currentWidget()
        if widget is None or not self.host.isVisible():
            return
        try:
            image = capture_widget(widget)
        except _NotReady:
            return   # gleich noch einmal
        buffer = QBuffer()
        buffer.open(QIODevice.WriteOnly)
        image.save(buffer, "JPG", JPEG_QUALITY)
        self.stream.publish(bytes(buffer.data()))

    # --- Eingaben aus plugin.html (Hauptthread) -------------------------------------------------
    def _on_input(self, event: dict) -> None:
        kind = event.get("type")
        if kind == "close":
            self.hide_plugin()
        elif kind == "size":
            try:
                self.size = (max(1.0, float(event["w"])), max(1.0, float(event["h"])))
            except (KeyError, TypeError, ValueError):
                return
            self._place()
        elif kind in ("down", "up", "move", "dbl", "wheel"):
            try:
                self._mouse(kind, event)
            except (KeyError, TypeError, ValueError) as error:
                log.warning("Plugin-Eingabe %s verworfen: %s", event, error)

    def _mouse(self, kind: str, event: dict) -> None:
        widget = self.host.stack.currentWidget()
        if widget is None or not self.current:
            return
        pos = QPoint(int(float(event["x"]) * widget.width()), int(float(event["y"]) * widget.height()))
        target = self._target(widget, pos) if kind in ("down", "dbl") or self._grab is None else self._grab
        local = target.mapFrom(widget, pos)
        position, global_pos = QPointF(local), QPointF(target.mapToGlobal(local))
        buttons, mods = _buttons(event.get("buttons")), _modifiers(event)
        if kind == "wheel":
            angle = QPoint(int(-float(event.get("dx", 0)) * 1.2), int(-float(event.get("dy", 0)) * 1.2))
            QApplication.sendEvent(target, QWheelEvent(position, global_pos, QPoint(), angle, buttons, mods,
                                                       Qt.NoScrollPhase, False))
            return
        button = Qt.NoButton if kind == "move" else _BUTTONS.get(int(event.get("button", 0)), Qt.LeftButton)
        if kind == "down":
            self._grab = target
            target.setFocus(Qt.MouseFocusReason)   # danach tippt man direkt ins Plugin
        QApplication.sendEvent(target, QMouseEvent(_EVENT_TYPES[kind], position, position, global_pos,
                                                   button, buttons, mods))
        if kind == "up":
            self._grab = None

    @staticmethod
    def _target(widget: QWidget, pos: QPoint) -> QWidget:
        child = widget.childAt(pos) or widget
        node = child
        while node is not None and node is not widget:
            if isinstance(node, QWebEngineView):
                return node.focusProxy() or node
            node = node.parentWidget()
        return child

    def close_all(self) -> None:
        """Beim Beenden: Plugin-Fenster jetzt schließen (sonst räumt Python sie erst nach Qt WebEngine weg)."""
        self._closing = True
        self._capture_timer.stop()
        self._idle_timer.stop()
        for widget in self.widgets.values():
            if not sip.isdeleted(widget):
                widget.close()
                sip.delete(widget)
        self.widgets.clear()
