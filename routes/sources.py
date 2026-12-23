from flask import Blueprint, jsonify

from routes.common import api, json_body
from services import log_sources
from utils.cache import clear_cache

sources_bp = Blueprint("sources", __name__)


@sources_bp.route("/api/sources")
@api
def get_sources():
    return jsonify({"success": True, **log_sources.describe()})


@sources_bp.route("/api/sources", methods=["POST"])
@api
def change_sources():
    result = log_sources.update(json_body())
    clear_cache()
    return jsonify({"success": True, **result})


@sources_bp.route("/api/sources/status")
@api
def log_status():
    return jsonify({"success": True, "problems": log_sources.status()})


@sources_bp.route("/api/sources/installed")
@api
def installed_logs():
    return jsonify({"success": True, "logs": log_sources.installed()})
