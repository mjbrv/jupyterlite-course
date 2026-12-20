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


def test_requires_the_extension_version_in_this_repository():
    """The default themes exist only from this extension version on."""
    version = json.loads(
        (ROOT.parent / "extension/package.json").read_text(encoding="utf-8")
    )["version"]
    pyproject = (ROOT / "pyproject.toml").read_text(encoding="utf-8")

    assert f'"jupyterlab_course_kit>={version}"' in pyproject
