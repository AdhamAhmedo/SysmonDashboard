"""Locate built-in Windows tools safely."""
import os
from pathlib import Path


def system_tool(name):
    """Full path of a tool in %SystemRoot%\\System32 (so a look-alike earlier on PATH is never run).

    Falls back to the bare name on systems without it (for example during tests on Linux).
    """
    root = os.environ.get("SystemRoot")
    if root:
        candidate = Path(root) / "System32" / f"{name}.exe"
        if candidate.is_file():
            return str(candidate)
    return name
