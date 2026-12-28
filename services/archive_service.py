"""Named archives (folders, also inside each other) for archived alerts.

Alerts stay in the archive file; each may carry the id of its folder. Alerts without one (older
archives) are shown under "Unsorted" (id "")."""
import json
import uuid

from services import alert_service as A
from utils import paths


def _file():
    return paths.ALERT_ARCHIVE_FILE.with_name("archives.json")


def folders():
    data = A._read_json(_file(), [])
    return data if isinstance(data, list) else []


def _require(folder_id):
    if folder_id and not any(f["id"] == folder_id for f in folders()):
        raise ValueError("That archive no longer exists.")
    return folder_id


def _lines():
    try:
        return paths.ALERT_ARCHIVE_FILE.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []


def _alerts():
    out = []
    for line in _lines():
        try:
            out.append(json.loads(line))
        except ValueError:
            continue
    return out


def listing(folder_id=""):
    known = {f["id"] for f in folders()}
    counts, shown = {}, []
    for alert in _alerts():
        where = alert.get("archive") if alert.get("archive") in known else ""
        counts[where] = counts.get(where, 0) + 1
        if where == folder_id:
            shown.append(A._public(alert))
    return {"folders": [{**f, "count": counts.get(f["id"], 0)} for f in folders()],
            "unsorted": counts.get("", 0), "alerts": shown[::-1]}


def create(name, parent=""):
    name = " ".join(str(name or "").split())[:80]
    if not name:
        raise ValueError("Type a name for the archive.")
    with A._lock:
        _require(parent)
        folder = {"id": uuid.uuid4().hex[:12], "name": name, "parent": parent or ""}
        paths.ensure_project_directories()
        A._write_json(_file(), folders() + [folder])
    return folder


def move_folder(folder_id, parent):
    with A._lock:
        _require(parent)
        items = folders()
        by_id = {f["id"]: f for f in items}
        if folder_id not in by_id:
            raise ValueError("That archive no longer exists.")
        step = parent
        while step:
            if step == folder_id:
                raise ValueError("An archive cannot go inside itself.")
            step = by_id.get(step, {}).get("parent", "")
        by_id[folder_id]["parent"] = parent or ""
        A._write_json(_file(), items)


def delete_folder(folder_id, force=False):
    """An archive with something inside is removed only with ``force``, together with all of it."""
    if force:
        _require(folder_id or "-")
        inside = {folder_id}
        while True:
            more = {f["id"] for f in folders() if f.get("parent") in inside} - inside
            if not more:
                break
            inside |= more
        ids = [a["id"] for a in _alerts() if a.get("archive") in inside and a.get("id")]
        if ids:
            A.delete_alerts(ids)
        with A._lock:
            A._write_json(_file(), [f for f in folders() if f["id"] not in inside])
        return
    with A._lock:
        items = folders()
        if any(f["parent"] == folder_id for f in items) or any(a.get("archive") == folder_id for a in _alerts()):
            raise ValueError("Only an empty archive can be removed.")
        A._write_json(_file(), [f for f in items if f["id"] != folder_id])


def move_alerts(ids, folder_id):
    """Move archived alerts between archives."""
    with A._lock:
        _require(folder_id)
        wanted, lines, moved = set(ids), [], 0
        for line in _lines():
            try:
                alert = json.loads(line)
            except ValueError:
                alert = None
            if alert and alert.get("id") in wanted:
                alert["archive"] = folder_id
                line = json.dumps(alert, ensure_ascii=False)
                moved += 1
            lines.append(line)
        paths.atomic_write_text(paths.ALERT_ARCHIVE_FILE, "".join(line + "\n" for line in lines))
    return moved


def archive_alerts(folder_id, ids=None):
    """Move alerts from the Alerts list into an archive. ids=None means all of them."""
    with A._lock:
        _require(folder_id)
        history = A._read_json(paths.ALERT_HISTORY_FILE, [])
        history = history if isinstance(history, list) else []
        if ids is None:
            chosen, rest = history, []
        else:
            wanted = set(ids)
            chosen = [a for a in history if a.get("id") in wanted]
            rest = [a for a in history if a.get("id") not in wanted]
        A._append_archive([{**a, "archive": folder_id} for a in reversed(chosen)])
        A._write_json(paths.ALERT_HISTORY_FILE, rest)
        if ids is None:     # same effect on the monitor as "Archive all" had before
            now = A.datetime.now(A.timezone.utc).isoformat()
            A.update_state(cleared_at=now, ignore_before=now, hits={})
    return len(chosen)


def rename(folder_id, name):
    name = " ".join(str(name or "").split())[:80]
    if not name:
        raise ValueError("Type a name for the archive.")
    with A._lock:
        items = folders()
        for folder in items:
            if folder["id"] == folder_id:
                folder["name"] = name
                A._write_json(_file(), items)
                return
        raise ValueError("That archive no longer exists.")


def restore_alerts(ids):
    """Move archived alerts back to the Alerts list."""
    with A._lock:
        wanted, keep, back = set(ids), [], []
        for line in _lines():
            try:
                alert = json.loads(line)
            except ValueError:
                alert = None
            if alert and alert.get("id") in wanted:
                alert.pop("archive", None)
                back.append(alert)
            else:
                keep.append(line)
        history = A._read_json(paths.ALERT_HISTORY_FILE, [])
        history = history if isinstance(history, list) else []
        if len(history) + len(back) > A.MAX_HISTORY:
            raise ValueError("The Alerts list is full. Archive some alerts first.")
        # written to the list first: an interruption can leave a copy, but cannot lose an alert
        A._write_json(paths.ALERT_HISTORY_FILE, sorted(back + history, key=A._event_sort_key, reverse=True))
        paths.atomic_write_text(paths.ALERT_ARCHIVE_FILE, "".join(line + "\n" for line in keep))
    return len(back)
