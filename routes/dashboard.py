from flask import Blueprint, jsonify, redirect, render_template, request, url_for

from routes.common import api
from services import alert_service, combined_events, config_service, event_service, log_sources, sysmon_service
from services.alert_monitor import monitor

dashboard_bp = Blueprint("dashboard", __name__)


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
    payload = {
        "success": True,
        "sysmon": sysmon_service.get_sysmon_status(),
        "alerts": alert_service.alert_overview(),
        "monitor": monitor.status(),
        "applied": config_service.applied_state(),
        "events_error": None, "summary": None, "recent_events": [], "log": None,
    }
    sources = combined_events.choose(request.args.get("view"))
    payload["mixed"] = sources != [combined_events.SYSMON]
    payload["sysmon_shown"] = combined_events.SYSMON in sources
    payload["windows"] = combined_events.windows_overview(sources) if set(sources) - {combined_events.SYSMON} else None
    try:
        if payload["mixed"]:
            payload["summary"] = combined_events.summary(sources)
            latest = combined_events.search(sources, limit=8)
            payload["recent_events"], payload["problems"] = latest["events"], latest["problems"]
            try:                # the "Events in the log" card counts the Sysmon log only
                payload["log"] = event_service.get_log_info()
            except event_service.EventLogError:
                pass
        else:
            payload["summary"] = event_service.get_summary()
            payload["recent_events"] = event_service.search_events(limit=8)["events"]
            payload["log"] = event_service.get_log_info()
    except event_service.EventLogError as error:
        payload["events_error"] = {"message": str(error), "kind": error.kind}
    return jsonify(payload)
