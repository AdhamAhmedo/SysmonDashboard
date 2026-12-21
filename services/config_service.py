"""Sysmon XML configuration: validate, edit, back up, restore.

The dashboard keeps one *draft* configuration file. Saving the draft never changes
the configuration Sysmon is running; that only happens when the user explicitly
applies it (see sysmon_service.apply_sysmon_config).
"""
import difflib
import json
import re
import shutil
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

from services import sysmon_schema as schema
from utils import paths
from utils.validators import validate_backup_filename, validate_template_name

MAX_CONFIG_BYTES = 2 * 1024 * 1024
MAX_BACKUPS = 10
XML_DECLARATION = '<?xml version="1.0" encoding="utf-8"?>\n'

KNOWN_GLOBAL_OPTIONS = {
    "EventFiltering", "HashAlgorithms", "CheckRevocation", "DnsLookup", "ArchiveDirectory",
    "CopyOnDeleteSIDs", "CopyOnDeleteExtensions", "CopyOnDeleteProcesses", "FieldSizes",
    "CaptureClipboard", "DriverName",
}
KNOWN_HASHES = {"md5", "sha1", "sha256", "imphash", "*"}
FIELD_NAME = re.compile(r"^[A-Za-z][A-Za-z0-9]{0,63}$")

TEMPLATES = {
    "balanced": ("Balanced (recommended)",
                 "Process starts, new executables and scripts, startup-related registry keys, "
                 "network connections, DNS and a few important system events. Noise is filtered out."),
    "minimal": ("Minimal",
                "Only process creation and network connections. Smallest log, best for a first look."),
    "high-volume": ("High volume (lab use)",
                    "Logs nearly everything. Produces a lot of data and fills the event log quickly. "
                    "Use for short experiments, not for everyday use."),
}


class ConfigError(ValueError):
    """Invalid configuration or input (shown to the user as is)."""


# ---------------------------------------------------------------- XML helpers

_XML_PROBLEMS = (
    ("mismatched tag", "a tag is closed with a different name than the one that was opened"),
    ("no element found", "the file is incomplete: a tag is not closed or the file ends too early"),
    ("unclosed token", "a tag or a quote is not closed"),
    ("junk after document element", "there is extra text after the final closing tag"),
    ("duplicate attribute", "the same attribute is written twice in one tag"),
    ("undefined entity", "the & symbol is used incorrectly (write &amp; for a real &)"),
    ("not well-formed", "a character is used that the XML format does not allow"),
    ("attributes construct error", "an attribute is written incorrectly (it needs a name and a value in quotes)"),
    ("syntax error", "a tag is not written correctly"),
)


def _explain_xml_error(error):
    """A plain-language sentence for an XML mistake (the technical text is not shown)."""
    line = (getattr(error, "position", None) or (None,))[0]
    lowered = str(error).lower()
    where = f"near line {line}" if line else "in the file"
    for key, plain in _XML_PROBLEMS:
        if key in lowered:
            return f"The XML has a mistake {where}: {plain}."
    return f"The XML has a mistake {where}."


def parse_xml(content):
    """Parse configuration text, keeping comments. DTDs/entities are refused."""
    if not isinstance(content, str) or not content.strip():
        raise ConfigError("Configuration content is empty.")
    if len(content.encode("utf-8")) > MAX_CONFIG_BYTES:
        raise ConfigError("The configuration is larger than 2 MB.")
    if re.search(r"<!\s*(DOCTYPE|ENTITY)", content, re.IGNORECASE):
        raise ConfigError("DOCTYPE and ENTITY declarations are not allowed in Sysmon configurations.")
    parser = ET.XMLParser(target=ET.TreeBuilder(insert_comments=True))  # nosec B314 - DOCTYPE/ENTITY refused above, so no entity expansion
    try:
        return ET.fromstring(content, parser=parser)  # nosec B314 - see above
    except ET.ParseError as error:
        raise ConfigError(_explain_xml_error(error)) from None


