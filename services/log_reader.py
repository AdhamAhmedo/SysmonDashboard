"""Windows logs read for alert rules (Sysmon is read by event_service)."""
from services import combined_events, event_service, log_sources


def watched(rules):
    """{log name: event numbers to read, or None for all} for the rules that apply to Windows."""
    result = {}
    chosen = log_sources.load()["logs"]
    for rule in rules:
        if not rule["enabled"] or rule.get("source", "sysmon") == "sysmon":
            continue
        for channel in rule["logs"] or chosen:
            important = log_sources.important_ids(channel)
            if important is None:
                result[channel] = None
            else:
                result.setdefault(channel, set(important)).update(rule["event_ids"])
    return {channel: None if ids is None else sorted(ids) for channel, ids in result.items()}


def read(channel, ids, **options):
    events = event_service.query_page(ids=ids, channel=channel, **options)
    return [combined_events._convert(event, channel) for event in events]


def newest(channel, ids):
    events = event_service.query_page(ids=ids, channel=channel, count=1)
    return int(events[0]["record_id"]) if events else 0


def problem(channel, error):
    return combined_events._problem(channel or combined_events.SYSMON, error)
