"""Events of the last 24 hours, per log and per hour, for the Overview.

Each log is read back once, newest first; later calls read only the new events. A call stops after a
short time budget, so a busy log is counted over several calls.
"""
import threading
import time
from collections import Counter
from datetime import datetime, timedelta, timezone

from services import event_service, log_sources
from services.combined_events import SYSMON, _problem
from utils.timeparse import parse_time

BATCH = 1000
BUDGET = 1.0          # seconds of reading per call
MAX_GAP = 20000       # with more unread new events than this, count the day again

_lock = threading.Lock()
_logs = {}            # source -> {"minutes", "high", "high_time", "cursor", "full"}


def reset():
    with _lock:
        _logs.clear()


def _add(entry, event, since):
    """Count one event. False when it is older than the day."""
    moment = parse_time(event["time"])
    if moment is None:
        return True
    if moment < since:
        return False
    entry["minutes"][int(moment.timestamp() // 60)] += 1
    return True


def _update(source, since, deadline):
    """Bring one log up to date. Returns (minute counts, finished)."""
    channel = None if source == SYSMON else source
    ids = None if source == SYSMON else log_sources.important_ids(source)

    def read(**options):
        return event_service.query_page(channel=channel, **options)

    newest = read(ids=ids, count=1)
    if not newest:
        _logs.pop(source, None)
        return Counter(), True
    top = int(newest[0]["record_id"])
    entry = _logs.get(source)
    if entry:
        # A cleared log starts its numbers again: the last counted event must still be the same one.
        same = read(record_id=entry["high"], count=1)
        if (same and same[0]["time"] != entry["high_time"]) or top < entry["high"] or top - entry["high"] > MAX_GAP:
            entry = None
    if not entry:
        entry = _logs[source] = {"minutes": Counter(), "high": top, "high_time": newest[0]["time"],
                                 "cursor": top + 1, "full": False}
    while entry["high"] < top:
        batch = read(ids=ids, after=entry["high"], count=BATCH, newest_first=False)
        for event in batch:
            _add(entry, event, since)
        if batch:
            entry["high"], entry["high_time"] = int(batch[-1]["record_id"]), batch[-1]["time"]
        if len(batch) < BATCH:
            break
        if time.monotonic() >= deadline:
            return entry["minutes"], False
    while not entry["full"]:
        batch = read(ids=ids, before=entry["cursor"], count=BATCH)
        older = 0
        for event in batch:
            older += not _add(entry, event, since)
        if batch:
            entry["cursor"] = int(batch[-1]["record_id"])
        # Times are not strictly in order, so stop only when the end of a batch is clearly past the day.
        entry["full"] = len(batch) < BATCH or older > BATCH // 2
        if time.monotonic() >= deadline:
            break
    return entry["minutes"], entry["full"]


def counts(sources, now=None, budget=None):
    now = now or datetime.now(timezone.utc)
    since = now - timedelta(hours=24)
    deadline = time.monotonic() + (BUDGET if budget is None else budget)
    hours = [{"start": (since + timedelta(hours=i)).replace(microsecond=0).isoformat(), "counts": {}}
             for i in range(24)]
    by_source, problems, done = {}, [], True
    with _lock:
        for source in sources:
            key = "sysmon" if source == SYSMON else source
            try:
                minutes, finished = _update(source, since, deadline)
            except event_service.EventLogError as error:
                problems.append(_problem(source, error))
                continue
            done = done and finished
            first = int(since.timestamp() // 60)
            total = 0
            for minute, count in list(minutes.items()):
                if minute < first:          # it left the day since it was counted
                    del minutes[minute]
                    continue
                slot = hours[min(23, (minute - first) // 60)]["counts"]
                slot[key] = slot.get(key, 0) + count
                total += count
            by_source[key] = total
    return {"done": done, "total": sum(by_source.values()), "by_source": by_source, "hours": hours,
            "problems": problems}