def serialize_xml(root):
    ET.indent(root, space="  ")
    return XML_DECLARATION + ET.tostring(root, encoding="unicode") + "\n"


def _is_element(node):
    return isinstance(node.tag, str)


def _behavior(onmatch, rule_count):
    if onmatch == "include":
        return "Logs only events that match the rules" if rule_count else "Logs nothing (turned off)"
    return "Logs everything except events that match the rules" if rule_count else "Logs everything"


# ----------------------------------------------------------------- validation

def _check_field(tag, node, errors, warnings):
    name = node.tag
    valid_here = set(schema.fields_for(tag)) | schema.HIDDEN_VALID_FIELDS
    if name not in valid_here:
        if name in schema.all_known_fields():
            errors.append(f"<{tag}>: the field '{name}' is not available for this event type.")
        else:
            warnings.append(f"<{tag}>: '{name}' is not a field the dashboard knows. "
                            "Sysmon will make the final decision.")
    condition = node.get("condition")
    if condition is not None:
        if condition not in schema.CONDITIONS:
            errors.append(f"<{tag}><{name}>: '{condition}' is not a valid condition.")
        else:
            if condition == "image" and name not in schema.IMAGE_FIELDS:
                warnings.append(f"<{tag}><{name}>: the 'image' condition is meant for program path fields.")
            if condition in ("less than", "more than") and name not in schema.NUMERIC_FIELDS:
                warnings.append(f"<{tag}><{name}>: '{condition}' only works with numbers.")
    if not (node.text or "").strip():
        warnings.append(f"<{tag}><{name}> has no value and will never match.")


def _check_event(node, errors, warnings, summary):
    tag = node.tag
    if tag not in schema.EVENT_TYPES:
        suggestion = schema.known_tags_by_lowercase().get(tag.lower())
        if suggestion:
            errors.append(f"'{tag}' is not a valid event element. Names are case-sensitive: did you mean '{suggestion}'?")
        else:
            errors.append(f"'{tag}' is not a Sysmon event element.")
        return None
    onmatch = node.get("onmatch")
    if onmatch not in ("include", "exclude"):
        errors.append(f"<{tag}> needs onmatch=\"include\" or onmatch=\"exclude\".")
        return None

    rule_count = 0
    for child in node:
        if not _is_element(child):
            continue
        if child.tag == "Rule":
            relation = child.get("groupRelation")
            if relation is not None and relation not in ("and", "or"):
                errors.append(f"<{tag}><Rule>: groupRelation must be 'and' or 'or'.")
            fields = [grand for grand in child if _is_element(grand)]
            if not fields:
                warnings.append(f"<{tag}> contains an empty <Rule>.")
            for field in fields:
                _check_field(tag, field, errors, warnings)
            rule_count += 1
        else:
            _check_field(tag, child, errors, warnings)
            rule_count += 1

    definition = schema.EVENT_TYPES[tag]
    summary.append({
        "event": tag, "ids": definition["ids"], "label": definition["label"],
        "onmatch": onmatch, "rules": rule_count, "behavior": _behavior(onmatch, rule_count),
        "volume": definition["volume"],
    })
    logs_some = (onmatch == "exclude") or rule_count
    if tag == "ClipboardChange" and logs_some:
        warnings.append("ClipboardChange can store copied text (such as passwords) on disk. Enable it only if you need it.")
    if tag in ("FileBlockExecutable", "FileBlockShredding") and logs_some:
        warnings.append(f"{tag} makes Sysmon BLOCK actions, not just record them.")
    if onmatch == "exclude" and rule_count == 0 and definition["volume"] in ("high", "very high"):
        warnings.append(f"{tag} with no exclusions records everything and is a {definition['volume']}-volume event.")
    return onmatch


