"""Names and one-line summaries for events from Windows logs (not Sysmon)."""
import re

NAMES = {
    "Security": {
        1102: "Security log cleared", 4624: "Logon", 4625: "Failed logon", 4648: "Logon with other credentials",
        4697: "Service installed", 4698: "Scheduled task created", 4702: "Scheduled task changed",
        4720: "User account created", 4722: "User account enabled", 4724: "Password reset attempt",
        4725: "User account disabled", 4726: "User account deleted", 4728: "Member added to global group",
        4732: "Member added to local group", 4740: "Account locked out", 4756: "Member added to universal group"},
    "System": {41: "Restart without clean shutdown", 104: "Log cleared", 1074: "Shutdown or restart",
               6008: "Unexpected shutdown", 7034: "Service crashed", 7040: "Service start type changed",
               7045: "Service installed"},
    "Application": {1000: "Application crash", 1002: "Application stopped responding",
                    11707: "Program installed", 11724: "Program removed"},
    "Microsoft-Windows-PowerShell/Operational": {4104: "PowerShell script"},
    "Microsoft-Windows-Windows Defender/Operational": {
        1006: "Malware found", 1015: "Suspicious behaviour", 1116: "Threat detected", 1117: "Threat action taken",
        1118: "Threat action failed", 1119: "Threat action failed", 1121: "Blocked by attack surface rule",
        5001: "Real-time protection off", 5007: "Defender setting changed",
        5010: "Spyware scanning off", 5012: "Virus scanning off"},
}
LOGON_TYPES = {"2": "at the keyboard", "3": "over the network", "4": "batch job", "5": "service",
               "7": "unlock", "10": "Remote Desktop", "11": "cached"}


def _value(fields, *names):
    for name in names:
        value = fields.get(name)
        if isinstance(value, list):
            value = ", ".join(v for v in value if v)
        if value and value != "-":
            return value
    return ""


def _summary(number, fields):
    def get(*names):
        return _value(fields, *names)

    if number in (4624, 4625, 4648):
        parts = [get("TargetUserName")]
        kind = get("LogonType")
        if kind:
            parts.append(LOGON_TYPES.get(kind, f"type {kind}"))
        if get("IpAddress"):
            parts.append(f"from {get('IpAddress')}")
        return ", ".join(p for p in parts if p)
    if number in (4728, 4732, 4756):
        return f"{get('MemberName', 'MemberSid')} → {get('TargetUserName')}"
    if number in (4720, 4722, 4724, 4725, 4726, 4740):
        return get("TargetUserName")
    if number in (4697, 7045):
        return " · ".join(p for p in (get("ServiceName"), get("ServiceFileName", "ImagePath")) if p)
    if number in (4698, 4702):
        return get("TaskName")
    if number == 4104:
        return " ".join(get("ScriptBlockText").split())[:300]
    if number in (1102, 104):
        return f"Cleared by {get('SubjectUserName')}" if get("SubjectUserName") else ""
    if number == 7040:
        return f"{get('param1')}: {get('param2')} → {get('param3')}"
    if number == 7034:
        return get("param1")
    if number == 1074:
        return " · ".join(p for p in (get("param5"), get("param7"), get("param1")) if p)
    return " · ".join(p for p in (get("Threat Name"), get("Path"), get("New Value")) if p)


def apply(event, channel, log_label):
    """Fill the shared event fields (name, summary, program, user, source address) for a Windows event."""
    fields = event["fields"]
    number = int(event["id"]) if str(event["id"]).isdigit() else 0
    name = NAMES.get(channel, {}).get(number, "")
    summary = _summary(number, fields) if name else ""
    if not summary:      # logs added by the user, and events without a tailored line: show the values
        values = (_value(fields, key) for key in fields)
        summary = " · ".join(v for v in values if v)[:300] or event["provider"] or "No summary available"
    path = _value(fields, "NewProcessName", "ProcessName", "Image", "Process Name")
    address, port = _value(fields, "IpAddress"), _value(fields, "IpPort")
    event.update(
        source=channel, log=log_label, type_name=name or f"Event {event['id']}", details=summary,
        process=re.split(r"[\\/]", path)[-1] if path else "",
        user=_value(fields, "TargetUserName" if number in (4624, 4625) else "SubjectUserName",
                    "SubjectUserName", "AccountName", "Detection User", "User"),
        src=(f"[{address}]" if ":" in address else address) + (f":{port}" if address and port not in ("", "0") else ""))
    return event
