"""Which logs are shown: Sysmon, Windows logs, or both. Saved in data/log_sources.json."""
import json
import re

from services import event_service
from utils import paths
from utils.log import log_problem
from utils.validators import InputError

# Default Windows logs and the events read from them. Each list stays short: Windows rejects long event queries.
DEFAULT_LOGS = {
    "Security": ("Security", [1102, 4624, 4625, 4648, 4697, 4698, 4702, 4720, 4722, 4724, 4725, 4726, 4728,
                              4732, 4740, 4756]),
    "System": ("System", [41, 104, 1074, 6008, 7034, 7040, 7045]),
    "Application": ("Application", [1000, 1002, 11707, 11724]),
    "Microsoft-Windows-PowerShell/Operational": ("PowerShell", [4104]),
    "Microsoft-Windows-Windows Defender/Operational": ("Defender", [1006, 1015, 1116, 1117, 1118, 1119, 1121,
                                                                    5001, 5007, 5010, 5012]),
}
MAX_LOGS = 20
# Row colors on the Events page. Each name has a CSS class "c-<name>".
COLORS = ("blue", "purple", "green", "amber", "teal", "pink", "gray")
# Starts with a letter or digit, so a name can never be taken as a wevtutil option.
NAME_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9 _\-./()]{0,200}")


def label(channel):
    if channel in DEFAULT_LOGS:
        return DEFAULT_LOGS[channel][0]
    return channel.removeprefix("Microsoft-Windows-").removesuffix("/Operational")


def important_ids(channel):
    """The event numbers read from a default log; None means every event."""
    return DEFAULT_LOGS[channel][1] if channel in DEFAULT_LOGS else None


def _valid(name):
    return (isinstance(name, str) and bool(NAME_PATTERN.fullmatch(name))
            and name.casefold() != event_service.EVENT_LOG.casefold())


def load():
    settings = {"sysmon": True, "windows": False, "logs": list(DEFAULT_LOGS),
                "color_rows": True, "color_marker": False, "color_strength": 30, "sysmon_color": "blue", "windows_color": "purple"}
    try:
        saved = json.loads(paths.LOG_SOURCES_FILE.read_text(encoding="utf-8"))
        settings["sysmon"] = bool(saved["sysmon"])
        settings["windows"] = bool(saved["windows"])
        settings["logs"] = [name for name in saved["logs"] if _valid(name)][:MAX_LOGS]
        settings["color_rows"] = bool(saved.get("color_rows", True))     # not in files saved by 2.4.5 and older
        settings["color_marker"] = bool(saved.get("color_marker", False))
        if type(saved.get("color_strength")) is int:
            settings["color_strength"] = min(100, max(0, saved["color_strength"]))
        for key in ("sysmon_color", "windows_color"):
            if saved.get(key) in COLORS:
                settings[key] = saved[key]
    except FileNotFoundError:
        pass
    except (OSError, ValueError, KeyError, TypeError) as error:
        log_problem("Could not read the log settings", error)
    return settings


def describe():
    settings = load()
    settings["colors"] = list(COLORS)
    settings["logs"] = [{"name": name, "label": label(name), "important": name in DEFAULT_LOGS}
                        for name in settings["logs"]]
    return settings


def installed():
    """Every log on this computer (except Sysmon), for the "Add a log" list."""
    output = event_service._run_wevtutil(["el"], timeout=30)
    return sorted({line.strip() for line in output.splitlines() if _valid(line.strip())}, key=str.casefold)


def _problem(name, reason, steps):
    return {"name": name, "label": label(name), "reason": reason, "steps": steps}


def check(name):
    """Try to read one log. Returns (problem, note); both None when the log works."""
    try:
        info = event_service._run_wevtutil(["gl", name], timeout=20)
    except event_service.EventLogError:
        info = ""
    try:
        event_service._run_wevtutil(["qe", name, "/c:1", "/rd:true", "/f:xml"], timeout=20)
    except event_service.EventLogError as error:
        test = f'To see the message from Windows, run this in an administrator Command Prompt: wevtutil qe "{name}" /c:1 /rd:true /f:text'
        if error.kind == "access_denied":
            return _problem(name, "No permission to read this log.",
                            ["Close the dashboard and start it with Run as administrator.", "Then add the log again."]), None
        if error.kind == "not_found":
            return _problem(name, "This log is not on this computer.",
                            ["Open Event Viewer and check that the log is still listed."]), None
        if re.search(r"(?im)^type:\s*(analytic|debug)\b", info):
            return _problem(name, "This is an Analytic or Debug log. Windows cannot show it newest first, so the dashboard cannot read it.",
                            ["To read it, use Event Viewer: View, then Show Analytic and Debug Logs.",
                             "A related log ending in Operational or Admin can usually be added instead."]), None
        return _problem(name, "Windows could not read this log.", [test, "Open the log in Event Viewer to check that it opens there."]), None
    if re.search(r"(?im)^enabled:\s*false\b", info):
        return None, _problem(name, "This log is turned off in Windows, so it gets no new events.",
                              ["To turn it on: in Event Viewer, right-click the log and choose Enable Log."])
    return None, None


def status():
    """Problems with the logs already chosen."""
    return [problem or note for problem, note in map(check, load()["logs"]) if problem or note]


def _names(value):
    names = value if isinstance(value, list) else [value]
    if not names or len(names) > 100 or not all(isinstance(n, str) for n in names):
        raise InputError("Choose one or more logs.")
    return list(dict.fromkeys(names))


def update(changes):
    settings = load()
    for key in ("sysmon_color", "windows_color"):
        if key in changes:
            if changes[key] not in COLORS:
                raise InputError("Choose one of the listed colors.")
            settings[key] = changes[key]
    if "color_strength" in changes:
        value = changes["color_strength"]
        if type(value) is not int or not 0 <= value <= 100:
            raise InputError("Choose a color strength from the slider.")
        settings["color_strength"] = value
    if settings["sysmon_color"] == settings["windows_color"]:
        raise InputError("Choose two different colors.")
    for key in ("sysmon", "windows", "color_rows", "color_marker"):
        if key in changes:
            if not isinstance(changes[key], bool):
                raise InputError(f"{key} must be true or false.")
            settings[key] = changes[key]
    if not settings["sysmon"] and not settings["windows"]:
        raise InputError("Keep Sysmon or Windows logs on.")
    added, failed, notes = [], [], []
    if "remove" in changes:
        remove = set(_names(changes["remove"]))
        settings["logs"] = [name for name in settings["logs"] if name not in remove]
    if "add" in changes:
        available = None
        for name in _names(changes["add"]):
            if name in settings["logs"]:
                continue
            if available is None:
                available = set(installed())
            if not _valid(name) or name not in available:
                failed.append(_problem(name, "This log is not on this computer.",
                                       ["Open Event Viewer and check that the log is still listed."]))
            elif len(settings["logs"]) >= MAX_LOGS:
                failed.append(_problem(name, f"No more than {MAX_LOGS} Windows logs can be read.",
                                       ["Remove a log you do not need, then add this one."]))
            else:
                problem, note = check(name)
                if problem:
                    failed.append(problem)
                    continue
                settings["logs"].append(name)
                added.append(label(name))
                if note:
                    notes.append(note)
    paths.ensure_project_directories()
    paths.atomic_write_text(paths.LOG_SOURCES_FILE, json.dumps(settings, indent=2))
    return {**describe(), "added": added, "failed": failed, "notes": notes}
