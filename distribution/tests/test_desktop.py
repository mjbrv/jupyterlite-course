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
