"""Color rules for the event list. A rule uses the same text as the search box; the first match wins."""
import re

from services import alert_service as A
from services import field_filter
from utils import paths

MAX_RULES = 50
COLOR = re.compile(r"#[0-9a-fA-F]{6}\Z")


def _file():
    return paths.DATA_DIR / "color_rules.json"


# On until changed: event types worth seeing at once. The first match wins, so the serious ones come first.
BUILT_IN = [{"filter": text, "row": color, "text": "", "color": color, "style": "row", "strength": 40,
             "on": True, "builtin": True} for text, color in (
    ("id == 8 || id == 10", "#ef5b6b"), ("id == 25", "#ef5b6b"), ("id == 19 || id == 20 || id == 21", "#e879f9"),
    ("id == 1102", "#ef5b6b"), ("id == 4720 || id == 7045", "#fb923c"), ("id == 4625", "#f472b6"),
    ("id == 1", "#4f8cff"), ("id == 3", "#22b8a6"), ("id == 11", "#84cc16"), ("id == 13", "#e5a000"),
    ("id == 22", "#8b8cf6"))]


def _color(value):
    value = str(value or "")
    return value if COLOR.match(value) else ""


def _colors(rule):
    """(row color, text color). Rules from before 2.25.0 have one ``color`` and a ``style``."""
    if "row" in rule or "text" in rule:
        return _color(rule.get("row")), _color(rule.get("text"))
    color = _color(rule.get("color"))
    return ("", color) if rule.get("style") == "text" else (color, "")


def load():
    if not _file().exists():
        return [dict(rule) for rule in BUILT_IN]
    data = A._read_json(_file(), [])
    if not isinstance(data, list):
        return []
    rules = []
    for rule in data:
        if isinstance(rule, dict):
            row, text = _colors(rule)
            rules.append({**rule, "row": row, "text": text})
    return rules


def save(rules):
    if not isinstance(rules, list) or len(rules) > MAX_RULES:
        raise ValueError(f"Up to {MAX_RULES} color rules can be saved.")
    clean = []
    for rule in rules:
        if not isinstance(rule, dict):
            raise ValueError("This is not a color rule file.")
        text = str(rule.get("filter") or "").strip()[:500]
        row, ink = _colors(rule)
        if not text or not (row or ink):
            raise ValueError("Every color rule needs a filter and a color.")
        field_filter.build(text)          # raises a plain message for a filter that cannot be read
        # "color" and "style" stay in the file, so that an older version (after "Go back") still reads it.
        clean.append({"filter": text, "row": row, "text": ink, "color": row or ink, "style": "row" if row else "text",
                      "strength": _strength(rule.get("strength")), "on": rule.get("on") is not False,
                      **({"builtin": True} if rule.get("builtin") is True else {})})
    paths.ensure_project_directories()
    A._write_json(_file(), clean)
    return clean


def _strength(value):
    """How strong the color is, 10 to 100. 100 is exactly the chosen color (also for older rules)."""
    return min(100, max(10, value)) if isinstance(value, int) and not isinstance(value, bool) else 100


def painted(events, items):
    """Add "paint" to each list item whose full event a rule matches. Returns the items."""
    tests = []
    for rule in load():
        try:
            test = field_filter.build(rule["filter"])[0] if rule.get("on") else None
        except (ValueError, KeyError):
            continue
        if test:
            tests.append((test, {"row": rule["row"], "text": rule["text"], "strength": _strength(rule.get("strength"))}))
    for event, item in zip(events, items) if tests else []:
        for test, look in tests:
            if test(event):
                item["paint"] = look
                break
    return items
