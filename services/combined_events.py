"""Events from more than one log, merged by time.

Record numbers are separate in every log, so a page position is one record number per log.
A source is ``"sysmon"`` or the name of a Windows log.
"""
import heapq
import time
from collections import Counter

from services import event_service as events
from services import field_filter
from services import log_sources, windows_events
from utils.cache import cached
from utils.timeparse import parse_time
from utils.validators import InputError

SYSMON = "sysmon"


def choose(view=None, log=None):
    """The sources to read, from the settings and the choices made on the page.

    ``log`` narrows the Windows logs (one name, or several separated by commas). Sysmon stays
    unless the view is Windows only.
    """
    settings = log_sources.load()
    sysmon = [SYSMON] if settings["sysmon"] else []
    windows = list(settings["logs"]) if settings["windows"] else []
    if log:
        chosen = [name for name in log.split(",") if name]
        if any(name not in windows for name in chosen):
            raise InputError("That log is not turned on.")
        windows = chosen
    if view == "sysmon" and sysmon:
        return sysmon
    if view == "windows" and settings["windows"]:
        return windows
    return sysmon + windows


def _problem(source, error):
    name = "Sysmon" if source == SYSMON else log_sources.label(source)
    reason = {"access_denied": "no permission. Run the dashboard as administrator.",
              "not_found": "not found on this computer."}.get(error.kind, "could not be read.")
    return f"{name}: {reason}"


COUNT_BUDGET = 1.5     # seconds of reading per counting call


def _convert(event, source):
    if source == SYSMON:
        event.update(source="", log="Sysmon", type_name="")
        return event
    return windows_events.apply(event, source, log_sources.label(source))


def _stream(source, before, size, since, until, types=None):
    """(event, source) newest first, read in batches only as far as the caller goes."""
    channel = None if source == SYSMON else source
    ids = types if source == SYSMON else log_sources.important_ids(source)     # types are Sysmon's
    cursor = before
    while True:
        batch = events.query_range(ids=ids, before=cursor, count=size, time_from=since, time_to=until,
                                   channel=channel)
        for event in batch:
            too_new, too_old = events._outside(event, since, until)
            if too_old:
                return
            if not too_new:
                yield _convert(event, source), source
        if len(batch) < size:
            return
        cursor = int(batch[-1]["record_id"])


def _moment(item):
    moment = parse_time(item[0]["time"])
    return moment.timestamp() if moment else 0.0


def _merged(sources, cursor, size, since, until, problems, types=None, heads=None):
    """All sources as one newest-first stream. A log that cannot be read is reported and left out."""
    errors = []

    def safe(source):
        try:
            for item in _stream(source, cursor.get(source), size, since, until, types):
                if heads is not None:
                    heads.setdefault(source, int(item[0]["record_id"]))
                yield item
        except events.EventLogError as error:
            errors.append(error)
            problems.append(_problem(source, error))

    yield from heapq.merge(*[safe(s) for s in sources], key=_moment, reverse=True)
    if errors and len(errors) == len(sources):
        raise events.EventLogError(" ".join(problems), errors[0].kind)


def search(sources, text=None, since=None, until=None, limit=100, cursor=None, types=None, fields=()):
    matcher, highlight = field_filter.build(text)
    size = events.PAGE_BATCH if matcher else limit + 1
    position = dict(cursor or {})
    matches, problems, scanned, more, capped = [], [], 0, False, False
    heads = {}
    for event, source in _merged(sources, position, size, since, until, problems, types, heads):
        if len(matches) >= limit:
            more = True
            break
        if scanned >= events.SEARCH_SCAN_CAP:
            more = capped = True
            break
        scanned += 1
        position[source] = int(event["record_id"])
        if not matcher or matcher(event):
            matches.append(event)
    # A log not reached yet keeps its place too, so reading this position again gives the same events.
    for source, head in heads.items():
        position.setdefault(source, head + 1)
    return {"events": events._painted(matches, [events.to_list_item(e, fields) for e in matches]), "next_cursor": position if more else None,
            "more": more, "scanned": scanned, "scan_capped": capped, "problems": problems,
            "highlight": highlight}


