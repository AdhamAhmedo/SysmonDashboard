# Changelog

## 2.4.1 - 2026-12-22

Release notes cleanup and live updater verification release.

### Changed
- **Release Notes:** Updated the changelog to provide clearer, user-focused details for recent updates.
- **Version Bump:** Published `2.4.1` to verify end-to-end in-app updates from `2.4.0` on Windows.

## 2.4.0 - 2026-12-22

Added a built-in updater so you can check for, install, and roll back updates directly from the dashboard.

### Added
- **In-App Update Check:** Automatically checks GitHub for new releases once a day or on demand via **Check now** (off by default; enable it in **Configuration > Updates**).
- **Header Update Notifications:** Displays an update badge and panel in the header with release notes and a one-click **Download and install** button.
- **Verified Safe Installation:** Downloads updates over HTTPS, verifies file integrity with SHA-256 checksums, installs any new dependencies, and runs a health check before applying changes.
- **Automatic Recovery & Rollback:** Safely swaps files on restart and automatically restores the previous version if startup fails. You can also manually revert anytime using **Go back** in the Updates box.
- **Automatic Restarts:** Launching via `start.bat` now automatically restarts the dashboard to complete an update.

### Changed
- **Privacy & Help Documentation:** Updated the Help page and README to clarify that the dashboard makes zero external network requests unless update checks are enabled.

### Good to Know
- **Upgrading from 2.3.2 or older:** Earlier versions do not include the updater and must be installed manually once.
- **Your Data Stays Safe:** Configuration files, backups, exports, user data, and launcher scripts (`start.bat`, `Create Desktop Shortcut.bat`) are never overwritten during an update.

## 2.3.2 - 2026-12-20

Initial public release with a new icon, desktop shortcut creator, and improved setup launcher.

### Added
- **Application Icon:** Added a shield-and-pulse logo to the page header, browser tab, and Windows icon (`static/img/favicon.ico`).
- **Desktop Shortcut Creator:** Added `Create Desktop Shortcut.bat` to create a Windows desktop shortcut that launches with administrator privileges.
- **Documentation & Screenshots:** Rewrote the README with step-by-step setup guides and added dashboard screenshots in `docs/screenshots/`.

### Changed
- **Improved Startup Launcher:** Updated `start.bat` to verify Python, offer administrator elevation, install missing dependencies automatically, and keep the console open with clear messages if an error occurs.

### Fixed
- Ensured `start.bat` is properly included in public releases.
