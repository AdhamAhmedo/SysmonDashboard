from flask import Blueprint, render_template

preferences_bp = Blueprint("preferences", __name__)


@preferences_bp.route("/preferences")
def preferences_page():
    """The Settings page (the page called Configuration is the Sysmon XML editor, route /settings)."""
    return render_template("preferences.html", active_page="preferences")
