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
    settings = {"sysmon": True, "windows": False, "logs": list(DEFAULT_LOGS)}
    try:
        saved = json.loads(paths.LOG_SOURCES_FILE.read_text(encoding="utf-8"))
        settings["sysmon"] = bool(saved["sysmon"])
        settings["windows"] = bool(saved["windows"])
        settings["logs"] = [name for name in saved["logs"] if _valid(name)][:MAX_LOGS]
    except FileNotFoundError:
        pass
    except (OSError, ValueError, KeyError, TypeError) as error:
        log_problem("Could not read the log settings", error)
    return settings


def describe():
    settings = load()
    settings["logs"] = [{"name": name, "label": label(name), "important": name in DEFAULT_LOGS}
                        for name in settings["logs"]]
    return settings


def installed():
    """Every log on this computer (except Sysmon), for the "Add a log" list."""
    output = event_service._run_wevtutil(["el"], timeout=30)
    return sorted({line.strip() for line in output.splitlines() if _valid(line.strip())}, key=str.casefold)


def update(changes):
    settings = load()
    for key in ("sysmon", "windows"):
        if key in changes:
            if not isinstance(changes[key], bool):
                raise InputError(f"{key} must be true or false.")
            settings[key] = changes[key]
    if not settings["sysmon"] and not settings["windows"]:
        raise InputError("Keep Sysmon or Windows logs on.")
    if "remove" in changes:
        settings["logs"] = [name for name in settings["logs"] if name != changes["remove"]]
    if "add" in changes:
        name = changes["add"]
        if not _valid(name) or (name not in DEFAULT_LOGS and name not in installed()):
            raise InputError("That log was not found on this computer.")
        if name not in settings["logs"]:
            if len(settings["logs"]) >= MAX_LOGS:
                raise InputError(f"No more than {MAX_LOGS} Windows logs can be read.")
            settings["logs"].append(name)
    paths.ensure_project_directories()
    paths.atomic_write_text(paths.LOG_SOURCES_FILE, json.dumps(settings, indent=2))
    return describe()
