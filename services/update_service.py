"""Automatic updates: check GitHub for a newer release, install it safely, go back if needed.

Only the server talks to GitHub. The address is fixed in this file; the browser never supplies one.
The new files are downloaded, checked and tested first. They replace the program files at the
next start (see utils/update_apply.py). User data is never part of an update.
"""
import hashlib
import hmac
import json
import os
import re
import socket
import stat
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit

import version as version_module
from utils import paths, update_apply
from utils.log import log_problem

REPO = "AdhamAhmedo/SysmonDashboard"
API_URL = f"https://api.github.com/repos/{REPO}/releases?per_page=100"
DOWNLOAD_PREFIX = f"https://github.com/{REPO}/releases/download/"
REDIRECT_HOSTS = ("github.com", "githubusercontent.com")   # exact host or a sub-domain of it
REQUIRE_HTTPS = True                                       # tests turn this off to use a local fake server
USER_AGENT = "SysmonDashboard"

CHECK_INTERVAL = timedelta(hours=24)
MANUAL_COOLDOWN = 10          # seconds between two manual checks
REQUEST_TIMEOUT = 15
DOWNLOAD_DEADLINE = 180       # seconds for the whole download
MAX_API_BYTES = 3 * 1024 * 1024
MAX_ZIP_BYTES = 30 * 1024 * 1024
MAX_SUM_BYTES = 4096
MAX_UNPACKED_BYTES = 120 * 1024 * 1024
MAX_FILES = 3000
MAX_NOTES = 4000
HEALTH_TIMEOUT = 40
MIN_VERSION = (2, 4, 0)       # older versions cannot update themselves, so there would be no way back
PIP_TIMEOUT = 600

ROOT_NAME = "SysmonDashboard"
ALLOWED_TOP = {".gitignore", ".github", "CHANGELOG.md", "Create Desktop Shortcut.bat", "LICENSE", "README.md", "app.py",
               "config", "data", "docs", "exports", "requirements.txt", "routes", "services", "start.bat", "static",
               "templates", "utils", "version.py"}
KEEP_ONLY_PLACEHOLDERS = {"config", "data", "exports"}     # user-data folders: only .gitkeep (and config/examples) may be inside
REQUIRED_FILES = ("app.py", "version.py", "requirements.txt", "routes/__init__.py", "services/__init__.py",
                  "utils/__init__.py", "utils/update_apply.py", "services/update_service.py",
                  "templates/base.html", "static/js/app.js", "static/js/update.js")

_TAG_RE = re.compile(r"^v(\d+)\.(\d+)\.(\d+)(-pre)?$")
_SHA_RE = re.compile(r"^[0-9a-fA-F]{64}$")
STATUS_PHASES = ("downloading", "verifying", "unpacking", "requirements", "testing", "ready")


class UpdateError(Exception):
    """An error whose text is safe to show to the person."""


_lock = threading.Lock()            # protects _state
_check_lock = threading.Lock()
_install_lock = threading.Lock()
_state = {"checking": False, "last_manual": 0.0,
          "install": {"running": False, "phase": "", "message": "", "error": None, "version": None}}


# ---------------------------------------------------------------- paths and settings

def _data_dir():
    return Path(paths.DATA_DIR)


def _base_dir():
    return Path(paths.BASE_DIR)


def _upd():
    return update_apply.updates_dir(_data_dir())


def current_version():
    return version_module.__version__


def parse_version(text):
    match = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)", str(text or "").strip())
    return tuple(int(part) for part in match.groups()) if match else None


def read_settings():
    data = update_apply.read_json(_upd() / "settings.json", {})
    return data if isinstance(data, dict) else {}


def _save_settings(**changes):
    data = read_settings()
    data.update(changes)
    update_apply.write_json(_upd() / "settings.json", data)
    return data


def launcher_started():
    return os.environ.get("SYSMON_DASHBOARD_LAUNCHER") == "start.bat"


def include_prereleases():
    """Only for testing a release before it goes public: set by the person who starts the dashboard, not by the browser."""
    return os.environ.get("SYSMON_DASHBOARD_UPDATE_PRERELEASE") == "1"


# ---------------------------------------------------------------- network (only to GitHub, only HTTPS)

def _host_allowed(url):
    parts = urlsplit(url)
    if REQUIRE_HTTPS and parts.scheme != "https":
        return False
    if parts.scheme not in ("https", "http"):
        return False
    host = (parts.hostname or "").lower()
    return any(host == allowed or host.endswith("." + allowed) for allowed in REDIRECT_HOSTS)


