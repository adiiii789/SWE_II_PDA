"""Webseite der Runde auf die Anzeige (aus der Toolbar: presenter._page_to_json).

Hat das Modell in einer Antwort Webseiten gelesen oder gesucht (AssistantReply.pages) und die Antwort keine
eigene Ansicht, zeigt die Anzeige die beste Seite, die sich einbetten lässt: gelesene vor gefundenen. Viele Seiten
verbieten das Einbetten (X-Frame-Options, CSP frame-ancestors) - die werden übersprungen. Alle Kandidaten werden
parallel geprüft, höchstens CHECK_BUDGET_S lang; die Adresse bekommt, wenn möglich, ein Sprungziel zu der Stelle,
an der die Antwort steht (mcp_servers/web.py: page_anchor).

Angezeigt wird die Seite in einer Sandbox ohne Skripte (frontend/miku/board/web.html bzw. die Vorlage web_page),
eigener leerer Ursprung, keine Pop-ups - der Viewer ist ein altes Chromium (Qt WebEngine 5.15).
"""
from __future__ import annotations

import importlib.util
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from functools import cache
from types import ModuleType

from backend import config
from backend.miku.actions import strip_actions

log = logging.getLogger(__name__)

CHECK_BUDGET_S = 6        # so lange insgesamt auf die Einbett-Prüfung warten
ANCHOR_BUDGET_S = 4       # so lange höchstens auf das Sprungziel warten - sonst bleibt die Seite oben


@cache
def _web() -> ModuleType:
    """mcp_servers/web.py - dieselbe Logik wie der MCP-Server (eigener Prozess), hier als Modul geladen."""
    path = config.ROOT_DIR / "mcp_servers" / "web.py"
    spec = importlib.util.spec_from_file_location("pda_web", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def best_page(urls: tuple[str, ...], answer: str = "") -> dict[str, str] | None:
    """{"url", "title"} der ersten einbettbaren Seite (in Reihenfolge) oder None."""
    if not urls:
        return None
    web = _web()
    pool = ThreadPoolExecutor(max_workers=len(urls), thread_name_prefix="embed-check")
    futures = [pool.submit(web.embeddable, url) for url in urls]
    deadline = time.monotonic() + CHECK_BUDGET_S
    try:
        for future in futures:
            try:
                checked = future.result(timeout=max(0.0, deadline - time.monotonic()))
            except FutureTimeout:
                continue
            except Exception:  # noqa: BLE001  # ein Extra - nie die Antwort scheitern lassen
                continue
            if checked is not None:
                return {"url": _with_anchor(pool, web, checked[0], answer), "title": checked[1]}
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    log.info("Keine der %d Seiten lässt sich einbetten", len(urls))
    return None


def _with_anchor(pool: ThreadPoolExecutor, web: ModuleType, url: str, answer: str) -> str:
    answer = strip_actions(answer or "")
    if not answer.strip():
        return url
    try:
        return pool.submit(web.page_anchor, url, answer).result(timeout=ANCHOR_BUDGET_S) or url
    except Exception:  # noqa: BLE001
        return url
