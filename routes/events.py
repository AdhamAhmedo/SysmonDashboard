from flask import Blueprint, jsonify, render_template, request

from routes.common import api, event_filters
from services import event_service
from utils.validators import InputError, parse_int

events_bp = Blueprint("events", __name__)


@events_bp.route("/events")
def events_page():
    return render_template("events.html", active_page="events")


@events_bp.route("/api/events")
@api
def list_events():
    limit = parse_int(request.args.get("limit"), "limit", 100, 1, 500)
    before = parse_int(request.args.get("before"), "before", None, 1)
    ids, since, until = event_filters()
    text = request.args.get("q", "").strip()[:200]
    result = event_service.search_events(ids=ids, text=text or None, since=since,
                                         before=before, limit=limit, until=until)
    return jsonify({"success": True, **result})


@events_bp.route("/api/events/summary")
@api
def events_summary():
    ids, since, until = event_filters()
    return jsonify({"success": True, **event_service.get_summary(ids=ids, since=since, until=until),
                    "log": event_service.get_log_info()})


@events_bp.route("/api/events/<int:record_id>")
@api
def event_detail(record_id):
    return jsonify({"success": True, "event": event_service.get_event(record_id)})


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