class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _host_allowed(newurl):
            raise urllib.error.URLError("redirect to a host that is not allowed")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open(url, accept):
    if not _host_allowed(url):
        raise urllib.error.URLError("address not allowed")
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept,
                                                   "X-GitHub-Api-Version": "2022-11-28"})
    return urllib.request.build_opener(_SafeRedirect).open(request, timeout=REQUEST_TIMEOUT)


def _read_limited(response, limit, deadline=None):
    length = response.headers.get("Content-Length")
    if length and length.isdigit() and int(length) > limit:
        raise UpdateError("The download is larger than expected. The update was stopped.")
    chunks, total = [], 0
    while True:
        chunk = response.read(65536)
        if not chunk:
            return b"".join(chunks)
        total += len(chunk)
        if total > limit:
            raise UpdateError("The download is larger than expected. The update was stopped.")
        if deadline and time.monotonic() > deadline:
            raise urllib.error.URLError("download took too long")
        chunks.append(chunk)


def _network_message(error):
    if isinstance(error, urllib.error.HTTPError):
        remaining = error.headers.get("X-RateLimit-Remaining") if error.headers else None
        if error.code == 429 or (error.code == 403 and remaining == "0"):
            return "rate_limit", "GitHub is limiting requests. Try again later."
        if error.code == 404:
            return "none", "No releases were found."
        return "error", "The update check failed."
    return "offline", "Could not reach GitHub. Check the internet connection."


# ---------------------------------------------------------------- checking

def _asset_names(version):
    name = f"SysmonDashboard_v{version}_public.zip"
    return name, name + ".sha256"


def _release_entry(release):
    """What is needed to install one GitHub release, or None when it cannot be used."""
    if not isinstance(release, dict) or release.get("draft"):
        return None
    if release.get("prerelease") and not include_prereleases():
        return None
    match = _TAG_RE.match(str(release.get("tag_name", "")))
    if not match:
        return None
    version = ".".join(str(int(part)) for part in match.groups()[:3])
    zip_name, sum_name = _asset_names(version)
    urls = {}
    for asset in release.get("assets") or []:
        if isinstance(asset, dict) and asset.get("name") in (zip_name, sum_name):
            url = str(asset.get("browser_download_url", ""))
            if url.startswith(DOWNLOAD_PREFIX):
                urls[asset["name"]] = url
    if len(urls) != 2:
        return None
    return {"version": version, "tag": release["tag_name"], "notes": str(release.get("body") or "").strip()[:MAX_NOTES],
            "published_at": str(release.get("published_at") or "")[:10],
            "zip_url": urls[zip_name], "sum_url": urls[sum_name], "zip_name": zip_name, "sum_name": sum_name}


def _pick_release(releases, current):
    """The newest valid release that is newer than ``current``, or None."""
    entries = [e for e in map(_release_entry, releases if isinstance(releases, list) else []) if e]
    newer = [e for e in entries if parse_version(e["version"]) > current]
    return max(newer, key=lambda e: parse_version(e["version"]), default=None)


# ---------------------------------------------------------------- all versions

def _seen():
    data = update_apply.read_json(_upd() / "seen.json", {})
    return data if isinstance(data, dict) and isinstance(data.get("versions"), dict) else {"versions": {}}


def _remember(releases):
    """Keep every release ever seen, and which of them GitHub has now."""
    if not isinstance(releases, list):
        return
    entries = [e for e in map(_release_entry, releases) if e and parse_version(e["version"]) >= MIN_VERSION]
    data = _seen()
    data["versions"].update({e["version"]: e for e in entries})
    data["online"] = [e["version"] for e in entries]
    data["listed_at"] = update_apply.now_iso()
    update_apply.write_json(_upd() / "seen.json", data)


def _stored():
    """{version: size in bytes} of the copies kept on this computer."""
    found = {}
    folder = update_apply.versions_dir(_data_dir())
    for path in folder.iterdir() if folder.is_dir() else []:
        if parse_version(path.name) and (path / "meta.json").is_file():
            found[path.name] = sum(f.stat().st_size for f in path.rglob("*") if f.is_file())
    return found


def _downgrade_warnings(version, current):
    if version >= current:
        return []
    warnings = []
    if version < (2, 5, 0):
        warnings.append("This version may not read alert rules for Windows logs.")
    if version < (2, 9, 0):
        warnings.append("Saved searches are not shown in this version. They are kept.")
    if version < (2, 10, 0):
        warnings.append("This version has no version list. The update button returns to the newest version.")
    return warnings


