"""The update check: versions, how each kind of install updates, and the server route."""
import json
import sys

import pytest

from koolgee import __version__, updates
from koolgee.__main__ import main

pytest_plugins = ["pytest_jupyter.jupyter_server"]


@pytest.mark.parametrize(
    "latest, current, newer",
    [
        ("0.4.0", "0.3.0", True),
        ("0.3.0", "0.3.0", False),
        ("0.2.9", "0.3.0", False),
        ("0.10.0", "0.9.0", True),  # compared as versions, not as text
        ("0.4.0rc1", "0.3.0", False),  # no pre-releases for people on a release
        ("0.4.0rc2", "0.4.0rc1", True),
        (None, "0.3.0", False),  # PyPI not reachable
        ("not-a-version", "0.3.0", False),
    ],
)
def test_is_newer(latest, current, newer):
    assert updates.is_newer(latest, current) is newer


def test_the_installer_marker_wins(tmp_path):
    (tmp_path / "koolgee-install.json").write_text(json.dumps({"channel": "installer"}))
    assert updates.install_channel(str(tmp_path)) == "installer"


def test_a_uv_tool(tmp_path):
    prefix = tmp_path / "anywhere" / "koolgee"  # UV_TOOL_DIR can put tools anywhere
    prefix.mkdir(parents=True)
    (prefix / "pyvenv.cfg").write_text("home = x\nuv = 0.9.0\n")
    (prefix / "uv-receipt.toml").write_text("[tool]\n")
    assert updates.install_channel(str(prefix)) == "uv-tool"


def test_a_uv_project(tmp_path):
    venv = tmp_path / ".venv"
    venv.mkdir()
    (venv / "pyvenv.cfg").write_text("home = x\nuv = 0.9.0\n")
    (tmp_path / "uv.lock").write_text("version = 1\n")
    assert updates.install_channel(str(venv)) == "uv-project"


def test_a_uv_venv_outside_a_project(tmp_path):
    (tmp_path / "pyvenv.cfg").write_text("home = x\nuv = 0.9.0\n")
    assert updates.install_channel(str(tmp_path)) == "uv-venv"


def test_plain_pip(tmp_path):
    (tmp_path / "pyvenv.cfg").write_text("home = x\nversion = 3.12.0\n")
    assert updates.install_channel(str(tmp_path)) == "pip"


@pytest.mark.parametrize(
    "channel, command, download",
    [
        ("installer", None, updates.RELEASES_URL),
        ("uv-tool", "uv tool upgrade koolgee", None),
        ("uv-project", "uv lock --upgrade-package koolgee && uv sync", None),
        ("uv-venv", "uv pip install --upgrade koolgee", None),
        ("pip", "python -m pip install --upgrade koolgee", None),
    ],
)
def test_instructions_per_channel(channel, command, download):
    assert updates.update_instructions(channel) == {"command": command, "download_url": download}


def test_status_with_an_update(monkeypatch):
    monkeypatch.setattr(updates, "fetch_latest_version", lambda: "99.0.0")
    status = updates.update_status(channel="pip")
    assert status["current"] == __version__
    assert status["latest"] == "99.0.0"
    assert status["update_available"] is True


def test_turning_the_check_off_never_asks_pypi(monkeypatch):
    monkeypatch.setenv("KOOLGEE_NO_UPDATE_CHECK", "1")
    monkeypatch.setattr(updates, "fetch_latest_version", lambda: pytest.fail("asked PyPI"))
    assert updates.update_status(channel="pip")["update_available"] is False


def test_pypi_unreachable(monkeypatch):
    def fail(*args, **kwargs):
        raise OSError("offline")

    monkeypatch.setattr(updates.urllib.request, "urlopen", fail)
    updates._cache.clear()
    assert updates.fetch_latest_version() is None
    updates._cache.clear()


def run_cli(monkeypatch, *args):
    monkeypatch.setattr(sys, "argv", ["koolgee", *args])
    with pytest.raises(SystemExit) as stop:
        main()
    return stop.value.code


def test_version_flag(monkeypatch, capsys):
    assert run_cli(monkeypatch, "--version") == 0
    assert capsys.readouterr().out.strip() == __version__


def test_update_when_up_to_date(monkeypatch, capsys):
    monkeypatch.setattr(updates, "fetch_latest_version", lambda: __version__)
    assert run_cli(monkeypatch, "update") == 0
    assert "is up to date" in capsys.readouterr().out


def test_update_from_the_installer_opens_the_download_page(monkeypatch, capsys):
    opened = []
    monkeypatch.setattr(updates, "fetch_latest_version", lambda: "99.0.0")
    monkeypatch.setattr(updates, "install_channel", lambda: "installer")
    monkeypatch.setattr("webbrowser.open", opened.append)
    assert run_cli(monkeypatch, "update") == 0
    assert opened == [updates.RELEASES_URL]
    assert "99.0.0 is available" in capsys.readouterr().out


def test_update_in_a_uv_project_only_explains(monkeypatch, capsys):
    monkeypatch.setattr(updates, "fetch_latest_version", lambda: "99.0.0")
    monkeypatch.setattr(updates, "install_channel", lambda: "uv-project")
    monkeypatch.setattr("subprocess.Popen", lambda *a, **k: pytest.fail("ran a command"))
    monkeypatch.setattr("subprocess.call", lambda *a, **k: pytest.fail("ran a command"))
    assert run_cli(monkeypatch, "update") == 0
    assert "uv lock --upgrade-package koolgee && uv sync" in capsys.readouterr().out


@pytest.fixture
def jp_server_config():
    return {"ServerApp": {"jpserver_extensions": {"koolgee": True}}}


async def test_the_server_answers_the_update_check(jp_fetch, monkeypatch):
    monkeypatch.setattr(updates, "fetch_latest_version", lambda: "99.0.0")
    response = await jp_fetch("koolgee", "update")
    status = json.loads(response.body)
    assert status["current"] == __version__
    assert status["update_available"] is True
