"""Reading Sysmon events from the Windows event log (via the built-in wevtutil tool).

Design notes
------------
* Events are read newest-first in small pages. A page is identified by a *cursor*:
  the EventRecordID of the last event already shown. The next page asks Windows for
  records with a smaller ID, so the browser never has to hold the whole log.
* Event-type filters are sent to Windows as an XPath query; text search and time
  filters are applied here, scanning a bounded number of recent events.
* List responses contain a short summary only. Full details (all fields, system
  metadata, raw XML) are fetched on demand for one event at a time.
"""
import math
import re
import subprocess
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import timedelta, timezone

from services import sysmon_schema as schema
from utils.cache import cached
from utils.log import log_problem
from utils.system import system_tool
from utils.textdecode import decode_console
from utils.timeparse import parse_time

EVENT_NS = "http://schemas.microsoft.com/win/2004/08/events/event"
ET.register_namespace("", EVENT_NS)  # serialise raw XML as <Event xmlns=...> instead of <ns0:Event>
EVENT_LOG = "Microsoft-Windows-Sysmon/Operational"
PAGE_BATCH = 1000          # events fetched per wevtutil call when scanning
SEARCH_SCAN_CAP = 20000    # max events inspected for one text search request
SUMMARY_SAMPLE = 5000      # events used for overview statistics and timelines
EXPORT_CAP = 250000        # hard limit for "all" exports and scans
SUMMARY_TTL = 20           # seconds


class EventNotFound(LookupError):
    """The requested event is not (or no longer) in the log."""


class EventLogError(RuntimeError):
    """The Windows event log could not be read. ``kind`` helps the UI explain why."""

    def __init__(self, message, kind="other"):
        super().__init__(message)
        self.kind = kind


# ------------------------------------------------------------ running wevtutil

def _friendly_error(returncode, stderr):
    text = (stderr or "").strip()
    lowered = text.lower()
    if returncode == 5 or "access is denied" in lowered:
        return EventLogError(
            "Windows blocked access to the Sysmon log. Start the dashboard from a terminal opened with "
            "'Run as administrator', or add your Windows account to the 'Event Log Readers' group.",
            "access_denied")
    if returncode == 15007 or "could not be found" in lowered or "specified channel" in lowered:
        return EventLogError(
            "The Sysmon event log was not found. Sysmon is probably not installed.", "not_found")
    if returncode in (15001, 15011) or ("query" in lowered and "invalid" in lowered):
        return EventLogError("Windows rejected the event query.", "bad_query")
    if text:
        log_problem(f"wevtutil said: {text}")
    return EventLogError("Windows could not read the Sysmon log.", "other")


def _run_wevtutil(args, timeout=90):
    try:
        result = subprocess.run([system_tool("wevtutil"), *args], capture_output=True,
                                timeout=timeout, shell=False)
    except subprocess.TimeoutExpired:
        raise EventLogError("Reading the Sysmon log timed out. Try a smaller range.", "timeout") from None
    except FileNotFoundError:
        raise EventLogError("wevtutil was not found. This application must run on Windows.",
                            "tool_missing") from None
    if result.returncode != 0:
        raise _friendly_error(result.returncode, decode_console(result.stderr))
    return decode_console(result.stdout)