def version_list():
    update_apply.archive_previous(_data_dir())
    seen, stored = _seen(), _stored()
    online = set(seen.get("online") or [])
    current = parse_version(current_version())
    numbers = set(seen["versions"]) | set(stored) | {current_version()}
    rows = []
    for version in sorted((v for v in numbers if (parse_version(v) or (0,)) >= MIN_VERSION), key=parse_version, reverse=True):
        entry = seen["versions"].get(version) or {}
        removed = bool(entry) and version not in online
        rows.append({"version": version, "notes": entry.get("notes", ""), "published_at": entry.get("published_at", ""),
                     "installed": version == current_version(), "stored": version in stored, "size": stored.get(version),
                     "removed": removed,
                     "installable": version != current_version() and not removed and (version in online or version in stored),
                     "warnings": _downgrade_warnings(parse_version(version), current)})
    return {"success": True, "versions": rows, "listed_at": seen.get("listed_at")}


def delete_versions(versions):
    """Remove stored copies. Returns (ok, message)."""
    if _pending():
        return False, "An update is waiting for a restart."
    if not _install_lock.acquire(blocking=False):
        return False, "An update is already running."
    try:
        previous = update_apply.previous_info(_data_dir())
        stored = _stored()
        for version in versions:
            if version in stored:
                update_apply.remove(update_apply.versions_dir(_data_dir()) / version)
                if previous and previous["version"] == version:
                    update_apply.remove(update_apply.previous_dir(_data_dir()))
        return True, "Deleted."
    except OSError as error:
        log_problem("Stored version could not be deleted", error)
        return False, "A stored version could not be deleted."
    finally:
        _install_lock.release()


def _do_check():
    """Ask GitHub. Returns (status, message, available or None). Never raises."""
    try:
        with _open(API_URL, "application/vnd.github+json") as response:
            releases = json.loads(_read_limited(response, MAX_API_BYTES).decode("utf-8"))
    except UpdateError:
        return "error", "The update check failed.", None
    except (urllib.error.URLError, OSError, TimeoutError, socket.timeout) as error:
        status, message = _network_message(error)
        if status == "error" or status == "none":
            log_problem("Update check failed", error)
        return status, message, None
    except ValueError as error:
        log_problem("Update check returned unreadable data", error)
        return "error", "The update check failed.", None
    _remember(releases)
    current = parse_version(current_version())
    available = _pick_release(releases, current) if current else None
    if available:
        return "ok", f"Version {available['version']} is available.", available
    return "ok", "You have the latest version.", None


def check_now(manual=True):
    """Run one check and remember the result. Returns the public state."""
    if manual:
        with _lock:
            too_soon = time.monotonic() - _state["last_manual"] < MANUAL_COOLDOWN
            if not too_soon:
                _state["last_manual"] = time.monotonic()
        if too_soon:
            return {**public_state(), "notice": "Wait a moment before checking again."}
    if not _check_lock.acquire(blocking=False):
        return public_state()
    try:
        with _lock:
            _state["checking"] = True
        status, message, available = _do_check()
        changes = {"last_check_at": update_apply.now_iso(), "last_check_status": status, "last_message": message}
        if status == "ok":
            changes["available"] = available
        _save_settings(**changes)
    finally:
        with _lock:
            _state["checking"] = False
        _check_lock.release()
    return public_state()


def _auto_check_due(settings):
    if not settings.get("check_enabled"):
        return False
    last = settings.get("last_check_at")
    try:
        return datetime.now(timezone.utc) - datetime.fromisoformat(last) >= CHECK_INTERVAL
    except (TypeError, ValueError):
        return True


def check_on_start():
    """One check each time the program starts, when checks are turned on."""
    if not read_settings().get("check_enabled"):
        return
    with _lock:
        _state["checking"] = True      # the first page waits for the answer
    threading.Thread(target=check_now, kwargs={"manual": False}, daemon=True).start()


def maybe_auto_check():
    """Start the once-a-day check in the background when it is due."""
    if _state["checking"] or not _auto_check_due(read_settings()):
        return
    with _lock:
        _state["checking"] = True      # shown at once; the check clears it
    threading.Thread(target=check_now, kwargs={"manual": False}, daemon=True).start()


def set_enabled(enabled):
    _save_settings(check_enabled=bool(enabled))
    return public_state()


# ---------------------------------------------------------------- state for the interface

def _pending():
    data = update_apply.read_json(_upd() / "pending.json")
    return data if isinstance(data, dict) and data.get("version") else None


