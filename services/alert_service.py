"""Alert rules, alert history and rule evaluation.

How a rule works
----------------
A rule has optional event IDs (which kinds of events it looks at), a list of
conditions, and "all"/"any" logic. For an event to match:

* the event ID must be in the rule's event IDs (if any were chosen), and
* the conditions must match according to the rule's all/any setting.

A condition on a field that the event does not have never matches (for every
operator, including "is not"), so rules only fire on events that really contain
the field you asked about.
"""
import json
import re
import threading
import uuid
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

from services import alert_templates
from services.log_sources import NAME_PATTERN
from utils import paths
from utils.timeparse import parse_time

MAX_RULES = 200
MAX_HISTORY = 5000          # alerts kept in the live list; older ones move to the archive file (never deleted)
MAX_LIBRARY = 1000
SEVERITIES = ("low", "medium", "high", "critical")
STATUSES = ("new", "reviewing", "resolved", "ignored")
OPEN_STATUSES = ("new", "reviewing")
SOURCES = ("sysmon", "windows", "both")
MAX_HITS = 5000             # matches remembered per counting rule
DEFAULT_SETTINGS = {"keep_event_copy": True}
ID_HEX = re.compile(r"^[a-f0-9]{12}$")
EXPORT_FORMAT = "sysmon-dashboard-rules"
OPERATORS = {
    "equals": "is exactly",
    "not_equals": "is not",
    "contains": "contains",
    "not_contains": "does not contain",
    "starts_with": "starts with",
    "ends_with": "ends with",
    "one_of": "is one of (separate values with ;)",
    "not_one_of": "is none of (separate values with ;)",
    "not_ends_with": "ends with none of (separate values with ;)",
    "contains_any": "contains any of (separate values with ;)",
    "greater_than": "is greater than (numbers)",
    "less_than": "is less than (numbers)",
}
META_FIELDS = {"id", "record_id", "computer", "provider", "time", "details", "process"}
FIELD_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,63}$")
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

_lock = threading.RLock()


class AlertNotFound(LookupError):
    """The alert, rule or evidence asked for does not exist."""


class AlertRuleError(ValueError):
    """Invalid alert rule (message is safe to show to the user)."""


# ------------------------------------------------------------------- storage

