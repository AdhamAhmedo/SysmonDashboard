"""What the dashboard can really read right now, for the header and the Overview."""
from services import event_service, log_sources, sysmon_service
from utils.cache import cached

_STATES = {"stopped": "Stopped", "not_installed": "Not installed", "unsupported": "Windows required"}


def _readable(channel, ids):
    try:
        event_service.query_page(channel=channel, ids=ids, count=1)
        return True
    except event_service.EventLogError:
        return False


def status(sysmon=None):
    settings = log_sources.load()
    logs = settings["logs"] if settings["windows"] else []
    sysmon = sysmon or sysmon_service.get_sysmon_status()

    def compute():
        items = []
        if settings["sysmon"]:
            state = sysmon.get("state")
            ok = state == "running" and _readable(None, None)
            text = "Running" if ok else ("No permission to read" if state == "running" else _STATES.get(state, "Unknown"))
            items.append({"key": "sysmon", "name": "Sysmon", "ok": ok, "partial": False, "text": text})
        if settings["windows"]:
            good = sum(_readable(name, log_sources.important_ids(name)) for name in logs)
            items.append({"key": "windows", "name": "Windows logs", "ok": good > 0, "partial": 0 < good < len(logs),
                          "text": f"{good} of {len(logs)} readable" if logs else "No logs chosen"})
        working = [item["name"].replace(" logs", "") for item in items if item["ok"]]
        complete = bool(items) and all(item["ok"] and not item["partial"] for item in items)
        if working:
            label, level = "Monitoring: " + " + ".join(working), "online" if complete else "warning"
        elif sysmon.get("state") == "unsupported":
            label, level = "Windows required", "warning"
        else:
            label, level = "Not monitoring", "offline"
        detail = " · ".join(f"{item['name']}: {item['text']}" for item in items) or "Every source is turned off"
        return {"items": items, "label": label, "level": level, "detail": detail}

    return cached(("monitoring", settings["sysmon"], tuple(logs), settings["windows"], sysmon.get("state")),
                  event_service.SUMMARY_TTL, compute)
