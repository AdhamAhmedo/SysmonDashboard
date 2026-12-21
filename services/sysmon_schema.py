"""Knowledge about Sysmon configuration elements, event types and fields.

This is the single source of truth for:
* the Rule Builder (fields/conditions offered for each event type),
* the server-side configuration validator,
* the human-readable event names shown throughout the interface.

It is based on Sysmon's published documentation (Sysinternals, Sysmon 15.x era).
Sysmon itself is always the final authority: the Configuration page can show the
schema of the *installed* Sysmon (``Sysmon64.exe -s``) so you can compare.
If a new Sysmon release adds an event type or field, add it here.
"""

# Every operator Sysmon understands in a ``condition="..."`` attribute.
CONDITIONS = {
    "is": "is (exact match)",
    "is not": "is not",
    "is any": "is any of (separate values with ;)",
    "contains": "contains",
    "contains any": "contains any of (separate values with ;)",
    "contains all": "contains all of (separate values with ;)",
    "excludes": "does not contain",
    "excludes any": "does not contain any of (separate with ;)",
    "excludes all": "does not contain all of (separate with ;)",
    "begin with": "begins with",
    "not begin with": "does not begin with",
    "end with": "ends with",
    "not end with": "does not end with",
    "less than": "is less than (numbers only)",
    "more than": "is more than (numbers only)",
    "image": "is this program (name or full path)",
}

# Fields that hold a program path, and numeric fields. Used to restrict the
# "image" and "less than/more than" conditions to fields where they make sense.
IMAGE_FIELDS = {"Image", "ParentImage", "SourceImage", "TargetImage", "ImageLoaded"}
NUMERIC_FIELDS = {
    "ProcessId", "ParentProcessId", "SourceProcessId", "TargetProcessId",
    "SourcePort", "DestinationPort", "TerminalSessionId", "SourceThreadId", "NewThreadId",
}

# Metadata-style fields that Sysmon accepts but that are rarely useful to filter on.
# They are accepted by the validator but not offered in the builder.
HIDDEN_VALID_FIELDS = {
    "RuleName", "UtcTime", "ProcessGuid", "ParentProcessGuid", "LogonGuid", "LogonId",
    "SourceProcessGuid", "SourceProcessGUID", "TargetProcessGuid", "TargetProcessGUID",
}

_PROC = ["ProcessId", "Image", "User"]