def public_state():
    settings = read_settings()
    available = settings.get("available") if isinstance(settings.get("available"), dict) else None
    current = parse_version(current_version())
    if available and (parse_version(available.get("version")) or (0,)) <= (current or (0,)):
        available = None                                    # installed in the meantime
    pending = _pending()
    with _lock:
        install = dict(_state["install"])
        checking = _state["checking"]
    history = update_apply.read_json(_upd() / "history.json", [])
    return {
        "success": True,
        "current_version": current_version(),
        "enabled": bool(settings.get("check_enabled")),
        "checking": checking,
        "last_check_at": settings.get("last_check_at"),
        "last_message": settings.get("last_message") or "",
        "available": ({"version": available["version"], "notes": available.get("notes", ""),
                       "published_at": available.get("published_at", ""),
                       "page_url": f"https://github.com/{REPO}/releases/tag/{available['tag']}"}
                      if available and _TAG_RE.match(str(available.get("tag", ""))) else None),
        "install": install,
        "pending": ({"kind": pending.get("kind"), "version": pending["version"],
                     "launcher_note": bool(pending.get("launcher_note")),
                     "requirements_installed": bool(pending.get("requirements_installed"))} if pending else None),
        "previous": update_apply.previous_info(_data_dir()),
        "history": (history[-10:][::-1] if isinstance(history, list) else []),
        "launcher": launcher_started(),
    }


# ---------------------------------------------------------------- installing

def _set_phase(phase, message, **extra):
    with _lock:
        _state["install"].update({"phase": phase, "message": message, **extra})


def _check_writable():
    probe = _base_dir() / ".update-write-test"
    try:
        probe.write_text("x")
        probe.unlink()
    except OSError:
        raise UpdateError("The program folder cannot be changed. The update was not started.")


def _download(url, destination, limit):
    deadline = time.monotonic() + DOWNLOAD_DEADLINE
    try:
        with _open(url, "application/octet-stream") as response:
            data = _read_limited(response, limit, deadline)
    except UpdateError:
        raise
    except (urllib.error.URLError, OSError, TimeoutError, socket.timeout) as error:
        log_problem("Update download failed", error)
        raise UpdateError("The update could not be downloaded. Check the internet connection.")
    Path(destination).write_bytes(data)
    return data


def _expected_hash(text, zip_name):
    parts = text.decode("utf-8", errors="replace").strip().split()
    if not parts or not _SHA_RE.match(parts[0]):
        raise UpdateError("The checksum file is not valid. The update was stopped.")
    if len(parts) > 1 and parts[1].lstrip("*") != zip_name:
        raise UpdateError("The checksum file is for a different file. The update was stopped.")
    return parts[0].lower()


def _unsafe(name):
    if not name or "\\" in name or "\x00" in name or name.startswith("/") or re.match(r"^[A-Za-z]:", name):
        return True
    for part in PurePosixPath(name).parts:
        if part in ("..", ".") or ":" in part or part != part.rstrip(" ."):
            return True
    return False


def extract_release(zip_path, destination):
    """Unpack the release into ``destination`` after checking every entry. Raises UpdateError."""
    invalid = UpdateError("The update file is not valid. The update was stopped.")
    destination = Path(destination)
    try:
        archive = zipfile.ZipFile(zip_path)
    except (zipfile.BadZipFile, OSError):
        raise invalid
    with archive:
        infos = archive.infolist()
        if not infos or len(infos) > MAX_FILES or sum(i.file_size for i in infos) > MAX_UNPACKED_BYTES:
            raise invalid
        seen, plan = set(), []
        for info in infos:
            name = info.filename
            if _unsafe(name.rstrip("/")):
                raise invalid
            parts = PurePosixPath(name.rstrip("/")).parts
            if parts[0] != ROOT_NAME:
                raise invalid
            if (info.flag_bits & 0x1) or ((info.external_attr >> 16) & 0o170000) == stat.S_IFLNK:
                raise invalid
            if len(parts) == 1:
                continue
            relative = "/".join(parts[1:])
            if parts[1] not in ALLOWED_TOP:
                raise invalid
            if parts[1] in KEEP_ONLY_PLACEHOLDERS and not info.is_dir():
                if not (relative.endswith("/.gitkeep") or relative.startswith("config/examples/")):
                    raise invalid
            if parts[1] == "config" and len(parts) == 2 and not info.is_dir():
                raise invalid
            if parts[1] in (".gitignore", "version.py", "app.py") and len(parts) > 2:
                raise invalid
            key = relative.lower()
            if key in seen:
                raise invalid
            seen.add(key)
            if not info.is_dir():
                plan.append((info, relative))
        destination.mkdir(parents=True, exist_ok=True)
        root = destination.resolve()
        total = 0
        for info, relative in plan:
            target = (destination / relative).resolve()
            if root != target and root not in target.parents:
                raise invalid
            target.parent.mkdir(parents=True, exist_ok=True)
            written = 0
            with archive.open(info) as source, open(target, "wb") as out:
                while True:
                    chunk = source.read(65536)
                    if not chunk:
                        break
                    written += len(chunk)
                    total += len(chunk)
                    if written > info.file_size + 1024 or total > MAX_UNPACKED_BYTES:
                        raise invalid
                    out.write(chunk)


