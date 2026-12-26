"""Apply a staged update or a rollback. Standard library only.

app.py calls ``startup()`` before it imports any of its own modules, so program files
can be replaced safely: nothing from the old version is loaded yet.

How a swap works (rename-based, so it can be undone at every point):

1. The current program files are copied to ``data/previous_version.new``, with a list of
   SHA256 hashes.
2. The new files are copied next to the old ones as ``<name>.update-new``.
3. For each item: ``<name>`` is renamed to ``<name>.update-old``, then
   ``<name>.update-new`` is renamed to ``<name>``.
4. The journal is marked ``committed``. Leftovers are removed and
   ``previous_version.new`` becomes ``previous_version``.

``journal.json`` records how far the swap got. If the process stops in the middle,
``recover()`` puts the old files back (before the commit) or finishes the cleanup (after).
User data (data/, config/ except config/examples, exports/) is never part of a swap.
"""
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

RESTART_CODE = 75   # start.bat starts the dashboard again when it sees this exit code

PROGRAM_FILES = ("app.py", "version.py", "requirements.txt", "LICENSE", "README.md", "CHANGELOG.md")
PROGRAM_DIRS = ("routes", "services", "utils", "static", "templates", "docs", "config/examples")
MANAGED_ITEMS = PROGRAM_FILES + PROGRAM_DIRS
REQUIRED_ITEMS = ("app.py", "version.py", "requirements.txt", "routes", "services", "utils", "static", "templates")
LAUNCHER_FILES = ("start.bat", "Create Desktop Shortcut.bat")   # never replaced while they may be running
HISTORY_LIMIT = 20

_VERSION_RE = re.compile(r"""^__version__\s*=\s*["']([0-9]+\.[0-9]+\.[0-9]+)["']""", re.M)


# ---------------------------------------------------------------- small helpers

def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def updates_dir(data_dir):
    return Path(data_dir) / "updates"


def previous_dir(data_dir):
    return Path(data_dir) / "previous_version"


def read_json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def write_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(data, indent=1), encoding="utf-8")
    os.replace(temporary, path)


def read_version(folder):
    """Version of a program folder, read from version.py without running it."""
    try:
        match = _VERSION_RE.search((Path(folder) / "version.py").read_text(encoding="utf-8"))
    except OSError:
        return None
    return match.group(1) if match else None


def file_hash(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _on_remove_error(function, path, _info):
    os.chmod(path, stat.S_IWRITE)      # Windows refuses to delete read-only files
    function(path)


def remove(path):
    path = Path(path)
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path, onerror=_on_remove_error)
    elif path.exists() or path.is_symlink():
        try:
            path.unlink()
        except PermissionError:
            os.chmod(path, stat.S_IWRITE)
            path.unlink()


def rename(source, target, tries=5):
    """os.replace with a few retries: Windows sometimes holds a file for a moment (virus scanner)."""
    for attempt in range(tries):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if attempt == tries - 1:
                raise
            time.sleep(0.4)


