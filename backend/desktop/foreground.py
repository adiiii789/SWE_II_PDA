"""Fenster unter macOS und Windows in den Vordergrund holen.

Windows gibt einem Programm nur dann den Fokus, wenn der Nutzer gerade mit ihm gearbeitet hat
(Foreground-Lock). Öffnet sich das Popup von selbst (proaktive Meldung), würde SetForegroundWindow
scheitern.

Ausweg: Den eigenen Thread kurz an den Eingabe-Thread des aktuellen Vordergrundfensters hängen
(AttachThreadInput). Dann gilt das Programm für Windows als beteiligt und darf den Fokus übernehmen.
"""
from __future__ import annotations

import ctypes
import logging
import os
import sys

log = logging.getLogger(__name__)


def _user32():
    from ctypes import wintypes
    user32 = ctypes.windll.user32
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user32.GetWindowThreadProcessId.restype = wintypes.DWORD
    user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
    user32.BringWindowToTop.argtypes = [wintypes.HWND]
    user32.SetForegroundWindow.argtypes = [wintypes.HWND]
    return user32


def bring_to_front(window_id: int) -> bool:
    """App unter macOS aktivieren oder das Fenster (HWND) unter Windows nach vorn holen."""
    if sys.platform == "darwin":
        from backend.desktop.macos import activate_application
        return activate_application()
    if sys.platform != "win32":
        return False
    user32 = _user32()
    foreground = user32.GetForegroundWindow()
    if foreground == window_id:
        return True
    own_thread = ctypes.windll.kernel32.GetCurrentThreadId()
    other_thread = user32.GetWindowThreadProcessId(foreground, None) if foreground else 0
    attached = bool(other_thread) and other_thread != own_thread \
        and bool(user32.AttachThreadInput(own_thread, other_thread, True))
    try:
        user32.BringWindowToTop(window_id)
        brought = bool(user32.SetForegroundWindow(window_id))
    finally:
        if attached:
            user32.AttachThreadInput(own_thread, other_thread, False)
    if not brought:
        log.warning("Windows hat das Fenster nicht in den Vordergrund gelassen")
    return brought


# --- Vollbild-Apps (Spiele) ---------------------------------------------------------------------------
_SHELL_CLASSES = {"Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"}   # Desktop und Taskleiste
_MONITOR_DEFAULTTONEAREST = 2
_HWND_TOPMOST, _HWND_NOTOPMOST = -1, -2
_SWP_NOSIZE, _SWP_NOMOVE, _SWP_NOACTIVATE = 0x1, 0x2, 0x10
_GWL_STYLE, _WS_MAXIMIZE, _WS_CAPTION = -16, 0x01000000, 0x00C00000


def fullscreen_screen_name() -> str | None:
    """Gerätename des Bildschirms (wie QScreen.name(), z. B. "\\\\.\\DISPLAY1"), den gerade das Vordergrundfenster
    einer anderen App ganz bedeckt - ein Spiel oder Video im Vollbild. None, wenn keins (oder nicht Windows).
    Ein Popup, das sich dort von selbst öffnet, läge darunter (backend/desktop/popup_window.py)."""
    if sys.platform != "win32":
        return None
    from ctypes import wintypes

    class MonitorInfo(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT),
                    ("dwFlags", wintypes.DWORD), ("szDevice", wintypes.WCHAR * 32)]

    user32 = _user32()
    user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
    user32.MonitorFromWindow.restype = wintypes.HMONITOR
    user32.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, ctypes.POINTER(MonitorInfo)]
    user32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.GetWindowLongW.restype = ctypes.c_long
    window = user32.GetForegroundWindow()
    if not window:
        return None
    process = wintypes.DWORD()
    user32.GetWindowThreadProcessId(window, ctypes.byref(process))
    if process.value == os.getpid():
        return None   # eigenes Fenster
    class_name = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(window, class_name, 256)
    if class_name.value in _SHELL_CLASSES:
        return None
    style = user32.GetWindowLongW(window, _GWL_STYLE)
    if style & _WS_MAXIMIZE and style & _WS_CAPTION == _WS_CAPTION:
        return None   # normales maximiertes Fenster (bei ausgeblendeter Taskleiste bedeckt es auch alles)
    rect = wintypes.RECT()
    info = MonitorInfo()
    info.cbSize = ctypes.sizeof(MonitorInfo)
    monitor = user32.MonitorFromWindow(window, _MONITOR_DEFAULTTONEAREST)
    if not user32.GetWindowRect(window, ctypes.byref(rect)) or not monitor \
            or not user32.GetMonitorInfoW(monitor, ctypes.byref(info)):
        return None
    screen = info.rcMonitor
    covers = (rect.left <= screen.left and rect.top <= screen.top
              and rect.right >= screen.right and rect.bottom >= screen.bottom)
    return info.szDevice if covers else None


def set_topmost(window_id: int, topmost: bool) -> bool:
    """Fenster (HWND) über alle anderen legen bzw. wieder normal einreihen - ohne es zu aktivieren."""
    if sys.platform != "win32":
        return False
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    user32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                    ctypes.c_int, wintypes.UINT]
    after = _HWND_TOPMOST if topmost else _HWND_NOTOPMOST
    return bool(user32.SetWindowPos(window_id, after, 0, 0, 0, 0, _SWP_NOMOVE | _SWP_NOSIZE | _SWP_NOACTIVATE))