def validate_config(content):
    """Validate structure and the parts of the Sysmon schema the dashboard knows."""
    errors, warnings, summary = [], [], []
    try:
        root = parse_xml(content)
    except ConfigError as error:
        return {"valid": False, "message": str(error), "errors": [str(error)], "warnings": [], "summary": []}

    if root.tag != "Sysmon":
        errors.append("The root element must be <Sysmon>.")
    version = root.attrib.get("schemaversion", "")
    if not version:
        errors.append("The <Sysmon> element is missing the schemaversion attribute.")
    elif not re.fullmatch(r"\d+\.\d+", version):
        errors.append(f"schemaversion '{version}' is not valid (expected something like 4.90).")

    filtering = next((c for c in root if _is_element(c) and c.tag == "EventFiltering"), None)
    if filtering is None:
        errors.append("The configuration must contain an <EventFiltering> section.")
    else:
        seen = {}
        for child in filtering:
            if not _is_element(child):
                continue
            if child.tag == "RuleGroup":
                relation = child.get("groupRelation")
                if relation is not None and relation not in ("and", "or"):
                    errors.append("<RuleGroup>: groupRelation must be 'and' or 'or'.")
                for event in child:
                    if _is_element(event):
                        _check_event(event, errors, warnings, summary)
            else:
                onmatch = _check_event(child, errors, warnings, summary)
                if onmatch:
                    seen.setdefault(child.tag, set()).add(onmatch)
        for tag, modes in seen.items():
            if len(modes) > 1:
                warnings.append(f"{tag} appears with both include and exclude outside a <RuleGroup>. "
                                "Put them in separate <RuleGroup> elements so the meaning is clear.")

    for child in root:
        if not _is_element(child):
            continue
        if child.tag not in KNOWN_GLOBAL_OPTIONS:
            warnings.append(f"<{child.tag}> is not a global option the dashboard recognises.")
        if child.tag == "HashAlgorithms":
            values = {v.strip().lower() for v in (child.text or "").split(",") if v.strip()}
            if not values or not values <= KNOWN_HASHES:
                warnings.append("HashAlgorithms should list md5, sha1, sha256, imphash or *.")

    valid = not errors
    if valid:
        message = ("The configuration is valid."
                   + (f" {len(warnings)} warning(s)." if warnings else ""))
    else:
        message = errors[0] + (f" (+{len(errors) - 1} more problem(s))" if len(errors) > 1 else "")
    return {"valid": valid, "message": message, "errors": errors, "warnings": warnings, "summary": summary}


def set_schema_version(content, version):
    """Change the schemaversion attribute (comments and layout are kept)."""
    if not isinstance(version, str) or not re.fullmatch(r"\d{1,2}\.\d{1,3}", version):
        raise ConfigError("The schema version must look like 4.91.")
    root = parse_xml(content)
    if root.tag != "Sysmon":
        raise ConfigError("The root element must be <Sysmon>.")
    root.set("schemaversion", version)
    return serialize_xml(root)


def find_named_rules(content, name):
    """How many filters/rules in the draft carry this name (this is the RuleName Sysmon puts on events)."""
    root = parse_xml(content)
    return sum(1 for node in root.iter() if _is_element(node) and node.get("name") == name and node.tag not in ("RuleGroup",) + tuple(schema.EVENT_TYPES))


def remove_named_rule(content, name):
    """Delete every filter/<Rule> named ``name`` from the draft. Returns (new content, number removed)."""
    if not isinstance(name, str) or not name.strip() or len(name) > 200:
        raise ConfigError("Enter the rule name.")
    root = parse_xml(content)
    removed = 0
    for parent in list(root.iter()):
        if not _is_element(parent):
            continue
        for child in list(parent):
            if _is_element(child) and child.get("name") == name and child.tag != "RuleGroup" and child.tag not in schema.EVENT_TYPES:
                parent.remove(child)
                removed += 1
    if not removed:
        raise ConfigError(f"No rule named “{name}” was found in the draft.")
    return serialize_xml(root), removed


def format_config(content):
    return serialize_xml(parse_xml(content))


# ------------------------------------------------------------- rule builder