def copy_item(source, target):
    source, target = Path(source), Path(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    if source.is_dir():
        shutil.copytree(source, target, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    else:
        shutil.copy2(source, target)


def tree_manifest(root, items=MANAGED_ITEMS):
    """{relative path: sha256} for every file that belongs to the program items under ``root``."""
    root = Path(root)
    manifest = {}
    for item in items:
        path = root / item
        if path.is_file():
            manifest[item] = file_hash(path)
        elif path.is_dir():
            for found in sorted(path.rglob("*")):
                if found.is_file() and "__pycache__" not in found.parts:
                    manifest[found.relative_to(root).as_posix()] = file_hash(found)
    return manifest


# ---------------------------------------------------------------- history

def add_history(data_dir, entry):
    """Append to the short update history. An entry with an id that is already there is not added twice."""
    path = updates_dir(data_dir) / "history.json"
    history = read_json(path, [])
    if not isinstance(history, list):
        history = []
    if entry.get("id") and any(item.get("id") == entry["id"] for item in history):
        return
    history.append({"time": now_iso(), **entry})
    write_json(path, history[-HISTORY_LIMIT:])


# ---------------------------------------------------------------- previous version

class PreviousVersionError(Exception):
    pass


def previous_info(data_dir):
    meta = read_json(previous_dir(data_dir) / "meta.json")
    if not isinstance(meta, dict) or not meta.get("version"):
        return None
    return {"version": meta["version"], "saved_at": meta.get("saved_at")}


def verify_previous(data_dir, folder=None):
    """Check every saved file against its hash. Returns the meta data or raises PreviousVersionError."""
    folder = Path(folder or previous_dir(data_dir))
    meta = read_json(folder / "meta.json")
    if not isinstance(meta, dict) or not isinstance(meta.get("manifest"), dict) or not meta.get("version"):
        raise PreviousVersionError("missing")
    if tree_manifest(folder / "files") != meta["manifest"]:
        raise PreviousVersionError("changed")
    return meta


# ---------------------------------------------------------------- stored versions

def versions_dir(data_dir):
    return Path(data_dir) / "versions"


def archive_previous(data_dir):
    """Keep a copy of the previous version under its number, so that a later swap does not lose it."""
    info = previous_info(data_dir)
    if not info or not re.fullmatch(r"\d+\.\d+\.\d+", str(info["version"])):
        return
    target = versions_dir(data_dir) / info["version"]
    if (target / "meta.json").is_file():
        return
    temporary = target.with_name(target.name + ".tmp")
    try:
        remove(temporary)
        remove(target)
        copy_item(previous_dir(data_dir), temporary)
        rename(temporary, target)
    except OSError:
        pass      # the copy is a convenience; the update itself must not fail because of it


# ---------------------------------------------------------------- the swap

def _noop(_name):
    return None


def _set_state(journal_path, journal, state):
    journal["state"] = state
    write_json(journal_path, journal)


def apply_swap(base, data_dir, source, kind, to_version, from_version, hook=None):
    """Replace the program files in ``base`` with those in ``source``.

    kind: "update", "rollback" or "restore" (restore = put the old files back after a failed first start;
    it keeps no copy of the broken version). ``hook`` is only for tests: it is called at each step.
    """
    base, data_dir, source = Path(base), Path(data_dir), Path(source)
    hook = hook or _noop
    upd = updates_dir(data_dir)
    journal_path = upd / "journal.json"
    new_previous = Path(data_dir) / "previous_version.new"
    items = [item for item in MANAGED_ITEMS if (source / item).exists() or (base / item).exists()]
    journal = {"id": f"{kind}-{now_iso()}-{to_version}", "state": "copying", "kind": kind,
               "from": from_version, "to": to_version, "started": now_iso()}
    remove(new_previous)
    if kind != "restore":
        for item in items:
            if (base / item).exists():
                copy_item(base / item, new_previous / "files" / item)
        write_json(new_previous / "meta.json", {"version": from_version, "saved_at": now_iso(),
                                                "manifest": tree_manifest(new_previous / "files")})
    hook("backup_done")
    write_json(journal_path, journal)
    for item in items:
        if (source / item).exists():
            remove(base / (item + ".update-new"))
            copy_item(source / item, base / (item + ".update-new"))
    hook("copied")
    _set_state(journal_path, journal, "swapping")
    for item in items:
        target = base / item
        if target.exists():
            rename(target, base / (item + ".update-old"))
            hook(f"moved:{item}")
        placed = base / (item + ".update-new")
        if placed.exists():
            rename(placed, target)
            hook(f"placed:{item}")
    hook("swapped")
    _set_state(journal_path, journal, "committed")
    hook("committed")
    finish_commit(base, data_dir)


def finish_commit(base, data_dir):
    """Clean up after a committed swap. Safe to run again if it was interrupted."""
    base, data_dir = Path(base), Path(data_dir)
    upd = updates_dir(data_dir)
    journal = read_json(upd / "journal.json", {})
    for item in MANAGED_ITEMS:
        remove(base / (item + ".update-old"))
        remove(base / (item + ".update-new"))
    remove(base / "__pycache__")   # cached code of app.py and version.py: a file of the same size and time must not be reused
    new_previous = data_dir / "previous_version.new"
    if new_previous.exists():
        remove(previous_dir(data_dir))
        rename(new_previous, previous_dir(data_dir))
    elif journal.get("kind") == "restore":
        remove(previous_dir(data_dir))
    archive_previous(data_dir)
    action = {"update": "updated", "rollback": "rolled_back", "restore": "restored"}.get(journal.get("kind"), "updated")
    add_history(data_dir, {"id": journal.get("id"), "action": action, "from": journal.get("from"), "to": journal.get("to")})
    remove(upd / "staging")
    remove(upd / "download")
    (upd / "pending.json").unlink(missing_ok=True)
    (upd / "journal.json").unlink(missing_ok=True)


def undo_unfinished(base, data_dir):
    """Put the old program files back after a swap that did not finish."""
    base, data_dir = Path(base), Path(data_dir)
    for item in MANAGED_ITEMS:
        old = base / (item + ".update-old")
        if old.exists():
            remove(base / item)
            rename(old, base / item)
        remove(base / (item + ".update-new"))
    remove(data_dir / "previous_version.new")


def discard_pending(data_dir):
    upd = updates_dir(data_dir)
    (upd / "pending.json").unlink(missing_ok=True)
    remove(upd / "staging")
    remove(upd / "download")


def recover(base, data_dir):
    """Handle a swap that was interrupted. Returns None, "completed" or "undone"."""
    upd = updates_dir(data_dir)
    journal = read_json(upd / "journal.json")
    if journal is None:
        if (upd / "journal.json").exists():      # unreadable journal: treat it as unfinished
            journal = {"state": "swapping"}
        else:
            remove(Path(data_dir) / "previous_version.new")   # a copy that was not finished; nothing was swapped
            return None
    if journal.get("state") == "committed":
        finish_commit(base, data_dir)
        return "completed"
    undo_unfinished(base, data_dir)
    discard_pending(data_dir)
    (upd / "journal.json").unlink(missing_ok=True)
    add_history(data_dir, {"id": journal.get("id"), "action": "interrupted", "from": journal.get("from"), "to": journal.get("to")})
    return "undone"


def apply_pending(base, data_dir, hook=None):
    """Apply a waiting update or rollback. Returns None if nothing waits, else a result dict."""
    base, data_dir = Path(base), Path(data_dir)
    upd = updates_dir(data_dir)
    pending = read_json(upd / "pending.json")
    if not isinstance(pending, dict):
        return None
    kind, to_version = pending.get("kind"), pending.get("version")
    from_version = read_version(base)
    result = {"ok": False, "kind": kind, "from": from_version, "to": to_version}
    try:
        if kind == "update":
            source = upd / "staging"
            if read_version(source) != to_version:
                raise ValueError("staged version does not match")
        elif kind == "rollback":
            source = previous_dir(data_dir) / "files"
            if verify_previous(data_dir)["version"] != to_version:
                raise ValueError("previous version does not match")
        else:
            raise ValueError("unknown kind")
        apply_swap(base, data_dir, source, kind, to_version, from_version, hook=hook)
        result["ok"] = True
    except Exception as error:   # noqa: BLE001 - whatever happens, the old files must come back
        print(f"The update could not be applied ({type(error).__name__}). The old version is kept.", file=sys.stderr)
        try:
            undo_unfinished(base, data_dir)
            discard_pending(data_dir)
            (upd / "journal.json").unlink(missing_ok=True)
            add_history(data_dir, {"action": "failed", "from": from_version, "to": to_version})
        except Exception as inner:   # noqa: BLE001
            print(f"Cleanup after the failed update also failed ({type(inner).__name__}).", file=sys.stderr)
    return result


# ---------------------------------------------------------------- program start

def started_marker(data_dir):
    return updates_dir(data_dir) / "started.json"


def mark_started(data_dir, version):
    """Called by the running application once it is up. Proves that a new version can start."""
    write_json(started_marker(data_dir), {"version": version, "time": now_iso()})


def _run_app(base, args):
    return subprocess.call([sys.executable, str(Path(base) / "app.py"), *args], cwd=str(base))


def startup(argv=None, run=None):
    """First thing app.py does. Finishes or undoes an interrupted swap, then applies a waiting update.

    After a swap the new files are started in a fresh process, and this process ends with its exit code.
    If the new version never comes up, the old one is restored and started instead.
    """
    from utils import paths
    base, data_dir = paths.BASE_DIR, paths.DATA_DIR
    args = list(sys.argv[1:] if argv is None else argv)
    run = run or _run_app
    try:
        recover(base, data_dir)
        result = apply_pending(base, data_dir)
    except Exception as error:   # noqa: BLE001 - never stop the dashboard because of the updater
        print(f"Update check at start failed ({type(error).__name__}).", file=sys.stderr)
        return
    if result is None:
        return
    if not result["ok"]:
        print("The update could not be applied. The old version starts.")
        return
    labels = {"update": "Updated", "rollback": "Went back"}
    print(f"{labels.get(result['kind'], 'Changed')} from {result['from']} to {result['to']}. Starting the new files...")
    started_marker(data_dir).unlink(missing_ok=True)
    code = run(base, args)
    if code in (0, RESTART_CODE) or started_marker(data_dir).exists():
        sys.exit(code)
    # The new version stopped before it was running: bring the old files back.
    print("The new version did not start. Restoring the old version...")
    previous = verify_previous_safe(data_dir)
    if previous is None:
        sys.exit(code)
    try:
        apply_swap(base, data_dir, previous_dir(data_dir) / "files", "restore", previous["version"], result["to"])
    except Exception as error:   # noqa: BLE001
        print(f"Restoring failed ({type(error).__name__}).", file=sys.stderr)
        undo_unfinished(base, data_dir)
        sys.exit(code)
    add_history(data_dir, {"action": "failed_start", "from": result["from"], "to": result["to"]})
    sys.exit(run(base, args))


def verify_previous_safe(data_dir):
    try:
        return verify_previous(data_dir)
    except PreviousVersionError:
        return None
