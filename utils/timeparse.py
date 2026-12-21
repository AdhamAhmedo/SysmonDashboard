"""Parse the timestamps Windows writes into event XML.

Windows uses 7 fractional digits (``2026-11-28T10:00:00.1234567Z``). Python 3.10's
``datetime.fromisoformat`` rejects that, so we parse it ourselves.
"""
import re
from datetime import datetime, timezone

_PATTERN = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?\s*(Z|[+-]\d{2}:?\d{2})?$"
)


def parse_time(value):
    """Return an aware UTC datetime, or None if the text is not a timestamp."""
    if not isinstance(value, str):
        return None
    match = _PATTERN.match(value.strip())
    if not match:
        return None
    year, month, day, hour, minute, second, fraction, zone = match.groups()
    micro = int((fraction or "0")[:6].ljust(6, "0"))
    try:
        moment = datetime(int(year), int(month), int(day), int(hour), int(minute), int(second), micro,
                          tzinfo=timezone.utc)
    except ValueError:
        return None
    if zone and zone != "Z":
        sign = 1 if zone[0] == "+" else -1
        digits = zone[1:].replace(":", "")
        offset = sign * (int(digits[:2]) * 60 + int(digits[2:]))
        from datetime import timedelta
        moment = moment - timedelta(minutes=offset)
    return moment
