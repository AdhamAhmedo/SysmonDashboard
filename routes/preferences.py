from flask import Blueprint, render_template

from services import sysmon_schema

preferences_bp = Blueprint("preferences", __name__)


@preferences_bp.route("/preferences")
def preferences_page():
    """The Settings page (the page called Configuration is the Sysmon XML editor, route /settings)."""
    types = [{"ids": ", ".join(map(str, e["ids"])), "label": e["label"], "fields": ", ".join(f["name"] for f in e["fields"])}
             for e in sysmon_schema.builder_schema()["events"]]
    return render_template("preferences.html", active_page="preferences", filter_types=types)
