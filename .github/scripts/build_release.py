"""Build the release ZIP and its SHA256 file from a checkout. Used by the release workflow.

Usage: python build_release.py <tag> <output folder>
The tag must be vX.Y.Z and must equal the version in version.py. A tag vX.Y.Z-pre is a test release:
the part before "-pre" must equal version.py.
"""
import hashlib
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INCLUDE = ["CHANGELOG.md", "Create Desktop Shortcut.bat", "LICENSE", "README.md", "app.py", "config", "data", "docs",
           "exports", "requirements.txt", "routes", "services", "start.bat", "static", "templates", "utils", "version.py"]
USER_DATA_FOLDERS = {"config", "data", "exports"}


def version_in_file():
    match = re.search(r'^__version__\s*=\s*"(\d+\.\d+\.\d+)"', (ROOT / "version.py").read_text(encoding="utf-8"), re.M)
    if not match:
        raise SystemExit("Could not read the version from version.py.")
    return match.group(1)


def wanted(path):
    parts = path.relative_to(ROOT).parts
    if "__pycache__" in parts or path.suffix == ".pyc":
        return False
    if parts[0] in USER_DATA_FOLDERS:          # only the empty-folder markers and the example files
        return path.name == ".gitkeep" or parts[:2] == ("config", "examples")
    return True


def main():
    if len(sys.argv) != 3:
        raise SystemExit("Usage: build_release.py <tag> <output folder>")
    tag, out = sys.argv[1], Path(sys.argv[2])
    match = re.fullmatch(r"v(\d+\.\d+\.\d+)(-pre)?", tag)
    if not match:
        raise SystemExit(f"The tag {tag} is not in the form vX.Y.Z.")
    version = match.group(1)
    if version != version_in_file():
        raise SystemExit(f"The tag {tag} does not match version.py ({version_in_file()}).")
    out.mkdir(parents=True, exist_ok=True)
    name = f"SysmonDashboard_v{version}_public.zip"
    target = out / name
    files = sorted(p for item in INCLUDE for p in ([ROOT / item] if (ROOT / item).is_file() else (ROOT / item).rglob("*"))
                   if p.is_file() and wanted(p))
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            name_in_zip = "SysmonDashboard/" + path.relative_to(ROOT).as_posix()
            if path.suffix.lower() == ".bat":     # Windows needs CRLF line endings in batch files; a checkout may not have them
                text = path.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
                info = zipfile.ZipInfo.from_file(path, name_in_zip)
                archive.writestr(info, text, zipfile.ZIP_DEFLATED)
            else:
                archive.write(path, name_in_zip)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    (out / (name + ".sha256")).write_text(f"{digest}  {name}\n", encoding="utf-8")
    print(f"Built {name} with {len(files)} files. SHA256 {digest}")


if __name__ == "__main__":
    main()
