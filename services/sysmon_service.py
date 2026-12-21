"""Talking to the Sysmon service and executable (Windows only)."""
import ctypes
import os
import platform
import re
import shutil
import subprocess
from pathlib import Path

from services import config_service
from utils import paths
from utils.log import log_problem
from utils.system import system_tool
from utils.textdecode import decode_console

SERVICE_NAMES = ("Sysmon64", "Sysmon")
ALLOWED_EXECUTABLES = {"sysmon.exe", "sysmon64.exe", "sysmon64a.exe"}
DOWNLOAD_URL = "https://learn.microsoft.com/sysinternals/downloads/sysmon"
MAX_OUTPUT_CHARS = 200_000


class SysmonError(RuntimeError):
    """A problem running Sysmon that the user can act on.

    ``hints`` are short plain-language explanations; ``output`` is Sysmon's own (cleaned) text.
    """

    def __init__(self, message, hints=None, output="", extra=None):
        super().__init__(message)
        self.hints = hints or []
        self.output = output
        self.extra = extra or {}


def is_windows():
    return platform.system() == "Windows"


def is_admin():
    """True/False on Windows, None elsewhere (unknown)."""
    if not is_windows():
        return None
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except (AttributeError, OSError):
        return None


def _run(command, timeout=30):
    result = subprocess.run(command, capture_output=True, timeout=timeout, shell=False)
    # Sysmon writes UTF-16 into pipes; decode_console detects that instead of assuming UTF-8.
    return subprocess.CompletedProcess(result.args, result.returncode,
                                       decode_console(result.stdout), decode_console(result.stderr))


def _service_state(name):
    """Return (installed, running) for a Windows service name."""
    try:
        result = _run([system_tool("sc"), "query", name], timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return False, False
    match = re.search(r"STATE\s*:\s*(\d+)", result.stdout or "")
    if result.returncode != 0 or not match:
        return False, False
    return True, match.group(1) == "4"


def _service_binary(name):
    """Path of the service executable from the registry (None if unavailable)."""
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                            rf"SYSTEM\CurrentControlSet\Services\{name}") as key:
            raw, _ = winreg.QueryValueEx(key, "ImagePath")
    except (ImportError, OSError):
        return None
    raw = os.path.expandvars(str(raw).strip())
    quoted = re.match(r'^"([^"]+)"', raw)
    path = quoted.group(1) if quoted else re.split(r"\s+-", raw)[0].strip()
    return path if path and Path(path).is_file() else None


def find_sysmon_executable(service_name=None):
    """Best guess for where Sysmon is installed. Returns a path string or None."""
    candidates = []
    if service_name:
        candidates.append(_service_binary(service_name))
    root = os.environ.get("SystemRoot", r"C:\Windows")
    candidates += [str(Path(root) / "Sysmon64.exe"), str(Path(root) / "Sysmon.exe")]
    candidates += [shutil.which("Sysmon64.exe"), shutil.which("Sysmon.exe")]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return str(candidate)
    return None


def get_sysmon_status():
    status = {
        "platform_supported": is_windows(), "installed": False, "running": False,
        "service_name": None, "executable": None, "admin": is_admin(),
        "download_url": DOWNLOAD_URL, "state": "unsupported", "message": "",
    }
    if not is_windows():
        status["message"] = ("Sysmon only runs on Windows. The dashboard can start here, "
                             "but it cannot read Sysmon events on this computer.")
        return status
    for name in SERVICE_NAMES:
        installed, running = _service_state(name)
        if installed:
            status.update(installed=True, running=running, service_name=name)
            break
    if status["installed"]:
        status["executable"] = find_sysmon_executable(status["service_name"])
        status["state"] = "running" if status["running"] else "stopped"
        status["message"] = ("Sysmon is installed and running." if status["running"]
                             else "Sysmon is installed but the service is stopped. "
                                  "Start it from an administrator terminal with: sc start "
                                  + status["service_name"])
    else:
        status["executable"] = find_sysmon_executable()
        status["state"] = "not_installed"
        status["message"] = "Sysmon is not installed on this computer yet."
    status["setup_command"] = f'Sysmon64.exe -accepteula -i "{paths.CONFIG_FILE}"'
    return status


def _validate_executable(path_text):
    if not isinstance(path_text, str) or not path_text.strip():
        raise SysmonError("Enter the full path to Sysmon64.exe.")
    cleaned = path_text.strip().strip('"')
    if cleaned.startswith("\\\\"):
        raise SysmonError("Network paths are not allowed. Use a path on this computer.")
    path = Path(cleaned)
    if not path.is_absolute() or path.name.lower() not in ALLOWED_EXECUTABLES:
        raise SysmonError("The path must be absolute and end with Sysmon64.exe or Sysmon.exe.")
    if not path.is_file():
        raise SysmonError("Sysmon was not found at that path.")
    return str(path)


def _resolve_executable(executable_path, status):
    if executable_path and str(executable_path).strip():
        return _validate_executable(executable_path)
    if status.get("executable"):
        return _validate_executable(status["executable"])
    raise SysmonError("The dashboard could not find Sysmon. Enter the full path to Sysmon64.exe.")


SCHEMA_IN_OUTPUT = re.compile(r"schema\s*version\D{0,12}(\d+\.\d+)", re.IGNORECASE)


def parse_supported_schema(output):
    """The schema version a Sysmon build reports in its own output (``Sysmon64.exe -s``), or None."""
    match = SCHEMA_IN_OUTPUT.search(output or "")
    return match.group(1) if match else None