def _requirements_lines(path):
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    return sorted(line.strip().lower() for line in lines if line.strip() and not line.strip().startswith("#"))


def _run_pip(requirements_file):
    return subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "--quiet",
                           "-r", str(requirements_file)], capture_output=True, timeout=PIP_TIMEOUT)


def _free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def _health_check(staging, version):
    """Start the staged copy on a spare port, with its own empty data folder, and fetch two pages."""
    home = _upd() / "healthcheck"
    update_apply.remove(home)
    home.mkdir(parents=True)
    port = _free_port()
    env = dict(os.environ, SYSMON_DASHBOARD_HOME=str(home), PYTHONDONTWRITEBYTECODE="1")
    env.pop("SYSMON_DASHBOARD_LAUNCHER", None)
    output = open(home / "output.txt", "wb")
    process = subprocess.Popen([sys.executable, str(Path(staging) / "app.py"), "--port", str(port), "--no-browser", "--no-monitor"],
                               cwd=str(staging), env=env, stdout=output, stderr=subprocess.STDOUT)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        deadline = time.monotonic() + HEALTH_TIMEOUT
        while time.monotonic() < deadline:
            if process.poll() is not None:
                break
            try:
                with opener.open(f"http://127.0.0.1:{port}/", timeout=3) as page:
                    body = page.read().decode("utf-8", errors="replace")
                with opener.open(f"http://127.0.0.1:{port}/settings", timeout=3) as page:
                    page.read()
                if f"Version {version}" in body:
                    return
                break
            except (urllib.error.URLError, OSError):
                time.sleep(0.4)
        try:
            tail = (home / "output.txt").read_text(errors="replace")[-1500:]
        except OSError:
            tail = ""
        log_problem(f"Health check of the new version failed. Output: {tail}")
        raise UpdateError("The new version did not start in a test. The current version is unchanged.")
    finally:
        process.terminate()
        try:
            process.wait(8)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        output.close()
        update_apply.remove(home)


def install(release):
    """The whole install flow for one release (from _pick_release). Raises UpdateError with a plain message."""
    upd = _upd()
    staging, download = upd / "staging", upd / "download"
    for folder in (staging, download):
        update_apply.remove(folder)
    download.mkdir(parents=True, exist_ok=True)
    _check_writable()
    if release.get("stored"):
        _set_phase("verifying", "Checking the stored copy…")
        copy = update_apply.versions_dir(_data_dir()) / release["version"]
        try:
            update_apply.verify_previous(_data_dir(), copy)
        except update_apply.PreviousVersionError:
            raise UpdateError("The stored copy is damaged. Delete it and install from GitHub.")
        update_apply.copy_item(copy / "files", staging)
    else:
        _set_phase("downloading", "Downloading…")
        zip_path = download / release["zip_name"]
        sums = _download(release["sum_url"], download / release["sum_name"], MAX_SUM_BYTES)
        data = _download(release["zip_url"], zip_path, MAX_ZIP_BYTES)
        _set_phase("verifying", "Checking the download…")
        if not hmac.compare_digest(hashlib.sha256(data).hexdigest(), _expected_hash(sums, release["zip_name"])):
            raise UpdateError("The download does not match its checksum. The update was stopped.")
        _set_phase("unpacking", "Unpacking…")
        extract_release(zip_path, staging)
    if update_apply.read_version(staging) != release["version"]:
        raise UpdateError("The update file has a different version than the release. The update was stopped.")
    for name in REQUIRED_FILES:
        if not (staging / name).is_file():
            raise UpdateError("The update file is incomplete. The update was stopped.")
    if "update_apply" not in (staging / "app.py").read_text(encoding="utf-8", errors="replace"):
        raise UpdateError("The update file cannot update itself later. The update was stopped.")
    requirements_changed = _requirements_lines(staging / "requirements.txt") != _requirements_lines(_base_dir() / "requirements.txt")
    if requirements_changed:
        _set_phase("requirements", "Installing new requirements. This needs an internet connection…")
        try:
            result = _run_pip(staging / "requirements.txt")
        except (OSError, subprocess.TimeoutExpired) as error:
            log_problem("pip failed", error)
            raise UpdateError("The new requirements could not be installed. The current version is unchanged.")
        if result.returncode != 0:
            log_problem("pip failed: " + result.stderr.decode("utf-8", errors="replace")[-1500:])
            raise UpdateError("The new requirements could not be installed. The current version is unchanged.")
    _set_phase("testing", "Testing the new version…")
    _health_check(staging, release["version"])
    launcher_note = any(
        (staging / name).is_file() and (not (_base_dir() / name).is_file()
                                        or update_apply.file_hash(staging / name) != update_apply.file_hash(_base_dir() / name))
        for name in update_apply.LAUNCHER_FILES)
    update_apply.write_json(upd / "pending.json", {"kind": "update", "version": release["version"], "from": current_version(),
                                                    "created": update_apply.now_iso(), "launcher_note": launcher_note,
                                                    "requirements_installed": requirements_changed})
    update_apply.remove(download)
    _set_phase("ready", "Ready. Restart to finish.", error=None)


