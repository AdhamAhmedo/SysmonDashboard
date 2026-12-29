from flask import Blueprint, jsonify, render_template, request

from routes.common import api
from services import color_rules, storage_service
from services import sysmon_schema
from utils import cache

preferences_bp = Blueprint("preferences", __name__)


@preferences_bp.route("/preferences")
def preferences_page():
    """The Settings page (the page called Configuration is the Sysmon XML editor, route /settings)."""
    types = [{"ids": ", ".join(map(str, e["ids"])), "label": e["label"], "fields": ", ".join(f["name"] for f in e["fields"])}
             for e in sysmon_schema.builder_schema()["events"]]
    return render_template("preferences.html", active_page="preferences", filter_types=types)


@preferences_bp.route("/api/storage", methods=["GET"])
@api
def storage():
    return jsonify({"success": True, **storage_service.usage()})


@preferences_bp.route("/api/storage/delete", methods=["POST"])
@api
def storage_delete():
    body = request.get_json(silent=True) or {}
    keys = body.get("keys")
    deleted = storage_service.delete([str(k) for k in keys] if isinstance(keys, list) else [], body.get("word"))
    cache.clear_cache()
    return jsonify({"success": True, "deleted": deleted})


@preferences_bp.route("/api/colors", methods=["GET"])
@api
def colors():
    return jsonify({"success": True, "rules": color_rules.load(), "builtins": color_rules.BUILT_IN})


@preferences_bp.route("/api/colors", methods=["PUT"])
@api
def colors_save():
    body = request.get_json(silent=True) or {}
    return jsonify({"success": True, "rules": color_rules.save(body.get("rules"))})
