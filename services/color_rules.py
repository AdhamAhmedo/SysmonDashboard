"""Color rules for the event list. A rule uses the same text as the search box; the first match wins."""
import re

from services import alert_service as A
from services import field_filter
from utils import paths

MAX_RULES = 50
COLOR = re.compile(r"#[0-9a-fA-F]{6}\Z")


def _file():
    return paths.DATA_DIR / "color_rules.json"


def load():
    data = A._read_json(_file(), [])
    return data if isinstance(data, list) else []


def save(rules):
    if not isinstance(rules, list) or len(rules) > MAX_RULES:
        raise ValueError(f"Up to {MAX_RULES} color rules can be saved.")
    clean = []
    for rule in rules:
        if not isinstance(rule, dict):
            raise ValueError("This is not a color rule file.")
        text = str(rule.get("filter") or "").strip()[:500]
        color = str(rule.get("color") or "")
        if not text or not COLOR.match(color):
            raise ValueError("Every color rule needs a filter and a color.")
        field_filter.build(text)          # raises a plain message for a filter that cannot be read
        clean.append({"filter": text, "color": color, "style": "text" if rule.get("style") == "text" else "row",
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
            tests.append((test, {"color": rule["color"], "style": rule["style"], "strength": _strength(rule.get("strength"))}))
    for event, item in zip(events, items) if tests else []:
        for test, look in tests:
            if test(event):
                item["paint"] = look
                break
    return items