def _run_install(release):
    try:
        install(release)
    except UpdateError as error:
        _fail(release, str(error))
    except Exception as error:   # noqa: BLE001
        log_problem("Update failed", error)
        _fail(release, "The update failed. The current version is unchanged.")
    finally:
        _install_lock.release()


def _fail(release, message):
    upd = _upd()
    for folder in (upd / "staging", upd / "download", upd / "healthcheck"):
        update_apply.remove(folder)
    _set_phase("failed", message, error=message, running=False)
    try:
        update_apply.add_history(_data_dir(), {"action": "failed", "from": current_version(), "to": release["version"], "note": message})
    except OSError:
        pass


def start_install(version, wait=False):
    """Begin installing ``version``. Returns (ok, message). Only one update can run at a time."""
    settings = read_settings()
    available = settings.get("available") if isinstance(settings.get("available"), dict) else None
    if not available or available.get("version") != str(version):
        available = None
        row = next((r for r in version_list()["versions"] if r["version"] == str(version) and r["installable"]), None)
        if row:
            available = {"version": row["version"], "stored": True} if row["stored"] else _seen()["versions"][row["version"]]
    if not available:
        return False, "That version is not available. Check for updates again."
    if _pending():
        return False, "An update is already waiting for a restart."
    if not _install_lock.acquire(blocking=False):
        return False, "An update is already running."
    with _lock:
        _state["install"] = {"running": True, "phase": "downloading", "message": "Downloading…", "error": None, "version": available["version"]}
    if wait:
        _run_install(available)
        with _lock:
            _state["install"]["running"] = False
    else:
        def work():
            _run_install(available)
            with _lock:
                _state["install"]["running"] = False
        threading.Thread(target=work, daemon=True).start()
    return True, "Started."


# ---------------------------------------------------------------- rollback and restart

def prepare_rollback(version):
    """Check the saved previous version and schedule it for the next start. Returns (ok, message)."""
    if _pending():
        return False, "An update is already waiting for a restart."
    if not _install_lock.acquire(blocking=False):
        return False, "An update is already running."
    try:
        info = update_apply.previous_info(_data_dir())
        if not info or info["version"] != str(version):
            return False, "There is no previous version to go back to."
        try:
            update_apply.verify_previous(_data_dir())
        except update_apply.PreviousVersionError:
            return False, "The saved previous version is damaged. It cannot be restored."
        update_apply.write_json(_upd() / "pending.json", {"kind": "rollback", "version": info["version"], "from": current_version(),
                                                           "created": update_apply.now_iso()})
        return True, "Ready. Restart to finish."
    finally:
        _install_lock.release()


def _exit_for_restart():
    os._exit(update_apply.RESTART_CODE)


def request_restart():
    """Restart through start.bat when possible. Returns the answer for the interface."""
    if not _pending():
        return {"success": False, "message": "Nothing is waiting to be installed."}
    if launcher_started():
        threading.Timer(1.0, _exit_for_restart).start()
        return {"success": True, "restarting": True, "message": "Restarting…"}
    return {"success": True, "restarting": False, "message": "Restart the dashboard to finish."}
