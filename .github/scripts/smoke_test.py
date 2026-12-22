"""Smoke test of an extracted release. Used by the release workflow (also runs on Linux and macOS).

Usage: python smoke_test.py <folder that contains app.py>
Compiles all Python files, starts the app on a spare port with its own empty data folder,
and fetches the pages and the icon files.
"""
import compileall
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

PAGES = ["/", "/events", "/alerts", "/reports", "/settings", "/preferences", "/help"]
FILES = ["/static/css/layout.css", "/static/js/app.js", "/static/js/update.js", "/static/img/icon.svg", "/static/img/favicon.ico", "/static/img/icon-256.png", "/static/img/icon-512.png"]


def fetch(url):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(url, timeout=5) as response:
        return response.status, response.read()


def main():
    app_dir = Path(sys.argv[1]).resolve()
    if not compileall.compile_dir(str(app_dir), quiet=1, force=True, rx=re.compile(r"[\\/](\.venv|node_modules)[\\/]")):
        raise SystemExit("compileall found a problem.")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    with tempfile.TemporaryDirectory() as home:
        env = dict(os.environ, SYSMON_DASHBOARD_HOME=home)
        process = subprocess.Popen([sys.executable, "app.py", "--port", str(port), "--no-browser", "--no-monitor"],
                                   cwd=app_dir, env=env)
        try:
            deadline = time.time() + 40
            while True:
                try:
                    fetch(f"http://127.0.0.1:{port}/")
                    break
                except (urllib.error.URLError, OSError):
                    if process.poll() is not None or time.time() > deadline:
                        raise SystemExit("The app did not start.")
                    time.sleep(0.5)
            for path in PAGES + FILES:
                status, body = fetch(f"http://127.0.0.1:{port}{path}")
                if status != 200 or not body:
                    raise SystemExit(f"{path} returned {status}.")
                print("OK", path)
        finally:
            process.terminate()
            try:
                process.wait(10)
            except subprocess.TimeoutExpired:
                process.kill()


if __name__ == "__main__":
    main()
