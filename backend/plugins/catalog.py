"""Plugins der MultifunctionalToolbar finden und ihre Werkzeuge lesen (aus der Toolbar: plugin_tools.py).

Gelesen wird per AST - die Dateien werden dafür nicht ausgeführt; neue Plugins tauchen ohne Neustart auf.
Ein Plugin bietet dem Assistenten Werkzeuge an, indem es oben in seiner Datei ASSISTANT_TOOLS anlegt::

    ASSISTANT_TOOLS = {
        "timer_start": {
            "description": "Starts a countdown timer.",          # fürs Sprachmodell, am besten Englisch
            "parameters": {"minutes": {"type": "number", "description": "Duration in minutes"}},
            "required": ["minutes"],                             # optional
            "window": True,     # optional: assistant_call läuft am offenen Fenster (PluginWidget), nicht am Modul
            "board": False,     # optional: Plugin nach dem Aufruf nicht auf der Anzeige zeigen
        },
    }

Ordner und Dateien mit "_" am Anfang zählen nicht (wie im Explorer der Toolbar).
"""
from __future__ import annotations

import ast
import logging
import os
import re
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class PluginTool:
    name: str                       # Name fürs Modell (bei Doppelungen mit Plugin-Präfix)
    tool: str                       # Name im Plugin (geht an assistant_call)
    plugin_path: str
    plugin_name: str
    description: str
    input_schema: dict = field(default_factory=dict)
    window: bool = False
    board: bool = True


def plugin_files(root: Path, extensions: tuple[str, ...] = (".py",), exclude: frozenset[str] = frozenset()):
    """Pfade aller Plugin-Dateien unter root, sortiert; ohne "_"-Ordner/-Dateien und ohne Namen aus exclude."""
    if not root or not Path(root).is_dir():
        return
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if not d.startswith(("_", ".")) and d != "__pycache__")
        for file in sorted(files):
            if file.startswith("_") or not file.lower().endswith(extensions) or file in exclude:
                continue
            yield os.path.join(folder, file)


def _literal_assignments(tree: ast.Module, keys: set[str]) -> dict:
    values = {}
    for node in tree.body:
        if (isinstance(node, ast.Assign) and len(node.targets) == 1
                and isinstance(node.targets[0], ast.Name) and node.targets[0].id in keys):
            try:
                values[node.targets[0].id] = ast.literal_eval(node.value)
            except (ValueError, TypeError, SyntaxError):
                pass
    return values


_INFO_KEYS = {"NAME", "ICON", "DESCRIPTION", "ALLOW_POPUP", "ALLOW_WINDOW", "ASSISTANT_TOOLS"}
_info_cache: dict[str, tuple[float, dict]] = {}


def read_plugin_info(path: str) -> dict:
    """NAME, ICON, DESCRIPTION, ASSISTANT_TOOLS, Docstring und ob es ein PluginWidget gibt - per AST."""
    try:
        mtime = os.path.getmtime(path)
    except OSError:
        return {}
    cached = _info_cache.get(path)
    if cached and cached[0] == mtime:
        return cached[1]
    info: dict = {}
    try:
        source = Path(path).read_text(encoding="utf-8", errors="replace")
        tree = ast.parse(source)
        info = _literal_assignments(tree, _INFO_KEYS)
        info["__doc__"] = ast.get_docstring(tree) or ""
        info["__widget__"] = any(isinstance(node, ast.ClassDef) and node.name == "PluginWidget" for node in tree.body)
    except (OSError, SyntaxError, ValueError) as error:
        log.warning("Plugin-Angaben in %s nicht lesbar: %s", path, error)
    _info_cache[path] = (mtime, info)
    return info


def plugin_name(path: str) -> str:
    name = read_plugin_info(path).get("NAME")
    return name if isinstance(name, str) and name else os.path.splitext(os.path.basename(path))[0]


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_") or "plugin"


def scan_tools(root: Path, exclude: frozenset[str] = frozenset()) -> list[PluginTool]:
    found: list[PluginTool] = []
    names: set[str] = set()
    for path in plugin_files(root, exclude=exclude):
        tools = read_plugin_info(path).get("ASSISTANT_TOOLS")
        if not isinstance(tools, dict) or not tools:
            continue
        plugin = plugin_name(path)
        for tool, spec in tools.items():
            if not isinstance(spec, dict) or not isinstance(spec.get("description"), str):
                log.warning("Werkzeug %r in %s: description fehlt", tool, path)
                continue
            name = _slug(str(tool))
            if name in names:   # zwei Plugins mit gleichem Werkzeugnamen
                name = f"{_slug(plugin)}_{name}"
            names.add(name)
            schema = {"type": "object", "properties": dict(spec.get("parameters") or {})}
            if spec.get("required"):
                schema["required"] = list(spec["required"])
            found.append(PluginTool(name, str(tool), path, plugin, f"[{plugin}] {spec['description']}", schema,
                                    bool(spec.get("window")), bool(spec.get("board", True))))
    return found


def describe(info: dict) -> str:
    text = info.get("DESCRIPTION")
    if isinstance(text, str) and text.strip():
        return " ".join(text.split())
    doc = str(info.get("__doc__") or "").strip()
    if doc:
        return " ".join(doc.split("\n\n")[0].split())[:300]
    tools = info.get("ASSISTANT_TOOLS")
    if isinstance(tools, dict):
        parts = [spec["description"] for spec in tools.values()
                 if isinstance(spec, dict) and isinstance(spec.get("description"), str)]
        if parts:
            return "Offers: " + " ".join(parts[:3])
    return ""


def list_plugins(root: Path, query: str = "", exclude: frozenset[str] = frozenset()) -> list[dict]:
    """Alle Plugins mit Fenster (PluginWidget), die sich auf der Anzeige zeigen lassen, mit Beschreibung."""
    tools_by_path: dict[str, list[str]] = {}
    for tool in scan_tools(root, exclude):
        tools_by_path.setdefault(tool.plugin_path, []).append(tool.name)
    query = (query or "").strip().lower()
    plugins = []
    for path in plugin_files(root, exclude=exclude):
        info = read_plugin_info(path)
        if not info.get("__widget__") or (info.get("ALLOW_POPUP") is False and info.get("ALLOW_WINDOW") is False):
            continue
        folder = os.path.relpath(os.path.dirname(path), root).replace(os.sep, "/")
        entry = {"name": plugin_name(path), "file": os.path.basename(path),
                 "folder": "" if folder == "." else folder, "description": describe(info)}
        if info.get("ICON"):
            entry["icon"] = str(info["ICON"])
        if tools_by_path.get(path):
            entry["assistant_tools"] = tools_by_path[path]
        if query and query not in " ".join(str(v) for v in entry.values()).lower():
            continue
        plugins.append(entry)
    return plugins


def find_plugin(root: Path, name: str, exclude: frozenset[str] = frozenset()) -> str | None:
    """Pfad des Plugins zu einem Namen (NAME, Dateiname ohne .py; exakt vor Teilwort)."""
    wanted = (name or "").strip().lower().removesuffix(".py")
    if not wanted:
        return None
    candidates = [path for path in plugin_files(root, exclude=exclude) if read_plugin_info(path).get("__widget__")]
    keys = {path: {plugin_name(path).lower(), os.path.splitext(os.path.basename(path))[0].lower()}
            for path in candidates}
    exact = [path for path in candidates if wanted in keys[path]]
    if exact:
        return exact[0]
    partial = [path for path in candidates if any(wanted in key or key in wanted for key in keys[path])]
    return partial[0] if partial else None
