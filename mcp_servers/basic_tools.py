"""Einfache Werkzeuge ohne Abhängigkeiten - genutzt von pda_server.py und demo_server.py."""
from __future__ import annotations

import ast
import datetime
import operator

_WEEKDAYS = ("Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag")


def current_time(now: datetime.datetime | None = None) -> str:
    now = now or datetime.datetime.now()
    return f"{_WEEKDAYS[now.weekday()]}, {now:%d.%m.%Y}, {now:%H:%M} Uhr"


def time_overview() -> tuple[str, dict]:
    """Wie current_time, dazu die Daten für die Uhr in der Anzeige der App (backend/business_views.py)."""
    now = datetime.datetime.now().astimezone()
    return current_time(now), {"type": "clock", "time": now.isoformat(timespec="seconds")}


_OPERATORS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
    ast.Pow: operator.pow, ast.Mod: operator.mod, ast.FloorDiv: operator.floordiv,
    ast.USub: operator.neg, ast.UAdd: operator.pos,
}


def _evaluate(node: ast.AST) -> float:
    # Nur Zahlen und Rechenzeichen - kein eval(), damit das Modell keinen Code ausführen kann.
    if isinstance(node, ast.Expression):
        return _evaluate(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _OPERATORS:
        return _OPERATORS[type(node.op)](_evaluate(node.left), _evaluate(node.right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _OPERATORS:
        return _OPERATORS[type(node.op)](_evaluate(node.operand))
    raise ValueError("nur Zahlen und + - * / ** % erlaubt")


def calculate(expression: str) -> str:
    return calculation(expression)[0]


def calculation(expression: str) -> tuple[str, dict]:
    """Wie calculate, dazu Ausdruck und Ergebnis als Daten für die Anzeige der App."""
    result = _evaluate(ast.parse(expression, mode='eval'))
    return f"{expression} = {result}", {"type": "calculation", "expression": expression, "result": result}