def _xpath_time(moment):
    moment = moment.astimezone(timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


def build_xpath(ids=None, before=None, after=None, record_id=None, time_from=None, time_to=None):
    """XPath for wevtutil's /q: option. Numbers are forced to integers; times to a fixed UTC format."""
    conditions = []
    if time_from is not None or time_to is not None:
        bounds = []
        if time_from is not None:
            bounds.append(f"@SystemTime>='{_xpath_time(time_from)}'")
        if time_to is not None:
            bounds.append(f"@SystemTime<='{_xpath_time(time_to)}'")
        conditions.append("TimeCreated[" + " and ".join(bounds) + "]")
    if ids:
        conditions.append("(" + " or ".join(f"EventID={int(i)}" for i in ids) + ")")
    if before is not None:
        conditions.append(f"EventRecordID<{int(before)}")
    if after is not None:
        conditions.append(f"EventRecordID>{int(after)}")
    if record_id is not None:
        conditions.append(f"EventRecordID={int(record_id)}")
    if not conditions:
        return None
    return "*[System[" + " and ".join(conditions) + "]]"


def query_page(ids=None, before=None, after=None, count=100, newest_first=True,
               record_id=None, detail=False, time_from=None, time_to=None, keep_raw=False, channel=None):
    xpath = build_xpath(ids, before, after, record_id, time_from, time_to)
    args = ["qe", channel or EVENT_LOG]
    if xpath:
        args.append(f"/q:{xpath}")
    args += [f"/c:{int(count)}", f"/rd:{'true' if newest_first else 'false'}", "/f:xml"]
    return parse_event_xml(_run_wevtutil(args), detail=detail, keep_raw=keep_raw)


def query_range(ids=None, before=None, count=100, time_from=None, time_to=None, detail=False, keep_raw=False,
                channel=None):
    """query_page with a time range. If Windows rejects the time query, ask without it (callers filter by time)."""
    try:
        return query_page(ids=ids, before=before, count=count, detail=detail, time_from=time_from, time_to=time_to,
                          keep_raw=keep_raw, channel=channel)
    except EventLogError as error:
        if error.kind == "bad_query" and (time_from or time_to):
            return query_page(ids=ids, before=before, count=count, detail=detail, keep_raw=keep_raw,
                              channel=channel)
        raise


def _outside(event, since, until):
    """(too_new, too_old) for the event's time against the requested range."""
    moment = parse_time(event["time"])
    if moment is None:
        return False, False
    return bool(until and moment > until), bool(since and moment < since)


# --------------------------------------------------------------------- parsing

def _basename(path):
    return re.split(r"[\\/]", path or "")[-1] if path else ""


def _text(parent, path, default=""):
    if parent is None:
        return default
    value = parent.findtext(path)
    return value if value is not None else default


def _flat(value):
    return ", ".join(value) if isinstance(value, list) else (value or "")


def summarize(event_id, fields):
    """One line describing what happened, tailored to the event type."""
    def get(name):
        return _flat(fields.get(name, ""))

    try:
        number = int(event_id)
    except (TypeError, ValueError):
        number = 0
    summary = ""
    if number == 1:
        summary = get("CommandLine") or get("Image")
    elif number == 3:
        target = get("DestinationHostname") or get("DestinationIp")
        port = get("DestinationPort")
        summary = f"{_basename(get('Image'))} → {target}{':' + port if port else ''}".strip()
    elif number == 22:
        summary = get("QueryName")
    elif number in (11, 15, 23, 26, 27, 28, 29, 2):
        summary = get("TargetFilename")
    elif number in (12, 13, 14):
        summary = get("TargetObject")
    elif number in (6, 7):
        summary = get("ImageLoaded")
    elif number in (8, 10):
        summary = f"{_basename(get('SourceImage'))} → {_basename(get('TargetImage'))}"
    elif number in (17, 18):
        summary = get("PipeName")
    elif number == 16:
        summary = f"Configuration {get('Configuration')}".strip()
    elif number == 4:
        summary = f"Sysmon {get('State')} {get('Version')}".strip()
    elif number == 255:
        summary = get("Description")
    if not summary:
        summary = (get("Image") or get("TargetFilename") or get("QueryName")
                   or get("DestinationIp") or get("CommandLine") or "No summary available")
    return summary


def endpoint(ip, port):
    """'1.2.3.4:443' or '[fe80::1]:443' (IPv6 addresses are bracketed so the port is unambiguous)."""
    if not ip:
        return ""
    host = f"[{ip}]" if ":" in ip else ip
    return f"{host}:{port}" if port else host


def _parse_event(node, index, detail):
    system = node.find("{*}System")
    if system is None:
        return None
    event_id = _text(system, "{*}EventID")
    record_id = _text(system, "{*}EventRecordID")
    time_node = system.find("{*}TimeCreated")
    provider_node = system.find("{*}Provider")
    timestamp = time_node.get("SystemTime", "") if time_node is not None else ""
    provider = provider_node.get("Name", "") if provider_node is not None else ""

    fields = {}
    event_data = node.find("{*}EventData")
    if event_data is not None:
        for item in event_data.findall("{*}Data"):
            name = item.get("Name") or "Data"
            value = item.text or ""
            if name in fields:
                if not isinstance(fields[name], list):
                    fields[name] = [fields[name]]
                fields[name].append(value)
            else:
                fields[name] = value

    if provider != "Microsoft-Windows-Sysmon":     # some Windows events keep their values in UserData
        for item in node.findall("{*}UserData//*"):
            if len(item) == 0 and (item.text or "").strip():
                fields.setdefault(item.tag.split("}")[-1], item.text.strip())

    image = _flat(fields.get("Image") or fields.get("SourceImage"))
    event = {
        "key": record_id or f"{timestamp}-{event_id}-{index}",
        "id": str(event_id),
        "time": timestamp,
        "record_id": record_id,
        "computer": _text(system, "{*}Computer"),
        "provider": provider,
        "details": summarize(event_id, fields),
        "process": _basename(image),
        "user": _flat(fields.get("User") or fields.get("SourceUser")),
        "proto": _flat(fields.get("Protocol")).upper(),
        "src": endpoint(_flat(fields.get("SourceIp")), _flat(fields.get("SourcePort"))),
        "dst": endpoint(_flat(fields.get("DestinationIp")), _flat(fields.get("DestinationPort"))),
        "fields": fields,
    }
    if detail:
        execution = system.find("{*}Execution")
        correlation = system.find("{*}Correlation")
        event["system"] = {
            "channel": _text(system, "{*}Channel"),
            "computer": event["computer"],
            "provider": provider,
            "provider_guid": provider_node.get("Guid", "") if provider_node is not None else "",
            "record_id": record_id,
            "level": _text(system, "{*}Level"),
            "task": _text(system, "{*}Task"),
            "opcode": _text(system, "{*}Opcode"),
            "keywords": _text(system, "{*}Keywords"),
            "process_id": execution.get("ProcessID", "") if execution is not None else "",
            "thread_id": execution.get("ThreadID", "") if execution is not None else "",
            "activity_id": correlation.get("ActivityID", "") if correlation is not None else "",
        }
        user_data = {}
        user_data_node = node.find("{*}UserData")
        if user_data_node is not None:
            for item in user_data_node.iter():
                if item is not user_data_node and (item.text or "").strip():
                    user_data[item.tag.split("}")[-1]] = item.text.strip()
        event["user_data"] = user_data
        ET.indent(node, space="  ")
        event["raw_xml"] = ET.tostring(node, encoding="unicode").strip()
    return event


def parse_event_xml(xml_text, detail=True, keep_raw=False):
    """Parse the output of ``wevtutil qe ... /f:xml`` (a series of <Event> elements)."""
    cleaned = re.sub(r"<\?xml[^>]*\?>", "", xml_text or "", flags=re.IGNORECASE).strip()
    if not cleaned:
        return []
    if re.search(r"<!\s*(DOCTYPE|ENTITY)", cleaned, re.IGNORECASE):
        raise EventLogError("The event log output contained unexpected XML declarations.", "other")
    try:
        root = ET.fromstring(f"<Root>{cleaned}</Root>")  # nosec B314 - DOCTYPE/ENTITY refused above
    except ET.ParseError as error:
        log_problem("Could not read event XML", error)
        raise EventLogError("Windows returned event data that could not be read.", "other") from None
    raws = re.findall(r"<Event\b.*?</Event>", cleaned, flags=re.S) if keep_raw else []
    events = []
    for index, node in enumerate(root.findall(".//{*}Event")):
        parsed = _parse_event(node, index, detail)
        if parsed is not None:
            if keep_raw and index < len(raws):
                parsed["_raw"] = raws[index]      # the original text, kept so an alert can save the real log entry
            events.append(parsed)
    return events


def pretty_raw(raw):
    """Indent a raw <Event> text so it is readable (returns the text unchanged if it cannot be parsed)."""
    try:
        node = ET.fromstring(raw)  # nosec B314 - from our own wevtutil output; DTDs are refused when it is first read
    except ET.ParseError:
        return raw
    ET.indent(node, space="  ")
    return ET.tostring(node, encoding="unicode").strip()


def to_list_item(event, fields=()):
    """What the Event Explorer table needs (no fields, no raw XML)."""
    item = {key: event.get(key, "") for key in
            ("key", "id", "time", "record_id", "computer", "provider", "details", "process",
             "user", "proto", "src", "dst")}
    item.update({key: event[key] for key in ("source", "log", "type_name") if key in event})   # set in mixed views
    if fields:       # columns the person added from the event details
        item["extra"] = {name: _flat(event["fields"][name]) for name in fields if name in event["fields"]}
    return item


def _painted(events, items):
    from services import color_rules      # imported here: color_rules uses this module's search
    return color_rules.painted(events, items)


# ------------------------------------------------------------------- searching

def _haystack(event, fold=True):
    parts = [event["id"], event["details"], event["process"], event["computer"],
             event.get("type_name") or schema.event_name(event["id"]), event.get("log", ""),
             event["time"], event["time"].replace("T", " "), event.get("src", ""), event.get("dst", "")]
    parts.extend(_flat(value) for value in event["fields"].values())
    text = " ".join(str(part) for part in parts)
    return text.casefold() if fold else text


def word_test(term, quoted):
    """A test on the text of an event. A "quoted" term must stand on its own, not inside a longer word."""
    if not quoted:
        return lambda haystack: term in haystack
    before = r"(?<!\w)" if re.match(r"\w", term[:1]) else ""
    after = r"(?!\w)" if re.match(r"\w", term[-1:]) else ""
    pattern = re.compile(before + re.escape(term) + after)
    return lambda haystack: bool(pattern.search(haystack))


def parse_search_terms(text):
    """'foo "bar baz" qux' -> ['foo', 'bar baz', 'qux'] (all must appear; quotes keep a phrase together)."""
    return [(a or b).casefold() for a, b in re.findall(r'"([^"]+)"|(\S+)', text or "") if (a or b)]


def search_events(ids=None, text=None, since=None, before=None, limit=100, scan_cap=None,
                  until=None, fields=()):
    """One page of events, newest first.

    Returns a dict with ``events``, ``next_cursor`` (pass back as ``before``),
    ``more`` (whether another page may exist), ``scanned`` and ``scan_capped``
    (True when a text search stopped early after inspecting ``scan_cap`` events).
    """
    scan_cap = scan_cap or SEARCH_SCAN_CAP
    from services import field_filter
    matcher, highlight = field_filter.build(text)
    needs_scan = matcher is not None
    batch_size = PAGE_BATCH if needs_scan else limit + 1
    matches, scanned, cursor = [], 0, before
    more = capped = False
    done = False
    while not done:
        batch = query_range(ids=ids, before=cursor, count=batch_size, time_from=since, time_to=until)
        if not batch:
            break
        for event in batch:
            scanned += 1
            too_new, too_old = _outside(event, since, until)
            if too_old:
                done = True
                break
            if too_new:
                continue
            if matcher and not matcher(event):
                continue
            matches.append(event)
            if len(matches) > limit:
                more = True
                done = True
                break
        if done:
            break
        if len(batch) < batch_size:
            break
        cursor = int(batch[-1]["record_id"])
        if scanned >= scan_cap:
            capped = more = True
            break

    if more and not capped:
        matches = matches[:limit]
    next_cursor = None
    if matches and (more and not capped):
        next_cursor = int(matches[-1]["record_id"])
    elif capped:
        next_cursor = cursor
    return {
        "events": _painted(matches[:limit], [to_list_item(e, fields) for e in matches[:limit]]),
        "next_cursor": next_cursor,
        "more": bool(more),
        "scanned": scanned,
        "scan_capped": capped,
        "highlight": highlight,
    }


def get_event(record_id, channel=None):
    events = query_page(record_id=record_id, count=1, detail=True, channel=channel)
    if not events:
        raise EventNotFound("That event is no longer in the log (it may have been overwritten).")
    return events[0]


def iter_events(limit=None, ids=None, since=None, page=PAGE_BATCH, detail=False, until=None, keep_raw=False):
    """Yield events newest-first without holding them all in memory."""
    remaining = EXPORT_CAP if limit is None else min(int(limit), EXPORT_CAP)
    cursor = None
    while remaining > 0:
        size = min(page, remaining)
        batch = query_range(ids=ids, before=cursor, count=size, detail=detail, time_from=since, time_to=until,
                            keep_raw=keep_raw)
        for event in batch:
            too_new, too_old = _outside(event, since, until)
            if too_old:
                return
            if too_new:
                continue
            yield event
            remaining -= 1
            if remaining <= 0:
                return
        if len(batch) < size:
            return
        cursor = int(batch[-1]["record_id"])


def get_events(limit=500):
    """Newest ``limit`` events (full parse, in memory). Kept for small, internal uses."""
    return list(iter_events(limit=limit))


def latest_record_id():
    events = query_page(count=1)
    return int(events[0]["record_id"]) if events else 0


def fetch_after(last_record_id, max_events=5000, keep_raw=False):
    """Events newer than ``last_record_id``, oldest first (used by the alert monitor)."""
    collected, cursor = [], int(last_record_id)
    while len(collected) < max_events:
        size = min(PAGE_BATCH, max_events - len(collected))
        batch = query_page(after=cursor, count=size, newest_first=False, keep_raw=keep_raw)
        if not batch:
            break
        collected.extend(batch)
        cursor = max(int(e["record_id"]) for e in batch)
        if len(batch) < size:
            break
    return collected


# ------------------------------------------------------------------- related events

GUID_FIELDS = ("ProcessGuid", "SourceProcessGuid", "SourceProcessGUID", "TargetProcessGuid", "TargetProcessGUID")
RELATED_SCAN_CAP = 50000
RELATED_RETURN_CAP = 2000
RELATED_WINDOWS = (60, 300, 900, 3600, 21600, 86400)


def _guids(fields, names):
    return {_flat(fields.get(n)) for n in names if fields.get(n)}


def get_related(record_id, scope="family", window_seconds=3600, full=False):
    """Events connected to one event, oldest first.

    scope: 'process' (the same process), 'family' (the process, its parent and its children) or
    'window' (everything recorded around the event). Only events within +/- window_seconds are searched;
    the result says exactly what was searched and whether anything was left out.
    """
    if scope not in ("process", "family", "window"):
        raise ValueError("Unknown scope.")
    base = get_event(record_id)
    moment = parse_time(base["time"])
    if moment is None:
        raise EventLogError("The event has no usable time.", "other")
    delta = timedelta(seconds=int(window_seconds))
    since, until = moment - delta, moment + delta
    own = _guids(base["fields"], GUID_FIELDS)
    parent = _guids(base["fields"], ("ParentProcessGuid",))

    # One pass over the window. Only small summaries are kept: (summary, process ids, its parent id).
    entries, scanned = [], 0
    for event in iter_events(limit=RELATED_SCAN_CAP, since=since, until=until):
        scanned += 1
        fields = event["fields"]
        entries.append((to_list_item(event), _guids(fields, GUID_FIELDS), _guids(fields, ("ParentProcessGuid",))))
        if scope == "family" and not parent and own & entries[-1][1] and entries[-1][2]:
            parent |= entries[-1][2]        # the process's start event names its parent

    matched = []
    for item, guids, parents in entries:
        if scope == "window":
            keep = True
        else:
            keep = bool(own & guids)
            if scope == "family":
                keep = keep or bool(parent & guids) or bool(own & parents)
        if keep:
            matched.append(item)
    family = own | parent
    capped = scanned >= RELATED_SCAN_CAP
    matched.sort(key=lambda e: int(e["record_id"] or 0))
    truncated = len(matched) > RELATED_RETURN_CAP
    if truncated:   # keep the events nearest to the one being investigated
        matched.sort(key=lambda e: abs((parse_time(e["time"]) - moment).total_seconds()))
        matched = sorted(matched[:RELATED_RETURN_CAP], key=lambda e: int(e["record_id"] or 0))
    full_events = []
    if full and matched:
        wanted = {m["record_id"] for m in matched}
        for event in iter_events(limit=RELATED_SCAN_CAP, since=since, until=until, keep_raw=True):
            if event["record_id"] in wanted:
                event["raw_xml"] = pretty_raw(event.pop("_raw", ""))
                full_events.append(event)
        full_events.sort(key=lambda e: int(e["record_id"] or 0))
    return {
        "full_events": full_events,
        "base_record_id": str(record_id), "scope": scope, "window_seconds": int(window_seconds),
        "searched_from": since.isoformat(), "searched_to": until.isoformat(), "scanned": scanned,
        "scan_capped": capped, "truncated": truncated, "has_process_id": bool(family),
        "events": matched,
    }


# ------------------------------------------------------------ log info/summary

def get_log_info():
    """Size and record count of the Sysmon log, or None if it cannot be read."""
    try:
        output = _run_wevtutil(["gli", EVENT_LOG], timeout=15)
    except EventLogError:
        return None
    values = {}
    for line in output.splitlines():
        if ":" in line:
            key, _, value = line.partition(":")
            values[key.strip()] = value.strip()

    def number(name):
        raw = values.get(name, "")
        return int(raw) if raw.isdigit() else None

    return {"records": number("numberOfLogRecords"), "size_bytes": number("fileSize"),
            "max_size_bytes": number("maxSize")}


def _timeline(events, buckets=60, start=None, end=None):
    """Counts per time slice. With a requested range the slices cover exactly that range."""
    stamps = [m for m in (parse_time(e["time"]) for e in events) if m is not None]
    if not stamps and not (start and end):
        return [], 1
    first = (start or min(stamps)).replace(microsecond=0)  # bars start on a whole second
    last = end or max(stamps)
    span = max((last - first).total_seconds(), 1)
    width = max(1, math.ceil(span / buckets))
    counts = Counter(int((m - first).total_seconds() // width) for m in stamps if m >= first)
    size = int(span // width) + 1 if (start and end) else (max(counts) + 1 if counts else 1)
    return [{"time": (first + timedelta(seconds=i * width)).isoformat(), "count": counts.get(i, 0)}
            for i in range(size)], width


def get_summary(ids=None, sample=SUMMARY_SAMPLE, since=None, until=None):
    """Statistics over the latest ``sample`` events in the range (cached for a few seconds)."""
    stamp = lambda m: m.replace(microsecond=0).isoformat() if m else None  # noqa: E731
    key = ("summary", tuple(ids or ()), sample, stamp(since), stamp(until))

    def compute():
        events = list(iter_events(limit=sample, ids=ids, since=since, until=until))
        by_id = Counter(e["id"] for e in events)
        by_category = Counter(schema.category_of(e["id"]) for e in events)
        by_process = Counter(e["process"] for e in events if e["process"])
        timeline, width = _timeline(events, start=since, end=until)
        return {
            "sample_size": len(events),
            "sample_limit": sample,
            "truncated": len(events) >= sample,
            "counts_by_id": dict(by_id),
            "counts_by_category": dict(by_category),
            "top_processes": [{"name": n, "count": c} for n, c in by_process.most_common(8)],
            "newest": events[0]["time"] if events else None,
            "oldest": events[-1]["time"] if events else None,
            "timeline": timeline,
            "bucket_seconds": width,
            "range_start": since.isoformat() if since else None,
            "range_end": until.isoformat() if until else None,
        }

    return cached(key, SUMMARY_TTL, compute)
