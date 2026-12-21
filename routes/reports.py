import itertools

from flask import Blueprint, Response, render_template, request, stream_with_context

from routes.common import api, event_filters
from services import event_service, export_service
from utils.validators import InputError

reports_bp = Blueprint("reports", __name__)
LIMITS = {"100": 100, "500": 500, "1000": 1000, "5000": 5000, "10000": 10000,
          "50000": 50000, "all": None}


@reports_bp.route("/reports")
def reports_page():
    return render_template("reports.html", active_page="reports")


@reports_bp.route("/api/reports/export")
@api
def export_events():
    fmt = request.args.get("format", "csv").lower()
    if fmt not in ("csv", "json"):
        raise InputError("Format must be csv or json.")
    limit_key = request.args.get("limit", "1000")
    if limit_key not in LIMITS:
        raise InputError("Choose one of: " + ", ".join(LIMITS))
    include_details = request.args.get("details", "false").lower() == "true"
    ids, since, until = event_filters()

    iterator = event_service.iter_events(limit=LIMITS[limit_key], ids=ids, since=since, until=until)
    first = next(iterator, None)  # reads the first page now so errors become a clean JSON message
    events = itertools.chain([first], iterator) if first is not None else iter(())
    stream = export_service.stream_csv if fmt == "csv" else export_service.stream_json
    mimetype = "text/csv; charset=utf-8" if fmt == "csv" else "application/json"
    return Response(
        stream_with_context(stream(events, include_details)), mimetype=mimetype,
        headers={"Content-Disposition": f'attachment; filename="{export_service.export_filename(fmt)}"'},
    )
