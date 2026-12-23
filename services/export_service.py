"""Streaming CSV/JSON export of Sysmon events.

Exports are generated one event at a time so large exports do not need much memory.
By default only non-identifying columns are written. "Detailed" exports add the
computer name, process name, a summary line and every event field, which can contain
usernames, file paths and command lines: warn users before sharing such files.
"""
import csv
import io
import json
from datetime import datetime, timezone

from services import sysmon_schema as schema

SAFE_COLUMNS = ["time", "event_id", "event_type", "record_id", "provider"]
DETAIL_COLUMNS = SAFE_COLUMNS + ["computer", "process", "summary", "fields"]
_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")


def csv_safe(value):
    """Stop spreadsheet programs from running event text as a formula."""
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(_FORMULA_START) else text


def event_record(event, include_details):
    record = {
        "time": event.get("time", ""), "event_id": event.get("id", ""),
        "event_type": event.get("type_name") or schema.event_name(event.get("id")), "record_id": event.get("record_id", ""),
        "provider": event.get("provider", ""),
    }
    if "log" in event:        # set when Windows logs are part of the export
        record["source"] = event["log"]
    if include_details:
        record.update({"computer": event.get("computer", ""), "process": event.get("process", ""),
                       "summary": event.get("details", ""), "fields": event.get("fields", {})})
    return record


def stream_csv(events, include_details, with_source=False):
    columns = DETAIL_COLUMNS if include_details else SAFE_COLUMNS
    if with_source:
        columns = ["source", *columns]
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(columns)
    yield ("\ufeff" + buffer.getvalue()).encode("utf-8")  # BOM so Excel reads UTF-8
    for event in events:
        record = event_record(event, include_details)
        row = []
        for column in columns:
            value = record[column]
            if column == "fields":
                value = json.dumps(value, ensure_ascii=False)
            row.append(csv_safe(value))
        buffer.seek(0)
        buffer.truncate()
        writer.writerow(row)
        yield buffer.getvalue().encode("utf-8")


def stream_json(events, include_details):
    header = {"exported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
              "includes_details": bool(include_details)}
    yield (json.dumps(header, ensure_ascii=False)[:-1] + ', "events": [').encode("utf-8")
    count = 0
    for event in events:
        prefix = "\n" if count == 0 else ",\n"
        yield (prefix + json.dumps(event_record(event, include_details), ensure_ascii=False)).encode("utf-8")
        count += 1
    yield f'\n], "count": {count}}}\n'.encode("utf-8")


def export_filename(fmt):
    return f"sysmon-events-{datetime.now().strftime('%Y%m%d-%H%M%S')}.{fmt}"
