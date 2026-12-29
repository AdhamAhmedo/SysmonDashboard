"""What the dashboard keeps on this computer, how large it is, and deleting it.

Only files inside the dashboard's own data, config and exports folders are touched."""
import json
import os
import shutil
from pathlib import Path

from services import alert_service as A
from utils import paths

# key, name, what deleting it does
ITEMS = (
    ("cache", "Program cache", "Python builds it again at the next start."),
    ("alerts", "Alerts", "The Alerts list is emptied."),
    ("archive", "Alert archive", "All archived alerts and archive names are removed."),
    ("copies", "Saved event copies", "Alerts stay. Old events removed by Windows can no longer be shown."),
    ("evidence", "Saved related events", "Related events saved with alerts are removed."),
    ("rules", "Alert rules", "No new alerts until rules are added."),
    ("deleted", "Deleted rules", "Deleted rules can no longer be restored."),
    ("searches", "Saved searches", "Saved searches and folders are removed."),
    ("config", "Configuration files", "The draft, backups and applied history are removed. Sysmon keeps running with its configuration."),
    ("exports", "Export files", "Files in the exports folder are removed."),
    ("versions", "Stored versions", "Go back and stored versions are no longer available."),
    ("downloads", "Update downloads", "Temporary update files are removed."),
    ("settings", "Settings", "Dashboard settings return to their defaults."),
)


SAFE = {"cache", "downloads"}       # made again when needed: cleaned with one click
CRITICAL = {"alerts", "archive", "rules", "config", "settings"}      # deleted only after typing "delete"


def _cache_dirs():
    # nothing inside data: a prepared update must stay whole
    return [p for p in paths.BASE_DIR.rglob("__pycache__") if paths.DATA_DIR not in p.parents]


def _system():
    """The program and Sysmon: shown, never deleted. What cannot be read is left out."""
    skip = {paths.DATA_DIR, paths.CONFIG_DIR, paths.EXPORT_DIR}
    program = 0
    for folder, names, files in os.walk(paths.BASE_DIR):
        names[:] = [n for n in names if Path(folder) / n not in skip and n != "__pycache__"]
        for name in files:
            try:
                program += (Path(folder) / name).lstat().st_size
            except OSError:
                pass
    found = [{"name": "Sysmon Dashboard program", "size": program}]
    windows = os.environ.get("WINDIR")
    if windows:
        for label, names in (("Sysmon program", ("Sysmon64.exe", "Sysmon.exe", "SysmonDrv.sys")),
                             ("Sysmon event log", ("System32/winevt/Logs/Microsoft-Windows-Sysmon%4Operational.evtx",))):
            size = 0
            for name in names:
                try:
                    size += (Path(windows) / name).stat().st_size
                except OSError:
                    pass
            if size:
                found.append({"name": label, "size": size})
    return found


def _paths(key):
    if key == "cache":
        return _cache_dirs()
    data, updates = paths.DATA_DIR, paths.DATA_DIR / "updates"
    return {
        "alerts": [paths.ALERT_HISTORY_FILE],
        "archive": [paths.ALERT_ARCHIVE_FILE, paths.ALERT_ARCHIVE_FILE.with_name("archives.json")],
        "evidence": [paths.EVIDENCE_DIR],
        "rules": [paths.ALERT_RULES_FILE],
        "deleted": [paths.RULE_LIBRARY_FILE],
        "searches": [paths.SAVED_SEARCHES_FILE],
        "config": [paths.CONFIG_FILE, paths.APPLIED_FILE, paths.APPLIED_META_FILE, paths.BACKUP_DIR, paths.APPLIED_DIR],
        "exports": [paths.EXPORT_DIR],
        "versions": [data / "versions", data / "previous_version"],
        # a prepared update that waits for a restart must stay whole
        "downloads": [] if (updates / "pending.json").exists() else [updates / "download", updates / "staging", updates / "healthcheck"],
        "settings": [paths.LOG_SOURCES_FILE, paths.ALERT_SETTINGS_FILE, updates / "settings.json", data / "color_rules.json"],
    }.get(key, [])


def _files(path):
    if path.is_dir() and not path.is_symlink():
        return [p for p in path.rglob("*") if p.is_file() and p.name != ".gitkeep"]
    return [path] if path.is_file() else []


def _copies(remove=False):
    """Size of the event copies inside the alerts and the archive; optionally remove them."""
    total = {"alerts": 0, "archive": 0}

    def strip(alert, where):
        copy = alert.pop("event", None) if isinstance(alert, dict) else None
        if copy is not None:
            total[where] += len(json.dumps(copy, ensure_ascii=False).encode("utf-8"))
        return alert

    history = A._read_json(paths.ALERT_HISTORY_FILE, [])
    history = [strip(a, "alerts") for a in history] if isinstance(history, list) else []
    try:
        lines = paths.ALERT_ARCHIVE_FILE.read_text(encoding="utf-8").splitlines()
    except OSError:
        lines = []
    kept = []
    for line in lines:
        try:
            kept.append(json.dumps(strip(json.loads(line), "archive"), ensure_ascii=False))
        except ValueError:
            kept.append(line)
    if remove:
        if total["alerts"]:
            A._write_json(paths.ALERT_HISTORY_FILE, history)
        if total["archive"]:
            paths.atomic_write_text(paths.ALERT_ARCHIVE_FILE, "".join(line + "\n" for line in kept))
    return total


def _size(path):
    """A file's size; 0 when it went away while being counted (an update moves its files)."""
    try:
        return path.stat().st_size
    except FileNotFoundError:
        return 0


def usage():
    with A._lock:
        copies = _copies()
        items = []
        for key, name, effect in ITEMS:
            size = sum(_size(f) for p in _paths(key) for f in _files(p))
            if key == "copies":
                size = sum(copies.values())
            elif key in copies:
                size = max(0, size - copies[key])
            items.append({"key": key, "name": name, "effect": effect, "size": size,
                          "safe": key in SAFE, "critical": key in CRITICAL})
    disk = shutil.disk_usage(paths.APP_HOME)
    return {"items": items, "total": sum(i["size"] for i in items), "system": _system(),
            "disk": {"total": disk.total, "used": disk.used, "free": disk.free}}


def delete(keys, word=""):
    known = [key for key, _, _ in ITEMS]
    chosen = [key for key in known if key in set(keys or [])]
    if not chosen:
        raise ValueError("Choose what to delete.")
    if CRITICAL.intersection(chosen) and str(word or "").strip().lower() != "delete":
        raise ValueError("Type delete to remove alerts, rules, configuration files or settings.")
    with A._lock:
        if "copies" in chosen:
            _copies(remove=True)
        for key in chosen:
            for path in _paths(key):
                if path.is_dir() and not path.is_symlink():
                    for child in path.iterdir():
                        if child.name == ".gitkeep":
                            continue
                        if child.is_dir() and not child.is_symlink():
                            shutil.rmtree(child)
                        else:
                            child.unlink()
                else:
                    path.unlink(missing_ok=True)
        if "alerts" in chosen:      # the monitor must not raise the same alerts again
            A.update_state(ignore_before=A.datetime.now(A.timezone.utc).isoformat(), hits={})
    return chosen