# tag -> definition. "ids" are the Windows Event IDs the element controls.
EVENT_TYPES = {
    "ProcessCreate": {
        "ids": [1], "label": "Process Create",
        "help": "A program starts. Records the program, its command line and its parent.",
        "volume": "medium",
        "fields": ["Image", "CommandLine", "ParentImage", "ParentCommandLine", "ParentUser", "User",
                   "ProcessId", "ParentProcessId", "CurrentDirectory", "IntegrityLevel", "Hashes",
                   "OriginalFileName", "FileVersion", "Description", "Product", "Company",
                   "TerminalSessionId"],
    },
    "FileCreateTime": {
        "ids": [2], "label": "File Creation Time Changed",
        "help": "A program changes the 'created' timestamp of a file (a trick used to hide files).",
        "volume": "low",
        "fields": _PROC + ["TargetFilename", "CreationUtcTime", "PreviousCreationUtcTime"],
    },
    "NetworkConnect": {
        "ids": [3], "label": "Network Connection",
        "help": "A program opens a TCP/UDP network connection.",
        "volume": "high",
        "fields": _PROC + ["Protocol", "Initiated", "SourceIsIpv6", "SourceIp", "SourceHostname",
                           "SourcePort", "SourcePortName", "DestinationIsIpv6", "DestinationIp",
                           "DestinationHostname", "DestinationPort", "DestinationPortName"],
    },
    "ProcessTerminate": {
        "ids": [5], "label": "Process Terminate",
        "help": "A program stops running.",
        "volume": "high",
        "fields": _PROC,
    },
    "DriverLoad": {
        "ids": [6], "label": "Driver Loaded",
        "help": "A kernel driver is loaded.",
        "volume": "low",
        "fields": ["ImageLoaded", "Hashes", "Signed", "Signature", "SignatureStatus"],
    },
    "ImageLoad": {
        "ids": [7], "label": "Image (DLL) Loaded",
        "help": "A program loads a DLL. Very noisy; use narrow rules.",
        "volume": "very high",
        "fields": _PROC + ["ImageLoaded", "Hashes", "Signed", "Signature", "SignatureStatus",
                           "OriginalFileName", "FileVersion", "Description", "Product", "Company"],
    },
    "CreateRemoteThread": {
        "ids": [8], "label": "Remote Thread Created",
        "help": "One program starts a thread inside another program (used by injection techniques).",
        "volume": "low",
        "fields": ["SourceProcessId", "SourceImage", "SourceUser", "TargetProcessId", "TargetImage",
                   "TargetUser", "NewThreadId", "StartAddress", "StartModule", "StartFunction"],
    },
    "RawAccessRead": {
        "ids": [9], "label": "Raw Disk Read",
        "help": "A program reads a disk directly, bypassing file permissions.",
        "volume": "low",
        "fields": _PROC + ["Device"],
    },
    "ProcessAccess": {
        "ids": [10], "label": "Process Access",
        "help": "One program opens another program's memory/handle (for example, to read passwords).",
        "volume": "very high",
        "fields": ["SourceProcessId", "SourceThreadId", "SourceImage", "SourceUser", "TargetProcessId",
                   "TargetImage", "TargetUser", "GrantedAccess", "CallTrace"],
    },
    "FileCreate": {
        "ids": [11], "label": "File Created",
        "help": "A file is created or overwritten.",
        "volume": "very high",
        "fields": _PROC + ["TargetFilename", "CreationUtcTime"],
    },
    "RegistryEvent": {
        "ids": [12, 13, 14], "label": "Registry Change",
        "help": "A registry key or value is created, changed, renamed or deleted.",
        "volume": "very high",
        "fields": _PROC + ["EventType", "TargetObject", "Details", "NewName"],
    },
    "FileCreateStreamHash": {
        "ids": [15], "label": "File Stream Created",
        "help": "A named file stream is created (for example the 'downloaded from the internet' marker).",
        "volume": "medium",
        "fields": _PROC + ["TargetFilename", "CreationUtcTime", "Hash", "Contents"],
    },
    "PipeEvent": {
        "ids": [17, 18], "label": "Named Pipe",
        "help": "A named pipe is created or connected to (used for inter-process communication).",
        "volume": "high",
        "fields": _PROC + ["EventType", "PipeName"],
    },
    "WmiEvent": {
        "ids": [19, 20, 21], "label": "WMI Activity",
        "help": "WMI filters, consumers or bindings are created (a persistence technique).",
        "volume": "low",
        "fields": ["EventType", "Operation", "User", "EventNamespace", "Name", "Query", "Type",
                   "Destination", "Consumer", "Filter"],
    },
    "DnsQuery": {
        "ids": [22], "label": "DNS Query",
        "help": "A program looks up a domain name.",
        "volume": "high",
        "fields": ["ProcessId", "QueryName", "QueryStatus", "QueryResults", "Image", "User"],
    },
    "FileDelete": {
        "ids": [23], "label": "File Deleted (saved copy)",
        "help": "A file is deleted and Sysmon keeps a copy. Uses disk space.",
        "volume": "medium",
        "fields": _PROC + ["TargetFilename", "Hashes", "IsExecutable", "Archived"],
    },
    "ClipboardChange": {
        "ids": [24], "label": "Clipboard Changed",
        "help": "The clipboard content changes. PRIVACY WARNING: copied text such as passwords may be saved.",
        "volume": "medium",
        "fields": _PROC + ["Session", "ClientInfo", "Hashes", "Archived"],
    },
    "ProcessTampering": {
        "ids": [25], "label": "Process Tampering",
        "help": "A program's memory was modified in a way used to hide malware.",
        "volume": "low",
        "fields": _PROC + ["Type"],
    },
    "FileDeleteDetected": {
        "ids": [26], "label": "File Deleted (no copy)",
        "help": "A file is deleted. Sysmon only logs it and does not keep a copy.",
        "volume": "high",
        "fields": _PROC + ["TargetFilename", "Hashes", "IsExecutable"],
    },
    "FileBlockExecutable": {
        "ids": [27], "label": "Executable File Blocked",
        "help": "Sysmon BLOCKS the creation of matching executable files. Use with care.",
        "volume": "low",
        "fields": _PROC + ["TargetFilename", "Hashes"],
    },
    "FileBlockShredding": {
        "ids": [28], "label": "File Shredding Blocked",
        "help": "Sysmon BLOCKS file shredding tools. Use with care.",
        "volume": "low",
        "fields": _PROC + ["TargetFilename", "Hashes", "IsExecutable"],
    },
    "FileExecutableDetected": {
        "ids": [29], "label": "Executable File Detected",
        "help": "A new executable file is written to disk.",
        "volume": "high",
        "fields": _PROC + ["TargetFilename", "Hashes"],
    },
}

