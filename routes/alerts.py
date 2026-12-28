import csv
import io
import json

from flask import Blueprint, Response, jsonify, render_template, request

from routes.common import api, api_error, json_body
from services import alert_service, archive_service, export_service, log_sources, windows_events
from services.alert_monitor import monitor
from utils.validators import InputError, clamp_choice, parse_int

alerts_bp = Blueprint("alerts", __name__)
SCAN_SIZES = (500, 5000, 20000, 50000)


@alerts_bp.errorhandler(alert_service.AlertRuleError)
def rule_error(error):
    return api_error(str(error), 400)


@alerts_bp.errorhandler(alert_service.AlertNotFound)
def not_found(error):
    return api_error(str(error) or "Not found.", 404)


@alerts_bp.route("/alerts")
def alerts_page():
    return render_template("alerts.html", active_page="alerts")


# ---- rules
@alerts_bp.route("/api/alerts/rules", methods=["GET"])
@api
def get_rules():
    return jsonify({"success": True, "rules": alert_service.load_rules(),
                    "windows_logs": [{"name": name, "label": log_sources.label(name),
                                      "events": [{"id": i, "name": windows_events.NAMES[name][i]} for i in ids]}
                                     for name, (_, ids) in log_sources.DEFAULT_LOGS.items()],
                    "operators": [{"name": k, "label": v} for k, v in alert_service.OPERATORS.items()]})


@alerts_bp.route("/api/alerts/rules", methods=["PUT"])
@api
def put_rules():
    rules = alert_service.save_rules(json_body().get("rules"))
    monitor.prime()
    return jsonify({"success": True, "rules": rules, "message": "Alert rules saved."})


@alerts_bp.route("/api/alerts/rules/export")
@api
def export_rules():
    payload = json.dumps(alert_service.export_rules(), indent=2, ensure_ascii=False)
    return Response(payload, mimetype="application/json",
                    headers={"Content-Disposition": 'attachment; filename="sysmon-dashboard-rules.json"'})


@alerts_bp.route("/api/alerts/rules/import", methods=["POST"])
@api
def import_rules():
    uploaded = request.files.get("file")
    if uploaded is not None:
        try:
            payload = json.loads(uploaded.read().decode("utf-8-sig"))
        except (ValueError, UnicodeDecodeError):
            raise alert_service.AlertRuleError("The file is not valid JSON.") from None
    else:
        payload = request.get_json(silent=True)
    result = alert_service.import_rules(payload)
    return jsonify({"success": True, **result, "rules": alert_service.load_rules()})


@alerts_bp.route("/api/alerts/templates")
def templates():
    return jsonify({"success": True, "templates": alert_service.get_templates(),
                    "categories": alert_service.get_template_categories()})


# ---- library (deleted rules are kept here)
@alerts_bp.route("/api/alerts/library", methods=["GET"])
@api
def library():
    return jsonify({"success": True, "library": alert_service.get_library()})


@alerts_bp.route("/api/alerts/library", methods=["POST"])
@api
def library_save():
    added = alert_service.save_rule_to_library(json_body().get("rule_id"))
    return jsonify({"success": True, "added": added})


@alerts_bp.route("/api/alerts/library/restore", methods=["POST"])
@api
def library_restore():
    rules = alert_service.restore_from_library(json_body().get("lib_id"))
    return jsonify({"success": True, "rules": rules})


@alerts_bp.route("/api/alerts/library/<lib_id>", methods=["DELETE"])
@api
def library_delete(lib_id):
    alert_service.delete_from_library(lib_id)
    return jsonify({"success": True})


# ---- settings
@alerts_bp.route("/api/alerts/settings", methods=["GET"])
def get_settings():
    return jsonify({"success": True, **alert_service.get_settings()})


@alerts_bp.route("/api/alerts/settings", methods=["PUT"])
@api
def put_settings():
    return jsonify({"success": True, **alert_service.update_settings(json_body())})


# ---- history
@alerts_bp.route("/api/alerts/history", methods=["GET"])
@api
def history():
    limit = clamp_choice(request.args.get("limit"), range(1, alert_service.MAX_HISTORY + 1), 100)
    alerts = alert_service.get_alert_history(limit, request.args.get("severity"), request.args.get("status"),
                                             archived=request.args.get("archived") == "true")
    saved = alert_service.evidence_ids()
    for alert in alerts:
        alert["has_evidence"] = alert["id"] in saved
    return jsonify({"success": True, "alerts": alerts, "overview": alert_service.alert_overview()})


@alerts_bp.route("/api/alerts/history", methods=["DELETE"])
@api
def clear_history():
    permanent = request.args.get("permanent") == "true"
    count = alert_service.clear_alert_history(permanent=permanent)
    message = (f"{count} alerts deleted permanently." if permanent
               else f"{count} alerts moved to the archive.")
    return jsonify({"success": True, "message": message, "count": count})


@alerts_bp.route("/api/alerts/status", methods=["POST"])
@api
def bulk_status():
    data = json_body()
    changed = alert_service.set_status_bulk(data.get("ids"), data.get("status"))
    return jsonify({"success": True, "changed": changed})


