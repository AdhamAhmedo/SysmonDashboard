"""Searches saved under a name, optionally in folders ("group" is the folder path, "A/B"). Kept in the
data folder, so updates keep them."""
import json
import threading

from utils import paths
from utils.validators import InputError

MAX_SEARCHES = 200
LIMITS = {"name": 40, "group": 200, "query": 500}
_lock = threading.Lock()


def load():
    try:
        data = json.loads(paths.SAVED_SEARCHES_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [s for s in data if isinstance(s, dict) and all(isinstance(s.get(k), str) for k in LIMITS)] \
        if isinstance(data, list) else []


def save(items):
    """Replace the whole list. The same name in the same group is kept once (the last one)."""
    if not isinstance(items, list):
        raise InputError("Send a list of searches.")
    found = {}
    for item in items:
        if not isinstance(item, dict):
            raise InputError("A saved search is not valid.")
        clean = {key: str(item.get(key) or "").strip() for key in LIMITS}
        clean["group"] = "/".join(part.strip() for part in clean["group"].split("/") if part.strip())
        if any(len(part) > LIMITS["name"] for part in clean["group"].split("/")):
            raise InputError(f"A folder name is longer than {LIMITS['name']} characters.")
        if not clean["name"] or not clean["query"]:
            raise InputError("A saved search needs a name and a search.")
        for key, limit in LIMITS.items():
            if len(clean[key]) > limit:
                raise InputError(f"The {key} is longer than {limit} characters.")
        found[(clean["group"].casefold(), clean["name"].casefold())] = clean
    if len(found) > MAX_SEARCHES:
        raise InputError(f"No more than {MAX_SEARCHES} searches can be saved.")
    result = sorted(found.values(), key=lambda s: (s["group"].casefold(), s["name"].casefold()))
    with _lock:
        paths.ensure_project_directories()
        paths.atomic_write_text(paths.SAVED_SEARCHES_FILE, json.dumps(result, indent=2, ensure_ascii=False))
    return result