def count_matches(sources, text=None, since=None, until=None, cursor=None, types=None, budget=None):
    """Count every event that matches. One call stops after a short time budget;
    pass ``next_cursor`` back until ``done``."""
    matcher, _ = field_filter.build(text)
    deadline = time.monotonic() + (COUNT_BUDGET if budget is None else budget)
    position = dict(cursor or {})
    matched, problems, done = 0, [], True
    for event, source in _merged(sources, position, events.PAGE_BATCH, since, until, problems, types):
        position[source] = int(event["record_id"])
        if not matcher or matcher(event):
            matched += 1
        if time.monotonic() >= deadline:
            done = False
            break
    return {"matched": matched, "done": done, "next_cursor": None if done else position,
            "problems": problems}


def positions(sources, text=None, since=None, until=None, cursor=None, types=None, step=100, want=1, budget=None, reached=None):
    """Walk ``want`` matches onward and note the place after every ``step`` of them (to jump to a row).

    One call stops after a short time budget; pass ``next_cursor`` back until ``done``. It only stops
    on a noted place, so the steps of the next call line up.
    """
    matcher, _ = field_filter.build(text)
    deadline = time.monotonic() + (COUNT_BUDGET if budget is None else budget)
    position, heads = dict(cursor or {}), {}
    noted, matched, done, problems, stopped = [], 0, True, [], False
    for event, source in _merged(sources, position, events.PAGE_BATCH, since, until, problems, types, heads):
        position[source] = int(event["record_id"])
        if matcher and not matcher(event):
            continue
        matched += 1
        if matched % step == 0:
            for name, head in heads.items():
                position.setdefault(name, head + 1)
            noted.append(dict(position))
            if matched < want and time.monotonic() >= deadline:
                done = False
                break
        if matched >= want:
            break
        if reached and reached(source, int(event["record_id"])):
            stopped = True
            break
    return {"reached": stopped, "cursors": noted, "matched": matched, "done": done, "next_cursor": None if done else noted[-1],
            "problems": problems}


def readable(sources):
    """Split the sources into the ones that can be read now and messages about the others."""
    ok, problems, errors = [], [], []
    for source in sources:
        try:
            events.query_range(count=1, channel=None if source == SYSMON else source)
            ok.append(source)
        except events.EventLogError as error:
            errors.append(error)
            problems.append(_problem(source, error))
    if errors and not ok:
        raise events.EventLogError(" ".join(problems), errors[0].kind)
    return ok, problems


def iterate(sources, limit=None, since=None, until=None, types=None):
    """Events from the sources, newest first, for exports."""
    remaining = events.EXPORT_CAP if limit is None else min(int(limit), events.EXPORT_CAP)
    for event, _ in _merged(sources, {}, min(events.PAGE_BATCH, remaining), since, until, [], types):
        if remaining <= 0:
            return
        yield event
        remaining -= 1


def summary(sources, since=None, until=None, types=None):
    """Counts over time for the chart on the Events page."""
    sample = events.SUMMARY_SAMPLE
    stamp = lambda m: m.replace(microsecond=0).isoformat() if m else None  # noqa: E731

    def compute():
        problems, found = [], []
        for event, _ in _merged(sources, {}, min(events.PAGE_BATCH, sample), since, until, problems, types):
            found.append(event)
            if len(found) >= sample:
                break
        timeline, width = events._timeline(found, start=since, end=until)
        return {"sample_size": len(found), "sample_limit": sample, "truncated": len(found) >= sample,
                "counts_by_source": dict(Counter(e["log"] for e in found)),
                "newest": found[0]["time"] if found else None, "oldest": found[-1]["time"] if found else None,
                "timeline": timeline, "bucket_seconds": width, "range_start": stamp(since),
                "range_end": stamp(until), "problems": problems}

    return cached(("combined", tuple(sources), tuple(types or ()), stamp(since), stamp(until)), events.SUMMARY_TTL, compute)


def get_event(record_id, log):
    """One Windows event with all its details. Only logs that are turned on can be read."""
    choose(log=log)
    return _convert(events.get_event(record_id, channel=log), log)
