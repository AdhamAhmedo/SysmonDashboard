"""Totals per log and event type.

Each log is read once; later calls read only the new events and drop the ones Windows has
overwritten. A call stops after a short time budget, so a large log is counted over several calls.
"""
import threading
import time
from collections import Counter, deque

from services import event_service, log_sources, sysmon_schema as schema, windows_events
from services.combined_events import SYSMON, _problem

BATCH = 1000
BUDGET = 1.5       # seconds of reading per call

_lock = threading.Lock()
_logs = {}         # source -> {"rows": deque of (record number, event number), "last_time", "names"}


def reset():
    with _lock:
        _logs.clear()


def _update(source, deadline):
    """Bring one log up to date. Returns (entry, finished)."""
    channel = None if source == SYSMON else source
    ids = None if source == SYSMON else log_sources.important_ids(source)

    def read(**options):
        return event_service.query_page(channel=channel, **options)

    newest = read(ids=ids, count=1)
    if not newest:
        _logs.pop(source, None)
        return {"rows": deque(), "names": {}}, True
    entry = _logs.get(source)
    if entry and entry["rows"]:
        # A cleared log starts its numbers again: the last counted event must still be the same one.
        same = read(record_id=entry["rows"][-1][0], count=1)
        if not same or same[0]["time"] != entry["last_time"]:
            entry = None
    if not entry:
        entry = _logs[source] = {"rows": deque(), "last_time": None, "names": {}}
    rows = entry["rows"]
    if rows:
        oldest = read(ids=ids, count=1, newest_first=False)
        first = int(oldest[0]["record_id"]) if oldest else 0
        while rows and rows[0][0] < first:
            rows.popleft()
    target = int(newest[0]["record_id"])
    while not rows or rows[-1][0] < target:
        batch = read(ids=ids, after=rows[-1][0] if rows else None, count=BATCH, newest_first=False)
        for event in batch:
            number = int(event["id"]) if str(event["id"]).isdigit() else 0
            rows.append((int(event["record_id"]), number))
            if channel and number not in entry["names"]:
                entry["names"][number] = windows_events.apply(
                    dict(event), source, log_sources.label(source))["type_name"]
        if batch:
            entry["last_time"] = batch[-1]["time"]
        if len(batch) < BATCH:
            return entry, True
        if time.monotonic() >= deadline:
            return entry, rows[-1][0] >= target
    return entry, True


def counts(sources, budget=None):
    deadline = time.monotonic() + (BUDGET if budget is None else budget)
    result, problems, done = [], [], True
    with _lock:
        for source in sources:
            try:
                entry, finished = _update(source, deadline)
            except event_service.EventLogError as error:
                problems.append(_problem(source, error))
                continue
            done = done and finished
            numbers = Counter(number for _, number in entry["rows"])
            item = {"key": "sysmon" if source == SYSMON else source,
                    "label": "Sysmon" if source == SYSMON else log_sources.label(source),
                    "total": len(entry["rows"]),
                    "types": [{"id": number, "name": entry["names"].get(number, ""), "count": count}
                              for number, count in sorted(numbers.items(), key=lambda p: (-p[1], p[0]))]}
            if source == SYSMON:
                item["groups"] = {name: sum(numbers[i] for i in group["ids"])
                                  for name, group in schema.CATEGORIES.items()}
            result.append(item)
    return {"done": done, "total": sum(item["total"] for item in result), "sources": result,
            "problems": problems}
