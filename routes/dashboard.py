from flask import Blueprint, jsonify, redirect, render_template, url_for

from routes.common import api
from services import alert_service, config_service, event_service, sysmon_service
from services.alert_monitor import monitor

dashboard_bp = Blueprint("dashboard", __name__)


@dashboard_bp.route("/")
def dashboard_root():
    return redirect(url_for("dashboard.dashboard_page"))


@dashboard_bp.route("/dashboard")
def dashboard_page():
    return render_template("dashboard.html", active_page="dashboard")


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
    try:
        payload["summary"] = event_service.get_summary()
        payload["recent_events"] = event_service.search_events(limit=8)["events"]
        payload["log"] = event_service.get_log_info()
    except event_service.EventLogError as error:
        payload["events_error"] = {"message": str(error), "kind": error.kind}
    return jsonify(payload)