def _read_json(path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def _write_json(path, data):
    paths.ensure_project_directories()
    paths.atomic_write_text(path, json.dumps(data, indent=2, ensure_ascii=False))


def get_state():
    with _lock:
        state = _read_json(paths.ALERT_STATE_FILE, {})
        return state if isinstance(state, dict) else {}


def update_state(**changes):
    with _lock:
        state = get_state()
        state.update(changes)
        _write_json(paths.ALERT_STATE_FILE, state)
        return state


# --------------------------------------------------------------------- rules

def _clean_conditions(conditions):
    """The conditions (or exceptions) of a rule, checked."""
    clean = []
    for item in conditions:
        if not isinstance(item, dict):
            raise AlertRuleError("Invalid condition.")
        field, operator, value = item.get("field"), item.get("operator"), item.get("value")
        if not isinstance(field, str) or not (FIELD_RE.match(field)):
            raise AlertRuleError("Condition field names may contain letters, digits and underscores only.")
        if operator not in OPERATORS:
            raise AlertRuleError(f"'{operator}' is not a valid operator.")
        if not isinstance(value, str) or not value.strip() or len(value) > 500:
            raise AlertRuleError(f"Enter a value (up to 500 characters) for {field}.")
        if operator in ("greater_than", "less_than"):
            try:
                float(value)
            except ValueError:
                raise AlertRuleError(f"'{field}' {OPERATORS[operator]}: the value must be a number.") from None
        clean.append({"field": field, "operator": operator, "value": value.strip()})
    return clean


def normalize_rule(rule):
    if not isinstance(rule, dict):
        raise AlertRuleError("Invalid rule.")
    name = str(rule.get("name", "")).strip()
    if not 1 <= len(name) <= 100:
        raise AlertRuleError("Every rule needs a name (up to 100 characters).")
    severity = rule.get("severity", "medium")
    if severity not in SEVERITIES:
        raise AlertRuleError("Severity must be low, medium, high or critical.")
    match = rule.get("match", "all")
    if match not in ("all", "any"):
        raise AlertRuleError("Match must be 'all' or 'any'.")
    rule_id = str(rule.get("id") or "")
    if not ID_RE.match(rule_id):
        rule_id = uuid.uuid4().hex[:12]

    source = rule.get("source") or "sysmon"       # rules saved before 2.5.0 are Sysmon rules
    if source not in SOURCES:
        raise AlertRuleError("Applies to must be Sysmon, Windows or both.")
    highest = 255 if source == "sysmon" else 65535
    logs = rule.get("logs") or []
    if not isinstance(logs, list) or len(logs) > 20 or not all(isinstance(n, str) and NAME_PATTERN.fullmatch(n) for n in logs):
        raise AlertRuleError("Invalid Windows log.")
    logs = [] if source == "sysmon" else list(dict.fromkeys(logs))

    threshold = rule.get("threshold") or None
    if threshold is not None:
        try:
            threshold = {"count": int(threshold["count"]), "minutes": int(threshold["minutes"])}
        except (KeyError, TypeError, ValueError):
            raise AlertRuleError("Enter both the number of events and the minutes.") from None
        if not (2 <= threshold["count"] <= 1000 and 1 <= threshold["minutes"] <= 1440):
            raise AlertRuleError("Use 2 to 1000 events within 1 to 1440 minutes.")

    try:
        repeat = int(rule.get("repeat_minutes") or 0)
    except (TypeError, ValueError):
        raise AlertRuleError("Enter the minutes as a number.") from None
    if not 0 <= repeat <= 1440:
        raise AlertRuleError("Use 1 to 1440 minutes, or leave the field empty.")

    event_ids = []
    for value in rule.get("event_ids") or []:
        try:
            number = int(value)
        except (TypeError, ValueError):
            raise AlertRuleError("Event IDs must be numbers.") from None
        if not 1 <= number <= highest:
            raise AlertRuleError(f"Event IDs must be between 1 and {highest}.")
        if number not in event_ids:
            event_ids.append(number)

    conditions = rule.get("conditions") or []
    if not isinstance(conditions, list) or len(conditions) > 10 or not (conditions or event_ids):
        raise AlertRuleError(f"'{name}' needs a condition or an event type, and at most 10 conditions.")
    clean = _clean_conditions(conditions)
    exceptions = rule.get("exceptions") or []
    if not isinstance(exceptions, list) or len(exceptions) > 10:
        raise AlertRuleError("A rule can have at most 10 exceptions.")

    return {
        "id": rule_id, "name": name, "description": str(rule.get("description", ""))[:300],
        "severity": severity, "enabled": bool(rule.get("enabled", True)),
        "match": match, "event_ids": event_ids, "conditions": clean, "exceptions": _clean_conditions(exceptions),
        "source": source, "logs": logs, "threshold": threshold, "repeat_minutes": repeat or None,
    }


def load_rules():
    with _lock:
        stored = _read_json(paths.ALERT_RULES_FILE, [])
    rules = []
    for item in stored if isinstance(stored, list) else []:
        try:
            rules.append(normalize_rule(item))
        except AlertRuleError:
            continue  # ignore a hand-edited, broken rule instead of failing everything
    return rules


def rule_signature(rule):
    """Identity of a rule's content (ignores id and on/off), used to avoid duplicates."""
    parts = [rule["name"].casefold(), rule["severity"], rule["match"], sorted(rule["event_ids"]),
             [[c["field"].casefold(), c["operator"], c["value"].casefold()] for c in rule["conditions"]]]
    if rule.get("source", "sysmon") != "sysmon" or rule.get("threshold"):   # older signatures stay the same
        parts.append([rule.get("source"), sorted(rule.get("logs") or []), rule.get("threshold")])
    if rule.get("repeat_minutes"):
        parts.append(rule["repeat_minutes"])
    if rule.get("exceptions"):
        parts.append(["except"] + sorted([c["field"].casefold(), c["operator"], c["value"].casefold()] for c in rule["exceptions"]))
    return json.dumps(parts)


def _read_library():
    data = _read_json(paths.RULE_LIBRARY_FILE, [])
    return data if isinstance(data, list) else []


def _add_to_library(rules, reason):
    """Keep a copy of rules in the library (deleted rules stay retrievable). Returns how many were added."""
    if not rules:
        return 0
    library = _read_library()
    known = {rule_signature(normalize_rule(e["rule"])) for e in library if isinstance(e.get("rule"), dict)}
    added = 0
    for rule in rules:
        signature = rule_signature(rule)
        if signature in known:
            continue
        known.add(signature)
        library.insert(0, {"lib_id": uuid.uuid4().hex[:12], "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                           "reason": reason, "rule": {k: v for k, v in rule.items() if k != "id"}})
        added += 1
    _write_json(paths.RULE_LIBRARY_FILE, library[:MAX_LIBRARY])
    return added


def save_rules(rules):
    if not isinstance(rules, list):
        raise AlertRuleError("Rules must be a list.")
    if len(rules) > MAX_RULES:
        raise AlertRuleError(f"You can have at most {MAX_RULES} rules.")
    normalized, seen = [], set()
    for rule in rules:
        item = normalize_rule(rule)
        while item["id"] in seen:
            item["id"] = uuid.uuid4().hex[:12]
        seen.add(item["id"])
        normalized.append(item)
    with _lock:
        removed = [r for r in load_rules() if r["id"] not in seen]
        _add_to_library(removed, "deleted")       # a deleted rule is never lost: it moves to the library
        _write_json(paths.ALERT_RULES_FILE, normalized)
    return normalized


def get_library():
    with _lock:
        return _read_library()


def save_rule_to_library(rule_id):
    with _lock:
        rule = next((r for r in load_rules() if r["id"] == rule_id), None)
        if rule is None:
            raise AlertNotFound("Rule not found.")
        return _add_to_library([rule], "saved")


def restore_from_library(lib_id):
    """Put a library rule back into the active rules (as a new, turned-on rule)."""
    with _lock:
        entry = next((e for e in _read_library() if e.get("lib_id") == lib_id), None)
        if entry is None:
            raise AlertNotFound("That library entry was not found.")
        rule = normalize_rule({**entry["rule"], "id": None, "enabled": True})
        current = load_rules()
        if rule_signature(rule) in {rule_signature(r) for r in current}:
            raise AlertRuleError("This rule is already in your active rules.")
        return save_rules(current + [rule])


def delete_from_library(lib_id):
    with _lock:
        library = _read_library()
        remaining = [e for e in library if e.get("lib_id") != lib_id]
        if len(remaining) == len(library):
            raise AlertNotFound("That library entry was not found.")
        _write_json(paths.RULE_LIBRARY_FILE, remaining)


def export_rules():
    return {"format": EXPORT_FORMAT, "version": 1, "exported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "rules": [{k: v for k, v in r.items() if k != "id"} for r in load_rules()]}


def import_rules(payload):
    """Merge rules from an export file. Returns {added, skipped_duplicates, invalid:[messages]}."""
    if isinstance(payload, list):
        items = payload
    elif isinstance(payload, dict) and payload.get("format") == EXPORT_FORMAT and isinstance(payload.get("rules"), list):
        items = payload["rules"]
    else:
        raise AlertRuleError("This is not a Sysmon Dashboard rules file.")
    with _lock:
        current = load_rules()
        known = {rule_signature(r) for r in current}
        added, duplicates, invalid = [], 0, []
        for index, item in enumerate(items, start=1):
            try:
                rule = normalize_rule({**item, "id": None}) if isinstance(item, dict) else normalize_rule(item)
            except AlertRuleError as error:
                invalid.append(f"Rule {index}: {error}")
                continue
            if rule_signature(rule) in known:
                duplicates += 1
                continue
            known.add(rule_signature(rule))
            added.append(rule)
        if len(current) + len(added) > MAX_RULES:
            raise AlertRuleError(f"Importing would exceed the limit of {MAX_RULES} rules.")
        if added:
            save_rules(current + added)
    return {"added": len(added), "skipped_duplicates": duplicates, "invalid": invalid}


# ----------------------------------------------------------------- templates

TEMPLATES = alert_templates.TEMPLATES


def get_templates():
    return TEMPLATES


def get_template_categories():
    return alert_templates.CATEGORIES


# ---------------------------------------------------------------- evaluation

def _event_value(event, field):
    if field in META_FIELDS:
        value = event.get(field)
    else:
        fields = event.get("fields") or {}
        value = fields.get(field)
        if value is None:
            lowered = field.lower()
            value = next((v for k, v in fields.items() if k.lower() == lowered), None)
    if value is None:
        return None
    return "; ".join(value) if isinstance(value, list) else str(value)


def split_values(text):
    """Split 'a; b; "c d "' into parts. Spaces around parts are ignored unless the part is in "quotes"."""
    parts = []
    for raw in text.split(";"):
        part = raw.strip()
        if len(part) >= 2 and part[0] == part[-1] == '"':
            part = part[1:-1]
        if part:
            parts.append(part)
    return parts


def condition_matches(event, condition):
    actual = _event_value(event, condition["field"])
    if actual is None:
        return False
    operator, expected = condition["operator"], condition["value"]
    a, e = actual.casefold(), expected.casefold()
    if operator == "equals":
        return a == e
    if operator == "not_equals":
        return a != e
    if operator == "contains":
        return e in a
    if operator == "not_contains":
        return e not in a
    if operator == "starts_with":
        return a.startswith(e)
    if operator == "ends_with":
        return a.endswith(e)
    if operator == "one_of":
        return a in set(split_values(e))
    if operator == "not_one_of":
        return a not in set(split_values(e))
    if operator == "not_ends_with":
        return not any(a.endswith(part) for part in split_values(e))
    if operator == "contains_any":
        return any(part in a for part in split_values(e))
    if operator in ("greater_than", "less_than"):
        try:
            number, limit = float(actual), float(expected)
        except ValueError:
            return False
        return number > limit if operator == "greater_than" else number < limit
    return False


def channel_of(event):
    """The Windows log an event came from; empty for Sysmon."""
    source = event.get("source") or ""
    return "" if source == "sysmon" else source


def rule_matches(event, rule):
    channel = channel_of(event)
    source = rule.get("source", "sysmon")
    if source != "both" and (source == "windows") != bool(channel):
        return False
    if channel and rule.get("logs") and channel not in rule["logs"]:
        return False
    scope = rule.get("event_ids") or []
    try:
        if scope and int(event.get("id")) not in scope:
            return False
    except (TypeError, ValueError):
        return False
    # "Except when": any one line that matches stops the alert.
    if any(condition_matches(event, c) for c in rule.get("exceptions") or []):
        return False
    if not rule["conditions"]:
        return True
    results = (condition_matches(event, c) for c in rule["conditions"])
    return all(results) if rule["match"] == "all" else any(results)


def get_settings():
    data = _read_json(paths.ALERT_SETTINGS_FILE, {})
    return {**DEFAULT_SETTINGS, **(data if isinstance(data, dict) else {})}


def update_settings(changes):
    if not isinstance(changes, dict) or any(k not in DEFAULT_SETTINGS or not isinstance(v, bool) for k, v in changes.items()):
        raise AlertRuleError("Unknown or invalid setting.")
    with _lock:
        settings = {**get_settings(), **changes}
        _write_json(paths.ALERT_SETTINGS_FILE, settings)
        return settings


def _event_copy(event):
    """The full event, saved with the alert so it survives Windows overwriting the log."""
    from services import event_service
    copy = {k: event.get(k, "") for k in ("id", "time", "record_id", "computer", "provider", "process", "details",
                                          "user", "proto", "src", "dst")}
    copy["fields"] = event.get("fields", {})
    for key in ("source", "log", "type_name"):
        if channel_of(event):
            copy[key] = event.get(key, "")
    if event.get("_raw"):
        copy["raw_xml"] = event_service.pretty_raw(event["_raw"])
    return copy


def _event_sort_key(alert):
    return parse_time(alert.get("event_time", "")) or datetime.min.replace(tzinfo=timezone.utc)


def _append_archive(alerts):
    if not alerts:
        return
    paths.ensure_project_directories()
    with open(paths.ALERT_ARCHIVE_FILE, "a", encoding="utf-8") as handle:
        for alert in alerts:
            handle.write(json.dumps(alert, ensure_ascii=False) + "\n")


def _read_archive(limit=1000):
    try:
        lines = paths.ALERT_ARCHIVE_FILE.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    items = []
    for line in reversed(lines):
        try:
            items.append(json.loads(line))
        except ValueError:
            continue
        if limit and len(items) >= limit:
            break
    return items


def _event_key(event):
    channel = channel_of(event)
    record = event.get("record_id") or event.get("key")
    return f"{channel + ':' if channel else ''}{record}:{event.get('time')}"


def _threshold_events(rule, matches, hits, history):
    """For a counting rule: the events at which "count within minutes" is reached, once per window."""
    window, needed = rule["threshold"]["minutes"] * 60, rule["threshold"]["count"]
    seen = {key: stamp for stamp, key in hits}
    new = {}
    for event in matches:
        moment = parse_time(event.get("time", ""))
        if moment:
            key = _event_key(event)
            new[key] = event
            seen[key] = moment.timestamp()
    ordered = sorted((stamp, key) for key, stamp in seen.items())[-MAX_HITS:]
    fired = [t.timestamp() for t in (parse_time(a.get("event_time", "")) for a in history
                                     if a.get("rule_id") == rule["id"]) if t]
    result, start = [], 0
    for index, (stamp, key) in enumerate(ordered):
        while stamp - ordered[start][0] > window:
            start += 1
        if index - start + 1 >= needed and key in new and all(abs(stamp - other) > window for other in fired):
            fired.append(stamp)
            result.append(new[key])
    return result, [list(item) for item in ordered]


def _alerted_lately(alerts, rule, program, event):
    """True when this rule already raised an alert for this program within its "once per" time."""
    moment = parse_time(event.get("time", ""))
    if not moment:
        return False
    for alert in alerts:
        if alert.get("rule_id") == rule["id"] and alert.get("program") == program:
            other = parse_time(alert.get("event_time", ""))
            if other and abs((moment - other).total_seconds()) < rule["repeat_minutes"] * 60:
                return True
    return False


def evaluate_events(events, rules=None):
    """Check events against enabled rules, store new alerts, return them."""
    with _lock:
        active = [r for r in (rules if rules is not None else load_rules()) if r["enabled"]]
        if not active or not events:
            return []
        history = _read_json(paths.ALERT_HISTORY_FILE, [])
        history = history if isinstance(history, list) else []
        known = {a.get("key") for a in history}
        state = get_state()
        ignore_before = parse_time(state.get("ignore_before"))
        keep_copy = get_settings()["keep_event_copy"]
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        created = []
        recent = []
        for event in events:
            moment = parse_time(event.get("time", ""))
            if not (ignore_before and moment and moment <= ignore_before):
                recent.append(event)
        pairs, hits = [], state.get("hits") or {}
        for rule in active:
            matches = [e for e in recent if rule_matches(e, rule)]
            if rule.get("threshold") and matches:
                matches, hits[rule["id"]] = _threshold_events(rule, matches, hits.get(rule["id"], []), history)
                update_state(hits=hits)
            pairs += [(event, rule) for event in matches]
        for event, rule in pairs:
                key = f"{rule['id']}:{_event_key(event)}"
                if key in known:
                    continue
                program = (_event_value(event, "Image") or event.get("process") or "").casefold()
                if rule.get("repeat_minutes") and _alerted_lately(created + history, rule, program, event):
                    continue
                known.add(key)
                alert = {
                    "id": uuid.uuid4().hex[:12], "key": key, "rule_id": rule["id"],
                    "rule_name": rule["name"], "severity": rule["severity"],
                    "event_id": str(event.get("id", "")), "event_time": event.get("time", ""),
                    "record_id": event.get("record_id", ""), "process": event.get("process", ""),
                    "summary": event.get("details", ""), "created_at": now, "status": "new", "note": "",
                }
                if rule.get("repeat_minutes"):
                    alert["program"] = program
                if channel_of(event):
                    alert["channel"], alert["log"] = channel_of(event), event.get("log", "")
                if rule.get("threshold"):
                    alert["summary"] = (f"{rule['threshold']['count']} or more in {rule['threshold']['minutes']} min. "
                                        f"Latest: {alert['summary']}")
                if keep_copy:
                    alert["event"] = _event_copy(event)
                created.append(alert)
        if not created:
            return []
        history = sorted(created + history, key=_event_sort_key, reverse=True)
        if len(history) > MAX_HISTORY:
            trimmed = history[MAX_HISTORY:]
            history = history[:MAX_HISTORY]
            _append_archive(trimmed)     # older alerts move to the archive file; nothing is deleted
            times = [t for t in (parse_time(a.get("event_time", "")) for a in trimmed) if t]
            if times:
                floor = max(times + ([ignore_before] if ignore_before else []))
                update_state(ignore_before=floor.isoformat())
        _write_json(paths.ALERT_HISTORY_FILE, history)
        return created


def scan_recent(limit):
    """Evaluate the newest ``limit`` stored events of each log the rules read."""
    from services import event_service, log_reader
    scanned, new_alerts, problems = 0, [], []
    rules = [r for r in load_rules() if r["enabled"]]
    watched = log_reader.watched(rules)
    if not watched or any(r["source"] != "windows" for r in rules):
        watched = {"": None, **watched}
    failure = None
    for channel, ids in watched.items():
        try:
            left, before = limit, None
            while left > 0:
                size = min(1000, left)
                if channel:
                    chunk = log_reader.read(channel, ids, before=before, count=size, keep_raw=True)
                else:
                    chunk = event_service.query_page(before=before, count=size, keep_raw=True)
                new_alerts += evaluate_events(chunk)
                scanned += len(chunk)
                left -= len(chunk)
                if len(chunk) < size:
                    break
                before = min(int(e["record_id"]) for e in chunk)
        except event_service.EventLogError as error:
            failure = error
            problems.append(log_reader.problem(channel, error))
    if failure and len(problems) == len(watched):
        raise failure
    return {"scanned": scanned, "new_alerts": len(new_alerts), "problems": problems,
            "alerts": [_public(a) for a in new_alerts[:50]]}


# ------------------------------------------------------------------- history

def _public(alert):
    """An alert without its (large) saved event, for lists."""
    item = {k: v for k, v in alert.items() if k != "event"}
    item["has_copy"] = "event" in alert
    item.setdefault("status", "new")
    item.setdefault("note", "")
    return item


def get_alert_history(limit=100, severity=None, status=None, archived=False):
    with _lock:
        history = _read_archive(MAX_HISTORY) if archived else _read_json(paths.ALERT_HISTORY_FILE, [])
    history = history if isinstance(history, list) else []
    if severity in SEVERITIES:
        history = [a for a in history if a.get("severity") == severity]
    if status == "open":
        history = [a for a in history if a.get("status", "new") in OPEN_STATUSES]
    elif status in STATUSES:
        history = [a for a in history if a.get("status", "new") == status]
    return [_public(a) for a in history[: max(1, min(int(limit), MAX_HISTORY))]]


def alert_overview():
    with _lock:
        history = _read_json(paths.ALERT_HISTORY_FILE, [])
    history = history if isinstance(history, list) else []
    counts = {level: 0 for level in SEVERITIES}
    by_status = {name: 0 for name in STATUSES}
    for alert in history:
        if alert.get("severity") in counts:
            counts[alert["severity"]] += 1
        by_status[alert.get("status", "new") if alert.get("status", "new") in by_status else "new"] += 1
    open_alerts = [a for a in history if a.get("status", "new") in OPEN_STATUSES]
    open_counts = {level: sum(1 for a in open_alerts if a.get("severity") == level) for level in SEVERITIES}
    rules = load_rules()
    return {"total": len(history), "by_severity": counts, "by_status": by_status,
            "open": len(open_alerts), "open_by_severity": open_counts,
            "recent": [_public(a) for a in open_alerts[:12]],
            "rules_total": len(rules), "rules_enabled": sum(1 for r in rules if r["enabled"])}


def _find_alert(history, alert_id):
    if not isinstance(alert_id, str) or not ID_HEX.match(alert_id):
        raise AlertNotFound("Alert not found.")
    for alert in history:
        if alert.get("id") == alert_id:
            return alert
    raise AlertNotFound("Alert not found.")


def get_alert(alert_id):
    with _lock:
        history = _read_json(paths.ALERT_HISTORY_FILE, [])
        try:
            return _find_alert(history if isinstance(history, list) else [], alert_id)
        except LookupError:
            return _find_alert(_read_archive(None), alert_id)


def update_alert(alert_id, status=None, note=None):
    if status is not None and status not in STATUSES:
        raise AlertRuleError("Status must be new, reviewing, resolved or ignored.")
    if note is not None and (not isinstance(note, str) or len(note) > 2000):
        raise AlertRuleError("The note can be up to 2,000 characters.")
    with _lock:
        history = _read_json(paths.ALERT_HISTORY_FILE, [])
        alert = _find_alert(history if isinstance(history, list) else [], alert_id)
        if status is not None:
            alert["status"] = status
        if note is not None:
            alert["note"] = note.strip()
        _write_json(paths.ALERT_HISTORY_FILE, history)
        return _public(alert)


def set_status_bulk(alert_ids, status):
    if status not in STATUSES:
        raise AlertRuleError("Status must be new, reviewing, resolved or ignored.")
    if not isinstance(alert_ids, list) or not alert_ids or len(alert_ids) > MAX_HISTORY:
        raise AlertRuleError("Select at least one alert.")
    wanted = set(alert_ids)
    with _lock:
        history = _read_json(paths.ALERT_HISTORY_FILE, [])
        changed = 0
        for alert in history if isinstance(history, list) else []:
            if alert.get("id") in wanted:
                alert["status"] = status
                changed += 1
        _write_json(paths.ALERT_HISTORY_FILE, history)
    return changed


def clear_alert_history(permanent=False):
    """Move every alert to the archive (default) or delete them for good (permanent=True)."""
    with _lock:
        history = _read_json(paths.ALERT_HISTORY_FILE, [])
        history = history if isinstance(history, list) else []
        if not permanent:
            _append_archive(list(reversed(history)))
        else:
            paths.ALERT_ARCHIVE_FILE.unlink(missing_ok=True)
        _write_json(paths.ALERT_HISTORY_FILE, [])
        now = datetime.now(timezone.utc).isoformat()
        update_state(cleared_at=now, ignore_before=now, hits={})
        return len(history)


# --------------------------------------------------- the event behind an alert

def reconstruct_xml(copy):
    """Rebuild an <Event> text from saved fields (only used when the real raw text was not saved)."""
    root = ET.Element("Event")
    system = ET.SubElement(root, "System")
    for tag, value in (("Provider", copy.get("provider", "")), ("EventID", copy.get("id", "")),
                       ("TimeCreated", copy.get("time", "")), ("EventRecordID", copy.get("record_id", "")),
                       ("Computer", copy.get("computer", ""))):
        node = ET.SubElement(system, tag)
        if tag == "Provider":
            node.set("Name", str(value))
        elif tag == "TimeCreated":
            node.set("SystemTime", str(value))
        else:
            node.text = str(value)
    data = ET.SubElement(root, "EventData")
    for name, value in (copy.get("fields") or {}).items():
        for item in value if isinstance(value, list) else [value]:
            node = ET.SubElement(data, "Data", {"Name": str(name)})
            node.text = str(item)
    ET.indent(root, space="  ")
    return ET.tostring(root, encoding="unicode").strip()


def alert_event(alert_id):
    """The event behind an alert: the live log entry if it still exists, else the saved copy."""
    from services import event_service
    alert = get_alert(alert_id)
    copy = alert.get("event")
    live = None
    channel = alert.get("channel")
    try:
        if channel:
            from services import log_reader
            found = log_reader.read(channel, None, record_id=int(alert["record_id"]), count=1, detail=True)
            live = found[0] if found else None
        else:
            live = event_service.get_event(int(alert["record_id"]))
    except (event_service.EventNotFound, event_service.EventLogError, ValueError, TypeError):
        live = None
    if live and live["time"] == alert.get("event_time"):      # same record number AND time: it is the same event
        return {"source": "live", "event": live, "alert": _public(alert)}
    if copy:
        saved = dict(copy)
        saved["system"] = {"computer": copy.get("computer", ""), "record_id": copy.get("record_id", ""),
                           "provider": copy.get("provider", ""), "channel": channel or "", "process_id": ""}
        saved["reconstructed"] = not copy.get("raw_xml")
        saved["raw_xml"] = copy.get("raw_xml") or reconstruct_xml(copy)
        return {"source": "saved", "event": saved, "alert": _public(alert)}
    return {"source": "missing", "event": None, "alert": _public(alert)}


# ------------------------------------------------------------------ evidence

def _evidence_path(alert_id):
    if not isinstance(alert_id, str) or not ID_HEX.match(alert_id):
        raise AlertNotFound("Alert not found.")
    return paths.EVIDENCE_DIR / f"{alert_id}.json"


def save_evidence(alert_id, scope="family", window_seconds=3600):
    """Save the alert's event and everything related to it (full fields), so it can be investigated later."""
    from services import event_service
    alert = get_alert(alert_id)
    if alert.get("channel"):
        raise AlertRuleError("Related events are available for Sysmon alerts only.")
    result = event_service.get_related(int(alert["record_id"]), scope, window_seconds, full=True)
    bundle = {
        "alert": _public(alert), "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "scope": scope, "window_seconds": int(window_seconds), "searched_from": result["searched_from"],
        "searched_to": result["searched_to"], "scanned": result["scanned"], "truncated": result["truncated"],
        "events": [{k: v for k, v in e.items() if k not in ("system", "user_data", "key")} for e in result["full_events"]],
    }
    paths.ensure_project_directories()
    _write_json(_evidence_path(alert_id), bundle)
    return {k: v for k, v in bundle.items() if k != "events"} | {"event_count": len(bundle["events"])}


def get_evidence(alert_id, include_events=False):
    path = _evidence_path(alert_id)
    bundle = _read_json(path, None)
    if not isinstance(bundle, dict):
        raise AlertNotFound("No evidence has been saved for this alert.")
    if include_events:
        return bundle
    return {k: v for k, v in bundle.items() if k != "events"} | {"event_count": len(bundle.get("events", []))}


def delete_evidence(alert_id):
    _evidence_path(alert_id).unlink(missing_ok=True)


def evidence_ids():
    try:
        return {p.stem for p in paths.EVIDENCE_DIR.glob("*.json")}
    except OSError:
        return set()


# -------------------------------------------------------------------- export

def export_rows(include_archive=False):
    with _lock:
        live = _read_json(paths.ALERT_HISTORY_FILE, [])
    rows = [_public(a) for a in (live if isinstance(live, list) else [])]
    if include_archive:
        rows += [_public(a) for a in reversed(_read_archive(None))]
    return rows


def delete_alerts(alert_ids):
    """Delete alerts for good (from the list and the archive), including their saved related events."""
    if not isinstance(alert_ids, list) or not alert_ids:
        raise AlertRuleError("Select at least one alert.")
    wanted = {i for i in alert_ids if isinstance(i, str) and ID_HEX.match(i)}
    if not wanted:
        raise AlertRuleError("Select at least one alert.")
    with _lock:
        history = _read_json(paths.ALERT_HISTORY_FILE, [])
        history = history if isinstance(history, list) else []
        kept = [a for a in history if a.get("id") not in wanted]
        deleted = len(history) - len(kept)
        if deleted:
            _write_json(paths.ALERT_HISTORY_FILE, kept)
        try:
            lines = paths.ALERT_ARCHIVE_FILE.read_text(encoding="utf-8").splitlines()
        except OSError:
            lines = []
        remaining = []
        for line in lines:
            try:
                alert = json.loads(line)
            except ValueError:
                continue
            if alert.get("id") in wanted:
                deleted += 1
            else:
                remaining.append(line)
        if len(remaining) != len(lines):
            paths.atomic_write_text(paths.ALERT_ARCHIVE_FILE, "".join(line + "\n" for line in remaining))
        for alert_id in wanted:
            _evidence_path(alert_id).unlink(missing_ok=True)
    return deleted
