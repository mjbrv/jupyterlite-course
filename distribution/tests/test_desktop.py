"""The desktop app's choices that don't need a window: folder, server command, state."""
from pathlib import Path

import pytest

from koolgee import desktop


@pytest.fixture(autouse=True)
def own_data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(desktop, "data_dir", lambda: tmp_path / "data")
    (tmp_path / "data").mkdir()


def test_a_folder_on_the_command_line_wins(tmp_path):
    assert desktop.choose_start_folder([str(tmp_path)], {"folder": "elsewhere"}) == tmp_path


def test_the_last_folder_is_reopened(tmp_path):
    assert desktop.choose_start_folder([], {"folder": str(tmp_path)}) == tmp_path


def test_first_start_uses_documents_koolgee(tmp_path, monkeypatch):
    monkeypatch.setattr(desktop, "default_folder", lambda: tmp_path / "Documents" / "koolGee")
    folder = desktop.choose_start_folder([], {"folder": str(tmp_path / "deleted")})
    assert folder == tmp_path / "Documents" / "koolGee"
    assert folder.is_dir()


def test_state_is_remembered():
    desktop.save_state(folder="C:/courses")
    desktop.save_state(other=1)
    assert desktop.load_state() == {"folder": "C:/courses", "other": 1}


def test_the_server_is_private_to_this_window(tmp_path):
    server = desktop.Server(tmp_path)
    command = server.command()
    assert command[1:6] == ["-m", "koolgee.desktop", "--serve", str(server.log_path), str(tmp_path)]
    assert "--ServerApp.ip=127.0.0.1" in command
    assert f"--ServerApp.port={server.port}" in command
    assert f"--IdentityProvider.token={server.token}" in command
    assert len(server.token) >= 32
    assert server.url == f"http://127.0.0.1:{server.port}/lab?token={server.token}"


def test_the_icon_ships_with_the_package():
    assert (Path(desktop.__file__).with_name("koolgee.ico")).stat().st_size > 1000


def test_the_server_half_writes_its_log(tmp_path, monkeypatch):
    """Under pythonw.exe there is no stderr; the server's output must still reach the log."""
    import sys

    seen = []
    monkeypatch.setattr("koolgee.__main__.main", lambda: seen.append(sys.argv[:]) or print("hello"))
    monkeypatch.setattr(sys, "stdout", sys.stdout)
    monkeypatch.setattr(sys, "stderr", sys.stderr)
    log = tmp_path / "server.log"
    monkeypatch.setattr(sys, "argv", ["x", "--serve", str(log), "C:/course", "--no-browser"])
    desktop.main()
    sys.stdout.flush()
    assert seen == [["koolgee", "C:/course", "--no-browser"]]
    assert "hello" in log.read_text(encoding="utf-8")


def test_the_last_port_is_reused_while_it_is_free():
    """The port is part of the web address, which keeps lesson progress in local storage."""
    port = desktop.free_port()
    assert desktop.choose_port(port) == port


def test_a_taken_port_is_replaced(tmp_path):
    import socket

    with socket.socket() as busy:
        busy.bind(("127.0.0.1", 0))
        busy.listen()
        taken = busy.getsockname()[1]
        assert desktop.choose_port(taken) != taken
    assert desktop.choose_port(None) > 0
    assert desktop.choose_port("not a port") > 0


class FakeWindow:
    def __init__(self):
        self.pages = []

    def load_html(self, html):
        self.pages.append(html)

    def set_title(self, title):
        pass

    def load_url(self, url):
        self.pages.append(url)


def test_no_server_starts_once_the_window_has_closed(tmp_path, monkeypatch):
    started = []
    monkeypatch.setattr(desktop.Server, "start", lambda self: started.append(self))
    app = desktop.DesktopApp(tmp_path)
    app.window = FakeWindow()
    app._closed = True
    app.open_folder(tmp_path)
    assert started == []
    assert app.server is None


def test_the_window_falls_back_to_the_browser_when_it_cannot_open(tmp_path, monkeypatch):
    import sys
    import types

    exposed = []
    fake = types.SimpleNamespace(
        settings={},
        create_window=lambda *a, **k: types.SimpleNamespace(
            events=types.SimpleNamespace(closing=Hooks(), loaded=Hooks()),
            expose=lambda *functions: exposed.extend(f.__name__ for f in functions),
        ),
        start=lambda *a, **k: (_ for _ in ()).throw(RuntimeError("no WebView2")),
    )
    monkeypatch.setitem(sys.modules, "webview", fake)
    app = desktop.DesktopApp(tmp_path)
    assert app.run() is False
    # The names extension/src/desktopapp.ts calls.
    assert exposed == ["choose_folder", "open_in_browser", "about", "close_window"]
    assert "no WebView2" in (desktop.data_dir() / "logs" / "desktop.log").read_text()


class ClosingWindow:
    def __init__(self, page_answer):
        self.page_answer = page_answer
        self.asked = 0
        self.destroyed = False

    def evaluate_js(self, script):
        return self.page_answer()

    def create_confirmation_dialog(self, title, text):
        self.asked += 1
        return True

    def destroy(self):
        self.destroyed = True


def test_the_page_asks_before_closing_with_unsaved_work(tmp_path):
    app = desktop.DesktopApp(tmp_path)
    app.window = ClosingWindow(lambda: True)
    app.confirm_close()
    assert (app.window.asked, app.window.destroyed) == (0, False)
    app.close_window()
    assert app.window.destroyed and app.on_closing() is True


def test_the_window_asks_itself_when_the_page_does_not_answer(tmp_path, monkeypatch):
    import time

    monkeypatch.setattr(desktop, "PAGE_ANSWER_TIMEOUT", 0.05)
    for page_answer in (lambda: False, lambda: 1 / 0, lambda: time.sleep(0.5)):
        app = desktop.DesktopApp(tmp_path)
        app.window = ClosingWindow(page_answer)
        app.confirm_close()
        assert (app.window.asked, app.window.destroyed) == (1, True)


class Hooks:
    def __iadd__(self, handler):
        return self
