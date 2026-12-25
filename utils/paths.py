"""Filesystem locations used by the application.

Everything the user can change (draft configuration, backups, alert rules and
history, exports) lives under APP_HOME. By default that is the project folder.
Set the SYSMON_DASHBOARD_HOME environment variable to keep user data somewhere
else, for example when the code is installed in a read-only location.

Modules must access these values as ``paths.NAME`` (not ``from ... import NAME``)
so tests can redirect them to a temporary folder.
"""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
APP_HOME = Path(os.environ.get("SYSMON_DASHBOARD_HOME") or BASE_DIR).resolve()

# Shipped, read-only example configurations.
EXAMPLES_DIR = BASE_DIR / "config" / "examples"

# User data (never committed, never shipped).
CONFIG_DIR = APP_HOME / "config"
BACKUP_DIR = CONFIG_DIR / "backups"
CONFIG_FILE = CONFIG_DIR / "SysmonDashboard.xml"
APPLIED_FILE = CONFIG_DIR / "last_applied.xml"
APPLIED_META_FILE = CONFIG_DIR / "last_applied.json"
APPLIED_DIR = CONFIG_DIR / "applied"      # every configuration applied to Sysmon, so older rule names can still be found
DATA_DIR = APP_HOME / "data"
ALERT_RULES_FILE = DATA_DIR / "alert_rules.json"
ALERT_HISTORY_FILE = DATA_DIR / "alerts.json"
ALERT_STATE_FILE = DATA_DIR / "alerts_state.json"
ALERT_ARCHIVE_FILE = DATA_DIR / "alerts_archive.jsonl"
ALERT_SETTINGS_FILE = DATA_DIR / "alert_settings.json"
RULE_LIBRARY_FILE = DATA_DIR / "rule_library.json"
EVIDENCE_DIR = DATA_DIR / "evidence"
EXPORT_DIR = APP_HOME / "exports"
LOG_SOURCES_FILE = DATA_DIR / "log_sources.json"
SAVED_SEARCHES_FILE = DATA_DIR / "saved_searches.json"


def ensure_project_directories():
    for directory in (CONFIG_DIR, BACKUP_DIR, APPLIED_DIR, DATA_DIR, EXPORT_DIR, EVIDENCE_DIR):
        directory.mkdir(parents=True, exist_ok=True)


def atomic_write_text(path, text):
    """Write a file so a crash can never leave it half-written."""
    path = Path(path)
    temporary = path.with_name(path.name + ".tmp")
    try:
        temporary.write_text(text, encoding="utf-8")
        temporary.replace(path)
    except OSError:
        temporary.unlink(missing_ok=True)
        raise
