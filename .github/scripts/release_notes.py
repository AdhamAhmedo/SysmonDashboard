"""Print the CHANGELOG section for a version. Used by the release workflow.

Usage: python release_notes.py <tag>
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main():
    match = re.fullmatch(r"v(\d+\.\d+\.\d+)(?:-pre)?", sys.argv[1] if len(sys.argv) > 1 else "")
    if not match:
        raise SystemExit("Usage: release_notes.py vX.Y.Z")
    version = match.group(1)
    lines = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8").splitlines()
    start = next((i for i, line in enumerate(lines) if re.match(rf"^##\s+\[?{re.escape(version)}\]?(\s|$)", line)), None)
    if start is None:
        raise SystemExit(f"CHANGELOG.md has no section for {version}.")
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
    notes = "\n".join(lines[start + 1:end]).strip()
    if not notes:
        raise SystemExit(f"The CHANGELOG section for {version} is empty.")
    print(notes)


if __name__ == "__main__":
    main()