@alerts_bp.route("/api/alerts/export")
@api
def export_alerts():
    fmt = request.args.get("format", "csv").lower()
    if fmt not in ("csv", "json"):
        raise InputError("Format must be csv or json.")
    rows = alert_service.export_rows(include_archive=request.args.get("archive") == "true")
    name = export_service.export_filename(fmt).replace("sysmon-events", "sysmon-alerts")
    headers = {"Content-Disposition": f'attachment; filename="{name}"'}
    if fmt == "json":
        return Response(json.dumps({"alerts": rows, "count": len(rows)}, indent=2, ensure_ascii=False),
                        mimetype="application/json", headers=headers)
    columns = ["event_time", "severity", "status", "rule_name", "log", "event_id", "process", "summary", "note", "record_id", "created_at"]
    buffer = io.StringIO()
    buffer.write("\ufeff")
    writer = csv.writer(buffer)
    writer.writerow(columns)
    for row in rows:
        writer.writerow([export_service.csv_safe(row.get(c, "")) for c in columns])
    return Response(buffer.getvalue(), mimetype="text/csv; charset=utf-8", headers=headers)


@alerts_bp.route("/api/alerts/scan", methods=["POST"])
@api
def scan():
    data = request.get_json(silent=True) or {}
    limit = clamp_choice(data.get("limit"), SCAN_SIZES, 500)
    return jsonify({"success": True, **alert_service.scan_recent(limit)})


@alerts_bp.route("/api/alerts/monitor")
def monitor_status():
    return jsonify({"success": True, **monitor.status()})


# ---- one alert
@alerts_bp.route("/api/alert/<alert_id>", methods=["PATCH"])
@api
def patch_alert(alert_id):
    data = json_body()
    return jsonify({"success": True, "alert": alert_service.update_alert(alert_id, data.get("status"), data.get("note"))})


@alerts_bp.route("/api/alert/<alert_id>/event")
@api
def alert_event(alert_id):
    return jsonify({"success": True, **alert_service.alert_event(alert_id)})


@alerts_bp.route("/api/alert/<alert_id>/evidence", methods=["GET"])
@api
def evidence_info(alert_id):
    if request.args.get("download") == "true":
        bundle = alert_service.get_evidence(alert_id, include_events=True)
        return Response(json.dumps(bundle, indent=2, ensure_ascii=False), mimetype="application/json",
                        headers={"Content-Disposition": f'attachment; filename="evidence-{alert_id}.json"'})
    try:
        return jsonify({"success": True, "exists": True, **alert_service.get_evidence(alert_id)})
    except alert_service.AlertNotFound:
        return jsonify({"success": True, "exists": False})      # "nothing saved yet" is a normal answer, not an error


@alerts_bp.route("/api/alert/<alert_id>/evidence", methods=["POST"])
@api
def evidence_save(alert_id):
    data = request.get_json(silent=True) or {}
    scope = data.get("scope", "family")
    if scope not in ("process", "family", "window"):
        raise InputError("scope must be process, family or window.")
    window = parse_int(data.get("window"), "window", 3600, 1, 7 * 86400)
    return jsonify({"success": True, **alert_service.save_evidence(alert_id, scope, window)})


@alerts_bp.route("/api/alert/<alert_id>/evidence", methods=["DELETE"])
@api
def evidence_delete(alert_id):
    alert_service.delete_evidence(alert_id)
    return jsonify({"success": True})


@alerts_bp.route("/api/alerts/delete", methods=["POST"])
@api
def delete_alerts():
    deleted = alert_service.delete_alerts(json_body().get("ids"))
    return jsonify({"success": True, "deleted": deleted})


# ---- named archives
@alerts_bp.route("/archive")
def archive_page():
    return render_template("archive.html", active_page="alerts")


@alerts_bp.route("/api/archives", methods=["GET"])
@api
def archives():
    return jsonify({"success": True, **archive_service.listing(request.args.get("folder", ""))})


@alerts_bp.route("/api/archives", methods=["POST"])
@api
def archives_change():
    body = request.get_json(silent=True) or {}
    action, folder = body.get("action"), str(body.get("folder") or "")
    ids = body.get("ids")
    ids = [str(i) for i in ids] if isinstance(ids, list) else None
    result = {}
    if action == "create":
        result["created"] = archive_service.create(body.get("name"), folder)
    elif action == "rename":
        archive_service.rename(str(body.get("id")), body.get("name"))
    elif action == "restore":
        result["moved"] = archive_service.restore_alerts(ids or [])
    elif action == "move_folder":
        archive_service.move_folder(str(body.get("id")), folder)
    elif action == "delete_folder":
        archive_service.delete_folder(str(body.get("id")), force=body.get("force") is True)
    elif action == "move_alerts":
        result["moved"] = archive_service.move_alerts(ids or [], folder)
    elif action == "archive":
        result["moved"] = archive_service.archive_alerts(folder, ids)
    else:
        raise ValueError("Unknown action.")
    return jsonify({"success": True, **result})