def add_rule(content, spec):
    """Insert one rule into the XML. Returns {content, merged, warnings}."""
    if not isinstance(spec, dict):
        raise ConfigError("Invalid rule.")
    tag, onmatch = spec.get("event"), spec.get("onmatch")
    logic, name = spec.get("logic", "and"), (spec.get("name") or "").strip()
    conditions = spec.get("conditions")
    if tag not in schema.EVENT_TYPES:
        raise ConfigError("Choose a valid event type.")
    if onmatch not in ("include", "exclude"):
        raise ConfigError("Choose Include or Exclude.")
    if logic not in ("and", "or"):
        raise ConfigError("Choose AND or OR.")
    if len(name) > 100 or re.search(r"[<>&\"]", name):
        raise ConfigError("The rule name must be under 100 characters and cannot contain < > & or quotes.")
    if not isinstance(conditions, list) or not 1 <= len(conditions) <= 20:
        raise ConfigError("Add between 1 and 20 conditions.")

    allowed_here = set(schema.fields_for(tag)) | schema.HIDDEN_VALID_FIELDS
    clean = []
    for item in conditions:
        if not isinstance(item, dict):
            raise ConfigError("Invalid condition.")
        field, condition, value = item.get("field"), item.get("condition", "is"), item.get("value")
        if not isinstance(field, str) or not FIELD_NAME.match(field):
            raise ConfigError("Every condition needs a valid field name (letters and digits only).")
        if condition not in schema.CONDITIONS:
            raise ConfigError(f"'{condition}' is not a valid condition.")
        if not isinstance(value, str) or not value.strip() or len(value) > 1000:
            raise ConfigError(f"Enter a value (up to 1000 characters) for {field}.")
        if field in allowed_here:
            if condition not in schema.conditions_for_field(field):
                raise ConfigError(f"The condition '{condition}' cannot be used with {field}.")
        elif field in schema.all_known_fields():
            raise ConfigError(f"The field {field} is not available for {tag}.")
        clean.append({"field": field, "condition": condition, "value": value.strip()})

    root = parse_xml(content)
    filtering = next((c for c in root if _is_element(c) and c.tag == "EventFiltering"), None)
    if root.tag != "Sysmon" or filtering is None:
        raise ConfigError("The configuration must have a <Sysmon> root and an <EventFiltering> section.")

    target = None
    for child in filtering:
        if not _is_element(child):
            continue
        candidates = [e for e in child if _is_element(e)] if child.tag == "RuleGroup" else [child]
        for event in candidates:
            if event.tag == tag and event.get("onmatch") == onmatch:
                target = event
                break
        if target is not None:
            break

    merged = target is not None
    if not merged:
        group = ET.SubElement(filtering, "RuleGroup")
        if name:
            group.set("name", name)
        group.set("groupRelation", "or")
        target = ET.SubElement(group, tag)
        target.set("onmatch", onmatch)
    rule = ET.SubElement(target, "Rule")
    if name:
        rule.set("name", name)
    rule.set("groupRelation", logic)
    for item in clean:
        node = ET.SubElement(rule, item["field"])
        node.set("condition", item["condition"])
        node.text = item["value"]

    new_content = serialize_xml(root)
    return {"content": new_content, "merged": merged, "warnings": validate_config(new_content)["warnings"]}


# ------------------------------------------------------------------ draft file

def list_templates():
    return [
        {"name": key, "title": title, "description": description}
        for key, (title, description) in TEMPLATES.items()
        if (paths.EXAMPLES_DIR / f"{key}.xml").is_file()
    ]


def read_template(name):
    if not validate_template_name(name) or name not in TEMPLATES:
        raise FileNotFoundError("Template not found.")
    path = paths.EXAMPLES_DIR / f"{name}.xml"
    if not path.is_file():
        raise FileNotFoundError("Template not found.")
    return path.read_text(encoding="utf-8-sig")


def ensure_default_config():
    """On first run, start the draft from the Balanced template."""
    paths.ensure_project_directories()
    if not paths.CONFIG_FILE.is_file():
        template = paths.EXAMPLES_DIR / "balanced.xml"
        if template.is_file():
            shutil.copyfile(template, paths.CONFIG_FILE)


