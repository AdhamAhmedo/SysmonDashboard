import json

import re

from flask import Blueprint, jsonify, render_template, request

from routes.common import api, event_filters, json_body
from services import combined_events, event_counts, event_service, log_sources, saved_searches
from utils.validators import InputError, parse_int


def _sources():
    """The logs this request reads."""
    return combined_events.choose(request.args.get("view"), request.args.get("log"))


def _cursor():
    try:
        value = json.loads(request.args.get("cursor") or "{}")
        return {str(k): int(v) for k, v in value.items()}
    except (ValueError, TypeError, AttributeError):
        raise InputError("The page position is not valid.") from None

events_bp = Blueprint("events", __name__)


FIELD_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]{0,63}$")
MAX_FIELDS = 10      # added columns


@events_bp.route("/events")
def events_page():
    return render_template("events.html", active_page="events", sources=log_sources.describe())


@events_bp.route("/api/events")
@api
def list_events():
    limit = parse_int(request.args.get("limit"), "limit", 100, 1, 500)
    before = parse_int(request.args.get("before"), "before", None, 1)
    ids, since, until = event_filters()
    text = request.args.get("q", "").strip()
    if len(text) > 500:
        raise InputError("The search is too long.")
    sources = _sources()
    fields = [name for name in request.args.get("fields", "").split(",") if FIELD_NAME.match(name)][:MAX_FIELDS]
    if sources == [combined_events.SYSMON]:
        result = event_service.search_events(ids=ids, text=text or None, since=since,
                                             before=before, limit=limit, until=until, fields=fields)
    else:
        result = combined_events.search(sources, text=text or None, since=since, until=until,
                                        limit=limit, cursor=_cursor(), types=ids, fields=fields)
    return jsonify({"success": True, **result})


@events_bp.route("/api/events/matches")
@api
def events_matches():
    ids, since, until = event_filters()
    text = request.args.get("q", "").strip()
    if len(text) > 500:
        raise InputError("The search is too long.")
    return jsonify({"success": True, **combined_events.count_matches(
        _sources(), text=text or None, since=since, until=until, cursor=_cursor(), types=ids)})


@events_bp.route("/api/events/counts")
@api
def events_counts():
    return jsonify({"success": True, **event_counts.counts(_sources())})


@events_bp.route("/api/events/summary")
@api
def events_summary():
    ids, since, until = event_filters()
    sources = _sources()
    if sources != [combined_events.SYSMON]:
        return jsonify({"success": True, **combined_events.summary(sources, since=since, until=until, types=ids), "log": None})
    return jsonify({"success": True, **event_service.get_summary(ids=ids, since=since, until=until),
                    "log": event_service.get_log_info()})


@events_bp.route("/api/events/<int:record_id>")
@api
def event_detail(record_id):
    log = request.args.get("log")
    event = combined_events.get_event(record_id, log) if log else event_service.get_event(record_id)
    return jsonify({"success": True, "event": event})


@events_bp.route("/api/events/<int:record_id>/related")
@api
def event_related(record_id):
    scope = request.args.get("scope", "family")
    window = parse_int(request.args.get("window"), "window", 3600, 1, 7 * 86400)
    if scope not in ("process", "family", "window"):
        raise InputError("scope must be process, family or window.")
    result = event_service.get_related(record_id, scope, window)
    result.pop("full_events", None)
    return jsonify({"success": True, **result})


@events_bp.route("/api/searches", methods=["GET"])
@api
def get_searches():
    return jsonify({"success": True, "searches": saved_searches.load()})


@events_bp.route("/api/searches", methods=["PUT"])
@api
def put_searches():
    return jsonify({"success": True, "searches": saved_searches.save(json_body().get("searches"))})
