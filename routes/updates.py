"""Update endpoints. POST only; the existing Host and cross-site checks apply to all of them."""
from flask import Blueprint, jsonify

from routes.common import api, api_error, json_body
from services import update_service
from utils.validators import InputError

updates_bp = Blueprint("updates", __name__)


@updates_bp.route("/api/update/status", methods=["POST"])
@api
def status():
    update_service.maybe_auto_check()
    return jsonify(update_service.public_state())


@updates_bp.route("/api/update/settings", methods=["POST"])
@api
def settings():
    enabled = json_body().get("check_enabled")
    if not isinstance(enabled, bool):
        raise InputError("Send true or false.")
    return jsonify(update_service.set_enabled(enabled))


@updates_bp.route("/api/update/check", methods=["POST"])
@api
def check():
    return jsonify(update_service.check_now(manual=True))


@updates_bp.route("/api/update/install", methods=["POST"])
@api
def install():
    ok, message = update_service.start_install(json_body().get("version"))
    if not ok:
        return api_error(message, 409)
    return jsonify(update_service.public_state())


@updates_bp.route("/api/update/rollback", methods=["POST"])
@api
def rollback():
    ok, message = update_service.prepare_rollback(json_body().get("version"))
    if not ok:
        return api_error(message, 409)
    return jsonify(update_service.public_state())


@updates_bp.route("/api/update/restart", methods=["POST"])
@api
def restart():
    result = update_service.request_restart()
    return (jsonify(result), 200) if result["success"] else api_error(result["message"], 409)
