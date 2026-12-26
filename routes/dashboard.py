from datetime import datetime, timedelta, timezone

from flask import Blueprint, jsonify, redirect, render_template, request, url_for

from routes.common import api
from services import (alert_service, combined_events, event_counts, event_service, log_sources,
                      monitoring, sysmon_service)
from services.alert_monitor import monitor

dashboard_bp = Blueprint("dashboard", __name__)

RECENT_EVENTS = 40     # the page shows as many as fit on the screen


@dashboard_bp.route("/")
def dashboard_root():
    return redirect(url_for("dashboard.dashboard_page"))


@dashboard_bp.route("/dashboard")
def dashboard_page():
    return render_template("dashboard.html", active_page="dashboard", sources=log_sources.describe())


@dashboard_bp.route("/help")
def help_page():
    return render_template("preferences.html", active_page="preferences", default_section="help")


@dashboard_bp.route("/api/health")
def health():
    return jsonify({"success": True, "status": "ok"})


@dashboard_bp.route("/api/dashboard/overview")
@api
def overview():
    sysmon = sysmon_service.get_sysmon_status()
    sources = combined_events.choose(request.args.get("view"))
    mixed = sources != [combined_events.SYSMON]
    payload = {
        "success": True, "sysmon": sysmon, "monitoring": monitoring.status(sysmon),
        "alerts": alert_service.alert_overview(), "monitor": monitor.status(),
        "mixed": mixed, "sysmon_shown": combined_events.SYSMON in sources,
        "events_error": None, "recent_events": [], "problems": [],
        "totals": event_counts.counts(sources),
    }
    now = datetime.now(timezone.utc)          # the totals above have just read the logs
    payload["day"] = event_counts.timeline(sources, start=now - timedelta(hours=24), end=now, buckets=24, refresh=False)
    try:
        if mixed:
            latest = combined_events.search(sources, limit=RECENT_EVENTS)
            payload["recent_events"], payload["problems"] = latest["events"], latest["problems"]
        else:
            payload["recent_events"] = event_service.search_events(limit=RECENT_EVENTS)["events"]
    except event_service.EventLogError as error:
        payload["events_error"] = {"message": str(error), "kind": error.kind}
    return jsonify(payload)
