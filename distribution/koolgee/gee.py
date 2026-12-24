"""Ask Gee, on the learner's computer: the bridge between the app and the Gee service.

The page never talks to the Gee service itself and never sees the sign-in token.
It asks this server, which keeps the token in the learner's home folder and
passes requests on:

    GET  <base_url>/koolgee/gee/status            signed in? plan, allowance, models
    POST <base_url>/koolgee/gee/signup | login    {email, password, ...}
    POST <base_url>/koolgee/gee/logout
    POST <base_url>/koolgee/gee/chat              the reply, streamed as it is written

Where the service lives: the `KOOLGEE_GEE_URL` environment variable, else
`DEFAULT_SERVICE_URL` below. With neither, Ask Gee says it is not set up.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

from jupyter_server.base.handlers import APIHandler
from jupyter_server.utils import url_path_join
from tornado import web
from tornado.httpclient import AsyncHTTPClient, HTTPRequest

# The public Gee service, once there is one (for example "https://gee.koolgee.com").
DEFAULT_SERVICE_URL = ""

ACCOUNT_FILE = "gee-account.json"


def service_url() -> str:
    return (os.environ.get("KOOLGEE_GEE_URL") or DEFAULT_SERVICE_URL).strip().rstrip("/")


def home() -> Path:
    return Path(os.environ.get("KOOLGEE_HOME") or Path.home() / ".koolgee")


def read_token() -> str:
    """The saved sign-in for the service in use, or "" when there is none."""
    try:
        saved = json.loads((home() / ACCOUNT_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ""
    if not isinstance(saved, dict) or saved.get("service") != service_url():
        return ""
    token = saved.get("token")
    return token if isinstance(token, str) else ""


def write_token(token: str) -> None:
    folder = home()
    folder.mkdir(parents=True, exist_ok=True)
    file = folder / ACCOUNT_FILE
    # Readable by this user only, from the moment it exists.
    handle = os.open(file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(handle, "w", encoding="utf-8") as out:
        try:
            # A file left by an older version may be open to others.
            os.chmod(file, 0o600)
        except OSError:
            pass
        out.write(json.dumps({"service": service_url(), "token": token}))


def forget_token() -> None:
    try:
        (home() / ACCOUNT_FILE).unlink()
    except OSError:
        pass


OFFLINE = {"code": "offline", "message": "Could not reach Ask Gee. Check your internet connection."}


async def call(method: str, path: str, body: dict | None = None, token: str = "") -> tuple[int, dict]:
    """One JSON request to the service: (status, body). Status 0 means it could not be reached."""
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = HTTPRequest(
        service_url() + path,
        method=method,
        headers=headers,
        body=json.dumps(body or {}) if method == "POST" else None,
        connect_timeout=10,
        request_timeout=30,
    )
    try:
        response = await AsyncHTTPClient().fetch(request, raise_error=False)
    except Exception:  # noqa: BLE001 - DNS, refused connection, timeout: all "offline"
        return 0, {"error": OFFLINE}
    if response.code == 599:
        return 0, {"error": OFFLINE}
    try:
        data = json.loads(response.body or b"{}")
    except ValueError:
        data = {}
    if not isinstance(data, dict):
        data = {}
    if response.code >= 400 and "error" not in data:
        data = {"error": {"code": "service_error", "message": "Ask Gee had a problem. Try again in a moment."}}
    return response.code, data


class GeeHandler(APIHandler):
    def reply(self, status: int, data: dict) -> None:
        self.set_status(status)
        self.finish(json.dumps(data))

    def body(self) -> dict:
        try:
            data = json.loads(self.request.body or b"{}")
        except ValueError:
            data = None
        return data if isinstance(data, dict) else {}


class StatusHandler(GeeHandler):
    @web.authenticated
    async def get(self):
        if not service_url():
            return self.reply(200, {"configured": False, "signedIn": False})
        token = read_token()
        if not token:
            return self.reply(200, {"configured": True, "signedIn": False})
        status, data = await call("GET", "/v1/me", token=token)
        if status == 200:
            return self.reply(200, {"configured": True, "signedIn": True, **data})
        if status == 401:
            forget_token()
            return self.reply(200, {"configured": True, "signedIn": False})
        # Still signed in as far as we know; the service just did not answer.
        self.reply(200, {"configured": True, "signedIn": True, "offline": True, **data})


class SignInHandler(GeeHandler):
    """Sign up and sign in: the service's answer, minus the token, which stays here."""

    path = ""

    @web.authenticated
    async def post(self):
        if not service_url():
            return self.reply(503, {"error": {"code": "not_configured", "message": "Ask Gee is not set up."}})
        status, data = await call("POST", self.path, self.body())
        if status == 200 and isinstance(data.get("token"), str):
            write_token(data.pop("token"))
            return self.reply(200, {"configured": True, "signedIn": True, **data})
        self.reply(status or 503, data)