def read_config():
    ensure_default_config()
    if not paths.CONFIG_FILE.is_file():
        return {"exists": False, "content": "", "path": str(paths.CONFIG_FILE)}
    return {"exists": True, "content": paths.CONFIG_FILE.read_text(encoding="utf-8-sig"),
            "path": str(paths.CONFIG_FILE)}


def create_backup():
    paths.ensure_project_directories()
    if not paths.CONFIG_FILE.is_file():
        return None
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    backup = paths.BACKUP_DIR / f"SysmonDashboard-{stamp}.xml"
    shutil.copyfile(paths.CONFIG_FILE, backup)  # copyfile: backup mtime = creation time
    return backup.name


def save_config(content):
    validation = validate_config(content)
    if not validation["valid"]:
        return {"success": False, "message": validation["message"], "backup": None,
                "errors": validation["errors"], "warnings": validation["warnings"]}
    paths.ensure_project_directories()
    backup_name = None
    if paths.CONFIG_FILE.is_file():
        if paths.CONFIG_FILE.read_text(encoding="utf-8-sig") == content:
            return {"success": True, "message": "No changes to save: the draft already has this content.",
                    "backup": None, "warnings": validation["warnings"], "errors": []}
        backup_name = create_backup()
    paths.atomic_write_text(paths.CONFIG_FILE, content)
    prune_backups(keep=MAX_BACKUPS)
    return {"success": True, "message": "Draft saved.",
            "backup": backup_name, "warnings": validation["warnings"], "errors": []}


# --------------------------------------------------------------------- backups

def _backup_files():
    paths.ensure_project_directories()
    return sorted((p for p in paths.BACKUP_DIR.glob("*.xml") if p.is_file()),
                  key=lambda p: p.name, reverse=True)


def list_backups():
    items = []
    for path in _backup_files():
        stat = path.stat()
        items.append({
            "name": path.name,
            "size": stat.st_size,
            "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
        })
    return items


def _backup_path(filename):
    if not validate_backup_filename(filename):
        raise ConfigError("Invalid backup filename.")
    backup = paths.BACKUP_DIR / filename
    if not backup.is_file():
        raise FileNotFoundError("Backup file was not found.")
    return backup


def read_backup(filename):
    return _backup_path(filename).read_text(encoding="utf-8-sig")


def restore_backup(filename):
    content = _backup_path(filename).read_text(encoding="utf-8-sig")
    validation = validate_config(content)
    if not validation["valid"]:
        raise ConfigError(validation["message"])
    return save_config(content)


def diff_backup(filename, max_lines=2000):
    """Unified diff: backup (old) -> current draft (new)."""
    old = _backup_path(filename).read_text(encoding="utf-8-sig").splitlines()
    new = read_config()["content"].splitlines()
    lines = list(difflib.unified_diff(old, new, fromfile=f"backup: {filename}",
                                      tofile="current draft", lineterm=""))
    return {"diff": "\n".join(lines[:max_lines]), "identical": not lines, "truncated": len(lines) > max_lines}


def import_config_bytes(raw_bytes):
    if len(raw_bytes) > MAX_CONFIG_BYTES:
        raise ConfigError("The XML file is larger than 2 MB.")
    try:
        content = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ConfigError("The XML file must use UTF-8 encoding.") from None
    validation = validate_config(content)
    if not validation["valid"]:
        raise ConfigError(validation["message"])
    return content, validation["warnings"]


def prune_backups(keep=MAX_BACKUPS):
    keep = max(1, int(keep))
    for old in _backup_files()[keep:]:
        old.unlink(missing_ok=True)


def delete_backups(filenames=None, delete_all=False):
    if delete_all:
        filenames = [p.name for p in _backup_files()]
    elif not isinstance(filenames, list) or not filenames:
        raise ConfigError("Select at least one backup to delete.")
    if any(not validate_backup_filename(name) for name in filenames):
        raise ConfigError("Invalid backup filename.")
    deleted = []
    for filename in filenames:
        target = paths.BACKUP_DIR / filename
        if target.is_file():
            target.unlink()
            deleted.append(filename)
    return {"success": True, "deleted": deleted, "count": len(deleted)}


