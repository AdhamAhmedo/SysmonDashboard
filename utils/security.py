"""Protection for a local-only web application.

The server only listens on 127.0.0.1, but a web page you visit in your browser
can still try to talk to it ("DNS rebinding" and cross-site requests). Two cheap
checks stop that:

* the Host header must be localhost / 127.0.0.1 / [::1]
* state-changing requests must not come from another origin

Standard security headers (including a strict Content-Security-Policy that forbids
external scripts and styles) are added to every response.
"""
from urllib.parse import urlsplit

from flask import jsonify, request

ALLOWED_HOSTNAMES = {"127.0.0.1", "localhost", "[::1]", "::1"}
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; "
    "form-action 'self'; frame-ancestors 'none'"
)


def _hostname(host_header):
    host = (host_header or "").strip().lower()
    if host.startswith("["):
        end = host.find("]")
        return host[: end + 1] if end != -1 else host
    return host.rsplit(":", 1)[0] if ":" in host else host


def _forbidden(message):
    return jsonify({"success": False, "message": message}), 403


def init_security(app):
    @app.before_request
    def check_request_origin():
        if _hostname(request.host) not in ALLOWED_HOSTNAMES:
            return _forbidden("This application only accepts requests addressed to localhost.")
        if request.method in SAFE_METHODS:
            return None
        origin = request.headers.get("Origin")
        if origin and origin != "null":
            if _hostname(urlsplit(origin).netloc) not in ALLOWED_HOSTNAMES:
                return _forbidden("Cross-site requests are not allowed.")
        elif origin == "null":
            return _forbidden("Cross-site requests are not allowed.")
        fetch_site = request.headers.get("Sec-Fetch-Site")
        if fetch_site and fetch_site not in {"same-origin", "none"}:
            return _forbidden("Cross-site requests are not allowed.")
        return None

    @app.after_request
    def add_security_headers(response):
        response.headers.setdefault("Content-Security-Policy", CSP)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response