class SignupHandler(SignInHandler):
    path = "/v1/signup"


class LoginHandler(SignInHandler):
    path = "/v1/login"


class LogoutHandler(GeeHandler):
    @web.authenticated
    async def post(self):
        token = read_token()
        if token and service_url():
            await call("POST", "/v1/logout", token=token)
        forget_token()
        self.reply(200, {"configured": bool(service_url()), "signedIn": False})


class _Gone(Exception):
    """The page stopped listening; stop reading the reply too."""


class ChatHandler(GeeHandler):
    closed = False

    def on_connection_close(self):
        self.closed = True

    @web.authenticated
    async def post(self):
        token = read_token()
        if not service_url() or not token:
            return self.reply(401, {"error": {"code": "signed_out", "message": "Please sign in to Ask Gee."}})

        state = {"status": 0}
        refused: list[bytes] = []

        def on_header(line: str) -> None:
            if line.startswith("HTTP/"):
                parts = line.split()
                state["status"] = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 0

        def on_chunk(chunk: bytes) -> None:
            if self.closed:
                # Raising ends the request to the service, so it stops writing (and charging).
                raise _Gone()
            if state["status"] != 200:
                refused.append(chunk)
                return
            if not self._headers_written:
                self.set_header("Content-Type", "text/event-stream")
                self.set_header("Cache-Control", "no-cache")
            self.write(chunk)
            self.flush()

        request = HTTPRequest(
            service_url() + "/v1/chat",
            method="POST",
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
            body=self.request.body,
            connect_timeout=15,
            request_timeout=900,
            header_callback=on_header,
            streaming_callback=on_chunk,
            decompress_response=False,
        )
        try:
            response = await AsyncHTTPClient().fetch(request, raise_error=False)
        except _Gone:
            return
        except Exception:  # noqa: BLE001
            response = None
        if self.closed:
            return
        if self._headers_written:
            if response is None or response.code == 599:
                # Cut off part-way: say so in the stream's own words.
                self.write(b'data: {"type":"error","code":"offline","message":"The connection to Ask Gee was lost."}\n\n')
            return self.finish()
        if response is None or response.code == 599 or state["status"] == 0:
            return self.reply(503, {"error": OFFLINE})
        if state["status"] == 401:
            forget_token()
        try:
            data = json.loads(b"".join(refused) or b"{}")
        except ValueError:
            data = {}
        if not isinstance(data, dict) or "error" not in data:
            data = {"error": {"code": "service_error", "message": "Ask Gee had a problem. Try again in a moment."}}
        self.reply(state["status"], data)


def gee_routes(base_url: str) -> list:
    def route(name: str) -> str:
        return url_path_join(base_url, "koolgee", "gee", name)

    return [
        (route("status"), StatusHandler),
        (route("signup"), SignupHandler),
        (route("login"), LoginHandler),
        (route("logout"), LogoutHandler),
        (route("chat"), ChatHandler),
    ]
