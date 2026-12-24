"""koolGee as a desktop app: its own window, no browser tab and no terminal.

`koolgee-desktop [folder]` starts koolGee in the background on a free port, shows it in a
window (WebView2, the engine Edge uses, on Windows), and shuts it down, kernels included,
when the window closes. The Start-menu shortcut the Windows installer makes runs this.

Without a folder it opens the last one used, or `Documents/koolGee` the first time.
The window has no menu bar of its own: the page's File menu opens another folder, through
the functions `run` exposes (extension/src/desktopapp.ts).
Needs `pip install "koolgee[desktop]"` (pywebview); without it, koolGee opens in the web
browser instead.
"""
from __future__ import annotations

import json
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

from . import __version__

APP_NAME = "koolGee"
# Groups the window with the Start-menu shortcut on the taskbar, so it shows koolGee's icon.
APP_USER_MODEL_ID = "koolGee.Desktop"
START_TIMEOUT = 120


def data_dir() -> Path:
    base = os.environ.get("LOCALAPPDATA") if sys.platform == "win32" else None
    path = Path(base) / APP_NAME if base else Path.home() / ".koolgee"
    path.mkdir(parents=True, exist_ok=True)
    return path


def state_file() -> Path:
    return data_dir() / "desktop.json"


def load_state() -> dict:
    try:
        return json.loads(state_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_state(**changes) -> None:
    state = {**load_state(), **changes}
    state_file().write_text(json.dumps(state, indent=2), encoding="utf-8")


def default_folder() -> Path:
    return Path.home() / "Documents" / APP_NAME


def choose_start_folder(argv: list[str], state: dict) -> Path:
    """The folder on the command line, else the last one used, else Documents/koolGee."""
    if argv:
        return Path(argv[0]).expanduser().resolve()
    last = state.get("folder")
    if last and Path(last).is_dir():
        return Path(last)
    folder = default_folder()
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def choose_port(preferred: int | None) -> int:
    """The port used last time when it is still free, else any free one.

    The port is part of the page's web address, and the browser keeps local storage
    (lesson progress, which update was announced) per address, so a new port each
    launch would forget all of it.
    """
    if preferred:
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", int(preferred)))
            return int(preferred)
        except (OSError, ValueError, OverflowError):
            pass
    return free_port()


def server_python() -> str:
    """pythonw.exe on Windows, so neither the server nor its kernels open console windows."""
    exe = Path(sys.executable)
    windowless = exe.with_name("pythonw.exe")
    return str(windowless if windowless.is_file() else exe)


class Server:
    """One koolGee server for one folder, on 127.0.0.1 only, with its own token."""

    def __init__(self, folder: Path, port: int | None = None):
        self.folder = folder
        self.port = port or free_port()
        self.token = secrets.token_hex(24)
        self.base = f"http://127.0.0.1:{self.port}"
        self.process: subprocess.Popen | None = None
        self.log_path = data_dir() / "logs" / "server.log"

    @property
    def url(self) -> str:
        return f"{self.base}/lab?token={self.token}"

    def command(self) -> list[str]:
        return [
            server_python(), "-m", "koolgee.desktop", "--serve", str(self.log_path), str(self.folder),
            "--no-browser",
            "--ServerApp.ip=127.0.0.1",
            f"--ServerApp.port={self.port}",
            "--ServerApp.port_retries=0",
            f"--IdentityProvider.token={self.token}",
        ]

    def start(self) -> None:
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        self.process = subprocess.Popen(
            self.command(), cwd=self.folder, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags,
        )

    def _request(self, path: str, method: str = "GET", timeout: float = 2):
        request = urllib.request.Request(
            self.base + path, method=method,
            headers={"Authorization": f"token {self.token}"},
        )
        return urllib.request.urlopen(request, timeout=timeout)

    def wait_until_ready(self, timeout: float = START_TIMEOUT) -> bool:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self.process and self.process.poll() is not None:
                return False
            try:
                with self._request("/api/status"):
                    return True
            except OSError:
                time.sleep(0.3)
        return False

    def stop(self) -> None:
        """Shut down cleanly, so kernels stop too; kill it if that takes too long."""
        if not self.process or self.process.poll() is not None:
            return
        try:
            self._request("/api/shutdown", method="POST", timeout=5).close()
            self.process.wait(timeout=15)
        except (OSError, subprocess.TimeoutExpired):
            self.process.kill()


def page(title: str, text: str) -> str:
    """The small page shown while the server starts, or when it fails to."""
    return f"""<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{{height:100%;margin:0;font-family:"Segoe UI",system-ui,sans-serif;
        background:#faf7ff;color:#2e1065;display:flex;align-items:center;justify-content:center}}
      .box{{text-align:center;max-width:36em;padding:2em}} h1{{font-weight:600;font-size:1.6em}}
      p{{color:#5b4b7a;line-height:1.5;word-break:break-word}}
    </style></head><body><div class="box"><h1>{title}</h1><p>{text}</p></div></body></html>"""


# On the page shown when koolGee could not start, where there are no menus to use.
OPEN_FOLDER_BUTTON = (
    '<br><br><button onclick="window.pywebview.api.choose_folder()">Open another folder…</button>'
)

# True while a document in the window has unsaved changes (JupyterLab marks its tab).
HAS_UNSAVED_JS = "!!document.querySelector('.jp-mod-dirty')"
# Asks the page to show its own "close anyway?" pop-up (extension/src/index.ts, desktopApp).
# True when it does; it then calls close_window() if the answer is yes. A page that gets to
# this only after the deadline (ms since 1970) says no, as the window has asked by then.
CONFIRM_CLOSE_JS = "!!(window.koolgeeConfirmClose && window.koolgeeConfirmClose(%d))"
# How long a page may take to answer that before the window asks by itself, in seconds.
PAGE_ANSWER_TIMEOUT = 3
# How often the window is asked about unsaved changes, in seconds.
UNSAVED_POLL = 1.5


class DesktopApp:
    def __init__(self, folder: Path):
        self.folder = folder
        self.server: Server | None = None
        self.window = None
        self._closing_confirmed = False
        # Kept up to date by watch_unsaved(): the close handler runs on the window's own
        # thread, where asking the page would wait for that same thread forever.
        self._unsaved = False
        self._asking = False
        # Set once the window has closed; guarded by _lock together with `server`, so a
        # server started while the window closes is stopped rather than left running.
        self._closed = False
        self._lock = threading.Lock()

    # -- server ----------------------------------------------------------------------
    def open_folder(self, folder: Path) -> None:
        import html

        try:
            self.window.load_html(page(f"Starting {APP_NAME}…", html.escape(str(folder))))
            old = self.server
            if old:
                old.stop()
            with self._lock:
                if self._closed:
                    return
                self.folder = folder
                self.server = server = Server(folder, choose_port(load_state().get("port")))
                server.start()
            self._unsaved = False
            ready = server.wait_until_ready()
            if self._closed:
                return
            if ready:
                save_state(folder=str(folder), port=server.port)
                self.window.set_title(f"{APP_NAME} — {folder.name or folder}")
                self.window.load_url(server.url)
            else:
                self.window.load_html(page(
                    f"{APP_NAME} could not start",
                    "Details are in " + html.escape(str(server.log_path)) + OPEN_FOLDER_BUTTON,
                ))
        except Exception:
            if not self._closed:
                raise

    # -- called from the page's menus --------------------------------------------------
    def choose_folder(self) -> None:
        import webview

        # The page has already asked about unsaved changes.
        picked = self.window.create_file_dialog(
            webview.FileDialog.FOLDER, directory=str(self.folder)
        )
        if picked:
            folder = Path(picked[0] if isinstance(picked, (list, tuple)) else picked)
            threading.Thread(target=self.open_folder, args=(folder,), daemon=True).start()

    def open_in_browser(self) -> None:
        if self.server:
            webbrowser.open(self.server.url)

    def about(self) -> dict:
        """What the page's About pop-up shows."""
        return {"version": __version__, "folder": str(self.folder)}

    def close_window(self) -> None:
        """Close without asking: the page has asked already."""
        self._closing_confirmed = True
        self.window.destroy()

    # -- closing ---------------------------------------------------------------------
    def watch_unsaved(self) -> None:
        """Runs in its own thread: notes whether any open file has unsaved changes."""
        while not self._closing_confirmed:
            try:
                self._unsaved = bool(self.window.evaluate_js(HAS_UNSAVED_JS))
            except Exception:
                pass  # The page is loading or gone; keep the last answer.
            time.sleep(UNSAVED_POLL)

    def on_closing(self):
        """Runs on the window's thread. Returning False keeps the window open; with unsaved
        work it does, and asks from another thread whether to close anyway."""
        if self._closing_confirmed or not self._unsaved:
            self._closing_confirmed = True
            return True
        if not self._asking:
            self._asking = True
            threading.Thread(target=self.confirm_close, daemon=True).start()
        return False

    def page_asks_to_close(self) -> bool:
        """Whether the page shows the question. Not when it is still loading, shows an error
        or hangs, so the window can always be closed."""
        answers = []
        deadline = (time.time() + PAGE_ANSWER_TIMEOUT) * 1000

        def ask():
            try:
                answers.append(bool(self.window.evaluate_js(CONFIRM_CLOSE_JS % deadline)))
            except Exception:
                pass

        thread = threading.Thread(target=ask, daemon=True)
        thread.start()
        thread.join(PAGE_ANSWER_TIMEOUT)
        return any(answers)

    def confirm_close(self) -> None:
        try:
            if self.page_asks_to_close():
                return
            if self.window.create_confirmation_dialog(
                "Unsaved changes", "Some files have unsaved changes. Close koolGee anyway?"
            ):
                self.close_window()
        finally:
            self._asking = False

    def _start_watching(self) -> None:
        if not getattr(self, "_watching", False):
            self._watching = True
            threading.Thread(target=self.watch_unsaved, daemon=True).start()

    # -- run -------------------------------------------------------------------------
    def run(self) -> bool:
        """Show the window until it closes. False if the window could not be shown at all."""
        import webview

        webview.settings["ALLOW_DOWNLOADS"] = True
        self.window = webview.create_window(
            APP_NAME,
            html=page(f"Starting {APP_NAME}…", ""),
            width=1360, height=880, min_size=(720, 480),
            text_select=True, zoomable=True, background_color="#faf7ff",
        )
        self.window.expose(
            self.choose_folder, self.open_in_browser, self.about, self.close_window
        )
        self.window.events.closing += self.on_closing
        self.window.events.loaded += self._start_watching
        icon = Path(__file__).with_name("koolgee.ico")
        shown = True
        try:
            webview.start(
                self.open_folder, (self.folder,),
                gui="edgechromium" if sys.platform == "win32" else None,
                private_mode=False,
                storage_path=str(data_dir() / "webview"),
                icon=str(icon) if icon.is_file() else None,
            )
        except Exception:
            # For example no WebView2 runtime on an older Windows 10.
            import traceback

            log = data_dir() / "logs" / "desktop.log"
            log.parent.mkdir(parents=True, exist_ok=True)
            log.write_text(traceback.format_exc(), encoding="utf-8")
            shown = False
        finally:
            with self._lock:
                self._closed = True
                server = self.server
            if server:
                server.stop()
        return shown


def set_app_user_model_id() -> None:
    if sys.platform == "win32":
        try:
            import ctypes

            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_USER_MODEL_ID)
        except Exception:
            pass