# ------------------------------------------------------------- applied tracking

MAX_APPLIED_HISTORY = 50
APPLIED_NAME = re.compile(r"^applied-\d{8}-\d{6}-\d{6}\.xml$")


def record_applied(content):
    paths.ensure_project_directories()
    paths.atomic_write_text(paths.APPLIED_FILE, content)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    paths.atomic_write_text(paths.APPLIED_DIR / f"applied-{stamp}.xml", content)   # kept: events name the rules active at that time
    for old in sorted(paths.APPLIED_DIR.glob("applied-*.xml"), reverse=True)[MAX_APPLIED_HISTORY:]:
        old.unlink(missing_ok=True)
    paths.atomic_write_text(paths.APPLIED_META_FILE, json.dumps(
        {"applied_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}))


def _applied_when(name):
    match = re.match(r"^applied-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-\d{6}\.xml$", name)
    return "{}-{}-{}T{}:{}:{}".format(*match.groups()) if match else None


def list_applied():
    """Configurations applied through this dashboard, newest first."""
    paths.ensure_project_directories()
    return [{"name": p.name, "applied_at": _applied_when(p.name), "size": p.stat().st_size}
            for p in sorted(paths.APPLIED_DIR.glob("applied-*.xml"), reverse=True) if APPLIED_NAME.match(p.name)]


def read_applied(name):
    if not isinstance(name, str) or not APPLIED_NAME.match(name):
        raise ConfigError("Invalid file name.")
    path = paths.APPLIED_DIR / name
    if not path.is_file():
        raise FileNotFoundError("That configuration was not found.")
    return path.read_text(encoding="utf-8-sig")


def _count_named(content, wanted):
    try:
        root = parse_xml(content)
    except ConfigError:
        return 0
    return sum(1 for node in root.iter() if _is_element(node) and node.tag != "RuleGroup" and node.tag not in schema.EVENT_TYPES
               and (node.get("name") or "").strip().casefold() == wanted)


def find_rule_sources(name):
    """Where a rule name appears: the draft, configurations applied earlier, and backups."""
    if not isinstance(name, str) or not name.strip() or len(name) > 200:
        raise ConfigError("Enter a rule name.")
    wanted = name.strip().casefold()
    sources = []
    count = _count_named(read_config()["content"], wanted)
    if count:
        sources.append({"kind": "draft", "file": None, "when": None, "count": count, "label": "Current draft"})
    applied = list_applied()
    for item in applied:
        count = _count_named(read_applied(item["name"]), wanted)
        if count:
            sources.append({"kind": "applied", "file": item["name"], "when": item["applied_at"], "count": count,
                            "label": "Configuration applied to Sysmon"})
    backups = list_backups()
    for backup in backups:
        try:
            text = _backup_path(backup["name"]).read_text(encoding="utf-8-sig")
        except (OSError, ConfigError, FileNotFoundError):
            continue
        count = _count_named(text, wanted)
        if count:
            sources.append({"kind": "backup", "file": backup["name"], "when": backup["modified"], "count": count,
                            "label": "Backup of the draft"})
    return {"found": bool(sources), "sources": sources,
            "searched": {"draft": 1, "applied": len(applied), "backups": len(backups)}}


def applied_state():
    """Whether the draft differs from what this dashboard last applied to Sysmon."""
    if not paths.APPLIED_FILE.is_file():
        return {"applied": False, "applied_at": None, "matches_draft": False}
    applied_at = None
    try:
        applied_at = json.loads(paths.APPLIED_META_FILE.read_text(encoding="utf-8")).get("applied_at")
    except (OSError, ValueError):
        pass
    draft = read_config()["content"]
    applied = paths.APPLIED_FILE.read_text(encoding="utf-8-sig")
    return {"applied": True, "applied_at": applied_at, "matches_draft": draft == applied}
