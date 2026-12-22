"""The shipped configuration files agree with their sources."""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).parents[1]


def read_json(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def test_page_config_is_up_to_date_with_the_brand_files(tmp_path):
    """Fails when brand/ was edited without running make_branding.py."""
    import shutil

    shutil.copy(ROOT / "make_branding.py", tmp_path)
    shutil.copytree(ROOT / "brand", tmp_path / "brand")
    (tmp_path / "config" / "labconfig").mkdir(parents=True)
    subprocess.run([sys.executable, "make_branding.py"], cwd=tmp_path, check=True)
    generated = json.loads(
        (tmp_path / "config/labconfig/page_config.json").read_text(encoding="utf-8")
    )

    assert read_json("config/labconfig/page_config.json") == generated


def test_default_themes_exist_in_the_extension():
    """Fails when a theme is renamed in one place only."""
    source = (ROOT.parent / "extension/src/themenames.ts").read_text(encoding="utf-8")
    themes = read_json("config/settings/overrides.json")["@jupyterlab/apputils-extension:themes"]

    for key in ("theme", "preferred-light-theme", "preferred-dark-theme"):
        assert f"'{themes[key]}'" in source


def test_the_web_version_starts_with_the_same_themes():
    key = "@jupyterlab/apputils-extension:themes"
    web = json.loads((ROOT.parent / "overrides.json").read_text(encoding="utf-8"))

    assert web[key] == read_json("config/settings/overrides.json")[key]


def test_the_web_version_starts_with_the_same_notebook_toolbar():
    key = "@jupyterlab/notebook-extension:panel"
    web = json.loads((ROOT.parent / "overrides.json").read_text(encoding="utf-8"))

    assert web[key] == read_json("config/settings/overrides.json")[key]


def test_buttons_left_off_the_notebook_toolbar_exist_in_jupyterlab():
    """Fails when JupyterLab renames a button, which would bring it back."""
    from jupyterlab.commands import get_app_dir

    schema = Path(get_app_dir()) / "schemas/@jupyterlab/notebook-extension/panel.json"
    stock = json.loads(schema.read_text(encoding="utf-8"))["jupyter.lab.toolbars"]["Notebook"]
    names = {item["name"] for item in stock}
    panel = read_json("config/settings/overrides.json")["@jupyterlab/notebook-extension:panel"]

    left_off = [item["name"] for item in panel["toolbar"] if item.get("disabled")]
    assert left_off == ["cut", "copy", "paste"]
    assert set(left_off) <= names


def test_koolgee_and_the_course_kit_share_one_version():
    """A release ships both at the same version, and koolgee pins that exact Course Kit,
    so upgrading koolgee always brings the matching extension along."""
    import re

    version = json.loads(
        (ROOT.parent / "extension/package.json").read_text(encoding="utf-8")
    )["version"]
    pyproject = (ROOT / "pyproject.toml").read_text(encoding="utf-8")
    init = (ROOT / "koolgee/__init__.py").read_text(encoding="utf-8")

    assert f'"jupyterlab_course_kit=={version}"' in pyproject
    assert re.search(r'^__version__ = "(.+)"$', init, re.M).group(1) == version
