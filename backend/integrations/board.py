"""show_on_board: Das Sprachmodell bringt selbst etwas auf die Anzeige (aus der Toolbar übernommen).

"Board" ist die Anzeige über dem Chat - extern der Anzeigebereich des Popups, intern das Board auf Mikus Bühne.
Das Werkzeug zeigt nichts direkt an, es gibt die Ansicht im ToolResult mit (ToolResult.view); der Assistent
hängt sie an seine Antwort. Zwei Formen:
  - html: eigenes HTML des Modells -> HtmlView. Bruchstücke bekommen den Rahmen von board_html.html.j2
          (Überschrift, Farben und Schrift wie die anderen Ansichten); ganze Dokumente bleiben, wie sie sind.
  - text / columns + rows: die Standardvorlage (default.html.j2) -> TemplateView.

Eingaben: Knöpfe, Links und Felder funktionieren - frontend/templates/board_input.js meldet Antippen und Eingaben
als Chat-Nachricht des Nutzers ("Auf dem Board angetippt: …"). Abschaltbar unter ⚙ → Begleiter.

Sicherheit: Das HTML kann aus fremden Quellen stammen (das Modell übernimmt z. B. Inhalt einer Webseite oder Mail).
Deshalb bekommt es eine Content-Security-Policy: kein Nachladen aus dem Netz (sonst könnte ein eingeschleustes
<img src="https://fremd/?daten…"> Inhalte nach außen tragen) und nur das eigene Skript mit zufälliger Nonce -
Skripte im HTML des Modells laufen nicht. Dazu die Sandbox des iframes (kein Zugriff aufs Popup).
"""
from __future__ import annotations

import html as html_lib
import re
import secrets
from pathlib import Path
from typing import Any

from backend import config
from backend.assistant.tools import ToolResult, ToolSpec
from backend.rendering import ViewRenderer
from backend.views import HtmlView, TemplateView

TOOL_NAME = "show_on_board"
MAX_HTML_CHARS = 200_000
MAX_ROWS = 200
_FULL_DOCUMENT = re.compile(r"^\s*(<!doctype|<html)", re.I)
_HEAD = re.compile(r"<head[^>]*>", re.I)
_HTML_TAG = re.compile(r"<html[^>]*>", re.I)
_BODY_END = re.compile(r"</body\s*>", re.I)


def csp(nonce: str) -> str:
    """Nichts aus dem Netz: nur eingebettete Styles, Bilder als data:-URL und das Skript mit dieser Nonce."""
    return (f"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; "
            f"script-src 'nonce-{nonce}'")


_SPEC = ToolSpec(
    TOOL_NAME,
    "Show something on the display (the board above the chat). Use it whenever content is easier to read than "
    "to hear: tables, lists, comparisons, step-by-step instructions, code, overviews. "
    "Either pass 'html' (the body content as HTML; inline CSS is fine, scripts and anything loaded from the "
    "internet such as remote images do not work), or pass 'text' and/or 'columns' with 'rows' for a simple "
    "page with a table. Afterwards tell the user in one short sentence what the board shows - do not repeat "
    "the content. "
    "The board is interactive: you may add <button>, links, <input>, <select>, <textarea> and checkboxes "
    "(give fields a name or a <label>). When the user taps a button or link you get a user message "
    "'Auf dem Board angetippt: ...' with the button text and all filled-in fields; pressing Enter in a field "
    "sends 'Auf dem Board eingegeben: ...'. Use this for choices, quizzes and small forms; then react and, "
    "if useful, call show_on_board again with the updated page.",
    {
        "type": "object",
        "properties": {
            "title": {"type": "string", "description": "Heading shown at the top of the board"},
            "html": {"type": "string", "description": "Body content as HTML, e.g. '<ul><li>...</li></ul>'"},
            "text": {"type": "string", "description": "Plain paragraph under the heading (instead of html)"},
            "columns": {"type": "array", "items": {"type": "string"}, "description": "Table header (with rows)"},
            "rows": {"type": "array", "items": {"type": "array", "items": {"type": "string"}},
                     "description": "Table rows, each a list of cells (instead of html)"},
        },
        "required": ["title"],
    },
)


class BoardTools:
    """Erfüllt ToolProvider (backend/assistant/tools.py)."""

    def __init__(self, template_dir: Path | None = None, shared_dir: Path | None = None):
        self._renderer = ViewRenderer(template_dir or config.TEMPLATE_DIR, shared_dir or config.FRONTEND_DIR)
        self._script = (Path(template_dir or config.TEMPLATE_DIR) / "board_input.js").read_text(encoding="utf-8")

    def list_tools(self) -> list[ToolSpec]:
        return [_SPEC]

    def call_tool(self, name: str, arguments: dict[str, Any]) -> ToolResult:
        if name != TOOL_NAME:
            return ToolResult(f"Unbekanntes Werkzeug: {name!r}", is_error=True)
        title = _text(arguments.get("title"))
        html = arguments.get("html")
        text = _text(arguments.get("text"))
        rows = _rows(arguments.get("rows"))
        if isinstance(html, str) and html.strip():
            if len(html) > MAX_HTML_CHARS:
                return ToolResult(f"html is too long ({len(html)} characters, at most {MAX_HTML_CHARS}).",
                                  is_error=True)
            view = HtmlView(self._document(title, html))
        elif text or rows:
            data: dict[str, Any] = {"title": title or "Board", "text": text, "rows": rows}
            columns = arguments.get("columns")
            if isinstance(columns, list) and columns:
                data["columns"] = [_text(column) for column in columns]
            view = TemplateView("default", data)
        else:
            return ToolResult("Nothing to show: pass 'html', or 'text', or 'columns' with 'rows'.", is_error=True)
        return ToolResult("The board now shows this. Tell the user in one short sentence what it shows.", view=view)

    def _document(self, title: str, html: str) -> str:
        """Bruchstück: in den Rahmen der Vorlage. Ganzes Dokument: Policy in den Kopf, eigenes Skript ans Ende."""
        nonce = secrets.token_urlsafe(16)
        if not _FULL_DOCUMENT.match(html):
            return self._renderer.render(TemplateView("board_html", {"title": title, "body": html,
                                                                      "csp": csp(nonce), "nonce": nonce}))
        meta = f'<meta http-equiv="Content-Security-Policy" content="{csp(nonce)}">'
        for pattern in (_HEAD, _HTML_TAG):
            match = pattern.search(html)
            if match:
                html = html[:match.end()] + meta + html[match.end():]
                break
        else:
            html = meta + html
        script = f'<script nonce="{nonce}">{self._script}</script>'
        match = None
        for match in _BODY_END.finditer(html):
            pass
        return html[:match.start()] + script + html[match.start():] if match else html + script


def _text(value: Any) -> str:
    return html_lib.unescape(str(value)).strip() if value is not None else ""


def _rows(value: Any) -> list[list[str]]:
    """Zeilen als Listen von Texten - kleine Modelle schicken auch mal Text statt Liste je Zeile."""
    if not isinstance(value, list):
        return []
    rows = []
    for row in value[:MAX_ROWS]:
        cells = row if isinstance(row, list) else list(row.values()) if isinstance(row, dict) else [row]
        rows.append(["" if cell is None else str(cell) for cell in cells])
    return rows