def explain_failure(output, content=""):
    """Plain-language hints for the most common reasons Sysmon rejects a command."""
    lowered = (output or "").lower()
    hints = []
    file_schema = None
    match = re.search(r"schemaversion\s*=\s*[\"']([\d.]+)[\"']", content or "")
    if match:
        file_schema = match.group(1)
    if "schema" in lowered and ("version" in lowered or "not supported" in lowered or "mismatch" in lowered):
        hints.append("The schema version in the configuration (" + (file_schema or "unknown") +
                     ") does not match what this Sysmon understands. Use “Match schema version” to fix it.")
    if "access is denied" in lowered or "administrator" in lowered or "elevat" in lowered:
        hints.append("Administrator rights are required. Start the dashboard from a terminal opened with “Run as administrator”.")
    if re.search(r"error parsing|invalid|unknown|unexpected|xml", lowered) and not hints:
        hints.append("Sysmon could not understand part of the file. Check the problems list under the editor, then try again.")
    return hints


def _os_problem(error):
    """A plain-language SysmonError for an operating-system failure (details go to the terminal)."""
    log_problem("Could not start Sysmon", error)
    if isinstance(error, PermissionError) or getattr(error, "winerror", None) == 5:
        return SysmonError("Windows denied permission.", hints=["Close the dashboard and start it again with “Run as administrator”."])
    if isinstance(error, FileNotFoundError):
        return SysmonError("Sysmon was not found at that path.")
    return SysmonError("Windows could not start Sysmon.")


def _tail(text):
    text = (text or "").strip()
    return text[:2000]


def apply_sysmon_config(executable_path=None, mode="update"):
    """Apply (mode='update') or install with (mode='install') the saved draft configuration."""
    if not is_windows():
        raise SysmonError("Applying a configuration only works on Windows.")
    if mode not in ("update", "install"):
        raise SysmonError("Unknown mode.")
    content = config_service.read_config()["content"]
    validation = config_service.validate_config(content)
    if not validation["valid"]:
        raise SysmonError("The saved configuration is not valid: " + validation["message"])
    if is_admin() is False:
        raise SysmonError("Administrator rights are required. Close the dashboard and start it again "
                          "from a terminal opened with 'Run as administrator'.")
    status = get_sysmon_status()
    if mode == "update" and not status["installed"]:
        raise SysmonError("Sysmon is not installed yet. Use 'Install Sysmon with this configuration'.")
    if mode == "install" and status["installed"]:
        raise SysmonError("Sysmon is already installed. Use 'Apply to Sysmon' instead.")
    if mode == "install" and not (executable_path and str(executable_path).strip()):
        raise SysmonError("Enter the path to the Sysmon64.exe you downloaded.")
    executable = _resolve_executable(executable_path, status)

    command = ([executable, "-accepteula", "-i", str(paths.CONFIG_FILE)] if mode == "install"
               else [executable, "-c", str(paths.CONFIG_FILE)])
    try:
        result = _run(command, timeout=120)
    except subprocess.TimeoutExpired:
        raise SysmonError("Sysmon did not finish within 2 minutes.") from None
    except OSError as error:
        raise _os_problem(error) from None
    output = _tail((result.stdout or "") + "\n" + (result.stderr or ""))
    if result.returncode != 0:
        supported = _supported_schema_quiet(executable)
        file_schema = file_schema_of(content)
        hints = explain_failure(output, content)
        if supported and file_schema and supported != file_schema:
            hints.insert(0, f"Schema version differs: this Sysmon reports {supported}, the file says {file_schema}.")
        raise SysmonError("Sysmon rejected the configuration.", hints=hints, output=output,
                          extra={"supported_schema": supported, "file_schema": file_schema})
    config_service.record_applied(content)
    return {"success": True, "message": "Sysmon accepted the configuration.", "output": output}


def file_schema_of(content):
    match = re.search(r"schemaversion\s*=\s*[\"']([\d.]+)[\"']", content or "")
    return match.group(1) if match else None


def _supported_schema_quiet(executable):
    try:
        result = _run([executable, "-s"], timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return parse_supported_schema((result.stdout or "") + (result.stderr or ""))


def detect_schema_version(executable_path=None):
    """Ask the installed Sysmon which schema version it supports, and compare with the saved draft."""
    if not is_windows():
        raise SysmonError("This only works on Windows.")
    executable = _resolve_executable(executable_path, get_sysmon_status())
    supported = _supported_schema_quiet(executable)
    draft = file_schema_of(config_service.read_config()["content"])
    return {"success": True, "supported": supported, "draft": draft,
            "matches": bool(supported and draft == supported)}


def run_sysmon_info(what, executable_path=None):
    """Show Sysmon's own view: 'config' (active configuration) or 'schema' (supported fields)."""
    if not is_windows():
        raise SysmonError("This only works on Windows.")
    flag = {"config": "-c", "schema": "-s"}.get(what)
    if not flag:
        raise SysmonError("Unknown request.")
    executable = _resolve_executable(executable_path, get_sysmon_status())
    try:
        result = _run([executable, flag], timeout=60)
    except subprocess.TimeoutExpired:
        raise SysmonError("Sysmon did not answer in time.") from None
    except OSError as error:
        raise _os_problem(error) from None
    output = ((result.stdout or "") + (result.stderr or "")).strip()
    if result.returncode != 0 and not output:
        raise SysmonError("Sysmon returned an error. Administrator rights are usually required.")
    return {"success": True, "output": output[:MAX_OUTPUT_CHARS]}
