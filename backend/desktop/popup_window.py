"""Rahmenloses Fenster am Menüleisten- oder Taskleistensymbol."""
from __future__ import annotations

from collections.abc import Callable
import sys

from PyQt5.QtCore import QEvent, QEasingCurve, QPoint, QPropertyAnimation, QRect, Qt, QTimer, pyqtSignal
from PyQt5.QtGui import QCursor, QGuiApplication
from PyQt5.QtWidgets import QApplication, QVBoxLayout, QWidget

from backend import config
from backend.desktop.foreground import bring_to_front, fullscreen_screen_name, set_topmost
from backend.desktop.layout import popup_size, ui_scale


def screen_beside_fullscreen(busy: str, anchor_screen, screens) -> object | None:
    """Bildschirm für ein Popup, das sich von selbst öffnet, während eine App im Vollbild läuft (busy: Gerätename
    ihres Bildschirms): der des Symbols, wenn das Spiel woanders läuft, sonst ein anderer - None, wenn es keinen gibt."""
    if anchor_screen is not None and anchor_screen.name() != busy:
        return anchor_screen
    return next((screen for screen in screens if screen.name() != busy), None)


def popup_geometry(anchor: QPoint, available: QRect, width: int, height: int, from_top: bool) -> QRect:
    """In logischen Bildschirmkoordinaten positionieren; auch kleine und weitere Monitore beachten."""
    width, height = min(width, available.width()), min(height, available.height())
    left = anchor.x() - (width // 2 if from_top else width)
    top = max(anchor.y(), available.top()) if from_top else anchor.y() - height
    left = max(available.left(), min(left, available.right() - width + 1))
    top = max(available.top(), min(top, available.bottom() - height + 1))
    return QRect(left, top, width, height)


class PopupWindow(QWidget):
    # Darf aus jedem Thread gesendet werden (z. B. Bridge-Aufruf) - Qt führt set_enlarged im Haupt-Thread aus.
    enlarge_requested = pyqtSignal(bool)
    # Ebenso aus jedem Thread: Popup von selbst öffnen (proaktive Meldung), wie bei einem Klick
    # aufs Tray-Icon - an dem Punkt, den anchor() liefert (Application: Mitte des Tray-Icons).
    show_requested = pyqtSignal()
    opened = pyqtSignal()   # sichtbar geworden (z. B. Stimme wieder laden)
    outside_click_detected = pyqtSignal()
    # Aus jedem Thread: Mikus Bühne im Popup an/aus (Darstellung "intern", api.set_character_mode)
    stage_requested = pyqtSignal(bool)

    def __init__(self, content: QWidget):
        super().__init__()
        self._enlarged = False
        self._stage = False
        self._topmost = False   # über einer Vollbild-App geöffnet (unobtrusive)
        self._last_anchor: QPoint | None = None
        self._outside_click_monitor = None
        self.anchor: Callable[[], QPoint] = lambda: (self._screen().availableGeometry().topRight()
                                                    if sys.platform == "darwin"
                                                    else self._screen().availableGeometry().bottomRight())
        self.tray_geometry: Callable[[], QRect] = QRect
        # Fläche, deren Klicks das Popup nicht schließen (3D-Begleiter daneben, companion_window.py)
        self.companion_geometry: Callable[[], QRect] = QRect
        # Platz (links, rechts) in Pixeln, den das Popup am Bildschirmrand frei lässt - z. B. für den
        # Begleiter rechts neben dem Popup, obwohl das Popup selbst ganz rechts am Tray sitzt
        self.side_reserve: Callable[[], tuple[int, int]] = lambda: (0, 0)
        self.enlarge_requested.connect(self.set_enlarged)
        self.stage_requested.connect(self.set_stage)
        self.show_requested.connect(self._on_show_requested)
        self.outside_click_detected.connect(self._hide_after_outside_click)
        # Qt.Popup fängt Klicks aufs Tray-Icon selbst ab und verliert unter Cocoa den Fokus.
        # Ohne System-Schatten: der ist unter Windows immer rechteckig und passt nicht zu runden Ecken.
        self.setWindowFlags(Qt.Tool | Qt.FramelessWindowHint | Qt.NoDropShadowWindowHint)
        if sys.platform == "darwin":
            self.setAttribute(Qt.WA_MacAlwaysShowToolWindow, True)
            QApplication.instance().installEventFilter(self)
        # Durchsichtiges Fenster: Die Seite zeichnet ihre Form selbst (Ecken je nach Design, siehe
        # --window-radius in frontend/theme.css) - geglättet und in beliebiger Größe, was Windows
        # selbst nicht kann (höchstens ca. 8 px). Die Web-Ansicht braucht dafür einen durchsichtigen
        # Seitenhintergrund (config.POPUP_BACKGROUND).
        self.setAttribute(Qt.WA_TranslucentBackground, True)

        self.content = content
        layout = QVBoxLayout(self)
        margin = config.POPUP_MARGIN_PX
        layout.setContentsMargins(margin, margin, margin, margin)
        layout.addWidget(content)

        # Bühne (intern): Der Blick der Figur folgt dem Mauszeiger auch außerhalb des Popups - die Seite bekommt
        # ihn regelmäßig (frontend/character.js: Character.pointer), wie im Plugin der Toolbar.
        self._pointer = QPoint(-99999, -99999)
        self._pointer_timer = QTimer(self)
        self._pointer_timer.setInterval(config.STAGE_POINTER_MS)
        self._pointer_timer.timeout.connect(self._send_pointer)

        self._animation = QPropertyAnimation(self, b"geometry")
        self._animation.setDuration(config.POPUP_ANIMATION_MS)
        self._animation.setEasingCurve(QEasingCurve.OutCubic)

    def show_at_cursor(self) -> None:
        """Popup so öffnen, dass seine untere rechte Ecke am Mauszeiger liegt."""
        self.show_at(QCursor.pos())

    def toggle_at_anchor(self) -> None:
        if self.isVisible():
            self.hide()
        else:
            self.show_at(self.anchor(), take_focus=sys.platform == "darwin")

    def show_at(self, corner: QPoint, take_focus: bool = False) -> None:
        """Popup am Symbol einfahren lassen: macOS darunter, Windows darüber.

        take_focus: Fokus anfordern, auch wenn die App bisher im Hintergrund war.
        """
        self._show_with_corner(corner)
        # Ganz oben, solange es offen ist - sonst läge es z. B. unter einem Spiel im Vollbild, das sich selbst
        # über alles legt. Schadet nicht: Das Popup schließt sich ohnehin, sobald man woanders hinklickt.
        self._topmost = set_topmost(int(self.winId()), True)
        if take_focus:
            bring_to_front(int(self.winId()))
        self.raise_()
        self.activateWindow()
        if sys.platform == "darwin" and self._outside_click_monitor is None:
            from backend.desktop.macos import OutsideClickMonitor
            self._outside_click_monitor = OutsideClickMonitor(self.outside_click_detected.emit)

    def _on_show_requested(self) -> None:
        if self.isVisible():   # ist es schon offen, steht die Meldung ohnehin im Chat
            return
        busy = fullscreen_screen_name()
        if busy is None:
            self.show_at(self.anchor(), take_focus=True)
            return
        # Ein Spiel o. Ä. im Vollbild: Das Popup läge darunter, und ihm den Fokus zu nehmen, kann es minimieren.
        # Also ganz oben und ohne Fokus - auf dem Bildschirm des Symbols oder, wenn das Spiel dort läuft, auf
        # einem anderen (Ecke unten rechts bzw. oben rechts unter macOS).
        anchor = self.anchor()
        target = screen_beside_fullscreen(busy, QGuiApplication.screenAt(anchor), QGuiApplication.screens())
        if target is not None and target is not QGuiApplication.screenAt(anchor):
            area = target.availableGeometry()
            anchor = area.topRight() if sys.platform == "darwin" else area.bottomRight()
        self.show_unobtrusive(anchor)

    def show_unobtrusive(self, corner: QPoint) -> None:
        """Ganz oben einfahren, ohne den Fokus zu nehmen (über einer Vollbild-App)."""
        self.setAttribute(Qt.WA_ShowWithoutActivating, True)
        try:
            self._show_with_corner(corner)
        finally:
            self.setAttribute(Qt.WA_ShowWithoutActivating, False)
        self.raise_()
        self._topmost = set_topmost(int(self.winId()), True)

    def _clear_topmost(self) -> None:
        if self._topmost:
            set_topmost(int(self.winId()), False)
            self._topmost = False

    def _show_with_corner(self, corner: QPoint) -> None:
        self._last_anchor = QPoint(corner)
        self._animation.stop()
        width, height = self._fit_to_screen()
        end = popup_geometry(corner, self._available(), width, height, sys.platform == "darwin")
        self.setFixedSize(end.size())
        start = (end.translated(0, -min(24, config.POPUP_SLIDE_IN_OFFSET_PX)) if sys.platform == "darwin"
                 else end.translated(width, height + config.POPUP_SLIDE_IN_OFFSET_PX))
        self.setGeometry(start)
        self._animation.setStartValue(start)
        self._animation.setEndValue(end)
        self._animation.start()
        self.show()

    @property
    def enlarged(self) -> bool:
        return self._enlarged

    def set_enlarged(self, enlarged: bool) -> None:
        """Größe umschalten und die zum Symbol gerichtete Fensterkante beibehalten."""
        self._enlarged = enlarged
        if not self.isVisible():
            return   # gilt beim nächsten show_at_cursor
        from_top = sys.platform == "darwin"
        self._place((self._last_anchor or self.anchor()) if from_top
                    else self.geometry().bottomRight() + QPoint(1, 1))

    @property
    def stage(self) -> bool:
        return self._stage

    def set_stage(self, stage: bool) -> None:
        """Bühne im Popup an/aus: andere Größe (breiter), Mauszeiger für den Blick der Figur."""
        stage = bool(stage)
        if stage == self._stage:
            return
        self._stage = stage
        self._update_pointer_timer()
        if self.isVisible():
            self.set_enlarged(self._enlarged)

    def _update_pointer_timer(self) -> None:
        if self._stage and self.isVisible():
            self._pointer_timer.start()
        else:
            self._pointer_timer.stop()

    def _send_pointer(self) -> None:
        page = getattr(self.content, "page", None)
        if page is None:
            return
        position = self.content.mapFromGlobal(QCursor.pos())
        if position == self._pointer:
            return
        self._pointer = position
        zoom = self.content.zoomFactor() if hasattr(self.content, "zoomFactor") else 1.0
        page().runJavaScript(f"window.Character && Character.pointer({position.x() / zoom:.1f}, "
                             f"{position.y() / zoom:.1f});")

    def showEvent(self, event) -> None:  # noqa: N802
        super().showEvent(event)
        self._update_pointer_timer()
        if not event.spontaneous():
            self.opened.emit()

    def adapt_to_screens(self) -> None:
        """Bildschirme haben sich geändert (backend/desktop/screens.py), z. B. Beamer angesteckt und
        dupliziert: Maßstab, Größe und Lage neu berechnen - am Symbol, das jetzt woanders liegen kann.
        Der alte Ankerpunkt gilt nicht mehr, er liegt evtl. auf einem abgesteckten Bildschirm."""
        self._last_anchor = None
        if not self.isVisible():
            self._fit_to_screen()   # Seite schon im neuen Maßstab, falls sie gleich aufgeht
            return
        corner = self.anchor()
        self._last_anchor = QPoint(corner)
        self._place(corner)

    def _place(self, corner: QPoint) -> None:
        """Ohne Animation an die Ecke setzen (Symbol oder bisherige Kante)."""
        self._animation.stop()
        width, height = self._fit_to_screen()
        rect = popup_geometry(corner, self._available(), width, height, sys.platform == "darwin")
        self.setFixedSize(rect.size())
        self.setGeometry(rect)

    def _fit_to_screen(self) -> tuple[int, int]:
        """Maßstab an die Seite geben und die Fenstergröße dazu liefern (backend/desktop/layout.py)."""
        available = self._screen().availableGeometry()
        scale = ui_scale(available.width(), available.height())
        set_scale = getattr(self.content, "set_ui_scale", None)   # Web-Ansicht; in Tests ein QLabel
        if set_scale is not None:
            set_scale(scale)
        return popup_size(available.width(), available.height(), scale, self._enlarged, self._stage)

    def _available(self) -> QRect:
        left, right = self.side_reserve()
        return self._screen().availableGeometry().adjusted(left, 0, -right, 0)

    def relayout(self) -> None:
        """Lage neu berechnen, z. B. wenn der Begleiter die Seite wechselt."""
        if self.isVisible():
            self.set_enlarged(self._enlarged)

    def _screen(self):
        return QGuiApplication.screenAt(self._last_anchor or QCursor.pos()) or QGuiApplication.primaryScreen()

    def hideEvent(self, event) -> None:  # noqa: N802
        self._animation.stop()
        self._clear_topmost()
        self._pointer_timer.stop()
        if self._outside_click_monitor is not None:
            self._outside_click_monitor.close()
            self._outside_click_monitor = None
        super().hideEvent(event)

    def eventFilter(self, watched, event) -> bool:  # noqa: N802
        if self.isVisible() and event.type() == QEvent.MouseButtonPress:
            if QApplication.activePopupWidget() is not None:
                return super().eventFilter(watched, event)
            pos = event.globalPos()
            if not (self.geometry().contains(pos) or self.tray_geometry().contains(pos)
                    or self.companion_geometry().contains(pos)):
                self.hide()
        return super().eventFilter(watched, event)

    def changeEvent(self, event) -> None:  # noqa: N802
        if sys.platform != "darwin" and event.type() == QEvent.ActivationChange:
            QTimer.singleShot(0, self._hide_if_inactive)
        super().changeEvent(event)

    def _hide_if_inactive(self) -> None:
        active = QApplication.activeWindow()
        if QApplication.activePopupWidget() is not None or (active is not None and self.isAncestorOf(active)):
            return
        if self.isVisible() and not self.isActiveWindow():
            self._hide_after_outside_click()

    def _hide_after_outside_click(self) -> None:
        # Den Klick auf das Symbol verarbeitet ausschließlich das Tray-Signal; der Begleiter gehört dazu.
        pos = QCursor.pos()
        if not (self.tray_geometry().contains(pos) or self.companion_geometry().contains(pos)):
            self.hide()

    def release_desktop_resources(self) -> None:
        app = QApplication.instance()
        if app is not None:
            app.removeEventFilter(self)
        if self._outside_click_monitor is not None:
            self._outside_click_monitor.close()
            self._outside_click_monitor = None

    def closeEvent(self, event) -> None:  # noqa: N802 (Qt-API)
        # Nur verstecken: Inhalt und Zustand der Seite bleiben erhalten.
        event.ignore()
        self.hide()