# Events that exist in the Sysmon log but cannot be filtered by rules.
SYSTEM_EVENTS = {
    4: "Sysmon Service State Changed",
    16: "Sysmon Configuration Changed",
    255: "Sysmon Error",
}

ID_LABELS = {
    12: "Registry Object Created/Deleted", 13: "Registry Value Set", 14: "Registry Key/Value Renamed",
    17: "Pipe Created", 18: "Pipe Connected", 19: "WMI Filter", 20: "WMI Consumer",
    21: "WMI Consumer Binding",
}


def event_name(event_id):
    """Human readable name for a Windows Event ID in the Sysmon log."""
    try:
        number = int(event_id)
    except (TypeError, ValueError):
        return f"Event {event_id}"
    if number in ID_LABELS:
        return ID_LABELS[number]
    if number in SYSTEM_EVENTS:
        return SYSTEM_EVENTS[number]
    for definition in EVENT_TYPES.values():
        if number in definition["ids"]:
            return definition["label"]
    return f"Event {number}"


def all_event_ids():
    ids = {i for d in EVENT_TYPES.values() for i in d["ids"]} | set(SYSTEM_EVENTS)
    return sorted(ids)


# Groups used by filters on the Event Explorer and Export pages.
CATEGORIES = {
    "process": {"label": "Programs starting/stopping", "ids": [1, 5, 8, 10, 25]},
    "network": {"label": "Network and DNS", "ids": [3, 22]},
    "file": {"label": "Files", "ids": [2, 11, 15, 23, 26, 27, 28, 29]},
    "registry": {"label": "Registry", "ids": [12, 13, 14]},
    "system": {"label": "Sysmon itself (service, config, errors)", "ids": [4, 16, 255]},
    "other": {"label": "Drivers, DLLs, pipes, WMI, other", "ids": [6, 7, 9, 17, 18, 19, 20, 21, 24]},
}


def category_of(event_id):
    try:
        number = int(event_id)
    except (TypeError, ValueError):
        return "other"
    for name, definition in CATEGORIES.items():
        if number in definition["ids"]:
            return name
    return "other"


def fields_for(tag):
    return list(EVENT_TYPES[tag]["fields"])


def conditions_for_field(field):
    """Conditions that make sense for a field (used by the builder UI)."""
    result = []
    for name in CONDITIONS:
        if name == "image" and field not in IMAGE_FIELDS:
            continue
        if name in ("less than", "more than") and field not in NUMERIC_FIELDS:
            continue
        result.append(name)
    return result


def builder_schema():
    """JSON-serialisable description for the Rule Builder."""
    events = []
    for tag, definition in EVENT_TYPES.items():
        events.append({
            "tag": tag,
            "ids": definition["ids"],
            "label": definition["label"],
            "help": definition["help"],
            "volume": definition["volume"],
            "fields": [
                {
                    "name": field,
                    "conditions": conditions_for_field(field),
                }
                for field in definition["fields"]
            ],
        })
    return {
        "events": events,
        "conditions": [{"name": name, "label": label} for name, label in CONDITIONS.items()],
    }


def known_tags_by_lowercase():
    return {tag.lower(): tag for tag in EVENT_TYPES}


def all_known_fields():
    names = set(HIDDEN_VALID_FIELDS)
    for definition in EVENT_TYPES.values():
        names.update(definition["fields"])
    return names
