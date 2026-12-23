"""Events from more than one log, merged by time.

Record numbers are separate in every log, so a page position is one record number per log.
A source is ``"sysmon"`` or the name of a Windows log.
"""
import heapq
from collections import Counter

from services import event_service as events
from services import log_sources, windows_events
from utils.cache import cached
from utils.timeparse import parse_time
from utils.validators import InputError

SYSMON = "sysmon"


def choose(view=None, log=None):
    """The sources to read, from the settings and the choice made on the page."""
    settings = log_sources.load()
    sysmon = [SYSMON] if settings["sysmon"] else []
    windows = list(settings["logs"]) if settings["windows"] else []
    if log:
        if log not in windows:
            raise InputError("That log is not turned on.")
        return [log]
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


def _convert(event, source):
    if source == SYSMON:
        event.update(source="", log="Sysmon", type_name="")
        return event
    return windows_events.apply(event, source, log_sources.label(source))


def _stream(source, before, size, since, until):
    """(event, source) newest first, read in batches only as far as the caller goes."""
    channel = None if source == SYSMON else source
    ids = None if source == SYSMON else log_sources.important_ids(source)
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


def _merged(sources, cursor, size, since, until, problems):
    """All sources as one newest-first stream. A log that cannot be read is reported and left out."""
    errors = []

    def safe(source):
        try:
            yield from _stream(source, cursor.get(source), size, since, until)
        except events.EventLogError as error:
            errors.append(error)
            problems.append(_problem(source, error))

    yield from heapq.merge(*[safe(s) for s in sources], key=_moment, reverse=True)
    if errors and len(errors) == len(sources):
        raise events.EventLogError(" ".join(problems), errors[0].kind)


def search(sources, text=None, since=None, until=None, limit=100, cursor=None):
    terms = events.parse_search_terms(text)
    size = events.PAGE_BATCH if terms else limit + 1
    position = dict(cursor or {})
    matches, problems, scanned, more, capped = [], [], 0, False, False
    for event, source in _merged(sources, position, size, since, until, problems):
        if len(matches) >= limit:
            more = True
            break
        if scanned >= events.SEARCH_SCAN_CAP:
            more = capped = True
            break
        scanned += 1
        position[source] = int(event["record_id"])
        if not terms or events._matches_text(event, terms):
            matches.append(event)
    return {"events": [events.to_list_item(e) for e in matches], "next_cursor": position if more else None,
            "more": more, "scanned": scanned, "scan_capped": capped, "problems": problems}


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


def iterate(sources, limit=None, since=None, until=None):
    """Events from the sources, newest first, for exports."""
    remaining = events.EXPORT_CAP if limit is None else min(int(limit), events.EXPORT_CAP)
    for event, _ in _merged(sources, {}, min(events.PAGE_BATCH, remaining), since, until, []):
        if remaining <= 0:
            return
        yield event
        remaining -= 1


def summary(sources, since=None, until=None):
    """Counts over time for the chart on the Events page."""
    sample = events.SUMMARY_SAMPLE
    stamp = lambda m: m.replace(microsecond=0).isoformat() if m else None  # noqa: E731

    def compute():
        problems, found = [], []
        for event, _ in _merged(sources, {}, min(events.PAGE_BATCH, sample), since, until, problems):
            found.append(event)
            if len(found) >= sample:
                break
        timeline, width = events._timeline(found, start=since, end=until)
        return {"sample_size": len(found), "sample_limit": sample, "truncated": len(found) >= sample,
                "counts_by_source": dict(Counter(e["log"] for e in found)),
                "newest": found[0]["time"] if found else None, "oldest": found[-1]["time"] if found else None,
                "timeline": timeline, "bucket_seconds": width, "range_start": stamp(since),
                "range_end": stamp(until), "problems": problems}

    return cached(("combined", tuple(sources), stamp(since), stamp(until)), events.SUMMARY_TTL, compute)


def get_event(record_id, log):
    """One Windows event with all its details. Only logs that are turned on can be read."""
    choose(log=log)
    return _convert(events.get_event(record_id, channel=log), log)
