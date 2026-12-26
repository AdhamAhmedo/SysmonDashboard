"""Helpers shared by the API routes."""
from datetime import datetime, timedelta, timezone
from functools import wraps

from flask import jsonify, request

from services import sysmon_schema as schema
from services.event_service import EventLogError, EventNotFound
from utils.timeparse import parse_time
from utils.validators import InputError, parse_int


def api_error(message, status=400, **extra):
    return jsonify({"success": False, "message": message, **extra}), status


def event_log_error_response(error):
    return api_error(str(error), 503, kind=getattr(error, "kind", "other"))


def api(handler):
    """Turn expected errors into clean JSON responses (never a stack trace)."""
    @wraps(handler)
    def wrapper(*args, **kwargs):
        try:
            return handler(*args, **kwargs)
        except InputError as error:
            return api_error(str(error), 400)
        except EventLogError as error:
            return event_log_error_response(error)
        except EventNotFound as error:
            return api_error(str(error), 404)
    return wrapper


def json_body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise InputError("Send a JSON object.")
    return data


def _time_param(name):
    raw = request.args.get(name, "").strip()
    if not raw:
        return None
    moment = parse_time(raw)
    if moment is None:
        raise InputError(f"'{name}' must be a date and time such as 2026-11-30T13:34:42Z.")
    return moment


MAX_TYPES = 18


def event_filters():
    """Shared event filters: (event ids, earliest time, latest time).

    Time filters: ``from`` / ``to`` (exact, ISO 8601, UTC) or ``since_minutes`` (a relative window).
    """
    wanted = []
    for category in filter(None, request.args.get("category", "").strip().split(",")):
        if category not in schema.CATEGORIES:
            raise InputError("Unknown event category.")
        wanted += schema.CATEGORIES[category]["ids"]
    for number in filter(None, request.args.get("event_id", "").split(",")):
        wanted.append(parse_int(number, "event_id", None, 1, 255))
    ids = sorted(set(wanted)) or None
    if ids and len(ids) > MAX_TYPES:     # Windows rejects long event queries
        raise InputError(f"Choose no more than {MAX_TYPES} event types.")
    since, until = _time_param("from"), _time_param("to")
    if since is None:
        try:
            minutes = parse_int(request.args.get("since_minutes"), "since_minutes", None, 1, 525600)
        except InputError:
            raise InputError("The time range was not understood. Choose the time again.") from None
        since = datetime.now(timezone.utc) - timedelta(minutes=minutes) if minutes else None
    if since and until and since > until:
        raise InputError("The 'from' time must be earlier than the 'to' time.")
    return ids, since, until