def serve(log_path: str, args: list[str]) -> None:
    """The server half: run koolGee with its output in `log_path`.

    Under pythonw.exe there is no console, and Jupyter's logging would have nowhere to
    write, so the log file is made this process's stdout and stderr before JupyterLab starts.
    """
    log = open(log_path, "w", encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = log
    # traitlets drops all logging under pythonw.exe, since there is usually nowhere to write.
    # Here there is: the log file.
    import traitlets.config.application

    traitlets.config.application.IS_PYTHONW = False
    from .__main__ import main as cli_main

    sys.argv = ["koolgee", *args]
    cli_main()


def keep_to_own_packages() -> None:
    """In the installer's copy, use only koolGee's own packages.

    A Python installed for one user also reads that user's own folder of packages
    (%APPDATA%\\Python\\Python3xx), where other software may have put different versions of
    Jupyter's packages. The Start-menu shortcut starts Python with -s to skip it; this does
    the same for the server and the kernels it starts. Other installs are left alone: a
    `pip install --user koolgee` lives in exactly that folder.
    """
    from .updates import install_channel

    if install_channel() == "installer":
        os.environ["PYTHONNOUSERSITE"] = "1"


def main() -> None:
    argv = sys.argv[1:]
    if argv[:1] == ["--serve"]:
        serve(argv[1], argv[2:])
        return
    keep_to_own_packages()
    folder = choose_start_folder(argv, load_state())
    try:
        import webview  # noqa: F401
    except ImportError:
        # No pywebview: run koolGee the ordinary way, in the web browser.
        from .__main__ import main as cli_main

        sys.argv = ["koolgee", str(folder)]
        cli_main()
        return
    set_app_user_model_id()
    if not DesktopApp(folder).run():
        # The window could not be shown (desktop.log says why): use the web browser instead.
        from .__main__ import main as cli_main

        sys.argv = ["koolgee", str(folder)]
        cli_main()


if __name__ == "__main__":
    main()
