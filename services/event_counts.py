"""Totals per log and event type, and counts over time.

Each log is read once; later calls read only the new events and drop the ones Windows has
overwritten. A call stops after a short time budget, so a large log is counted over several calls.
"""
import heapq
import threading
import time
from bisect import bisect_left, bisect_right
from collections import Counter, deque
from datetime import datetime, timezone
from operator import itemgetter

from services import event_service, log_sources, sysmon_schema as schema, windows_events
from services.combined_events import SYSMON, _problem
from utils.timeparse import parse_time

BATCH = 1000
BUDGET = 1.5       # seconds of reading per call

_lock = threading.RLock()      # place() asks for row numbers while it holds the lock
_logs = {}         # source -> {"rows": deque of (record number, event number, time), "last_time", "names"}


def reset():
    global _ordered
    with _lock:
        _ordered = (None, [])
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
            moment = parse_time(event["time"])
            rows.append((int(event["record_id"]), number, moment.timestamp() if moment else None))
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
            numbers = Counter(row[1] for row in entry["rows"])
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


_ordered = (None, [])      # the last list put in order, for the next look-up in it


def place(sources, row, types=None, start=None, end=None, anchor=None, budget=None, at=None):
    """Where row ``row`` (0 = newest) of the event list is, without reading the events before it.

    The index already holds every record number and time, so it is put in the same order as the list
    (``combined_events`` merges the logs the same way). ``anchor`` ({source: newest record}) keeps a
    list that is being read from moving when new events arrive. ``position`` is the ``cursor`` to pass
    to the list to get the rows from ``row`` on.
    """
    global _ordered
    low, high = start.timestamp() if start else None, end.timestamp() if end else None
    deadline = time.monotonic() + (BUDGET if budget is None else budget)
    found, problems, done = [], [], True
    with _lock:
        for source in sources:
            try:
                if anchor and source not in anchor:
                    continue                                      # it had no events when the list was begun
                entry = _logs.get(source) if anchor else None     # already counted: no reading at all
                if not entry:
                    entry, finished = _update(source, deadline)
                    done = done and finished
            except event_service.EventLogError as error:
                problems.append(_problem(source, error))
                continue
            rows = entry["rows"]
            if rows:
                top = (anchor or {}).get(source) or rows[-1][0]
                found.append((source, top, rows))
        key = (tuple(sources), tuple(types or ()), low, high,
               tuple((source, top, len(rows), rows[0][0]) for source, top, rows in found))
        if _ordered[0] != key:
            lists = []
            for source, top, rows in found:
                wanted = set(types) if types and source == SYSMON else None
                lists.append([(moment or 0.0, record, source) for record, number, moment in reversed(rows)
                              if record <= top and (wanted is None or number in wanted)
                              and (low is None or (moment or 0) >= low) and (high is None or (moment or 0) <= high)])
            merged = list(heapq.merge(*lists, key=itemgetter(0), reverse=True))
            position = {items[0][2]: items[0][1] + 1 for items in lists if items}
            _ordered = (key, merged, position)
        _, merged, heads = _ordered
        found_at = None
        numbers = numbering(sources, anchor) if at else None
        if numbers and merged:       # the first row of this list at or after row ``at`` of the whole log
            first, last = 0, len(merged) - 1
            while first < last:
                middle = (first + last) // 2
                if (numbers[0](merged[middle][2], merged[middle][1]) or 0) < at:
                    first = middle + 1
                else:
                    last = middle
            found_at, row = first, first
        row = max(0, min(row, len(merged)))
        position = dict(heads)
        missing = set(position)
        for index in range(row - 1, -1, -1):     # per log, the last record before the row
            _, record, source = merged[index]
            if source in missing:
                position[source] = record
                missing.discard(source)
                if not missing:
                    break
    return {"done": done, "total": len(merged), "row": row, "found": found_at, "numbers": numbers[1] if numbers else None, "position": position,
            "anchor": {source: top for source, top, _ in found}, "problems": problems}


