from flask import Blueprint, jsonify, render_template, request

from routes.common import api, api_error, json_body
from services import config_service, log_sources, sysmon_schema, sysmon_service
from services import monitoring
from services.config_service import ConfigError

settings_bp = Blueprint("settings", __name__)


@settings_bp.route("/settings")
def settings_page():
    return render_template("settings.html", active_page="settings")


@settings_bp.errorhandler(ConfigError)
def config_error(error):
    return api_error(str(error), 400)


@settings_bp.errorhandler(sysmon_service.SysmonError)
def sysmon_error(error):
    return api_error(str(error), 400, hints=error.hints, output=error.output, **error.extra)


@settings_bp.errorhandler(FileNotFoundError)
def missing(error):
    return api_error(str(error) or "Not found.", 404)


@settings_bp.route("/api/settings/schema")
def builder_schema():
    return jsonify({"success": True, **sysmon_schema.builder_schema()})


@settings_bp.route("/api/settings/config", methods=["GET"])
@api
def get_config():
    data = config_service.read_config()
    data.pop("path", None)  # the local path is not needed by the browser
    return jsonify({"success": True, **data, "applied": config_service.applied_state()})


@settings_bp.route("/api/settings/config", methods=["PUT"])
@api
def put_config():
    result = config_service.save_config(json_body().get("content"))
    return jsonify(result), (200 if result["success"] else 400)


@settings_bp.route("/api/settings/validate", methods=["POST"])
@api
def validate():
    return jsonify({"success": True, **config_service.validate_config(json_body().get("content"))})


@settings_bp.route("/api/settings/format", methods=["POST"])
@api
def format_xml():
    return jsonify({"success": True, "content": config_service.format_config(json_body().get("content"))})


@settings_bp.route("/api/settings/add-rule", methods=["POST"])
@api
def add_rule():
    data = json_body()
    result = config_service.add_rule(data.get("content"), data.get("rule"))
    message = ("Rule added to the existing section in the editor." if result["merged"]
               else "Rule added in a new rule group in the editor.")
    return jsonify({"success": True, "message": message + " Review it, then click Save draft.", **result})


@settings_bp.route("/api/settings/set-schema-version", methods=["POST"])
@api
def set_schema_version():
    data = json_body()
    return jsonify({"success": True, "content": config_service.set_schema_version(data.get("content"), data.get("version"))})


@settings_bp.route("/api/settings/schema-version", methods=["POST"])
@api
def detect_schema_version():
    return jsonify(sysmon_service.detect_schema_version((request.get_json(silent=True) or {}).get("executable_path")))


@settings_bp.route("/api/settings/remove-rule", methods=["POST"])
@api
def remove_rule():
    data = json_body()
    content, removed = config_service.remove_named_rule(data.get("content"), data.get("name"))
    return jsonify({"success": True, "content": content, "removed": removed,
                    "message": f"{removed} rule{'s' if removed != 1 else ''} removed from the editor. Review it, then Save draft."})


@settings_bp.route("/api/settings/find-rule")
@api
def find_rule():
    return jsonify({"success": True, **config_service.find_rule_sources(request.args.get("name", ""))})


@settings_bp.route("/api/settings/applied")
@api
def applied_list():
    return jsonify({"success": True, "applied": config_service.list_applied()})


@settings_bp.route("/api/settings/applied/<name>")
@api
def applied_get(name):
    return jsonify({"success": True, "content": config_service.read_applied(name)})


@settings_bp.route("/api/settings/templates")
def templates():
    return jsonify({"success": True, "templates": config_service.list_templates()})


@settings_bp.route("/api/settings/templates/<name>")
@api
def template(name):
    return jsonify({"success": True, "content": config_service.read_template(name)})


@settings_bp.route("/api/settings/import", methods=["POST"])
@api
def import_config():
    uploaded = request.files.get("file")
    if uploaded is None or not uploaded.filename:
        return api_error("Choose an XML file to import.", 400)
    content, warnings = config_service.import_config_bytes(uploaded.read())
    return jsonify({"success": True, "content": content, "warnings": warnings,
                    "message": "File loaded into the editor."})


@settings_bp.route("/api/settings/backups", methods=["GET"])
@api
def backups():
    return jsonify({"success": True, "backups": config_service.list_backups(),
                    "max_backups": config_service.MAX_BACKUPS})


@settings_bp.route("/api/settings/backups/restore", methods=["POST"])
@api
def restore():
    result = config_service.restore_backup(json_body().get("filename"))
    return jsonify({**result, "content": config_service.read_config()["content"]})


@settings_bp.route("/api/settings/backups/view")
@api
def backup_view():
    return jsonify({"success": True, "content": config_service.read_backup(request.args.get("filename"))})


@settings_bp.route("/api/settings/backups/diff")
@api
def backup_diff():
    return jsonify({"success": True, **config_service.diff_backup(request.args.get("filename"))})


@settings_bp.route("/api/settings/backups/delete", methods=["POST"])
@api
def delete():
    data = json_body()
    return jsonify(config_service.delete_backups(data.get("filenames"), bool(data.get("all"))))


@settings_bp.route("/api/settings/sysmon-status")
@api
def sysmon_status():
    sysmon = sysmon_service.get_sysmon_status()
    return jsonify({"success": True, **sysmon, "in_use": log_sources.load()["sysmon"],
                    "monitoring": monitoring.status(sysmon)})


@settings_bp.route("/api/settings/apply", methods=["POST"])
@api
def apply_config():
    data = json_body()
    return jsonify(sysmon_service.apply_sysmon_config(data.get("executable_path"), data.get("mode", "update")))


@settings_bp.route("/api/settings/sysmon-info", methods=["POST"])
@api
def sysmon_info():
    data = json_body()
    return jsonify(sysmon_service.run_sysmon_info(data.get("what"), data.get("executable_path")))
