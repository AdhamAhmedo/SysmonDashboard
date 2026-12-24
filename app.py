"""Sysmon Dashboard: a local web interface for Microsoft Sysmon on Windows."""
import argparse
import os
import threading
import webbrowser

from utils import update_apply

if __name__ == "__main__":
    update_apply.startup()   # applies a waiting update before any other module of the program is loaded

from flask import Flask, jsonify, request
from werkzeug.exceptions import HTTPException

from routes.alerts import alerts_bp
from routes.dashboard import dashboard_bp
from routes.events import events_bp
from routes.preferences import preferences_bp
from routes.reports import reports_bp
from routes.settings import settings_bp
from routes.sources import sources_bp
from routes.updates import updates_bp
from services import config_service
from services import update_service
from services.alert_monitor import monitor
from utils import paths
from utils.log import log_problem
from utils.security import init_security
from version import APP_NAME, __version__

HOST = "127.0.0.1"  # never change this to 0.0.0.0: the API exposes private event data
DEFAULT_PORT = 5000


def create_app(test_config=None):
    app = Flask(__name__)
    app.config.update(MAX_CONTENT_LENGTH=3 * 1024 * 1024, SEND_FILE_MAX_AGE_DEFAULT=0,
                      APP_VERSION=__version__)
    if test_config:
        app.config.update(test_config)
    init_security(app)
    for blueprint in (dashboard_bp, events_bp, alerts_bp, reports_bp, settings_bp, preferences_bp, sources_bp, updates_bp):
        app.register_blueprint(blueprint)

    @app.context_processor
    def inject_globals():
        return {"app_name": APP_NAME, "app_version": __version__}

    def wants_json():
        return request.path.startswith("/api/")

    @app.errorhandler(404)
    def not_found(_):
        if wants_json():
            return jsonify({"success": False, "message": "Not found."}), 404
        return "Page not found.", 404

    @app.errorhandler(413)
    def too_large(_):
        return jsonify({"success": False, "message": "The upload is too large."}), 413

    @app.errorhandler(405)
    def bad_method(_):
        return jsonify({"success": False, "message": "Method not allowed."}), 405

    @app.errorhandler(Exception)
    def unexpected_error(error):
        if isinstance(error, HTTPException):
            return error                      # normal HTTP answers (404, 405, 413 ...) are handled above
        log_problem("Unexpected error", error)   # technical details go to the terminal only
        if wants_json():
            return jsonify({"success": False, "message": "Something went wrong. Try again."}), 500
        return "Something went wrong. Try again.", 500

    paths.ensure_project_directories()
    config_service.ensure_default_config()
    return app


def main():
    parser = argparse.ArgumentParser(description=f"{APP_NAME} {__version__}")
    parser.add_argument("--port", type=int, default=int(os.environ.get("SYSMON_DASHBOARD_PORT", DEFAULT_PORT)))
    parser.add_argument("--no-browser", action="store_true", help="do not open the browser automatically")
    parser.add_argument("--no-monitor", action="store_true", help="disable background alert monitoring")
    args = parser.parse_args()

    app = create_app()
    update_service.check_on_start()
    if not args.no_monitor:
        monitor.start()
    url = f"http://{HOST}:{args.port}/"
    print(f"{APP_NAME} {__version__} is running at {url}  (press Ctrl+C to stop)")
    update_apply.mark_started(paths.DATA_DIR, __version__)
    restarted = os.environ.get("SYSMON_DASHBOARD_RESTARTED") == "1"   # the open browser tab reloads itself
    if not args.no_browser and not restarted:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    app.run(host=HOST, port=args.port, debug=False, threaded=True, use_reloader=False)


if __name__ == "__main__":
    main()
