# Changelog

## 2.4.0 - 2026-12-22

Automatic updates. Not run on real Windows: `start.bat` (including the restart after an update), the administrator prompt and the first-run setup are not yet verified there. The update flow was tested against a local fake GitHub server, not the real one.

### Added
- **Update check, off by default.** Turn it on in Configuration, Updates box. The server asks GitHub for the newest release once a day and on **Check now**. The address is fixed in the code and the browser never supplies one. Offline, rate-limit and other errors show a short message. Versions are compared as numbers.
- **Update badge and panel** in the header, with the release notes and **Download and install**.
- **Safe install:** HTTPS download from the release assets of this repository with a size limit, SHA256 check, unpacking into a staging folder with checks for unsafe paths, unexpected top-level names, links and size, version and required-file checks, new requirements installed first (and reported), then a health check of the staged copy on a spare port with its own empty data folder.
- **Safe swap:** the new files replace the program files at the next start, before the program loads its own modules. The swap is rename-based with a journal, so an interrupted swap is undone or finished at the next start. If the new version does not start, the old one is restored.
- **Go back:** the Updates box shows the previous version and **Go back to X** (with a confirmation). It restores the exact saved files, checked against saved hashes, and keeps a short update history.
- **`start.bat` restarts the dashboard** when it exits with code 75. Without `start.bat` the panel says **Restart the dashboard to finish**.
- **Release workflow** (`.github/workflows/release.yml`): on a `vX.Y.Z` tag it checks the tag against `version.py`, builds the public ZIP and a SHA256 file, runs a smoke test on `windows-latest`, and publishes a GitHub Release with the notes from this file. A `vX.Y.Z-pre` tag makes a pre-release for testing.

### Changed
- README privacy text and the Help page: the dashboard makes no external requests unless the update check is turned on. Updating section rewritten.
- `start.bat` sets `SYSMON_DASHBOARD_LAUNCHER` and restarts on exit code 75.

### Unchanged
- User data (`data/`, `config/SysmonDashboard.xml`, `config/backups`, `config/applied`, `exports`) is never part of an update. `start.bat` and `Create Desktop Shortcut.bat` are never replaced by an update. The Content-Security-Policy is unchanged.

### Limits
- 2.3.2 and older cannot update themselves. Install 2.4.0 by hand once.
- A checksum from the same release shows that the file is complete, not who made it.
- Going back does not undo requirements that an update installed.

## 2.3.2 - 2026-12-20

Public release preparation. No change to how the dashboard works.

### Added
- **Program icon:** a shield with a pulse line. It is the browser-tab icon and the logo in the page header, and `static/img/favicon.ico` is a Windows icon (16 to 256 px).
- **`Create Desktop Shortcut.bat`** puts a "Sysmon Dashboard" shortcut with the icon on the desktop. The shortcut asks Windows for administrator rights.
- **README** rewritten with screenshots and collapsible sections (Quick Start, Installation, How to Use and more): where to download Sysmon, how to run as administrator, how to configure it.
- **Screenshots** of the real pages in `docs/screenshots/`, made from sample data, and a social preview image for GitHub and LinkedIn.

### Changed
- **`start.bat`** is a clearer launcher: it checks the Python version, offers to restart as administrator, sets itself up on the first start, installs the requirement only when it is missing, and keeps the window open with a message if something fails.
- Tests, development notes and development tools are no longer part of the project folder that is published.

### Fixed
- `start.bat` was listed in `.gitignore`, so it would not have been uploaded to GitHub.
- An unused import was removed.