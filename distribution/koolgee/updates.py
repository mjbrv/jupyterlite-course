"""Is a newer koolGee out, and how does this install get it?

koolGee can be installed four ways, and each one updates differently:

- the Windows installer (`koolGee-Setup-<version>.exe`): download and run the new one
- `uv tool install koolgee`: `uv tool upgrade koolgee`
- a uv project (`uv add koolgee`, then `uv sync`): `uv lock --upgrade-package koolgee`, then `uv sync`
- any other environment uv made (`uv venv`, then `uv pip install koolgee`): `uv pip install --upgrade koolgee`
- pip: `pip install --upgrade koolgee`

The installer leaves a marker file, `koolgee-install.json`, next to its Python.
Set `KOOLGEE_NO_UPDATE_CHECK=1` to never ask PyPI for the latest version.
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.request
from pathlib import Path

from packaging.version import InvalidVersion, Version

from . import __version__

PYPI_URL = "https://pypi.org/pypi/koolgee/json"
RELEASES_URL = "https://github.com/mjbrv/jupyterlite-course/releases/latest"
MARKER = "koolgee-install.json"
# How long one answer from PyPI is reused, so a busy server asks at most once an hour.
CACHE_SECONDS = 3600

_cache: dict = {}


def checks_disabled() -> bool:
    return os.environ.get("KOOLGEE_NO_UPDATE_CHECK", "").strip().lower() in {"1", "true", "yes"}


def install_channel(prefix: str | None = None) -> str:
    """`installer`, `uv-tool`, `uv-project`, `uv-venv` or `pip`, from where this Python lives."""
    root = Path(prefix or sys.prefix)
    marker = root / MARKER
    if marker.is_file():
        try:
            return json.loads(marker.read_text(encoding="utf-8")).get("channel", "installer")
        except (OSError, ValueError):
            return "installer"
    # `uv tool install` leaves this receipt in each tool's environment.
    if (root / "uv-receipt.toml").is_file():
        return "uv-tool"
    cfg = root / "pyvenv.cfg"
    if cfg.is_file():
        try:
            if any(line.split("=")[0].strip() == "uv" for line in cfg.read_text().splitlines()):
                # `uv sync` keeps a project's environment in <project>/.venv, beside uv.lock.
                return "uv-project" if (root.parent / "uv.lock").is_file() else "uv-venv"
        except OSError:
            pass
    return "pip"


def update_instructions(channel: str) -> dict:
    """What to tell the user: a command to run, or a page to download from."""
    if channel == "installer":
        return {"download_url": RELEASES_URL, "command": None}
    if channel == "uv-tool":
        return {"download_url": None, "command": "uv tool upgrade koolgee"}
    if channel == "uv-project":
        return {
            "download_url": None,
            "command": "uv lock --upgrade-package koolgee && uv sync",
        }
    if channel == "uv-venv":
        return {"download_url": None, "command": "uv pip install --upgrade koolgee"}
    return {"download_url": None, "command": "python -m pip install --upgrade koolgee"}


def is_newer(latest: str | None, current: str) -> bool:
    if not latest:
        return False
    try:
        latest_v, current_v = Version(latest), Version(current)
    except InvalidVersion:
        return False
    # A pre-release on PyPI is never offered to someone on a final release.
    if latest_v.is_prerelease and not current_v.is_prerelease:
        return False
    return latest_v > current_v


def fetch_latest_version(timeout: float = 5.0) -> str | None:
    """The newest koolgee on PyPI, or None when PyPI can't be reached."""
    now = time.monotonic()
    if _cache and now - _cache["at"] < CACHE_SECONDS:
        return _cache["latest"]
    try:
        request = urllib.request.Request(PYPI_URL, headers={"Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=timeout) as response:
            latest = json.load(response)["info"]["version"]
    except Exception:
        latest = None
    _cache.update(at=now, latest=latest)
    return latest


def update_status(latest: str | None = None, channel: str | None = None) -> dict:
    """Everything the app and `koolgee update` need to say about updates."""
    if latest is None and not checks_disabled():
        latest = fetch_latest_version()
    channel = channel or install_channel()
    return {
        "current": __version__,
        "latest": latest,
        "update_available": is_newer(latest, __version__),
        "channel": channel,
        **update_instructions(channel),
    }