def numbering(sources, anchor=None, budget=None):
    """The row number (1 = newest) an event has in the list without filters and search.

    Returns (number(source, record_id), anchor, total), or None while a large log is still counted.
    ``anchor`` ({source: newest record}) keeps the numbers of a list that is already on screen.
    """
    deadline = time.monotonic() + (BUDGET if budget is None else budget)
    logs, tops = [], {}
    with _lock:
        for source in sources:
            try:
                entry, finished = _update(source, deadline)
            except event_service.EventLogError:
                continue
            if not finished:
                return None
            if not entry["rows"]:
                continue
            records = [row[0] for row in entry["rows"]]
            tops[source] = (anchor or {}).get(source) or records[-1]
            count = bisect_right(records, tops[source])
            logs.append((source, records[:count], [row[2] or 0.0 for row in list(entry["rows"])[:count]]))
    order = [source for source, _, _ in logs]

    def number(source, record):
        if source not in order:
            return None
        own = order.index(source)
        _, records, moments = logs[own]
        at = bisect_left(records, record)
        if at >= len(records) or records[at] != record:
            return None
        newer = len(records) - at - 1
        for index, (_, _, others) in enumerate(logs):
            if index != own:     # at the same moment, the log listed first comes first
                cut = bisect_left if index < own else bisect_right
                newer += len(others) - cut(others, moments[at])
        return newer + 1

    return number, tops, sum(len(records) for _, records, _ in logs)


# Bar widths people read easily: seconds, minutes, hours, days.
WIDTHS = (1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200,
          86400, 172800, 604800, 1209600, 2592000, 7776000, 31536000)


def timeline(sources, start=None, end=None, types=None, buckets=120, budget=None, refresh=True, offset=None, clamp=False, align=()):
    """Events over time, per log. Without ``start`` / ``end``: from the first event to the last.

    ``types`` (Sysmon event numbers) narrows Sysmon only, as it does in the event list.
    With ``offset`` (seconds east of UTC) bars have a round width and start on the local clock.
    ``first`` and ``last`` are those of the whole log, whatever range is asked for.
    """
    deadline = time.monotonic() + (BUDGET if budget is None else budget)
    low, high = start.timestamp() if start else None, end.timestamp() if end else None
    found, problems, done = [], [], True
    earliest = latest = None
    with _lock:
        for source in sources:
            key = "sysmon" if source == SYSMON else source
            wanted = set(types) if types and source == SYSMON else None
            try:
                if refresh:
                    entry, finished = _update(source, deadline)
                else:
                    entry, finished = _logs.get(source) or {"rows": ()}, True
            except event_service.EventLogError as error:
                problems.append(_problem(source, error))
                continue
            done = done and finished
            times = [moment for _, number, moment in entry["rows"]
                     if moment is not None and (wanted is None or number in wanted)]
            if times:
                earliest = min(times) if earliest is None else min(earliest, min(times))
                latest = max(times) if latest is None else max(latest, max(times))
            found.append((key, [moment for moment in times
                                if (low is None or moment >= low) and (high is None or moment <= high)]))
    by_source = {key: len(times) for key, times in found}
    total = sum(by_source.values())
    result = {"done": done, "total": total, "by_source": by_source, "problems": problems,
              "bars": [], "bucket_seconds": 1, "start": None, "end": None, "first": None, "last": None}
    iso = lambda stamp: datetime.fromtimestamp(stamp, timezone.utc).isoformat()  # noqa: E731
    if earliest is not None:
        result.update(first=iso(earliest), last=iso(latest))
    every = [moment for _, times in found for moment in times]
    if not every and (low is None or high is None):
        return result
    if clamp and low is not None and earliest is not None:
        low = max(low, earliest)        # no empty stretch from before the log began
    first = int(low if low is not None else min(every))
    last = high if high is not None else (max(every) if every else time.time())
    span = max(last - first, 1)
    # A chosen range is cut into equal slices; the whole log also has room for its last event.
    width = max(1, -int(-(span if high is not None else span + 1) // buckets))
    origin = first
    if offset is not None:
        width = next((w for w in WIDTHS if w >= span / buckets), WIDTHS[-1])
        # Bars must start and end where the selection does, so prefer a width that cuts exactly there.
        if align and any((edge + offset) % width for edge in align):
            fitting = [w for w in WIDTHS if w < width and span / w <= buckets * 2 and not any((edge + offset) % w for edge in align)]
            width = max(fitting, default=width)
        origin = (first + offset) // width * width - offset
    size = (max(1, -int(-(last - origin) // width)) if high is not None else int((last - origin) // width) + 1)
    bars = [{"start": iso(origin + i * width), "counts": {}} for i in range(size)]
    for key, times in found:
        for index, count in Counter(min(size - 1, max(0, int((moment - origin) // width))) for moment in times).items():
            bars[index]["counts"][key] = count
    result.update(bars=bars, bucket_seconds=width, start=iso(first), end=iso(last))
    return result
